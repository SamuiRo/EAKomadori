import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { read_png_size } from '../support/png_size.js';
import { read_pdf_info } from '../support/pdf_info.js';

const exec_file = promisify(execFile);
const CLI_PATH = fileURLToPath(new URL('../../src/cli/cli.js', import.meta.url));

function run_cli(args, opts = {}) {
  return exec_file(process.execPath, [CLI_PATH, ...args], { encoding: 'utf-8', ...opts });
}

test('render --json prints exactly one JSON result line to stdout, logs go to stderr', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-render-'));

  try {
    const template_path = path.join(work_dir, 'tpl.html');
    await writeFile(template_path, '<html><body style="margin:0;background:#000"><h1>{{TITLE}}</h1></body></html>', 'utf-8');
    const out_path = path.join(work_dir, 'out.png');

    const { stdout, stderr } = await run_cli([
      'render', '--file', template_path, '--format', '300x200@1', '--var', 'TITLE=Hi', '-o', out_path, '--json',
    ]);

    const lines = stdout.split('\n').filter(Boolean);
    assert.equal(lines.length, 1, 'stdout must contain exactly one line');

    const result = JSON.parse(lines[0]);
    assert.equal(result.type, 'image');
    assert.equal(result.width, 300);
    assert.equal(result.height, 200);
    assert.equal(result.local_path, out_path);

    assert.match(stderr, /Rendering/);

    const png = await readFile(out_path);
    assert.deepEqual(read_png_size(png), { width: 300, height: 200 });
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('render -o - streams raw PNG bytes to stdout with no other stdout output', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-render-'));

  try {
    const template_path = path.join(work_dir, 'tpl.html');
    await writeFile(template_path, '<html><body style="margin:0;background:#fff"></body></html>', 'utf-8');

    const { stdout } = await run_cli(
      ['render', '--file', template_path, '--format', '80x60@1', '-o', '-'],
      { encoding: 'buffer', maxBuffer: 1024 * 1024 },
    );

    assert.deepEqual(read_png_size(stdout), { width: 80, height: 60 });
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('render --json on a video prints exactly one JSON result line to stdout (A2 regression)', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-render-'));

  try {
    const template_path = path.join(work_dir, 'tpl.html');
    await writeFile(template_path, '<html><body style="margin:0;background:#000"></body></html>', 'utf-8');
    const out_path = path.join(work_dir, 'out.mp4');

    const { stdout, stderr } = await run_cli([
      'render', '--file', template_path, '--format', '200x200@1',
      '--video-duration', '1', '--fps', '10', '-o', out_path, '--json',
    ]);

    const lines = stdout.split('\n').filter(Boolean);
    assert.equal(lines.length, 1, 'stdout must contain exactly one line — renderer logs must not leak onto it');

    const result = JSON.parse(lines[0]);
    assert.equal(result.type, 'video');
    assert.equal(result.local_path, out_path);

    assert.match(stderr, /Capturing/);
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('render -o - on a video streams a valid MP4 with no other stdout output (A2 regression)', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-render-'));

  try {
    const template_path = path.join(work_dir, 'tpl.html');
    await writeFile(template_path, '<html><body style="margin:0;background:#fff"></body></html>', 'utf-8');

    const { stdout } = await run_cli(
      ['render', '--file', template_path, '--format', '160x120@1', '--video-duration', '1', '--fps', '5', '-o', '-'],
      { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 },
    );

    // MP4 files start with a 4-byte box size followed by the 'ftyp' box type —
    // if renderer logs ever leak onto stdout again, this won't be at offset 4.
    assert.equal(stdout.subarray(4, 8).toString('ascii'), 'ftyp');
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('render --dry-run prints the normalized request and writes nothing', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-render-'));

  try {
    const template_path = path.join(work_dir, 'tpl.html');
    await writeFile(template_path, '<html><body>{{TITLE}}</body></html>', 'utf-8');

    const { stdout } = await run_cli([
      'render', '--file', template_path, '--format', 'story', '--var', 'TITLE=X', '--dry-run', '--json',
    ]);

    const request = JSON.parse(stdout);
    assert.equal(request.source.kind, 'file');
    assert.equal(request.format.key, 'story');
    assert.equal(request.vars.TITLE, 'X');
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('render exits with code 2 and a structured error for an unknown format', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-render-'));

  try {
    const template_path = path.join(work_dir, 'tpl.html');
    await writeFile(template_path, '<html></html>', 'utf-8');

    await assert.rejects(
      run_cli(['render', '--file', template_path, '--format', 'not_a_format', '--json']),
      error => {
        assert.equal(error.code, 2);
        const payload = JSON.parse(error.stderr.trim().split('\n').pop());
        assert.equal(payload.error.code, 'UNKNOWN_FORMAT');
        return true;
      },
    );
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('render exits with code 2 when no source flag is given', async () => {
  await assert.rejects(
    run_cli(['render', '--format', 'story', '--json']),
    error => { assert.equal(error.code, 2); return true; },
  );
});

test('templates list --json returns an array', async () => {
  const { stdout } = await run_cli(['templates', 'list', '--json']);
  assert.ok(Array.isArray(JSON.parse(stdout)));
});

test('formats --json includes the "story" preset', async () => {
  const { stdout } = await run_cli(['formats', '--json']);
  const entries = JSON.parse(stdout);
  assert.ok(entries.some(entry => entry.key === 'story'));
});

test('unknown command exits with code 2', async () => {
  await assert.rejects(run_cli(['not-a-real-command']), error => { assert.equal(error.code, 2); return true; });
});

test('render --slides <folder> writes one PDF page per JSON file, in natural filename order', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-render-pdf-'));

  try {
    const template_path = path.join(work_dir, 'tpl.html');
    await writeFile(template_path, '<html><body style="margin:0;background:#eee"><h1>{{TITLE}}</h1></body></html>', 'utf-8');

    const slides_dir = path.join(work_dir, 'slides');
    await mkdir(slides_dir);

    for (const n of [1, 2, 10]) {
      await writeFile(path.join(slides_dir, `s${n}.json`), JSON.stringify({ TITLE: `Slide ${n}` }), 'utf-8');
    }

    const out_path = path.join(work_dir, 'deck.pdf');

    const dry = await run_cli([
      'render', '--file', template_path, '--format', 'post_portrait', '--slides', slides_dir, '-o', out_path, '--dry-run', '--json',
    ]);
    const normalized = JSON.parse(dry.stdout);
    assert.deepEqual(normalized.pdf.slides.map(slide => slide.TITLE), ['Slide 1', 'Slide 2', 'Slide 10']);

    const { stdout } = await run_cli([
      'render', '--file', template_path, '--format', 'post_portrait', '--slides', slides_dir, '--title', 'Deck', '-o', out_path, '--json',
    ]);

    const result = JSON.parse(stdout.trim());
    assert.equal(result.type, 'pdf');
    assert.equal(result.pages, 3);
    assert.equal(result.title, 'Deck');

    const info = read_pdf_info(await readFile(out_path));
    assert.equal(info.pages, 3);
    assert.deepEqual(info.media_boxes[0], [0, 0, 1080, 1350]);
    assert.equal(result.pdf_mode, 'vector');

    const flat_path = path.join(work_dir, 'deck_flat.pdf');
    const flat = JSON.parse((await run_cli([
      'render', '--file', template_path, '--format', 'post_portrait', '--slides', slides_dir, '--pdf-mode', 'flat', '-o', flat_path, '--json',
    ])).stdout.trim());
    const flat_info = read_pdf_info(await readFile(flat_path));

    assert.equal(flat.pdf_mode, 'flat');
    assert.equal(flat_info.pages, 3);
    assert.equal(flat_info.jpeg_images, 3);
    assert.equal(flat_info.fonts, 0);
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('draft --from-file renders the example draft and returns the media plan to save', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-draft-'));

  try {
    const draft_path = fileURLToPath(new URL('../../templates/example-carousel/examples/draft.json', import.meta.url));
    const out_path = path.join(work_dir, 'draft_1.pdf');

    const { stdout } = await run_cli(['draft', '--from-file', draft_path, '-t', 'example-carousel', '-o', out_path, '--json']);
    const report = JSON.parse(stdout.trim());

    assert.equal(report.draft_id, 1);
    assert.equal(report.written, false);
    assert.equal(report.result.pages, 3);
    assert.equal(report.document_file, out_path);
    assert.deepEqual(report.media.map(item => item.status), ['ready', 'ready', 'ready', 'todo']);
    assert.equal(report.result.pdf_mode, 'flat');

    const info = read_pdf_info(await readFile(out_path));
    assert.equal(info.pages, 3);
    assert.equal(info.jpeg_images, 3);
    assert.equal(info.soft_masks + info.patterns + info.fonts, 0);
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('draft --out-dir writes the PDF and previews into that folder and puts their paths in the media plan', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-draft-outdir-'));

  try {
    const draft_path = fileURLToPath(new URL('../../templates/example-carousel/examples/draft.json', import.meta.url));
    const media_dir = path.join(work_dir, 'media');

    const { stdout } = await run_cli(['draft', '--from-file', draft_path, '-t', 'example-carousel', '--out-dir', media_dir, '--json']);
    const report = JSON.parse(stdout.trim());

    assert.equal(report.document_file, path.join(media_dir, 'draft_1.pdf'));
    assert.deepEqual(
      report.media.filter(item => item.kind === 'slide').map(item => item.file),
      ['01', '02', '03'].map(n => path.join(media_dir, `draft_1-${n}.png`)),
    );
    assert.equal(read_pdf_info(await readFile(report.document_file)).pages, 3);

    const vector = JSON.parse((await run_cli([
      'draft', '--from-file', draft_path, '-t', 'example-carousel', '--out-dir', media_dir, '--pdf-mode', 'vector', '--json',
    ])).stdout.trim());
    assert.equal(vector.result.pdf_mode, 'vector');
    assert.ok(read_pdf_info(await readFile(vector.document_file)).fonts > 0);

    const last = report.result.previews[2];
    assert.deepEqual(read_png_size(await readFile(path.join(media_dir, 'draft_1-03.png'))), { width: last.width, height: last.height });
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('draft uses DRAFT_OUTPUT_DIR when no --out-dir / -o is given; --out-dir overrides it', async () => {
  const work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-cli-draft-env-'));

  try {
    const draft_path = fileURLToPath(new URL('../../templates/example-carousel/examples/draft.json', import.meta.url));
    const env_dir = path.join(work_dir, 'from_env');
    const flag_dir = path.join(work_dir, 'from_flag');
    const env = { ...process.env, DRAFT_OUTPUT_DIR: env_dir };

    const by_env = JSON.parse((await run_cli(['draft', '--from-file', draft_path, '-t', 'example-carousel', '--json'], { env })).stdout.trim());
    assert.equal(by_env.document_file, path.join(env_dir, 'draft_1.pdf'));
    assert.equal(by_env.media[0].file, path.join(env_dir, 'draft_1-01.png'));
    assert.equal(read_pdf_info(await readFile(by_env.document_file)).pages, 3);

    const by_flag = JSON.parse((await run_cli(['draft', '--from-file', draft_path, '-t', 'example-carousel', '--out-dir', flag_dir, '--json'], { env })).stdout.trim());
    assert.equal(by_flag.document_file, path.join(flag_dir, 'draft_1.pdf'));
  } finally {
    await rm(work_dir, { recursive: true, force: true });
  }
});

test('draft refuses --out together with --out-dir', async () => {
  await assert.rejects(
    run_cli(['draft', '--from-file', 'x.json', '--out', 'a.pdf', '--out-dir', 'media', '--json']),
    error => {
      assert.equal(error.code, 2);
      assert.match(error.stdout + error.stderr, /--out-dir/);
      return true;
    },
  );
});
