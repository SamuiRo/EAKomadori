# CLI

`eakomadori` is a thin front-end over `core/render_service.js` — the same core the legacy
`data/jobs.json` runner and the HTTP API (`docs/api.md`) use. Every command that renders
goes through the same normalization, browser pool, and storage logic.

> Status: Крок 4 of `docs/specification.md`. Every command exists, including `serve`
> (the HTTP API). For a genuine non-blocking request/response flow from n8n, prefer
> `eakomadori serve` + `docs/api.md` over the Execute Command approach below — see "Using
> from n8n today" for when each makes sense.

## Install / run locally

```bash
npm install
npx playwright install chromium
node src/cli/cli.js <command> ...     # from the project directory
```

Once published, `npm install -g eakomadori` (or `npx eakomadori`) exposes the `eakomadori` binary
directly (`package.json` declares `bin.eakomadori`).

`package.json` also has shortcuts for the most common commands, so you don't have to
type the full path:

```bash
npm run serve      # eakomadori serve
npm run doctor     # eakomadori doctor
npm run templates  # eakomadori templates
npm run formats    # eakomadori formats
npm run jobs       # eakomadori jobs
npm run render -- -t story_pricing_pro --var TITLE="Hi" -o ./out.png
```

Flags after `--` are passed straight through to the underlying command (npm's own rule,
not an EAKomadori one).

## Commands

```text
eakomadori render     [options]              # render one template (sync, or async with --callback-url)
eakomadori batch      [--jobs <path>]        # render every enabled job in data/jobs.json
eakomadori templates  <list|show> [name]
eakomadori formats
eakomadori doctor
eakomadori jobs       <list|show|cancel|prune|stats>
eakomadori serve      [--port 8123]           # HTTP API — see docs/api.md
```

Every command supports `--help` and, where it makes sense, `--json` for machine-readable
output.

## Output discipline

| Mode | stdout | stderr |
| --- | --- | --- |
| default (human) | pretty colored output | — |
| `--json` | **exactly one** JSON object | banner, logs, progress |
| `render -o -` | raw output bytes | banner, logs |

This is what makes `eakomadori` safe to pipe: `eakomadori render ... --json \| jq .path` or
`eakomadori render ... -o - > out.png` never has log lines mixed into the payload.

## `eakomadori render`

```bash
eakomadori render -t story_pricing_pro --var TITLE="Launch week" --var PRICE='$29' -o ./out.png
eakomadori render --file ./my.html --format story -o ./out.png
cat my.html | eakomadori render --stdin --format story -o - > out.png
echo '{"source":{"name":"story_faq"},"format":"story"}' | eakomadori render --request - --json
eakomadori render -t promo --video-duration 8 --fps 30 -o ./promo.mp4
eakomadori render -t story_faq --file ./story_faq.html --watch --open
eakomadori render -t example-carousel --slides templates/example-carousel/examples/slides.json -o ./carousel.pdf
```

**Source — exactly one of:**

| Flag | Meaning |
| --- | --- |
| `-t, --template <name>` | Template from the registry (`templates/`, `data/templates/`) |
| `--file <path>` | HTML file on disk |
| `--url <url>` | Remote HTML document |
| `--stdin` | Read HTML from stdin |
| `--request <path\|->` | Full JSON request (same shape `normalize_request()` produces/accepts) — bypasses every other source/format/var flag |

**Format & vars:**

| Flag | Meaning |
| --- | --- |
| `-f, --format <key\|WxH[@dpr]>` | A `formats` key (`story`) or raw dimensions (`1080x1920@2`) |
| `--var K=V` | Template variable (repeatable) |
| `--vars-file <path>` | JSON file of variables, merged before `--var` overrides |

**Video (adding `--video-duration` switches the render to video mode):**

`--video-duration <sec>` `--fps <n>` `--crf <n>` `--preset <name>` `--keep-frames`

**Multi-page PDF (carousels) — adding `--slides` switches the render to PDF mode:**

