// ─── HTML template helpers ───────────────────────────────────────────────────

const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escape a value for safe insertion into HTML text or attribute content.
 */
export function escape_html(value) {
  return String(value).replace(/[&<>"']/g, char => ESCAPE_MAP[char]);
}

/**
 * Replace placeholders in HTML with values from vars.
 * `{{KEY}}` is escaped; `{{{KEY}}}` inserts raw HTML — a deliberate opt-in.
 *
 * @param {string} html
 * @param {Object} vars
 * @returns {string}
 */
export function apply_vars(html, vars) {
  let result = html;

  for (const [key, value] of Object.entries(vars)) {
    result = result.replaceAll(`{{{${key}}}}`, String(value));
  }

  for (const [key, value] of Object.entries(vars)) {
    result = result.replaceAll(`{{${key}}}`, escape_html(value));
  }

  return result;
}

/**
 * Inject a <base href> tag so relative asset paths (fonts, images) resolve
 * against base_url. No-op if the template already declares its own <base>.
 */
export function inject_base_url(html, base_url) {
  if (/<base\s/i.test(html)) {
    return html;
  }

  const tag = `<base href="${escape_html(base_url)}">`;

  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n  ${tag}`);
  }

  return `${tag}\n${html}`;
}

/**
 * Inject <link rel="preload"> tags for font stylesheets into <head>.
 */
export function inject_font_preloads(html, font_urls) {
  const tags = font_urls
    .map(url => `<link rel="preload" href="${escape_html(url)}" as="style" onload="this.rel='stylesheet'">`)
    .join('\n  ');

  return html.replace('</head>', `  ${tags}\n</head>`);
}

/**
 * Build the one print document behind a multi-page PDF: every page is a
 * finished slide document, isolated in its own same-origin `<iframe srcdoc>`
 * sized exactly to the page, with a page break between iframes. Isolation
 * keeps each slide's `html`/`body`/`:root` styles, absolute positioning and
 * ids from colliding, so every PDF page lays out exactly like that slide's
 * PNG render — and Chromium still prints the frames as vector content.
 *
 * @param {string[]} pages_html  One complete HTML document per page
 * @param {Object}   opts
 * @param {number}   opts.width   Page width in CSS px
 * @param {number}   opts.height  Page height in CSS px
 * @param {string}   [opts.title] Document title (becomes the PDF Title metadata)
 * @returns {string}
 */
export function build_pdf_document(pages_html, { width, height, title = '' }) {
  const frames = pages_html
    .map((page_html, index) => `<iframe class="eakomadori-page" title="page ${index + 1}" scrolling="no" srcdoc="${escape_html(page_html)}"></iframe>`)
    .join('\n');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escape_html(title)}</title>
<style>
  @page { margin: 0; }
  html, body { margin: 0; padding: 0; background: transparent; }
  .eakomadori-page { display: block; width: ${width}px; height: ${height}px; border: 0; margin: 0; padding: 0; overflow: hidden; }
  .eakomadori-page + .eakomadori-page { break-before: page; }
</style>
</head>
<body>
${frames}
</body>
</html>`;
}
