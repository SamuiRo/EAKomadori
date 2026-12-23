import { read_json_body } from '../middleware/limits.js';
import { send_json } from '../middleware/errors.js';
import { resolve_public_base_url } from '../public_url.js';
import { persist_sync_job_record } from './render.js';
import { RenderError } from '../../core/errors.js';
import DraftCarouselRunner from '../../modules/drafts/draft_carousel_runner.js';
import { DRAFT_CAROUSEL_TEMPLATE } from '../../config/app_config.js';

/**
 * POST /v1/drafts/carousel — render a content draft's carousel (its media
 * plan's "slide" items) into one PDF plus a PNG preview per page, and return
 * the media plan to save back on the draft. Meant for EANyra (or any caller
 * holding a draft) — EAKomadori does not write to EANyra from here. "out_dir"
 * (else DRAFT_OUTPUT_DIR) puts the files into that folder instead of OUTPUT_DIR.
 * The PDF is flat (one picture per page, for LinkedIn) unless "pdf_mode": "vector".
 * See docs/drafts.md.
 */
export default function register_drafts_routes(router, ctx) {
  router.post('/v1/drafts/carousel', (req, res) => render_draft_carousel(req, res, ctx));
}

async function render_draft_carousel(req, res, ctx) {
  const body = await read_json_body(req);

  if (!body?.draft || typeof body.draft !== 'object') {
    throw new RenderError('INVALID_REQUEST', 'Body needs a "draft" object with its "media" plan (as EANyra draft_get returns it)');
  }

  if (body.out_dir !== undefined && typeof body.out_dir !== 'string') {
    throw new RenderError('INVALID_REQUEST', '"out_dir" must be an absolute folder path (string)');
  }

  const template = body.template ?? DRAFT_CAROUSEL_TEMPLATE;
  const runner = new DraftCarouselRunner({ service: ctx.service });

  const report = await runner.run_draft(body.draft, {
    template,
    ...(body.format ? { format: body.format } : {}),
    ...(body.title ? { title: body.title } : {}),
    ...(body.pdf_mode !== undefined ? { pdf_mode: body.pdf_mode } : {}),
    ...(body.out_dir !== undefined ? { out_dir: body.out_dir } : {}),
    origin: { via: 'http', public_base_url: resolve_public_base_url(req) },
  });

  await persist_sync_job_record(ctx.service, { template: { name: template } }, report.result);

  send_json(res, 200, {
    ok:            true,
    draft_id:      report.draft_id,
    document_file: report.document_file,
    media:         report.media,
    result:        report.result,
  });
}
