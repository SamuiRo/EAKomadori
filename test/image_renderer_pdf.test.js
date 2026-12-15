import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'url';
import path from 'path';
import ImageRenderer from '../src/modules/renderer/image_renderer.js';
import { make_test_image } from './support/test_image.js';
import { read_pdf_info } from './support/pdf_info.js';

const FORMAT = { width: 1080, height: 1350, device_scale_factor: 2 };

function slide_html(label, extra = '') {
  return `<!doctype html><html><head><style>
    html, body { margin: 0; width: 1080px; height: 1350px; overflow: hidden; }
    body { background: #cbbfa4; font-family: Georgia, serif; }
    .slide { position: absolute; inset: 0; padding: 96px; }
  </style></head><body><div class="slide" id="slide"><h1>${label}</h1>${extra}</div></body></html>`;
}

describe('image_renderer_pdf', () => {
  let renderer;
  let fixture;
  let base_url;

  before(async () => {
    renderer = new ImageRenderer({ settle_ms: 0 });
    await renderer.connect();
    fixture  = await make_test_image({ size: '64x64' });
    base_url = pathToFileURL(fixture.dir + path.sep).href;
  });

  after(async () => {
    await renderer.close();
    await fixture.cleanup();
  });

  test('renders one page per document, each exactly the format size in points, with no extra page', async () => {
    const pdf  = await renderer.render_pdf([slide_html('One'), slide_html('Two'), slide_html('Three')], FORMAT);
    const info = read_pdf_info(pdf);

    assert.equal(info.pages, 3);
    assert.deepEqual(info.media_boxes, [[0, 0, 1080, 1350], [0, 0, 1080, 1350], [0, 0, 1080, 1350]]);
  });

  test('keeps text as vector glyphs (embedded fonts, no raster images)', async () => {
    const info = read_pdf_info(await renderer.render_pdf([slide_html('Vector text')], FORMAT));

    assert.equal(info.pages, 1);
    assert.ok(info.fonts > 0, 'text must be emitted with embedded fonts');
    assert.equal(info.images, 0, 'a text-only slide must not be rasterized');
  });

  test('writes the title into the PDF metadata', async () => {
    const info = read_pdf_info(await renderer.render_pdf([slide_html('A')], FORMAT, { title: 'My carousel' }));
    assert.equal(info.title, 'My carousel');
  });

  test('a relative local <img> resolved via base_url is embedded in the PDF (file:// origin reaches the page iframes)', async () => {
    const with_image = slide_html('Img', '<img src="./test.png" alt="" style="width:200px;height:200px">');
    const missing    = slide_html('Img', '<img src="./does-not-exist.png" alt="" style="width:200px;height:200px">');

    const loaded = read_pdf_info(await renderer.render_pdf([with_image, with_image], FORMAT, { base_url }));
    const broken = read_pdf_info(await renderer.render_pdf([missing, missing], FORMAT, { base_url }));

    // The 64x64 fixture itself must be embedded; a missing file only yields
    // Chromium's small broken-image icon.
    assert.ok(loaded.image_sizes.includes('64x64'), 'the local image must be embedded in the PDF');
    assert.ok(!broken.image_sizes.includes('64x64'));
  });

  test('rejects an empty page list', async () => {
    await assert.rejects(renderer.render_pdf([], FORMAT), /at least one page/);
  });
});
