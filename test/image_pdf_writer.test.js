import { test } from 'node:test';
import assert from 'node:assert/strict';
import ImagePdfWriter from '../src/modules/renderer/image_pdf_writer.js';
import { read_pdf_info } from './support/pdf_info.js';

const writer = new ImagePdfWriter();

/**
 * The smallest buffer the writer accepts as a JPEG: SOI, an APP0 segment it
 * must skip, a baseline SOF0 frame header and EOI. It is never decoded — the
 * writer only reads the frame header and embeds the bytes as they are.
 */
function fake_jpeg(width, height, components = 3) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.alloc(2 + 2 + 6 + components * 3);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(sof.length - 2, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = components;

  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

test('one page per JPEG, each the given size in points, image embedded as-is with nothing else', () => {
  const jpegs = [fake_jpeg(2160, 2700), fake_jpeg(2160, 2700), fake_jpeg(2160, 2700)];
  const pdf = writer.build(jpegs, { width: 1080, height: 1350, title: 'Flat' });
  const info = read_pdf_info(pdf);

  assert.equal(info.pages, 3);
  assert.deepEqual(info.media_boxes, Array(3).fill([0, 0, 1080, 1350]));
  assert.equal(info.images, 3);
  assert.equal(info.jpeg_images, 3);
  assert.deepEqual(info.image_sizes, Array(3).fill('2160x2700'));
  assert.equal(info.soft_masks, 0);
  assert.equal(info.patterns, 0);
  assert.equal(info.shadings, 0);
  assert.equal(info.fonts, 0);
  assert.equal(info.title, 'Flat');
  assert.ok(pdf.includes(jpegs[0]), 'the JPEG bytes are embedded unchanged');
});

test('the cross-reference table points at every object, and the same input gives the same bytes', () => {
  const pdf = writer.build([fake_jpeg(20, 10), fake_jpeg(20, 10)], { width: 10, height: 5 });
  const text = pdf.toString('latin1');

  const xref_at = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  assert.ok(text.startsWith('xref\n', xref_at));

  const entries = [...text.slice(xref_at).matchAll(/^(\d{10}) 00000 n $/gm)].map(match => Number(match[1]));
  assert.equal(entries.length, 3 + 2 * 3);

  for (const [index, offset] of entries.entries()) {
    assert.ok(text.startsWith(`${index + 1} 0 obj\n`, offset), `object ${index + 1} at ${offset}`);
  }

  assert.ok(pdf.equals(writer.build([fake_jpeg(20, 10), fake_jpeg(20, 10)], { width: 10, height: 5 })));
});

test('a non-ASCII title is written as UTF-16 and reads back', () => {
  const info = read_pdf_info(writer.build([fake_jpeg(4, 4)], { width: 4, height: 4, title: 'Карусель (21)' }));
  assert.equal(info.title, 'Карусель (21)');
});

test('read_jpeg_info reads the frame header and the colour space', () => {
  assert.deepEqual(writer.read_jpeg_info(fake_jpeg(640, 480)), { width: 640, height: 480, components: 3, color_space: '/DeviceRGB' });
  assert.equal(writer.read_jpeg_info(fake_jpeg(8, 8, 1)).color_space, '/DeviceGray');
});

test('rejects a non-JPEG page, an empty page list and a missing page size', () => {
  assert.throws(() => writer.build([Buffer.from('\x89PNG\r\n', 'latin1')], { width: 1, height: 1 }), /not a JPEG/);
  assert.throws(() => writer.build([], { width: 1, height: 1 }), /at least one/);
  assert.throws(() => writer.build([fake_jpeg(4, 4)], {}), /page width and height/);
});
