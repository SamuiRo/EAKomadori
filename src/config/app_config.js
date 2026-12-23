import 'dotenv/config';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { read_renamed_env, describe_legacy_env } from './legacy_names.js';

export const __dirname  = path.dirname(fileURLToPath(import.meta.url));

// ─── Paths ───────────────────────────────────────────────────────────────────

export const DATA_DIR   = process.env.DATA_DIR ?? path.join(__dirname, '..', '..', 'data');
export const INPUTS_DIR = path.join(DATA_DIR, 'inputs');
export const JOBS_FILE  = path.join(DATA_DIR, 'jobs.json');

export const OUTPUT_DIR       = process.env.OUTPUT_DIR ?? path.join(DATA_DIR, 'outputs');
export const OUTPUT_DIR_ALIAS = process.env.OUTPUT_DIR_ALIAS ?? null;

export const BUILTIN_TEMPLATES_DIR = process.env.BUILTIN_TEMPLATES_DIR
  ?? path.join(__dirname, '..', '..', 'templates');
export const TEMPLATES_DIR = process.env.TEMPLATES_DIR ?? path.join(DATA_DIR, 'templates');

export const TMP_DIR = process.env.TMP_DIR ?? os.tmpdir();

export const JOB_STORE_DIR = process.env.JOB_STORE_DIR ?? path.join(DATA_DIR, 'jobs');
export const JOB_CACHE_SIZE = Number(process.env.JOB_CACHE_SIZE ?? 500);
// How far back startup recovery scans for orphaned/pending jobs — job records
// are never deleted (see docs/decisions.md Р3), so an unbounded scan grows
// forever. A job idle longer than this is not worth recovering.
export const JOB_RECOVERY_WINDOW_DAYS = Number(process.env.JOB_RECOVERY_WINDOW_DAYS ?? 7);

// ─── Chromium / FFmpeg ───────────────────────────────────────────────────────

export const CHROME_PATH    = process.env.CHROME_PATH ?? null;
export const CHROME_SANDBOX = process.env.CHROME_SANDBOX ?? 'auto'; // auto | on | off
export const FFMPEG_PATH    = process.env.FFMPEG_PATH ?? null;

export const NETWORK_TIMEOUT_MS = Number(process.env.NETWORK_TIMEOUT_MS ?? 15000);
export const FONT_TIMEOUT_MS    = Number(process.env.FONT_TIMEOUT_MS ?? 5000);

// Max time (ms) to wait for <video> elements to reach readyState HAVE_METADATA
// (so their duration is known) before rendering proceeds with videos as-is.
export const VIDEO_TAG_TIMEOUT_MS = Number(process.env.VIDEO_TAG_TIMEOUT_MS ?? 5000);

export const BROWSER_MAX_RENDERS = Number(process.env.BROWSER_MAX_RENDERS ?? 200);

// ─── Render limits ───────────────────────────────────────────────────────────

export const MAX_WIDTH          = Number(process.env.MAX_WIDTH ?? 4096);
export const MAX_HEIGHT         = Number(process.env.MAX_HEIGHT ?? 4096);
export const MAX_VIDEO_DURATION = Number(process.env.MAX_VIDEO_DURATION ?? 60);
export const MAX_FPS            = Number(process.env.MAX_FPS ?? 60);
export const MAX_FRAMES         = Number(process.env.MAX_FRAMES ?? 3600);
export const MAX_SLIDES         = Number(process.env.MAX_SLIDES ?? 100);

export const RENDER_TIMEOUT_MS = Number(process.env.RENDER_TIMEOUT_MS ?? 60000);
export const SYNC_MAX_COST     = Number(process.env.SYNC_MAX_COST ?? 90);

// ─── Queue ───────────────────────────────────────────────────────────────────

export const RENDER_CONCURRENCY = Number(process.env.RENDER_CONCURRENCY ?? 3);
export const VIDEO_CONCURRENCY  = Number(process.env.VIDEO_CONCURRENCY ?? 1);
export const QUEUE_MAX          = Number(process.env.QUEUE_MAX ?? 100);

