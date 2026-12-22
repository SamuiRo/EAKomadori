const PDF_SIGNATURE = '%PDF-';

/**
 * Read the page count, page sizes, and a few content markers straight out of
 * a Chromium-generated PDF buffer. Chromium (Skia) writes page and font
 * dictionaries as plain objects, so simple pattern matching is enough to
 * verify real output without a PDF-parsing dependency.
 *
 * @param {Buffer} buffer
 * @returns {{ pages: number, media_boxes: number[][], fonts: number, images: number, image_sizes: string[],
 *            jpeg_images: number, soft_masks: number, patterns: number, shadings: number, title: string|null }}
 */
export function read_pdf_info(buffer) {
  const text = buffer.toString('latin1');

  if (!text.startsWith(PDF_SIGNATURE)) {
    throw new Error('Not a PDF buffer (bad signature)');
  }

  const media_boxes = [...text.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)]
    .map(match => match[1].trim().split(/\s+/).map(Number));

  return {
    pages:  (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length,
    media_boxes,
    fonts:  (text.match(/\/Type\s*\/Font\b/g) ?? []).length,
    images: (text.match(/\/Subtype\s*\/Image\b/g) ?? []).length,
    image_sizes: [...text.matchAll(/\/Width\s+(\d+)\s*\/Height\s+(\d+)/g)].map(match => `${match[1]}x${match[2]}`),
    jpeg_images: (text.match(/\/DCTDecode\b/g) ?? []).length,
    soft_masks:  (text.match(/\/SMask\b/g) ?? []).length,
    patterns:    (text.match(/\/Pattern\b/g) ?? []).length,
    shadings:    (text.match(/\/Shading\b/g) ?? []).length,
    title:  read_title(text),
  };
}

function read_title(text) {
  const literal = text.match(/\/Title\s*\(([^)]*)\)/);
  if (literal) return literal[1];

  // UTF-16BE hex string with a byte-order mark: <FEFF...>
  const hex = text.match(/\/Title\s*<FEFF([0-9A-Fa-f]*)>/);
  return hex ? Buffer.from(hex[1], 'hex').swap16().toString('utf16le') : null;
}
