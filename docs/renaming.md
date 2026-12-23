# EAVexa is now EAKomadori

Since 2.6.0 the project is called **EAKomadori** (`eakomadori` in the package, the command
and file names). Komadori (コマ撮り) is Japanese for frame-by-frame shooting.

Nothing has to change at once: every old name below still works as a **deprecated alias**.
When both names are given, the new one wins. Rename at your own pace; removing the aliases
would be a breaking change and is not planned for the 2.x line.

## Names

| What | New name | Old name, still works |
| --- | --- | --- |
| Command | `eakomadori` | `eavexa` (a one-line hint on stderr, only in an interactive terminal) |
| Port | `EAKOMADORI_PORT` | `EAVEXA_PORT` |
| Bind address | `EAKOMADORI_HOST` | `EAVEXA_HOST` |
| API key | `EAKOMADORI_API_KEY` | `EAVEXA_API_KEY` |
| Public base URL | `EAKOMADORI_PUBLIC_URL` | `EAVEXA_PUBLIC_URL` |
| Webhook headers | `X-EAKomadori-Event`, `-Job-Id`, `-Delivery`, `-Timestamp`, `-Signature` | the same five as `X-EAVexa-*`: both sets are sent, with equal values |
| Version field, `GET /v1/version` | `eakomadori` | `eavexa` (same value) |
| Template: per-frame hook | `window.eakomadori_render_frame` | `window.eavexa_render_frame` |
| Template: video opt-out | `data-eakomadori-skip` | `data-eavexa-skip` |
| Template: CSS variables | `--eakomadori-time`, `-time-ms`, `-progress`, `-frame` | the same four as `--eavexa-*`: both sets are written |
| Docker Compose service | `eakomadori` | `eavexa` stays reachable as a network alias (`http://eavexa:8123`) |

A blank variable counts as unset, so `EAKOMADORI_API_KEY=` never switches off a key set as
`EAVEXA_API_KEY`. `eakomadori serve` and `eakomadori doctor` name the old variables that
are still set (never their values).

## What did not change

- **HTTP API:** every route (`/v1/render`, `/v1/drafts/carousel`, `/v1/jobs/*`, …), the
  default address `http://127.0.0.1:8123`, `X-API-Key`, `X-Render-*` headers, request and
  response bodies, error codes.
- **Webhook signing:** HMAC-SHA256 of `"<timestamp>.<raw body>"` with `WEBHOOK_SECRET`.
  That variable never carried the project name.
- All other variables (`OUTPUT_DIR`, `DRAFT_OUTPUT_DIR`, `EANYRA_MCP_*`, …), job records,
  output folders, `data/` and `node src/cli/cli.js`.

## Upgrading

- **EANyra, or any other API caller:** nothing to do. Its own settings (`EAVEXA_URL`,
  `EAVEXA_API_KEY`, …) belong to the caller; the key value must match the server's key,
  whichever name that is set under.
- **`npm link` / global install:** run it again to get the `eakomadori` command.
- **systemd, NSSM, pm2, Task Scheduler:** an existing service entry keeps its name and keeps
  working as long as the project folder stays where it is.
- **Docker image:** variables passed under either name work.
- **Docker Compose:** the service key changed, so remove the old container as you upgrade:
  `docker compose up -d --build --remove-orphans`. The volumes deliberately keep their
  names (`eavexa_output`, `eavexa_jobs`): renaming them would start with empty ones. Compose
  also prefixes volumes with the project name, by default the folder's: if you rename the
  checkout folder, set `COMPOSE_PROJECT_NAME` to the old folder name to keep them. An
  override file or `docker compose exec` command that names the `eavexa` service must use
  `eakomadori`.
- **JavaScript imports:** the package name itself has no alias; import from `eakomadori`.
