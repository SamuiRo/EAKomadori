import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import RenderService from '../../src/core/render_service.js';
import TemplateRegistry from '../../src/core/template_registry.js';
import BrowserPool from '../../src/core/browser_pool.js';
import RenderQueue from '../../src/core/render_queue.js';
import StorageAdapter from '../../src/core/storage_adapter.js';
import { normalize_request } from '../../src/core/render_request.js';
import { RenderError } from '../../src/core/errors.js';
import { read_pdf_info } from '../support/pdf_info.js';
import { read_png_size } from '../support/png_size.js';

// The repo's own builtin templates — `example-carousel` is the PDF fixture.
const BUILTIN_DIR = fileURLToPath(new URL('../../templates/', import.meta.url));
const EXAMPLE_SLIDES = fileURLToPath(new URL('../../templates/example-carousel/examples/slides.json', import.meta.url));

describe('render_service_pdf', () => {
  let output_dir;
  let registry;
  let service;
  let slides;

  before(async () => {
    output_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-render-pdf-out-'));
    registry   = new TemplateRegistry({ builtin_dir: BUILTIN_DIR, user_dir: null });
    service    = new RenderService({
      registry,
      pool:    new BrowserPool(),
      queue:   new RenderQueue(),
      storage: new StorageAdapter({ output_dir }),
    });
    slides = JSON.parse(await readFile(EXAMPLE_SLIDES, 'utf-8'));
  });

  after(async () => {
    await service.close();
    await rm(output_dir, { recursive: true, force: true });
  });

  test('renders example-carousel slides into one 3-page 1080x1350 PDF', async () => {
    const result = await service.render({
      source: { name: 'example-carousel' },
      slides,
      output: { filename: 'carousel.pdf', dir: 'pdf_a' },
    });

    assert.equal(result.type, 'pdf');
    assert.equal(result.mime, 'application/pdf');
    assert.equal(result.pages, 3);
    assert.equal(result.width, 1080);
    assert.equal(result.height, 1350);
    assert.equal(result.title, 'carousel');
    assert.equal(result.pdf_mode, 'vector', 'vector stays the default for plain renders');
    assert.deepEqual(result.previews, []);

    const info = read_pdf_info(await readFile(result.local_path));
    assert.equal(info.pages, 3);
    assert.deepEqual(info.media_boxes, Array(3).fill([0, 0, 1080, 1350]));
    assert.ok(info.fonts > 0, 'text must stay vector');
    assert.equal(info.title, 'carousel');
  });

  test('pdf.previews also stores one PNG per page, named in page order', async () => {
    const result = await service.render({
      source: { name: 'example-carousel' },
      slides,
      pdf: { previews: true, title: 'Launch carousel' },
      output: { filename: 'launch.pdf', dir: 'pdf_b' },
    });

    assert.equal(result.title, 'Launch carousel');
    assert.deepEqual(result.previews.map(p => p.filename), ['launch-01.png', 'launch-02.png', 'launch-03.png']);

    for (const preview of result.previews) {
      assert.equal(path.dirname(preview.local_path), path.dirname(result.local_path));
      assert.deepEqual(read_png_size(await readFile(preview.local_path)), { width: 2160, height: 2700 });
    }
  });

  test('pdf.mode "flat" makes every page one picture, with previews from the same render', async () => {
    const result = await service.render({
      source: { name: 'example-carousel' },
      slides,
      pdf: { mode: 'flat', previews: true },
      output: { filename: 'flat.pdf', dir: 'pdf_flat' },
    });

    assert.equal(result.pdf_mode, 'flat');
    assert.equal(result.pages, 3);
    assert.equal(result.width, 1080);
    assert.equal(result.height, 1350);
    assert.deepEqual(result.previews.map(p => p.filename), ['flat-01.png', 'flat-02.png', 'flat-03.png']);

    const info = read_pdf_info(await readFile(result.local_path));
    assert.equal(info.pages, 3);
    assert.deepEqual(info.media_boxes, Array(3).fill([0, 0, 1080, 1350]));
    assert.equal(info.jpeg_images, 3);
    assert.deepEqual(info.image_sizes, Array(3).fill('2160x2700'));
    assert.equal(info.soft_masks + info.patterns + info.shadings + info.fonts, 0);
    assert.equal(info.title, 'flat');
  });

  test('rejects an unknown pdf.mode', async () => {
    await assert.rejects(
      service.render({ source: { name: 'example-carousel' }, slides, pdf: { mode: 'raster' }, output: { filename: 'x.pdf' } }),
      error => error instanceof RenderError && error.code === 'INVALID_REQUEST' && /pdf\.mode/.test(error.message),
    );
  });

  test('a .pdf output filename without slides renders a one-page PDF from vars', async () => {
    const result = await service.render({
      source: { name: 'example-carousel' },
      vars: slides[0],
      output: { filename: 'single.pdf', dir: 'pdf_c' },
    });

    assert.equal(result.pages, 1);
    assert.equal(read_pdf_info(await readFile(result.local_path)).pages, 1);
  });

  test('shared vars apply to every slide; slide entries override them', async () => {
    const request = await normalize_request({
      source: { name: 'example-carousel' },
      vars:   { TOTAL: '02', FOOTER: 'shared' },
      slides: [{ PAGE: '01', TITLE: 'A' }, { PAGE: '02', TITLE: 'B', FOOTER: 'own' }],
    }, { registry });

    assert.equal(request.pdf.slides.length, 2);
    assert.equal(request.pdf.slides[0].TOTAL, '02');
    assert.equal(request.pdf.slides[0].FOOTER, 'shared');
    assert.equal(request.pdf.slides[1].FOOTER, 'own');
    assert.equal(request.output.filename.endsWith('.pdf'), true);
    assert.equal(request.cost.frames, 2);
    assert.equal(request.video, null);
  });

  test('validates each slide on its own and names the failing slide', async () => {
    await assert.rejects(
      normalize_request({
        source: { name: 'example-carousel' },
        slides: [{ PAGE: '01', TOTAL: '02', TITLE: 'ok' }, { PAGE: '02', TOTAL: '02' }],
      }, { registry }),
      error => {
        assert.ok(error instanceof RenderError);
        assert.equal(error.code, 'MISSING_REQUIRED_VAR');
        assert.match(error.message, /^slides\[1\]/);
        assert.equal(error.details.slide, 1);
        return true;
      },
    );
  });

  test('rejects slides with a non-PDF output, an empty slide list, or a video config', async () => {
    const base = { source: { name: 'example-carousel' } };

    for (const raw of [
      { ...base, slides, output: { filename: 'x.png' } },
      { ...base, slides: [] },
      { ...base, slides: 'nope' },
      { ...base, slides, video: { duration: 2 } },
      { ...base, slides: [slides[0], ['not', 'an', 'object']] },
    ]) {
      await assert.rejects(normalize_request(raw, { registry }), error => {
        assert.equal(error.code, 'INVALID_REQUEST');
        return true;
      });
    }
  });

  test('rejects more slides than MAX_SLIDES', async () => {
    await assert.rejects(
      normalize_request({ source: { name: 'example-carousel' }, slides: Array(101).fill(slides[1]) }, { registry }),
      error => {
        assert.equal(error.code, 'LIMIT_EXCEEDED');
        return true;
      },
    );
  });
});
