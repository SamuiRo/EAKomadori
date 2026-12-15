import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import EanyraClient from '../../src/modules/drafts/eanyra_client.js';
import { start_fake_eanyra } from '../support/fake_eanyra.js';

describe('eanyra_client', () => {
  let eanyra;

  before(async () => {
    eanyra = await start_fake_eanyra({
      drafts: { 5: { id: 5, status: 'draft', media: [{ position: 1, kind: 'slide', description: 'A', status: 'todo', file: null }] } },
      document_file: true,
    });
  });

  after(async () => {
    await eanyra.close();
  });

  test('opens a session and reads a draft from an SSE tools/call response', async () => {
    const client = new EanyraClient({ url: eanyra.url, token: eanyra.token });
    await client.connect();

    try {
      assert.ok(client.session_id);
      const draft = await client.get_draft(5);
      assert.equal(draft.id, 5);
      assert.equal(draft.media[0].description, 'A');
      assert.equal(await client.tool_accepts('draft_update', 'document_file'), true);
      assert.equal(await client.tool_accepts('draft_update', 'nope'), false);
    } finally {
      await client.close();
    }

    assert.equal(eanyra.calls[0].method, 'initialize');
    assert.equal(eanyra.calls[1].method, 'notifications/initialized');
  });

  test('a tool error becomes EANYRA_FAILED with the tool message', async () => {
    const client = new EanyraClient({ url: eanyra.url, token: eanyra.token });
    await client.connect();

    try {
      await assert.rejects(client.get_draft(999), error => {
        assert.equal(error.code, 'EANYRA_FAILED');
        assert.match(error.message, /Draft 999 not found/);
        return true;
      });
    } finally {
      await client.close();
    }
  });

  test('a wrong token, a missing token, and an unreachable server all fail as EANYRA_FAILED', async () => {
    const attempts = [
      new EanyraClient({ url: eanyra.url, token: 'wrong' }),
      new EanyraClient({ url: eanyra.url, token: null }),
      new EanyraClient({ url: 'http://127.0.0.1:9/mcp', token: 'x', timeout_ms: 2000 }),
    ];

    for (const client of attempts) {
      await assert.rejects(client.connect(), error => {
        assert.equal(error.code, 'EANYRA_FAILED');
        return true;
      });
    }
  });
});
