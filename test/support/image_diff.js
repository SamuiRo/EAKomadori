/**
 * Mean per-channel difference (0–255) between two encoded images of the same
 * size, decoded by Chromium itself so tests need no image library.
 *
 * @param {import('playwright').Browser} browser
 * @param {{ buffer: Buffer, mime: string }} a
 * @param {{ buffer: Buffer, mime: string }} b
 * @returns {Promise<{ mean_diff: number, mean_a: number, mean_b: number, width: number, height: number }>}
 */
export async function compare_images(browser, a, b) {
  const page = await browser.newPage();

  try {
    return await page.evaluate(async ([src_a, src_b]) => {
      async function pixels(src) {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return { data: context.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
      }

      const left = await pixels(src_a);
      const right = await pixels(src_b);

      if (left.width !== right.width || left.height !== right.height) {
        throw new Error(`Size mismatch: ${left.width}x${left.height} vs ${right.width}x${right.height}`);
      }

      let diff = 0;
      let sum_a = 0;
      let sum_b = 0;
      let count = 0;

      for (let i = 0; i < left.data.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          diff += Math.abs(left.data[i + c] - right.data[i + c]);
          sum_a += left.data[i + c];
          sum_b += right.data[i + c];
          count += 1;
        }
      }

      return { mean_diff: diff / count, mean_a: sum_a / count, mean_b: sum_b / count, width: left.width, height: left.height };
    }, [
      `data:${a.mime};base64,${a.buffer.toString('base64')}`,
      `data:${b.mime};base64,${b.buffer.toString('base64')}`,
    ]);
  } finally {
    await page.close();
  }
}
