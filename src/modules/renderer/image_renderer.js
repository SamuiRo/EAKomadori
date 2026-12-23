import { chromium }          from 'playwright';
import ImagePdfWriter         from './image_pdf_writer.js';
import { build_render_options, FLAT_PDF_JPEG_QUALITY } from '../../config/render_config.js';
import { CHROME_PATH, NETWORK_TIMEOUT_MS, FONT_TIMEOUT_MS, VIDEO_TAG_TIMEOUT_MS } from '../../config/app_config.js';
import { VIDEO_SKIP_SELECTOR } from '../../config/legacy_names.js';
import { build_launch_args, resolve_executable_path, prime_local_file_origin } from '../../shared/chromium.js';
import { inject_base_url, inject_font_preloads, build_pdf_document } from '../../shared/html_template.js';
import { sleep }              from '../../shared/utils.js';
import { log }                from '../../shared/logger.js';

const POINTS_PER_INCH   = 72;
const PDF_POINTS_PER_PX = 4 / 3;

// ─── ImageRenderer ────────────────────────────────────────────────────────────

/**
 * Renders HTML templates to pixel-perfect PNG images, and sets of them to
 * multi-page PDFs — vector (Chromium's print path) or flat (one picture per
 * page) — using Playwright + Chromium.
 *
 * Usage:
 *   const renderer = new ImageRenderer();
 *   await renderer.connect();
 *   const png = await renderer.render_html(html, 'story');
 *   await renderer.close();
 */
