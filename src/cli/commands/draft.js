import { readFile } from 'fs/promises';
import path from 'path';
import { parse_args } from '../args.js';
import { create_output } from '../output.js';
import { create_render_service } from '../../core/create_render_service.js';
import { RenderError } from '../../core/errors.js';
import EanyraClient from '../../modules/drafts/eanyra_client.js';
import DraftCarouselRunner from '../../modules/drafts/draft_carousel_runner.js';
import { DRAFT_CAROUSEL_TEMPLATE, DRAFT_OUTPUT_DIR, EANYRA_MCP_URL } from '../../config/app_config.js';
import { format_bytes } from '../../shared/utils.js';

const BOOLEANS = ['json', 'quiet', 'verbose', 'help', 'no-write'];
const ALIASES = { t: 'template', f: 'format', o: 'out', h: 'help' };

const HELP = `Usage: eakomadori draft <id> [options]
       eakomadori draft --from-file <draft.json> [options]

Render the carousel of an EANyra draft: every "slide" item of its media plan
becomes a page of one PDF (plus a PNG preview per page), and the files are
attached back to the draft — each slide marked ready with its preview as
"file". See docs/drafts.md for how slide text maps to template variables.

Options:
  -t, --template <name>   Template (default: DRAFT_CAROUSEL_TEMPLATE, now "${DRAFT_CAROUSEL_TEMPLATE}")
  -f, --format <key>      Format (default: the template's default_format)
      --title <text>      PDF title (default: draft_<id>)
      --pdf-mode <mode>   flat (default: one picture per page — what LinkedIn
                          shows correctly) or vector (selectable text)
      --out-dir <dir>     Write the PDF and previews into this folder (e.g.
                          EANyra's media folder); default DRAFT_OUTPUT_DIR,
                          now ${DRAFT_OUTPUT_DIR ?? 'unset -> OUTPUT_DIR/drafts/draft_<id>/'}
  -o, --out <path.pdf>    Write the PDF to this exact path (previews next to it);
                          not together with --out-dir
      --no-write          Render only; do not update the draft in EANyra
      --from-file <path>  Use a saved draft_get JSON instead of EANyra (never
                          writes; the updated media plan is in the result)
      --json              Print one JSON result line to stdout
      --quiet / --verbose

EANyra connection: EANYRA_MCP_URL (now ${EANYRA_MCP_URL}) and EANYRA_MCP_TOKEN.

Examples:
  eakomadori draft 21 -t starlith_carousel
  eakomadori draft 21 --no-write --json
  eakomadori draft 21 --out-dir /srv/eanyra/media
  eakomadori draft --from-file ./draft_21.json -o ./carousel.pdf --json`;

export default async function draft_command(argv) {
  const args = parse_args(argv, { aliases: ALIASES, booleans: BOOLEANS });

  if (args.help || (!args._[0] && !args['from-file'])) {
    console.log(HELP);
    return;
  }

  const output = create_output({ json: !!args.json, quiet: !!args.quiet, verbose: !!args.verbose });

  let opts;

  try {
    opts = build_render_options(args);
  } catch (error) {
    output.error(error);
    process.exitCode = error instanceof RenderError ? error.exit_code : 2;
    return;
  }

  const service = create_render_service();
  await service.start();

  let client = null;

  try {
    let report;

    if (args['from-file']) {
      const draft = await load_draft_file(args['from-file']);
      output.info(`Rendering the carousel of ${draft.id ? `draft ${draft.id}` : 'the draft'} from ${args['from-file']}...`);
      report = await new DraftCarouselRunner({ service }).run_draft(draft, opts);
    } else {
      client = new EanyraClient();
      await client.connect();
      output.info(`Rendering the carousel of draft ${args._[0]} (template ${opts.template})...`);
      report = await new DraftCarouselRunner({ service, client }).run(args._[0], { ...opts, write: !args['no-write'] });
    }

    deliver_report(report, output);
  } catch (error) {
    output.error(error);
    process.exitCode = error instanceof RenderError ? error.exit_code : 1;
  } finally {
    if (client) await client.close();
    await service.close();
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function build_render_options(args) {
  const template = typeof args.template === 'string' ? args.template : DRAFT_CAROUSEL_TEMPLATE;
  const opts = { template };

  if (typeof args.format === 'string') opts.format = args.format;
  if (typeof args.title === 'string') opts.title = args.title;

  if (args['pdf-mode'] !== undefined) {
    if (typeof args['pdf-mode'] !== 'string') throw new RenderError('INVALID_REQUEST', '--pdf-mode needs flat or vector');
    opts.pdf_mode = args['pdf-mode'];
  }

  if (args['out-dir'] !== undefined) {
    if (args.out !== undefined) {
      throw new RenderError('INVALID_REQUEST', 'Use either --out (one PDF path) or --out-dir (a folder), not both');
    }

    if (typeof args['out-dir'] !== 'string' || !args['out-dir'].trim()) {
      throw new RenderError('INVALID_REQUEST', '--out-dir needs a folder path');
    }

    opts.out_dir = path.resolve(args['out-dir']);
  }

  if (args.out !== undefined) {
    if (typeof args.out !== 'string' || path.extname(args.out).toLowerCase() !== '.pdf') {
      throw new RenderError('INVALID_REQUEST', '--out must be a path ending in .pdf');
    }

    const abs = path.resolve(args.out);
    opts.output = { filename: path.basename(abs), dir: path.dirname(abs) };
  }

  return opts;
}

async function load_draft_file(file_path) {
  if (typeof file_path !== 'string') {
    throw new RenderError('INVALID_REQUEST', '--from-file needs a path to a draft JSON file');
  }

  try {
    return JSON.parse(await readFile(file_path, 'utf-8'));
  } catch (error) {
    throw new RenderError('INVALID_REQUEST', `--from-file "${file_path}" is not readable JSON: ${error.message}`);
  }
}

function deliver_report(report, output) {
  const { result } = report;

  if (output.json) {
    output.result(report);
    return;
  }

  output.success(`${result.filename}  ->  ${result.pages} pages (${result.pdf_mode})  ${result.width}x${result.height}pt  (${format_bytes(result.bytes)})`);
  output.info(`PDF: ${result.local_path}`);
  output.info(`Previews: ${result.previews.length} PNG next to it (${result.previews[0]?.filename ?? '-'}, ...)`);

  if (report.written) {
    output.success(`Draft ${report.draft_id} updated: ${result.pages} slides marked ready with their previews.`);

    if (!report.document_written) {
      output.warn('This EANyra has no draft "document_file" field yet, so the PDF path is not on the draft — only the previews are.');
    }
  } else if (report.skipped_reason) {
    output.warn(`Draft not updated: ${report.skipped_reason}.`);
  }
}
