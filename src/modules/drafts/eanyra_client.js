import { createRequire } from 'module';
import { RenderError } from '../../core/errors.js';
import { EANYRA_MCP_URL, EANYRA_MCP_TOKEN, EANYRA_TIMEOUT_MS } from '../../config/app_config.js';
import { log } from '../../shared/logger.js';

const require = createRequire(import.meta.url);
const { version: EAKOMADORI_VERSION } = require('../../../package.json');

const PROTOCOL_VERSION = '2025-06-18';

// ─── EanyraClient ─────────────────────────────────────────────────────────────

/**
 * Minimal MCP client for EANyra's Streamable HTTP endpoint (`/mcp`, Bearer
 * token) — just enough JSON-RPC to call its draft tools, over global fetch,
 * so EAKomadori needs no MCP SDK dependency. Responses may come back as plain
 * JSON or as a short `text/event-stream`; both are handled.
 *
 * Usage:
 *   const client = new EanyraClient();
 *   await client.connect();
 *   const draft = await client.get_draft(12);
 *   await client.close();
 */
export default class EanyraClient {
  constructor({ url = EANYRA_MCP_URL, token = EANYRA_MCP_TOKEN, timeout_ms = EANYRA_TIMEOUT_MS, fetch_impl = fetch } = {}) {
    this.url        = url;
    this.token      = token;
    this.timeout_ms = timeout_ms;
    this.fetch_impl = fetch_impl;

    this.session_id       = null;
    this.protocol_version = PROTOCOL_VERSION;
    this._next_id         = 1;
    this._tools           = null;
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Open an MCP session (initialize + initialized notification).
   */
  async connect() {
    if (!this.token) {
      throw new RenderError('EANYRA_FAILED', 'EANYRA_MCP_TOKEN is not set — create an MCP token in EANyra and set it in the environment');
    }

    const { message, headers } = await this._request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities:    {},
      clientInfo:      { name: 'eakomadori', version: EAKOMADORI_VERSION },
    });

    this.session_id       = headers.get('mcp-session-id');
    this.protocol_version = message.result?.protocolVersion ?? PROTOCOL_VERSION;

    await this._send({ jsonrpc: '2.0', method: 'notifications/initialized' }, { notification: true });
  }

  /**
   * End the MCP session. A failure here is logged, not thrown — the work the
   * session did is already done.
   */
  async close() {
    if (!this.session_id) return;

    try {
      await this.fetch_impl(this.url, {
        method:  'DELETE',
        headers: this._headers(),
        signal:  AbortSignal.timeout(this.timeout_ms),
      });
    } catch (error) {
      log({ level: 'warn', msg: `Could not close the EANyra MCP session: ${error.message}` });
    } finally {
      this.session_id = null;
    }
  }

  // ─── Tools ──────────────────────────────────────────────────────────────────

  /**
   * @returns {Promise<Array<Object>>} The server's tools (cached per session)
   */
  async list_tools() {
    if (!this._tools) {
      const { message } = await this._request('tools/list', {});
      this._tools = message.result?.tools ?? [];
    }

    return this._tools;
  }

  /**
   * Whether `tool` declares `property` in its input schema — lets EAKomadori use
   * newer EANyra fields (e.g. draft_update.document_file) only when present.
   */
  async tool_accepts(tool, property) {
    const found = (await this.list_tools()).find(entry => entry.name === tool);
    return Boolean(found?.inputSchema?.properties?.[property]);
  }

  /**
   * Call a tool and return its parsed JSON result.
   */
  async call_tool(name, args = {}) {
    const { message } = await this._request('tools/call', { name, arguments: args });
    const result = message.result ?? {};
    const text = result.content?.find(part => part.type === 'text')?.text ?? '';
    const payload = this._parse_text(text);

    if (result.isError) {
      const reason = payload?.error ?? (text || 'unknown error');
      throw new RenderError('EANYRA_FAILED', `EANyra ${name} failed: ${reason}`, { tool: name });
    }

    return payload ?? text;
  }

  async get_draft(id) {
    return this.call_tool('draft_get', { id: Number(id) });
  }

  async update_draft(id, changes) {
    return this.call_tool('draft_update', { id: Number(id), ...changes });
  }

  // ─── Transport ──────────────────────────────────────────────────────────────

  async _request(method, params) {
    const id = this._next_id;
    this._next_id += 1;

    const { message, headers } = await this._send({ jsonrpc: '2.0', id, method, params });

    if (message?.error) {
      throw new RenderError('EANYRA_FAILED', `EANyra MCP ${method} failed: ${message.error.message ?? 'unknown error'}`, {
        method, code: message.error.code ?? null,
      });
    }

    return { message, headers };
  }

  async _send(body, { notification = false } = {}) {
    let response;

    try {
      response = await this.fetch_impl(this.url, {
        method:  'POST',
        headers: { ...this._headers(), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body:    JSON.stringify(body),
        signal:  AbortSignal.timeout(this.timeout_ms),
      });
    } catch (error) {
      throw new RenderError('EANYRA_FAILED', `Cannot reach EANyra at ${this.url}: ${error.message} — is EANyra running with its MCP endpoint (npm run serve -- --mcp)?`, {
        url: this.url,
      });
    }

    if (response.status === 401 || response.status === 403) {
      throw new RenderError('EANYRA_FAILED', `EANyra refused the MCP token (HTTP ${response.status}) — check EANYRA_MCP_TOKEN`, {
        status: response.status,
      });
    }

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      throw new RenderError('EANYRA_FAILED', `EANyra MCP returned HTTP ${response.status}: ${detail}`, { status: response.status });
    }

    if (notification) {
      return { message: null, headers: response.headers };
    }

    const content_type = response.headers.get('content-type') ?? '';
    const raw = await response.text();
    const message = content_type.includes('text/event-stream')
      ? this._find_sse_message(raw, body.id)
      : this._parse_text(raw);

    if (!message) {
      throw new RenderError('EANYRA_FAILED', `EANyra MCP sent no response to ${body.method}`, { method: body.method });
    }

    return { message, headers: response.headers };
  }

  _headers() {
    return {
      Authorization: `Bearer ${this.token}`,
      ...(this.session_id ? { 'mcp-session-id': this.session_id, 'mcp-protocol-version': this.protocol_version } : {}),
    };
  }

  /**
   * Pick the JSON-RPC response with the given id out of an SSE body.
   */
  _find_sse_message(raw, id) {
    const events = raw.replace(/\r\n?/g, '\n').split('\n\n');

    for (const event of events) {
      const data = event
        .split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart())
        .join('\n');

      const message = data ? this._parse_text(data) : null;
      if (message && message.id === id) return message;
    }

    return null;
  }

  _parse_text(text) {
    try {
      return JSON.parse(text);
    } catch {
      return null; // not JSON — callers decide whether that is an error
    }
  }
}
