# Drafts → carousel (EANyra)

EAKomadori can render the carousel of a content draft kept in
[EAQuire](https://github.com/SamuiRo/EAQuire) (formerly EANyra) and attach the result to that draft, so the
visual lives on the draft card instead of in a separate folder.

A draft's **media plan** (`draft_get().media`) is an ordered list of
`{ position, kind, description, status, file }`. Every item with `kind: "slide"` is one
carousel page; its `description` is the text on the slide. EAKomadori renders all slides of a
draft into **one PDF** (1080×1350 pt with `post_portrait`, see
[api.md](api.md#post-v1render)) plus **one PNG preview per page**. The PDF is **flat** —
each page one picture of its slide — because these PDFs go to LinkedIn, which drops the
masked/gradient backgrounds of a vector PDF; pass `--pdf-mode vector` / `"pdf_mode":
"vector"` for selectable text (see [templates.md](templates.md#pdf-mode-vector-or-flat)).
Each slide is then marked `status: "ready"` with its preview as `file`. Other media items (images, screenshots,
videos) are left as they are.

There are two ways in — pick by who drives the flow:

| Who calls | How | Writes to EANyra |
| --- | --- | --- |
| You / an agent at the terminal | `eakomadori draft <id>` (MCP client) | Yes, via `draft_update` |
| EANyra itself (a UI button, an MCP tool) | `POST /v1/drafts/carousel` on `eakomadori serve` | No — EANyra saves the returned `media` |
| Offline / scripted | `eakomadori draft --from-file draft.json` | No — the result holds the `media` to save |

## Slide text → template variables

The same rules apply to every way in. For slide *n* of *N*:

1. **JSON** — a description that is a JSON object is used as the template vars as-is:
   `{"TITLE": "My three came the same way.", "CODE": "plugins/…"}`. Use this when a
   template has more fields than a title and body (EANyra allows 2000 characters).
2. **Plain text** — otherwise the first non-empty line is `TITLE` and the rest is `BODY` as
   simple HTML: lines starting with `-`, `*`, `•`, `→` or `1.` become one `<ul>` list,
   other runs of lines become `<p>` paragraphs (blank line = new paragraph). All text is
   HTML-escaped.
3. **Automatic** — `PAGE` and `TOTAL` (zero-padded: `01`, `07`) and `VARIANT` (`cover` for
   the first slide, `end` for the last, `text` otherwise) are filled in unless the slide sets
   them. Templates that do not use them ignore them.

Each slide is then validated against the template like any render — a missing required
var or a too-long `TITLE` fails with the slide named (`slides[2]: …`).

## `eakomadori draft <id>`

```bash
eakomadori draft 21 -t starlith_carousel
```

1. Reads the draft over EANyra's MCP endpoint (`draft_get`).
2. Renders the slides into `OUTPUT_DIR/drafts/draft_21/draft_21.pdf` and
   `draft_21-01.png`, `draft_21-02.png`, … next to it — or into the
   [output folder](#output-folder) (`--out-dir`, `DRAFT_OUTPUT_DIR`), or to one exact
   path with `-o path.pdf` (previews next to it).
3. Reads the draft again. If its slides changed meanwhile, it stops without writing
   anything (`EANYRA_FAILED`, "run it again"). Edits to non-slide items are kept.
4. Writes the media plan back with `draft_update`: slides `ready`, `file` = their preview.
   If EANyra's `draft_update` accepts a `document_file` field, the PDF path goes there too
   (checked at run time through `tools/list`); without it only the previews are attached.

Published drafts are rendered but never written (EANyra keeps them read-only).
`--no-write` renders without writing. `--json` prints the whole report: `result` (the PDF
RenderResult with `previews`), `media`, `document_file`, `written`, `skipped_reason`.

**Connection** — start EANyra with its MCP endpoint (`npm run serve -- --mcp` in EANyra), create an MCP
token in EANyra's settings, and set:

| Variable | Default | Meaning |
| --- | --- | --- |
| `EANYRA_MCP_URL` | `http://127.0.0.1:4450/mcp` | EANyra's Streamable HTTP MCP endpoint |
| `EANYRA_MCP_TOKEN` | — | Bearer token. **Secret** — a real environment variable, never `.env` in git |
| `EANYRA_TIMEOUT_MS` | `15000` | Per-request timeout towards EANyra |
| `DRAFT_CAROUSEL_TEMPLATE` | `example-carousel` | Template when `-t` is not given |
| `DRAFT_OUTPUT_DIR` | — | [Output folder](#output-folder) for the PDF and previews |

EAKomadori talks MCP with plain `fetch` (initialize → `tools/call`), so no MCP SDK dependency.

## `POST /v1/drafts/carousel`

For EANyra (or n8n) to call with a draft it already holds:

```jsonc
// request
{
  "draft":    { "id": 21, "media": [ /* as draft_get returns it */ ] },
  "template": "starlith_carousel",   // default DRAFT_CAROUSEL_TEMPLATE
  "format":   "post_portrait",       // default: the template's default_format
  "title":    "What SKILL.md is for", // PDF title, default draft_<id>
  "pdf_mode": "flat",                 // default; "vector" for selectable text
  "out_dir":  "/srv/eanyra/media"     // optional absolute folder, see below
}
// 200
{
  "ok": true,
  "draft_id": 21,
  "document_file": "http://127.0.0.1:8123/v1/jobs/r_…/result",  // the PDF
  "media":  [ /* the plan to save with draft_update: slides ready + file */ ],
  "result": { /* PDF RenderResult, with pages and previews */ }
}
```

`document_file` is a fetchable link to the PDF (a job record is stored for it, as for any
sync render); the slide `file`s are the preview paths (`OUTPUT_DIR_ALIAS`-translated).
With an output folder (`out_dir`, or `DRAFT_OUTPUT_DIR` on the server) `document_file` is
the PDF's path in that folder instead. EAKomadori does not write to EANyra from this route —
the caller saves `media`.

## Output folder

By default the files go to `OUTPUT_DIR/drafts/draft_<id>/`. To put them where the draft's
owner can serve them — typically EANyra's media folder, so the draft card can show the
previews and the PDF — give EAKomadori a folder. The PDF and previews then go **straight into
that folder** (`draft_<id>.pdf`, `draft_<id>-01.png`, …; the names already carry the draft
id) and the media plan gets their **full paths** there, as does `document_file`.

| Way | Where | Wins over |
| --- | --- | --- |
| `--out-dir <dir>` | `eakomadori draft` (relative → from the current folder) | `DRAFT_OUTPUT_DIR` |
| `"out_dir": "<abs dir>"` | `POST /v1/drafts/carousel` body (must be absolute) | `DRAFT_OUTPUT_DIR` |
| `DRAFT_OUTPUT_DIR` | environment of `eakomadori draft` / `eakomadori serve` (relative → from the cwd) | the default |

`-o path.pdf` (one exact file) cannot be combined with `--out-dir` and also ignores
`DRAFT_OUTPUT_DIR`. The folder is created if missing. As with every render, each file gets
a `<file>.meta.json` sidecar next to it. If the folder is inside `OUTPUT_DIR` and
`OUTPUT_DIR_ALIAS` is set, the paths are alias-translated like any other result path.

EAKomadori knows nothing about EANyra's folder layout — it only writes where it is told.
Which folders EANyra serves on the card is EANyra's own setting. Note that `out_dir` in
the HTTP body lets any caller with the API key choose where on the server files are
written (the same reach `output.dir` on `/v1/render` already has) — keep `eakomadori serve`
behind `EAKOMADORI_API_KEY` when it is reachable by anything but EANyra.

## What the EANyra side needs

Works today with EANyra ≥ 5.6.0 (media plan) served with its MCP endpoint
(`npm run serve -- --mcp` in EANyra): slides get their previews. For the card to *show*
them, point the [output folder](#output-folder) at a folder EANyra serves files from. For the PDF itself to show
on the draft card, EANyra needs a draft-level `document_file` (path or URL): accepted by
`draft_update` (and `draft_create`), returned by `draft_get`, shown as a link on the card.
EAKomadori sends it automatically as soon as `draft_update` declares that field.
