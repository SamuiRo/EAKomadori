import http from 'http';
import { randomUUID } from 'crypto';

/**
 * A tiny stand-in for EANyra's `/mcp` endpoint (Streamable HTTP, Bearer
 * token, SSE responses — the MCP SDK's default) holding drafts in memory.
 * `on_get` lets a test change a draft between two draft_get calls.
 */
export async function start_fake_eanyra({ token = 'test-token', drafts = {}, document_file = false, on_get = null } = {}) {
  const calls = [];
  let get_count = 0;

  const draft_update_schema = {
    type: 'object',
    properties: { id: {}, media: {}, ...(document_file ? { document_file: {} } : {}) },
  };

  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end('Unauthorized');
      return;
    }

    if (req.method === 'DELETE') {
      res.writeHead(200).end();
      return;
    }

    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const message = JSON.parse(body);
      calls.push(message);

      if (message.id === undefined) {
        res.writeHead(202).end();
        return;
      }

      const reply = result => {
        const headers = { 'Content-Type': 'text/event-stream' };
        if (message.method === 'initialize') headers['mcp-session-id'] = randomUUID();
        res.writeHead(200, headers);
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n\n`);
      };

      const tool_result = (payload, is_error = false) => reply({
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        ...(is_error ? { isError: true } : {}),
      });

      if (message.method === 'initialize') {
        reply({ protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-eanyra', version: '0' } });
        return;
      }

      if (message.method === 'tools/list') {
        reply({ tools: [
          { name: 'draft_get', inputSchema: { type: 'object', properties: { id: {} } } },
          { name: 'draft_update', inputSchema: draft_update_schema },
        ] });
        return;
      }

      const { name, arguments: args } = message.params;
      const draft = drafts[args.id];

      if (!draft) {
        tool_result({ error: `Draft ${args.id} not found.` }, true);
        return;
      }

      if (name === 'draft_get') {
        get_count += 1;
        if (on_get) on_get(draft, get_count);
        tool_result(structuredClone(draft));
        return;
      }

      if (name === 'draft_update') {
        if (draft.status === 'published') {
          tool_result({ error: 'Published drafts cannot change.' }, true);
          return;
        }

        draft.media = args.media.map((item, index) => ({ position: index + 1, file: null, ...item }));
        if (args.document_file) draft.document_file = args.document_file;
        tool_result({ id: draft.id, updated: true });
        return;
      }

      tool_result({ error: `Unknown tool ${name}` }, true);
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  return {
    url:   `http://127.0.0.1:${server.address().port}/mcp`,
    token,
    calls,
    drafts,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
