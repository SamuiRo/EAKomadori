import path from 'path';
import { RenderError } from '../../core/errors.js';
import { escape_html } from '../../shared/html_template.js';

const SLIDE_KIND   = 'slide';
const LIST_ITEM    = /^\s*(?:[-*•→]|\d+[.)])\s+/;
const DEFAULT_KIND = 'image';
const DRAFT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// Draft carousels go to LinkedIn, whose converter drops the backgrounds of
// vector PDFs with soft masks / patterns — so they are flat unless asked.
const DRAFT_PDF_MODE = 'flat';

// ─── DraftCarousel ────────────────────────────────────────────────────────────

/**
 * Turns a content draft's media plan (EANyra's `draft_get().media`: an ordered
 * list of `{ position, kind, description, status, file }`) into a multi-page
 * PDF render request, and the finished render back into an updated media plan.
 * Holds no I/O — the CLI (via EANyra's MCP) and the HTTP route both use it.
 *
 * Slide → template vars (see docs/drafts.md):
 *   - a description that is a JSON object is used as the vars as-is;
 *   - otherwise its first non-empty line is TITLE and the rest is BODY (list
 *     lines starting with -, *, •, → or "1." become a <ul>, other paragraphs <p>);
 *   - PAGE / TOTAL (zero-padded) and VARIANT (cover / text / end) are filled in
 *     unless the slide sets them.
 */