export default class ImageRenderer {
  constructor(options = {}) {
    this.browser        = null;

    // Path to Chrome/Chromium binary — falls back to Playwright's bundled Chromium
    this.chrome_path    = options.chrome_path ?? CHROME_PATH;

    // Timeouts
    this.network_timeout_ms = options.network_timeout_ms ?? NETWORK_TIMEOUT_MS;
    this.font_timeout_ms    = options.font_timeout_ms ?? FONT_TIMEOUT_MS;
    this.video_timeout_ms   = options.video_timeout_ms ?? VIDEO_TAG_TIMEOUT_MS;

    // Extra wait after page load (for animations / late repaints)
    this.settle_ms      = options.settle_ms ?? 200;
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Launch browser and create a reusable context.
   * Call once before rendering a batch of images.
   */
  async connect() {
    this.browser = await chromium.launch({
      headless: true,
      args: build_launch_args(),
      executablePath: resolve_executable_path(this.chrome_path),
    });
  }

  /**
   * Close browser — call after all rendering is done.
   */
  async close() {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }

  // ─── Core render ────────────────────────────────────────────────────────────

  /**
   * Render an HTML string to a PNG buffer.
   *
   * @param {string}        html        Full HTML document string
   * @param {string|Object} format      Format key or { width, height, device_scale_factor }
   * @param {Object}        [opts]
   * @param {string[]}      [opts.font_urls]   Extra @font-face stylesheet URLs to preload
   * @param {string}        [opts.base_url]    Base URL for resolving relative assets
   * @returns {Promise<Buffer>}  Raw PNG bytes
   */
  async render_html(html, format, opts = {}) {
    const [png] = await this._capture(html, format, opts, [{ type: 'png' }]);
    return png;
  }

  /**
   * Render slides into a flat PDF: each page is one JPEG screenshot of its
   * slide (at the format's device_scale_factor), drawn over the whole page —
   * no masks, blend modes or vector text, so converters that mishandle
   * transparency (LinkedIn) show the slide exactly as the PNG. The page size
   * in points equals the format's CSS size, as with render_pdf().
   *
   * @param {string[]}      pages_html  One full HTML document per page, vars already applied
   * @param {string|Object} format      Format key or { width, height, device_scale_factor }
   * @param {Object}        [opts]
   * @param {string}        [opts.base_url]      Base URL for resolving relative assets
   * @param {string}        [opts.title]         PDF document title
   * @param {boolean}       [opts.previews]      Also return a PNG of every page (same paint)
   * @param {number}        [opts.jpeg_quality]  0–100, default FLAT_PDF_JPEG_QUALITY
   * @returns {Promise<{ pdf: Buffer, previews: Buffer[] }>}
   */
  async render_flat_pdf(pages_html, format, opts = {}) {
    if (!pages_html.length) throw new Error('render_flat_pdf() needs at least one page');

    const quality = opts.jpeg_quality ?? FLAT_PDF_JPEG_QUALITY;
    const shots = [
      { type: 'jpeg', quality },
      ...(opts.previews ? [{ type: 'png' }] : []),
    ];

    const jpegs = [];
    const previews = [];

    for (const page_html of pages_html) {
      const [jpeg, png] = await this._capture(page_html, format, opts, shots);
      jpegs.push(jpeg);
      if (png) previews.push(png);
    }

    const { viewport } = build_render_options(format);
    const pdf = new ImagePdfWriter().build(jpegs, {
      width:  viewport.width,
      height: viewport.height,
      title:  opts.title ?? '',
    });

    return { pdf, previews };
  }

  /**
   * Render several HTML documents into one multi-page PDF — one page per
   * document, each page exactly the format's CSS size with no margins, text
   * kept as vector glyphs (Chromium's print path, not screenshots).
   *
   * @param {string[]}      pages_html  One full HTML document per page, vars already applied
   * @param {string|Object} format      Format key or { width, height, device_scale_factor }
   * @param {Object}        [opts]
   * @param {string}        [opts.base_url]  Base URL for resolving relative assets
   * @param {string}        [opts.title]     PDF document title
   * @returns {Promise<Buffer>}  Raw PDF bytes
   */
  async render_pdf(pages_html, format, opts = {}) {
    if (!this.browser) throw new Error('Call connect() before render_pdf()');
    if (!pages_html.length) throw new Error('render_pdf() needs at least one page');

    const { viewport } = build_render_options(format);
    const context = await this.browser.newContext({ viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(this.network_timeout_ms);

    try {
      const pages = opts.base_url
        ? pages_html.map(page_html => inject_base_url(page_html, opts.base_url))
        : pages_html;

      const document_html = build_pdf_document(pages, {
        width:  viewport.width,
        height: viewport.height,
        title:  opts.title ?? '',
      });

      await prime_local_file_origin(page, opts.base_url);

      // Templates are designed for the screen — keep print-only CSS out of it
      await page.emulateMedia({ media: 'screen' });

      await page.setContent(document_html, {
        waitUntil: 'networkidle',
        timeout:   this.network_timeout_ms,
      });

      const frames = page.mainFrame().childFrames();

      await Promise.all(frames.map(async frame => {
        await this._wait_for_fonts(frame);
        await this._prepare_videos(frame);
        await this._freeze_animations(frame);
      }));

      if (this.settle_ms > 0) {
        await page.waitForTimeout(this.settle_ms);
      }

      // One CSS px becomes one PDF point: the paper is sized in points (as
      // inches, the unit page.pdf() takes) and the content is scaled up by
      // 4/3 (pt per px), so a 1080×1350 format prints on a 1080×1350 pt page
      // and still lays out at 1080 CSS px wide. Sizing the paper in px
      // instead (810×1012.5 pt) gets its height rounded up to 1/100 inch by
      // Chromium, leaving an empty strip under every slide.
      return await page.pdf({
        width:           `${viewport.width / POINTS_PER_INCH}in`,
        height:          `${viewport.height / POINTS_PER_INCH}in`,
        scale:           PDF_POINTS_PER_PX,
        printBackground: true,
        margin:          { top: '0', right: '0', bottom: '0', left: '0' },
      });

    } finally {
      await context.close();
    }
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  /**
   * Load one HTML document at the format's viewport + DPR, wait for fonts,
   * videos and a settle delay, then take one screenshot per entry of `shots`
   * (`{ type: 'png' }` or `{ type: 'jpeg', quality }`) of the same paint.
   */
  async _capture(html, format, opts, shots) {
    if (!this.browser) throw new Error('Call connect() before rendering');

    const { viewport, device_scale_factor, clip } = build_render_options(format);

    // Each render gets a fresh context with the correct viewport + DPR
    const context = await this.browser.newContext({
      viewport,
      deviceScaleFactor: device_scale_factor,
    });

    const page = await context.newPage();
    page.setDefaultTimeout(this.network_timeout_ms);

    try {
      // base_url makes relative paths (fonts, images) resolve via <base href>
      let prepared_html = opts.base_url ? inject_base_url(html, opts.base_url) : html;

      prepared_html = opts.font_urls?.length
        ? inject_font_preloads(prepared_html, opts.font_urls)
        : prepared_html;

      await prime_local_file_origin(page, opts.base_url);

      await page.setContent(prepared_html, {
        waitUntil: 'networkidle',
        timeout:   this.network_timeout_ms,
      });

      await this._wait_for_fonts(page);
      await this._prepare_videos(page);

      // Extra settle time for CSS transitions / late paints
      if (this.settle_ms > 0) {
        await page.waitForTimeout(this.settle_ms);
      }

      const buffers = [];

      for (const shot of shots) {
        buffers.push(await page.screenshot({
          ...shot,
          clip,
          animations: 'disabled',   // freeze CSS animations at t=0
          omitBackground: false,
        }));
      }

      return buffers;

    } finally {
      await context.close();
    }
  }


  /**
   * Match `animations: 'disabled'` from the PNG path, which page.pdf() has no
   * option for: finite animations jump to their end state, infinite ones are
   * cancelled back to their initial state.
   */
  async _freeze_animations(frame) {
    await frame.evaluate(() => {
      for (const animation of document.getAnimations()) {
        const timing = animation.effect?.getComputedTiming?.();

        if (timing && Number.isFinite(timing.endTime)) {
          animation.finish();
        } else {
          animation.cancel();
        }
      }
    });
  }

  /**
   * Wait for document.fonts.ready, bounded by font_timeout_ms so a stuck
   * webfont never hangs the render — proceeds with a warning instead.
   */
  async _wait_for_fonts(page) {
    let timed_out = false;

    await Promise.race([
      page.evaluate(() => document.fonts.ready),
      sleep(this.font_timeout_ms).then(() => { timed_out = true; }),
    ]);

    if (timed_out) {
      log({ level: 'warn', msg: `Font loading exceeded ${this.font_timeout_ms}ms — rendering with fonts as-is` });
    }
  }

  /**
   * Pause, mute, and freeze every <video> element on its first frame —
   * mirrors `animations: 'disabled'` freezing CSS animations at t=0, so an
   * image job captures a stable frame instead of whatever the video happened
   * to autoplay to. Elements marked `data-eakomadori-skip` are left alone.
   */
  async _prepare_videos(page) {
    let timed_out = false;

    await Promise.race([
      page.evaluate(skip_selector => Promise.all(
        Array.from(document.querySelectorAll('video'))
          .filter(video => !video.matches(skip_selector))
          .map(video => new Promise(resolve => {
            video.pause();
            video.muted = true;
            video.autoplay = false;
            video.loop = false;

            // preload="none" means the browser never fetches metadata on its
            // own, so `loadedmetadata` would never fire and the wait below
            // would burn the whole timeout and still render a blank video.
            if (video.preload === 'none') {
              video.preload = 'auto';
              video.load();
            }

            const freeze_at_start = () => {
              if (video.currentTime === 0) {
                resolve();
                return;
              }

              video.addEventListener('seeked', resolve, { once: true });
              video.currentTime = 0;
            };

            if (video.readyState >= 1) {
              freeze_at_start();
            } else {
              video.addEventListener('loadedmetadata', freeze_at_start, { once: true });
              video.addEventListener('error', resolve, { once: true });
            }
          })),
      ), VIDEO_SKIP_SELECTOR),
      sleep(this.video_timeout_ms).then(() => { timed_out = true; }),
    ]);

    if (timed_out) {
      log({ level: 'warn', msg: `Video loading exceeded ${this.video_timeout_ms}ms — rendering with videos as-is` });
    }
  }
}
