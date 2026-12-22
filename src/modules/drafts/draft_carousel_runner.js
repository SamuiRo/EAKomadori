import DraftCarousel from './draft_carousel.js';
import { RenderError } from '../../core/errors.js';
import { DRAFT_OUTPUT_DIR } from '../../config/app_config.js';

// EANyra refuses any change to a published draft.
const READ_ONLY_STATUSES = ['published'];
const DOCUMENT_FILE_FIELD = 'document_file';

// ─── DraftCarouselRunner ──────────────────────────────────────────────────────

/**
 * The draft → carousel → file-on-the-draft round trip:
 *   1. read the draft from EANyra (`draft_get`);
 *   2. render its slides into one PDF + a PNG preview per page (RenderService);
 *   3. read the draft again and refuse to write if its slides changed meanwhile;
 *   4. write the media plan back (`draft_update`): each slide `ready` with its
 *      preview as `file`, plus `document_file` = the PDF when EANyra supports it.
 * Non-slide media items and any change made to them during the render are kept.
 */
export default class DraftCarouselRunner {
  /**
   * @param {Object} deps
   * @param {Object} deps.service   RenderService
   * @param {Object} deps.client    EanyraClient (connected), or null for a file-based run
   * @param {DraftCarousel} [deps.carousel]
   * @param {string|null} [deps.out_dir]  Default output folder (DRAFT_OUTPUT_DIR);
   *                                      null keeps OUTPUT_DIR/drafts/draft_<id>/
   */
  constructor({ service, client = null, carousel = new DraftCarousel(), out_dir = DRAFT_OUTPUT_DIR } = {}) {
    this.service  = service;
    this.client   = client;
    this.carousel = carousel;
    this.out_dir  = out_dir;
  }

  /**
   * Render a draft fetched from EANyra and (unless `write: false`) attach the
   * files to it.
   *
   * @param {number|string} draft_id
   * @param {Object} opts  `{ template, format, title, pdf_mode, out_dir, output, write = true }`
   * @returns {Promise<Object>} `{ draft_id, result, media, document_file, written, skipped_reason }`
   */
  async run(draft_id, { write = true, ...render_opts } = {}) {
    if (!this.client) throw new RenderError('INTERNAL', 'run() needs an EANyra client — use run_draft() for a draft object');

    const draft = await this.client.get_draft(draft_id);
    const rendered = await this.run_draft(draft, render_opts);

    if (!write) return { ...rendered, written: false, skipped_reason: 'not requested (--no-write)' };

    if (READ_ONLY_STATUSES.includes(draft.status)) {
      return { ...rendered, written: false, skipped_reason: `draft is ${draft.status}; EANyra keeps it read-only` };
    }

    const fresh = await this.client.get_draft(draft_id);

    if (!this.carousel.same_slides(draft.media, fresh.media)) {
      throw new RenderError(
        'EANYRA_FAILED',
        `The slides of draft ${draft_id} changed while rendering — nothing was written; run it again`,
        { draft_id },
      );
    }

    // Apply onto the fresh plan so edits to non-slide items made meanwhile survive
    const media = this.carousel.apply_result(fresh.media, rendered.result);
    const with_document = await this.client.tool_accepts('draft_update', DOCUMENT_FILE_FIELD);

    await this.client.update_draft(draft_id, {
      media,
      ...(with_document ? { [DOCUMENT_FILE_FIELD]: rendered.document_file } : {}),
    });

    return {
      ...rendered,
      media,
      written:          true,
      document_written: with_document,
      skipped_reason:   null,
    };
  }

  /**
   * Render a draft object (as `draft_get` returns it) without talking to
   * EANyra — the returned `media` is what to send back with `draft_update`.
   *
   * @param {Object} draft
   * With an output folder (`opts.out_dir`, else the runner's default) the
   * files go straight into it and `document_file` is the PDF's path there —
   * the caller chose that folder to read the files from. An explicit
   * `opts.output` (CLI `-o`) wins over the default folder.
   *
   * @param {Object} opts  `{ template, format, title, pdf_mode, out_dir, output, origin }`
   */
  async run_draft(draft, opts = {}) {
    const out_dir = opts.out_dir ?? (opts.output ? null : this.out_dir);
    const request = this.carousel.build_request(draft, { ...opts, out_dir });
    const result  = await this.service.render(request);

    return {
      draft_id:         draft.id ?? null,
      result,
      media:            this.carousel.apply_result(draft.media, result),
      document_file:    out_dir ? result.path : (result.url ?? result.path),
      written:          false,
      document_written: false,
    };
  }
}