export default class DraftCarousel {
  /**
   * The draft's carousel slides, in plan order.
   *
   * @param {Array<Object>} media  Media plan items
   * @returns {Array<{ index: number, description: string }>}  `index` points into `media`
   */
  slides_from_media(media) {
    if (!Array.isArray(media)) {
      throw new RenderError('INVALID_REQUEST', 'The draft has no media plan (draft.media must be a list)');
    }

    return media
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item && item.kind === SLIDE_KIND)
      .sort((a, b) => (a.item.position ?? a.index) - (b.item.position ?? b.index))
      .map(({ item, index }) => ({ index, description: String(item.description ?? '') }));
  }

  /**
   * Build the raw render request for a draft's carousel.
   *
   * @param {Object} draft  `{ id?, media }`
   * @param {Object} opts
   * @param {string} opts.template           Registry template name
   * @param {string} [opts.format]           Defaults to the template's default_format
   * @param {string} [opts.title]            PDF title (default `draft_<id>`)
   * @param {string} [opts.pdf_mode]         `flat` (default: one picture per page) or `vector`
   * @param {string} [opts.out_dir]          Absolute folder to write the PDF and previews
   *                                         into (default OUTPUT_DIR/drafts/draft_<id>/)
   * @param {Object} [opts.output]           `{ filename, dir, type }` override
   * @param {Object} [opts.origin]           Request origin (HTTP layer)
   * @returns {Object} Raw render request (slides + previews)
   */
  build_request(draft, { template, format, title, pdf_mode, out_dir, output, origin } = {}) {
    if (!template) {
      throw new RenderError('INVALID_REQUEST', 'A template is required to render a draft carousel');
    }

    this._check_out_dir(out_dir);

    const slides = this.slides_from_media(draft?.media);

    const has_id = draft.id !== undefined && draft.id !== null;

    // The id becomes part of the output path — never let it climb out of it
    if (has_id && !DRAFT_ID_PATTERN.test(String(draft.id))) {
      throw new RenderError('INVALID_REQUEST', 'draft.id may only contain letters, digits, "_" and "-"', { draft_id: draft.id });
    }

    if (slides.length === 0) {
      throw new RenderError('INVALID_REQUEST', `${has_id ? `Draft ${draft.id}` : 'The draft'} has no "slide" items in its media plan`, {
        draft_id: has_id ? draft.id : null,
      });
    }

    const name = has_id ? `draft_${draft.id}` : 'draft_carousel';

    return {
      source: { name: template },
      ...(format ? { format } : {}),
      slides: slides.map((slide, page) => this.description_to_vars(slide.description, page, slides.length)),
      pdf:    { title: title ?? name, previews: true, mode: pdf_mode ?? DRAFT_PDF_MODE },
      output: { filename: `${name}.pdf`, dir: out_dir ?? `drafts/${name}`, ...(output ?? {}) },
      metadata: { draft_id: draft.id ?? null, source: 'draft_carousel' },
      ...(origin ? { origin } : {}),
    };
  }

  /**
   * Template vars for one slide description.
   *
   * @param {string} description
   * @param {number} page   Zero-based page index
   * @param {number} total  Number of slides
   * @returns {Object}
   */
  description_to_vars(description, page, total) {
    const width = Math.max(2, String(total).length);
    const auto = {
      PAGE:    String(page + 1).padStart(width, '0'),
      TOTAL:   String(total).padStart(width, '0'),
      VARIANT: this._variant(page, total),
    };

    const parsed = this._parse_json_vars(description);
    if (parsed) return { ...auto, ...parsed };

    const lines = description.replace(/\r\n?/g, '\n').split('\n');
    const first = lines.findIndex(line => line.trim());

    return {
      ...auto,
      TITLE: first === -1 ? '' : lines[first].trim(),
      BODY:  first === -1 ? '' : this._text_to_html(lines.slice(first + 1)),
    };
  }

  /**
   * The media plan to send back: every slide marked ready with its page
   * preview as `file`, every other item untouched. Positions are dropped —
   * the list order is the order.
   *
   * @param {Array<Object>} media   The plan the render was built from (or a fresh copy of it)
   * @param {Object}        result  RenderResult of the PDF render (with previews)
   * @returns {Array<Object>}
   */
  apply_result(media, result) {
    const slides = this.slides_from_media(media);

    if (slides.length !== result.previews?.length) {
      throw new RenderError('INTERNAL', `Rendered ${result.previews?.length ?? 0} previews for ${slides.length} slides`);
    }

    const file_by_index = new Map(slides.map((slide, page) => [slide.index, result.previews[page].path]));

    return media.map((item, index) => {
      const base = {
        kind:        item.kind ?? DEFAULT_KIND,
        description: item.description,
        status:      item.status ?? 'todo',
        ...(item.file ? { file: item.file } : {}),
      };

      return file_by_index.has(index)
        ? { ...base, status: 'ready', file: file_by_index.get(index) }
        : base;
    });
  }

  /**
   * True when two media plans hold the same slides (same order and text) —
   * used to refuse writing previews onto slides that changed mid-render.
   */
  same_slides(a, b) {
    const left  = this.slides_from_media(a).map(slide => slide.description);
    const right = this.slides_from_media(b).map(slide => slide.description);

    return left.length === right.length && left.every((text, i) => text === right[i]);
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  _check_out_dir(out_dir) {
    if (out_dir === undefined || out_dir === null) return;

    // Relative to what? The caller's cwd means nothing to the server — ask for the full path
    if (typeof out_dir !== 'string' || !out_dir.trim() || !path.isAbsolute(out_dir)) {
      throw new RenderError('INVALID_REQUEST', 'out_dir must be an absolute folder path', { out_dir });
    }
  }

  _variant(page, total) {
    if (page === 0) return 'cover';
    if (page === total - 1) return 'end';
    return 'text';
  }

  _parse_json_vars(description) {
    const trimmed = description.trim();
    if (!trimmed.startsWith('{')) return null;

    try {
      const value = JSON.parse(trimmed);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
      return null; // plain text that happens to start with "{" — use the text rules
    }
  }

  /**
   * Plain text → minimal HTML: runs of list lines become one <ul>, other
   * blank-line-separated runs become <p>. Everything is escaped.
   */
  _text_to_html(lines) {
    const blocks = [];
    let paragraph = [];
    let list = [];

    const flush_paragraph = () => {
      if (paragraph.length) blocks.push(`<p>${paragraph.map(escape_html).join('<br>')}</p>`);
      paragraph = [];
    };

    const flush_list = () => {
      if (list.length) blocks.push(`<ul>${list.map(item => `<li>${escape_html(item)}</li>`).join('')}</ul>`);
      list = [];
    };

    for (const raw_line of lines) {
      const line = raw_line.trim();

      if (!line) {
        flush_paragraph();
        flush_list();
      } else if (LIST_ITEM.test(line)) {
        flush_paragraph();
        list.push(line.replace(LIST_ITEM, ''));
      } else {
        flush_list();
        paragraph.push(line);
      }
    }

    flush_paragraph();
    flush_list();

    return blocks.join('');
  }
}
