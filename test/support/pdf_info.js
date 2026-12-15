const PDF_SIGNATURE = '%PDF-';

/**
 * Read the page count, page sizes, and a few content markers straight out of
 * a Chromium-generated PDF buffer. Chromium (Skia) writes page and font
 * dictionaries as plain objects, so simple pattern matching is enough to
 * verify real output without a PDF-parsing dependency.
 *
 * @param {Buffer} buffer
 * @returns {{ pages: number, media_boxes: number[][], fonts: number, images: number, image_sizes: string[], title: string|null }}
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
    title:  text.match(/\/Title\s*\(([^)]*)\)/)?.[1] ?? null,
  };
}
