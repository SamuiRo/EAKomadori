import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'url';
import path from 'path';
import ImageRenderer from '../src/modules/renderer/image_renderer.js';
import { make_test_image } from './support/test_image.js';
import { read_pdf_info } from './support/pdf_info.js';
import { read_png_size } from './support/png_size.js';
import { compare_images } from './support/image_diff.js';

const FORMAT = { width: 1080, height: 1350, device_scale_factor: 2 };

// The kind of background LinkedIn dropped: a picture faded out with
// mask-image, gradients and a blend mode over a dark base.
const LAYERED = `<div style="position:absolute;inset:0;background:linear-gradient(160deg,#1c1a2e,#5b4a7a 60%,#0d0c14)"></div>
  <div style="position:absolute;inset:0;background:repeating-linear-gradient(45deg,#8a6fb8 0 40px,#2a2340 40px 80px);
    -webkit-mask-image:linear-gradient(to bottom,transparent,#000 70%);mask-image:linear-gradient(to bottom,transparent,#000 70%);
    mix-blend-mode:screen;opacity:.8"></div>`;

/** The JPEG of every page of a flat PDF, in page order. */
function flat_pdf_jpegs(pdf) {
  const text = pdf.toString('latin1');
  return [...text.matchAll(/\/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/g)]
    .map(match => pdf.subarray(match.index + match[0].length, match.index + match[0].length + Number(match[1])));
}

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
    await assert.rejects(renderer.render_flat_pdf([], FORMAT), /at least one page/);
  });

  // ─── Flat PDF ──────────────────────────────────────────────────────────────

  test('flat: one JPEG per page at the format DPR, page size in points, no masks / patterns / fonts', async () => {
    const pages = [slide_html('One', LAYERED), slide_html('Two', LAYERED)];
    const vector = read_pdf_info(await renderer.render_pdf(pages, FORMAT));
    const { pdf, previews } = await renderer.render_flat_pdf(pages, FORMAT, { title: 'Flat' });
    const flat = read_pdf_info(pdf);

    // The vector PDF of this slide carries exactly what LinkedIn mishandles…
    assert.ok(vector.soft_masks + vector.patterns + vector.shadings > 0, 'the layered slide must use masks/patterns in vector mode');

    // …the flat one carries nothing but one picture per page.
    assert.equal(flat.pages, 2);
    assert.deepEqual(flat.media_boxes, Array(2).fill([0, 0, 1080, 1350]));
    assert.equal(flat.images, 2);
    assert.equal(flat.jpeg_images, 2);
    assert.deepEqual(flat.image_sizes, Array(2).fill('2160x2700'));
    assert.equal(flat.soft_masks, 0);
    assert.equal(flat.patterns, 0);
    assert.equal(flat.shadings, 0);
    assert.equal(flat.fonts, 0);
    assert.equal(flat.title, 'Flat');
    assert.deepEqual(previews, [], 'no PNGs unless asked');
  });

  test('flat: each page looks like the PNG of its slide (same paint, background kept)', async () => {
    const pages = [slide_html('Layered', LAYERED), slide_html('Plain')];
    const { pdf, previews } = await renderer.render_flat_pdf(pages, FORMAT, { previews: true });
    const jpegs = flat_pdf_jpegs(pdf);

    assert.equal(jpegs.length, 2);
    assert.equal(previews.length, 2);

    for (const [index, preview] of previews.entries()) {
      assert.deepEqual(read_png_size(preview), { width: 2160, height: 2700 });

      const diff = await compare_images(renderer.browser,
        { buffer: jpegs[index], mime: 'image/jpeg' },
        { buffer: preview, mime: 'image/png' });

      assert.ok(diff.mean_diff < 2, `page ${index + 1}: mean difference ${diff.mean_diff.toFixed(2)} is more than JPEG noise`);
      assert.ok(Math.abs(diff.mean_a - diff.mean_b) < 1, `page ${index + 1}: brightness differs`);
    }
  });
});
