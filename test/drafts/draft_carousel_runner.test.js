import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import { access, mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import RenderService from '../../src/core/render_service.js';
import TemplateRegistry from '../../src/core/template_registry.js';
import BrowserPool from '../../src/core/browser_pool.js';
import RenderQueue from '../../src/core/render_queue.js';
import StorageAdapter from '../../src/core/storage_adapter.js';
import EanyraClient from '../../src/modules/drafts/eanyra_client.js';
import DraftCarouselRunner from '../../src/modules/drafts/draft_carousel_runner.js';
import { start_fake_eanyra } from '../support/fake_eanyra.js';
import { read_pdf_info } from '../support/pdf_info.js';

const BUILTIN_DIR = fileURLToPath(new URL('../../templates/', import.meta.url));
const EXAMPLE_DRAFT = fileURLToPath(new URL('../../templates/example-carousel/examples/draft.json', import.meta.url));

describe('draft_carousel_runner', () => {
  let output_dir;
  let service;
  let example;

  before(async () => {
    output_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-drafts-out-'));
    service = new RenderService({
      registry: new TemplateRegistry({ builtin_dir: BUILTIN_DIR, user_dir: null }),
      pool:     new BrowserPool(),
      queue:    new RenderQueue(),
      storage:  new StorageAdapter({ output_dir }),
    });
    example = JSON.parse(await readFile(EXAMPLE_DRAFT, 'utf-8'));
  });

  after(async () => {
    await service.close();
    await rm(output_dir, { recursive: true, force: true });
  });

  async function with_eanyra(opts, fn) {
    const eanyra = await start_fake_eanyra(opts);
    const client = new EanyraClient({ url: eanyra.url, token: eanyra.token });
    await client.connect();

    try {
      // out_dir: null — a DRAFT_OUTPUT_DIR in the local .env must not move these files
      return await fn(eanyra, new DraftCarouselRunner({ service, client, out_dir: null }));
    } finally {
      await client.close();
      await eanyra.close();
    }
  }

  test('renders the draft slides to a PDF and writes ready slides with previews back to EANyra', async () => {
    await with_eanyra({ drafts: { 1: structuredClone(example) } }, async (eanyra, runner) => {
      const report = await runner.run(1, { template: 'example-carousel' });

      assert.equal(report.written, true);
      assert.equal(report.document_written, false, 'this fake EANyra has no document_file field');
      assert.equal(report.result.pages, 3);
      assert.equal(read_pdf_info(await readFile(report.result.local_path)).pages, 3);

      const stored = eanyra.drafts[1].media;
      assert.deepEqual(stored.map(item => [item.kind, item.status]), [
        ['slide', 'ready'], ['slide', 'ready'], ['slide', 'ready'], ['image', 'todo'],
      ]);
      assert.equal(stored[0].file, report.result.previews[0].path);
      assert.equal(stored[3].file, null);
      assert.equal(eanyra.drafts[1].document_file, undefined);
    });
  });

  test('sends document_file = the PDF when EANyra supports it', async () => {
    await with_eanyra({ drafts: { 1: structuredClone(example) }, document_file: true }, async (eanyra, runner) => {
      const report = await runner.run(1, { template: 'example-carousel' });

      assert.equal(report.document_written, true);
      assert.equal(eanyra.drafts[1].document_file, report.result.path);
    });
  });

  test('with an output folder the PDF and previews land in it and the draft gets their full paths', async () => {
    const media_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-drafts-media-'));

    try {
      await with_eanyra({ drafts: { 1: structuredClone(example) }, document_file: true }, async (eanyra, runner) => {
        const report = await runner.run(1, { template: 'example-carousel', out_dir: media_dir });

        assert.equal(report.result.local_path, path.join(media_dir, 'draft_1.pdf'));
        assert.equal(report.document_file, report.result.path);
        assert.equal(eanyra.drafts[1].document_file, path.join(media_dir, 'draft_1.pdf'));

        const files = eanyra.drafts[1].media.filter(item => item.kind === 'slide').map(item => item.file);
        assert.deepEqual(files, ['01', '02', '03'].map(n => path.join(media_dir, `draft_1-${n}.png`)));
        await Promise.all(files.map(file => access(file)));
      });
    } finally {
      await rm(media_dir, { recursive: true, force: true });
    }
  });

  test('the runner default folder (DRAFT_OUTPUT_DIR) applies unless out_dir or an explicit output is given', async () => {
    const default_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-drafts-default-'));
    const other_dir   = await mkdtemp(path.join(tmpdir(), 'eakomadori-drafts-other-'));

    try {
      const runner = new DraftCarouselRunner({ service, out_dir: default_dir });

      const by_default = await runner.run_draft(structuredClone(example), { template: 'example-carousel' });
      assert.equal(path.dirname(by_default.result.local_path), default_dir);
      assert.equal(by_default.media[0].file, path.join(default_dir, 'draft_1-01.png'));

      const by_option = await runner.run_draft(structuredClone(example), { template: 'example-carousel', out_dir: other_dir });
      assert.equal(path.dirname(by_option.result.local_path), other_dir);

      const explicit = await runner.run_draft(structuredClone(example), {
        template: 'example-carousel', output: { filename: 'exact.pdf', dir: other_dir },
      });
      assert.equal(explicit.result.local_path, path.join(other_dir, 'exact.pdf'));

      const unset = await new DraftCarouselRunner({ service, out_dir: null }).run_draft(structuredClone(example), { template: 'example-carousel' });
      assert.equal(unset.result.local_path, path.join(output_dir, 'drafts', 'draft_1', 'draft_1.pdf'));
    } finally {
      await rm(default_dir, { recursive: true, force: true });
      await rm(other_dir, { recursive: true, force: true });
    }
  });

  test('does not write when the slides changed during the render, keeps non-slide edits otherwise', async () => {
    const edit_slide = (draft, count) => { if (count === 2) draft.media[1].description = 'Edited meanwhile'; };

    await with_eanyra({ drafts: { 1: structuredClone(example) }, on_get: edit_slide }, async (eanyra, runner) => {
      await assert.rejects(runner.run(1, { template: 'example-carousel' }), error => {
        assert.equal(error.code, 'EANYRA_FAILED');
        assert.match(error.message, /changed while rendering/);
        return true;
      });

      assert.ok(!eanyra.calls.some(call => call.params?.name === 'draft_update'));
    });

    const edit_image = (draft, count) => { if (count === 2) draft.media[3].description = 'New screenshot note'; };

    await with_eanyra({ drafts: { 1: structuredClone(example) }, on_get: edit_image }, async (eanyra, runner) => {
      await runner.run(1, { template: 'example-carousel' });
      assert.equal(eanyra.drafts[1].media[3].description, 'New screenshot note');
    });
  });

  test('renders but does not write a published draft, or with write: false', async () => {
    await with_eanyra({ drafts: { 1: { ...structuredClone(example), status: 'published' } } }, async (eanyra, runner) => {
      const report = await runner.run(1, { template: 'example-carousel' });

      assert.equal(report.written, false);
      assert.match(report.skipped_reason, /published/);
    });

    await with_eanyra({ drafts: { 1: structuredClone(example) } }, async (eanyra, runner) => {
      const report = await runner.run(1, { template: 'example-carousel', write: false });

      assert.equal(report.written, false);
      assert.ok(!eanyra.calls.some(call => call.params?.name === 'draft_update'));
    });
  });
});
