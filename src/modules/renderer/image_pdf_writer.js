// JPEG start-of-frame markers (baseline, extended, progressive, lossless…);
// C4 (DHT), C8 (JPG) and CC (DAC) share the range but are not frames.
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const COLOR_SPACES = { 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK' };
const PRODUCER = 'EAKomadori';

// ─── ImagePdfWriter ───────────────────────────────────────────────────────────

/**
 * Writes a "flat" PDF: one JPEG per page, drawn edge to edge, embedded as-is
 * (`/DCTDecode`, no re-encoding). Nothing else is on the page — no soft masks,
 * blend modes, shadings, patterns or fonts — so viewers and converters that
 * mishandle transparency (LinkedIn's document carousel) show exactly the
 * pixels of the slide. Text is part of the picture and cannot be selected.
 *
 * No timestamps or ids are written, so the same images give the same bytes.
 */
export default class ImagePdfWriter {
  /**
   * @param {Buffer[]} jpegs   One JPEG per page, in order
   * @param {Object}   opts
   * @param {number}   opts.width   Page width in PDF points
   * @param {number}   opts.height  Page height in PDF points
   * @param {string}   [opts.title] Document title (any Unicode)
   * @returns {Buffer} PDF bytes
   */
  build(jpegs, { width, height, title = '' } = {}) {
    if (!Array.isArray(jpegs) || jpegs.length === 0) {
      throw new Error('ImagePdfWriter.build() needs at least one JPEG page');
    }

    if (!(width > 0) || !(height > 0)) {
      throw new Error('ImagePdfWriter.build() needs a positive page width and height');
    }

    // Object numbers: 1 catalog, 2 page tree, 3 info, then per page: page, image, content
    const page_ids = jpegs.map((_, index) => 4 + index * 3);
    const objects = [
      `<< /Type /Catalog /Pages 2 0 R >>`,
      `<< /Type /Pages /Kids [${page_ids.map(id => `${id} 0 R`).join(' ')}] /Count ${jpegs.length} >>`,
      `<< /Title ${this._text_string(title)} /Producer ${this._text_string(PRODUCER)} >>`,
    ];

    const w = this._number(width);
    const h = this._number(height);

    for (const [index, jpeg] of jpegs.entries()) {
      const info = this.read_jpeg_info(jpeg, index);
      const page_id = page_ids[index];
      const content = Buffer.from(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`, 'latin1');

      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] `
        + `/Resources << /XObject << /Im0 ${page_id + 1} 0 R >> >> /Contents ${page_id + 2} 0 R >>`,
        {
          dict: `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} `
            + `/ColorSpace ${info.color_space} /BitsPerComponent 8 `
            + `${info.components === 4 ? '/Decode [1 0 1 0 1 0 1 0] ' : ''}`
            + `/Filter /DCTDecode /Length ${jpeg.length} >>`,
          data: jpeg,
        },
        { dict: `<< /Length ${content.length} >>`, data: content },
      );
    }

    return this._serialize(objects);
  }

  /**
   * Pixel size and colour layout of a JPEG, from its start-of-frame marker.
   *
   * @param {Buffer} jpeg
   * @param {number} [index]  Page index, for the error message
   * @returns {{ width: number, height: number, components: number, color_space: string }}
   */
  read_jpeg_info(jpeg, index = 0) {
    if (!Buffer.isBuffer(jpeg) || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
      throw new Error(`Page ${index + 1} is not a JPEG`);
    }

    let offset = 2;

    while (offset + 4 <= jpeg.length) {
      if (jpeg[offset] !== 0xff) {
        throw new Error(`Page ${index + 1}: malformed JPEG (no marker at byte ${offset})`);
      }

      const marker = jpeg[offset + 1];

      // Fill bytes, and markers that carry no length
      if (marker === 0xff) { offset += 1; continue; }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }

      const length = jpeg.readUInt16BE(offset + 2);

      if (SOF_MARKERS.has(marker)) {
        const components = jpeg[offset + 9];
        const color_space = COLOR_SPACES[components];

        if (!color_space) throw new Error(`Page ${index + 1}: unsupported JPEG with ${components} components`);

        return {
          height: jpeg.readUInt16BE(offset + 5),
          width:  jpeg.readUInt16BE(offset + 7),
          components,
          color_space,
        };
      }

      if (marker === 0xda) break; // start of scan — no frame header before it
      offset += 2 + length;
    }

    throw new Error(`Page ${index + 1}: JPEG has no frame header`);
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  _serialize(objects) {
    const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    const offsets = [];
    let length = chunks[0].length;

    const push = chunk => { chunks.push(chunk); length += chunk.length; };

    for (const [index, object] of objects.entries()) {
      offsets.push(length);

      if (typeof object === 'string') {
        push(Buffer.from(`${index + 1} 0 obj\n${object}\nendobj\n`, 'latin1'));
      } else {
        push(Buffer.from(`${index + 1} 0 obj\n${object.dict}\nstream\n`, 'latin1'));
        push(object.data);
        push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
      }
    }

    const xref_offset = length;
    const xref = [
      'xref',
      `0 ${objects.length + 1}`,
      '0000000000 65535 f ',
      ...offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n `),
      'trailer',
      `<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>`,
      'startxref',
      String(xref_offset),
      '%%EOF',
      '',
    ].join('\n');

    push(Buffer.from(xref, 'latin1'));

    return Buffer.concat(chunks);
  }

  /** A PDF text string: plain literal for printable ASCII, UTF-16BE hex otherwise. */
  _text_string(text) {
    const value = String(text ?? '');

    if (/^[\x20-\x7e]*$/.test(value)) {
      return `(${value.replace(/[\\()]/g, char => `\\${char}`)})`;
    }

    const utf16 = Buffer.from(value, 'utf16le').swap16();
    return `<FEFF${utf16.toString('hex').toUpperCase()}>`;
  }

  _number(value) {
    return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/\.?0+$/, '');
  }
}