// ─── Templates ───────────────────────────────────────────────────────────────

export const TEMPLATE_ALLOWED_HOSTS = process.env.TEMPLATE_ALLOWED_HOSTS
  ? process.env.TEMPLATE_ALLOWED_HOSTS.split(',').map(host => host.trim())
  : null;

// ─── Webhooks ────────────────────────────────────────────────────────────────

export const CALLBACK_INLINE_MAX_BYTES = Number(process.env.CALLBACK_INLINE_MAX_BYTES ?? 262144);

export const WEBHOOK_SECRET       = process.env.WEBHOOK_SECRET ?? null;
export const WEBHOOK_MAX_ATTEMPTS = Number(process.env.WEBHOOK_MAX_ATTEMPTS ?? 5);
export const WEBHOOK_TIMEOUT_MS   = Number(process.env.WEBHOOK_TIMEOUT_MS ?? 10000);
export const WEBHOOK_ALLOW_PRIVATE = (process.env.WEBHOOK_ALLOW_PRIVATE ?? 'true') === 'true';
export const WEBHOOK_ALLOWED_HOSTS = process.env.WEBHOOK_ALLOWED_HOSTS
  ? process.env.WEBHOOK_ALLOWED_HOSTS.split(',').map(host => host.trim())
  : null;

// ─── HTTP server ─────────────────────────────────────────────────────────────

// Each also answers to its old EAVEXA_* name (see legacy_names.js)
export const EAKOMADORI_PORT       = Number(read_renamed_env(process.env, 'PORT') ?? 8123);
export const EAKOMADORI_HOST       = read_renamed_env(process.env, 'HOST') ?? process.env.DEFAULT_HOST ?? '127.0.0.1';
export const EAKOMADORI_API_KEY    = read_renamed_env(process.env, 'API_KEY');
export const EAKOMADORI_PUBLIC_URL = read_renamed_env(process.env, 'PUBLIC_URL');

// Old names still in use, ready to print (never holds a value)
export const LEGACY_ENV_NOTICES    = describe_legacy_env(process.env);

export const MAX_BODY_MB       = Number(process.env.MAX_BODY_MB ?? 10);
export const SHUTDOWN_GRACE_MS = Number(process.env.SHUTDOWN_GRACE_MS ?? 30000);
export const IDEMPOTENCY_TTL_MS = Number(process.env.IDEMPOTENCY_TTL_MS ?? 600000);
export const RESULT_TOKEN_SECRET = process.env.RESULT_TOKEN_SECRET ?? null;

// ─── EANyra (draft → carousel flow) ──────────────────────────────────────────

// `eakomadori draft <id>` reads a draft's media plan from EANyra's MCP endpoint
// (`npm run serve -- --mcp` in EANyra) and writes the rendered files back to it.
export const EANYRA_MCP_URL          = process.env.EANYRA_MCP_URL ?? 'http://127.0.0.1:4450/mcp';
export const EANYRA_MCP_TOKEN        = process.env.EANYRA_MCP_TOKEN ?? null;
export const EANYRA_TIMEOUT_MS       = Number(process.env.EANYRA_TIMEOUT_MS ?? 15000);
export const DRAFT_CAROUSEL_TEMPLATE = process.env.DRAFT_CAROUSEL_TEMPLATE ?? 'example-carousel';
// Folder the draft carousel's PDF + previews go to (e.g. EANyra's media folder).
// Unset: OUTPUT_DIR/drafts/draft_<id>/. A relative value is resolved from the cwd.
export const DRAFT_OUTPUT_DIR        = process.env.DRAFT_OUTPUT_DIR ? path.resolve(process.env.DRAFT_OUTPUT_DIR) : null;

// ─── Logging ─────────────────────────────────────────────────────────────────

export const LOG_FORMAT = process.env.LOG_FORMAT ?? 'pretty'; // pretty | json
export const LOG_LEVEL  = process.env.LOG_LEVEL ?? 'info';