| Flag | Meaning |
| --- | --- |
| `--slides <path>` | One PDF page per slide. Either a JSON file holding an array of vars objects (or `{ "slides": [...] }`), or a folder of `*.json` files, one vars object each, taken in natural filename order (`s2.json` before `s10.json`). `--var`/`--vars-file` values are shared by every slide; a slide's own entries win. |
| `--title <text>` | PDF document title (metadata). Defaults to the output filename without `.pdf`. |
| `--previews` | Also save a PNG of every page next to the PDF: `<name>-01.png`, `<name>-02.png`, … |
| `--pdf-mode <vector\|flat>` | `vector` (default): selectable text. `flat`: every page one picture of its slide — use it for LinkedIn and any slide with masks or blend modes ([templates.md](templates.md#pdf-mode-vector-or-flat)). |

`-o` must end in `.pdf` with `--slides`; a plain `-o name.pdf` without `--slides` renders a
one-page PDF from `--var`. Each page is exactly the format size with 1 CSS px = 1 pt and no
margins — `post_portrait` (the default of `example-carousel`) gives 1080×1350 pages for a
LinkedIn document carousel — and text stays vector (selectable), unless `--pdf-mode flat`. Slides are laid out in
isolation, exactly like their PNG renders, local fonts and images included.

**Output:**

| Flag | Meaning |
| --- | --- |
| `-o, --out <path\|->` | Write to this exact path, or `-` to stream raw bytes to stdout. Omit it to let the render land in the default `OUTPUT_DIR` layout. |

**Network / limits:**

`--offline` (block all external requests) · `--strict-assets` (fail on any asset load
error) · `--timeout <ms>`

**Async + webhook:**

| Flag | Meaning |
| --- | --- |
| `--callback-url <url>` | Run as a durable job (`RenderService.submit()`) and POST the result here when done, instead of blocking on the sync path |
| `--callback-header K=V` | Extra header on the callback request (repeatable) |

```bash
eakomadori render -t promo --video-duration 30 -o ./promo.mp4 \
              --callback-url http://localhost:5678/webhook/eakomadori-done
```

The job record is durable (`data/jobs/`) and the webhook is HMAC-signed (`WEBHOOK_SECRET`)
with retries — see "Jobs & webhooks" in `docs/architecture.md` for the full mechanics.
**This still keeps the CLI process running** until the render and first delivery attempt
finish; there's no background daemon yet (Крок 4). What it buys you: the render request
and the callback are decoupled from whatever *triggered* the CLI call, and a failed
delivery is retried durably rather than lost — see "Using from n8n today" below for when
that's actually useful versus just using the plain sync path.

**Output mode:**

`--json` · `--quiet` · `--verbose`

**Development conveniences:**

- `--dry-run` — print the fully normalized request (post-validation, post-defaults) and
  render nothing. Useful for checking what a template/format/vars combination resolves to.
- `--watch` — requires `--file`; re-renders whenever that file changes.
- `--open` — open the rendered file with the OS default handler after the first
  successful render.

**Exit codes** (from `core/errors.js`, same table the future HTTP API uses):
`0` success · `1` render failed · `2` invalid input · `3` timeout · `4` missing dependency
(Chromium/FFmpeg).

## `eakomadori batch`

Runs the exact same workflow as `npm start`: loads `data/jobs.json`, builds a render
request per enabled job, submits them all to `RenderService` (image/video concurrency
lanes applied automatically), and reports results.

```bash
eakomadori batch                       # data/jobs.json
eakomadori batch --jobs ./other.json --json
```

## `eakomadori templates`

```bash
eakomadori templates list [--json]
eakomadori templates show story_pricing_pro
```

`list` shows every template the registry can see (`data/templates/` overrides
`templates/`), including ones with no `template.json` (`inferred: true` — the manifest is
built from `{{KEY}}` placeholders found in the HTML). `show` prints the full manifest,
including the variable schema.

## `eakomadori formats`

Lists the built-in format presets from `src/config/render_config.js`. Custom dimensions
don't need a preset — pass `WxH@dpr` directly to `render --format`.

## `eakomadori doctor`

Checks Node version, Chromium (path + existence), FFmpeg (path + `libx264`/`libvpx-vp9`
codec availability), and that `TMP_DIR`/`OUTPUT_DIR` are writable. Exits `4` if anything
fails — useful as a pre-flight step in CI or before deploying to a new host.

```bash
eakomadori doctor
eakomadori doctor --json
```

## `eakomadori jobs`

Inspect and manage the async job records created by `render --callback-url`.

```bash
eakomadori jobs list [--status done] [--limit 20] [--json]
eakomadori jobs show <id>
eakomadori jobs cancel <id>
eakomadori jobs prune [--older-than 30d] [--status failed] [--keep-last 500] [--dry-run]
eakomadori jobs stats
```

`prune` deletes both the job record **and** its result file — it is the manual retention
mechanism until `RETENTION_MODE` (Крок 6) exists. `--dry-run` reports what would be
deleted without touching anything. `cancel` can only interrupt a render that is still
running in the very same OS process; against a job from a different (or already-exited)
process it just marks the stored record `cancelled`.

## `eakomadori draft`

Render the carousel of an EANyra content draft and attach it to the draft — every `slide`
item of its media plan becomes a PDF page, and each slide is marked `ready` with its PNG
preview as `file`. Full contract (slide text → template vars, what is written back):
[drafts.md](drafts.md).

```bash
eakomadori draft 21 -t starlith_carousel          # read, render, write back over EANyra's MCP
eakomadori draft 21 --no-write --json             # render only
eakomadori draft --from-file ./draft_21.json -o ./carousel.pdf --json   # no EANyra at all
eakomadori draft 21 --out-dir /srv/eanyra/media   # files straight into EANyra's media folder
```

| Flag | Meaning |
| --- | --- |
| `-t, --template <name>` | Template (default `DRAFT_CAROUSEL_TEMPLATE`, `example-carousel`) |
| `-f, --format <key>` | Format (default: the template's `default_format`) |
| `--title <text>` | PDF title (default `draft_<id>`) |
| `--pdf-mode <flat\|vector>` | `flat` (default): one picture per page, what LinkedIn shows correctly. `vector`: selectable text |
| `--out-dir <dir>` | Write the PDF and previews into this folder (default `DRAFT_OUTPUT_DIR`, else `OUTPUT_DIR/drafts/draft_<id>/`) — see [drafts.md](drafts.md#output-folder) |
| `-o, --out <path.pdf>` | Write the PDF to this exact path (previews next to it); not with `--out-dir` |
| `--no-write` | Do not update the draft |
| `--from-file <path>` | Use a saved `draft_get` JSON instead of EANyra; never writes |
| `--json` / `--quiet` / `--verbose` | Output mode |

Needs `EANYRA_MCP_URL` and `EANYRA_MCP_TOKEN` (except with `--from-file`).

## `eakomadori serve`

Starts the HTTP API — `POST /v1/render`, `GET /v1/jobs/*`, etc. Full reference:
`docs/api.md` (+ `docs/openapi.yaml`).

```bash
eakomadori serve --port 8123
```

`SIGTERM`/`SIGINT` trigger a graceful shutdown: stop accepting new connections, wait up to
`SHUTDOWN_GRACE_MS` for in-flight renders, close the browser pool, exit.

## Using from n8n today

**Prefer `eakomadori serve` (`docs/api.md`) for anything n8n-initiated** — it's a real
non-blocking request/response, unlike either CLI option below.

The CLI remains useful for renders triggered by something other than an n8n HTTP node —
**Execute Command** calling `eakomadori render ... --json`, parsing the single JSON line for
`result.path`:

```text
[Schedule] → [Execute Command]
    Command: npx eakomadori render -t story_pricing_pro --var TITLE="{{$json.title}}" \
             --var PRICE="{{$json.price}}" -o /data/outputs/{{$json.id}}.png --json
    (parse stdout as JSON in a Code/Set node)
→ [Read/Write Files from Disk] ← {{ $json.path }}
```

Long video renders block the Execute Command node for the render's full duration — with
`eakomadori serve` running, an **HTTP Request** node hitting `POST /v1/render` with
`callback_url` avoids that entirely (see `docs/api.md` → "Using from n8n").

**A note on `--callback-url` from n8n's Execute Command specifically:** it does *not* make
that node return sooner — it waits for the child process to exit either way, and
`--callback-url` keeps the CLI process alive until delivery, not shorter. Its actual value
is for renders triggered **outside** n8n entirely — a cron job, Windows Task Scheduler, or
any other script — that should notify an n8n workflow when done without n8n having to poll
or hold a connection open:

```text
[Task Scheduler / cron] → eakomadori render -t promo --video-duration 30 -o ./promo.mp4 \
                                          --callback-url {{n8n Webhook node URL}}
                                          (this process runs and exits on its own)

[n8n: Webhook node] → receives render.completed/render.failed → [IF] → ...
```

For a genuine non-blocking request/response flow *from* n8n itself (send a request, get
an immediate acknowledgement, get called back later), use `eakomadori serve` — see
`docs/api.md` → "Using from n8n".
