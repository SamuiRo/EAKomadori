import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import { mkdtemp, readdir, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import VideoRenderer from '../src/modules/renderer/video_renderer.js';
import ImageRenderer from '../src/modules/renderer/image_renderer.js';
import { read_renamed_env, describe_legacy_env } from '../src/config/legacy_names.js';
import { dominant_channel } from './support/png_pixels.js';
import { make_two_tone_video } from './support/test_video.js';

// Everything named EAVexa before 2.6.0 must keep working — see docs/renaming.md.

const exec_file = promisify(execFile);
const from_root = file => fileURLToPath(new URL(`../${file}`, import.meta.url));

/** The current environment without any variable the tests are about. */
function clean_env(extra = {}) {
  const kept = Object.entries(process.env).filter(([name]) => !/^(EAKOMADORI|EAVEXA)_|^DEFAULT_HOST$/i.test(name));
  return { ...Object.fromEntries(kept), ...extra };
}

describe('legacy names: environment variables', () => {
  // A blank new name stands in for "not set" and also shields the test from a
  // developer's own .env, which dotenv only applies to undefined variables.
  const BLANK = {
    EAKOMADORI_PORT: '', EAKOMADORI_HOST: '', EAKOMADORI_API_KEY: '', EAKOMADORI_PUBLIC_URL: '',
    EAVEXA_PORT: '', EAVEXA_HOST: '', EAVEXA_API_KEY: '', EAVEXA_PUBLIC_URL: '',
  };

  async function load_config(env) {
    const url = new URL('../src/config/app_config.js', import.meta.url).href;
    const script = `const c = await import(${JSON.stringify(url)});
      process.stdout.write('@@' + JSON.stringify([c.EAKOMADORI_PORT, c.EAKOMADORI_HOST, c.EAKOMADORI_API_KEY, c.EAKOMADORI_PUBLIC_URL]));`;
    const { stdout } = await exec_file(process.execPath, ['--input-type=module', '-e', script], { env: clean_env({ ...BLANK, ...env }) });
    return JSON.parse(stdout.split('@@').at(-1));
  }

  const OLD = {
    EAVEXA_PORT: '4001', EAVEXA_HOST: '127.0.0.2', EAVEXA_API_KEY: 'old-key', EAVEXA_PUBLIC_URL: 'http://old.test',
  };
  const NEW = {
    EAKOMADORI_PORT: '4002', EAKOMADORI_HOST: '127.0.0.3', EAKOMADORI_API_KEY: 'new-key', EAKOMADORI_PUBLIC_URL: 'http://new.test',
  };

  test('the old names configure the service on their own', async () => {
    assert.deepEqual(await load_config(OLD), [4001, '127.0.0.2', 'old-key', 'http://old.test']);
  });

  test('the new names win when both are set', async () => {
    assert.deepEqual(await load_config({ ...OLD, ...NEW }), [4002, '127.0.0.3', 'new-key', 'http://new.test']);
  });

  test('with neither set the defaults apply', async () => {
    assert.deepEqual(await load_config({}), [8123, '127.0.0.1', null, null]);
  });

  test('DEFAULT_HOST (the Docker image) loses to a host set under either name', async () => {
    const host_for = async env => (await load_config({ DEFAULT_HOST: '0.0.0.0', ...env }))[1];

    assert.equal(await host_for({}), '0.0.0.0');
    assert.equal(await host_for({ EAVEXA_HOST: '127.0.0.2' }), '127.0.0.2');
    assert.equal(await host_for({ EAKOMADORI_HOST: '127.0.0.3' }), '127.0.0.3');
  });

  test('a blank new API key does not switch off the old one', () => {
    assert.equal(read_renamed_env({ EAKOMADORI_API_KEY: '', EAVEXA_API_KEY: 'old-key' }, 'API_KEY'), 'old-key');
    assert.equal(read_renamed_env({ EAKOMADORI_API_KEY: ' ' }, 'API_KEY'), null);
  });

  test('notices name the old variables and never show a value', () => {
    const notices = describe_legacy_env({ EAVEXA_API_KEY: 'old-key', EAVEXA_PORT: '4001', EAKOMADORI_PORT: '4002', EAVEXA_HOST: '' });

    assert.deepEqual(notices, [
      'EAVEXA_PORT is ignored because EAKOMADORI_PORT is set',
      'EAVEXA_API_KEY is deprecated, rename it to EAKOMADORI_API_KEY',
    ]);
  });
});

describe('legacy names: eavexa command', () => {
  test('package.json installs both commands and both files exist', async () => {
    const { name, bin } = JSON.parse(await readFile(from_root('package.json'), 'utf-8'));

    assert.equal(name, 'eakomadori');
    assert.deepEqual(Object.keys(bin).sort(), ['eakomadori', 'eavexa']);
    for (const file of Object.values(bin)) {
      assert.match(await readFile(from_root(file), 'utf-8'), /^#!\/usr\/bin\/env node\r?\n/);
    }
  });

  test('eavexa behaves exactly like eakomadori, with nothing extra on a piped stderr', async () => {
    const run = file => exec_file(process.execPath, [from_root(file), 'formats', '--json'], { env: clean_env() });
    const [current, old] = await Promise.all([run('src/cli/cli.js'), run('src/cli/eavexa.js')]);

    assert.ok(JSON.parse(old.stdout));
    assert.equal(old.stdout, current.stdout);
    assert.equal(old.stderr, current.stderr);
  });

  test('eavexa keeps the exit code of a failed command', async () => {
    await assert.rejects(
      exec_file(process.execPath, [from_root('src/cli/eavexa.js'), 'no-such-command'], { env: clean_env() }),
      error => error.code === 2,
    );
  });
});

describe('legacy names: server configured the old way', () => {
  const PORT = 39218;
  const API_KEY = 'legacy-test-key';

  let work_dir, child, output = '';

  before(async () => {
    work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-legacy-'));
    child = spawn(process.execPath, [from_root('src/cli/eavexa.js'), 'serve'], {
      env: clean_env({
        EAKOMADORI_PORT: '', EAKOMADORI_HOST: '', EAKOMADORI_API_KEY: '',
        EAVEXA_PORT: String(PORT), EAVEXA_HOST: '127.0.0.1', EAVEXA_API_KEY: API_KEY,
        DATA_DIR: path.join(work_dir, 'data'),
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await new Promise((resolve, reject) => {
      const on_data = chunk => {
        output += chunk.toString();
        if (output.includes('Press Ctrl+C')) resolve();
      };
      child.stdout.on('data', on_data);
      child.stderr.on('data', on_data);
      child.on('exit', code => reject(new Error(`server exited early (code ${code}): ${output}`)));
      setTimeout(() => reject(new Error(`server did not start in time: ${output}`)), 10000).unref();
    });
  });

  after(async () => {
    child.kill();
    await rm(work_dir, { recursive: true, force: true });
  });

  test('EAVEXA_API_KEY still protects the API', async () => {
    const status = async headers => (await fetch(`http://127.0.0.1:${PORT}/v1/version`, { headers })).status;

    assert.equal(await status({}), 401);
    assert.equal(await status({ 'X-API-Key': 'wrong' }), 401);
    assert.equal(await status({ 'X-API-Key': API_KEY }), 200);
  });

  test('GET /v1/version reports the version under both names', async () => {
    const res = await fetch(`http://127.0.0.1:${PORT}/v1/version`, { headers: { 'X-API-Key': API_KEY } });
    const body = await res.json();

    assert.ok(body.eakomadori);
    assert.equal(body.eavexa, body.eakomadori);
  });

  test('serve points out the old variables without printing the key', () => {
    assert.match(output, /EAVEXA_API_KEY is deprecated, rename it to EAKOMADORI_API_KEY/);
    assert.ok(!output.includes(API_KEY));
  });
});

describe('legacy names: templates', () => {
  const FORMAT = { width: 32, height: 32, device_scale_factor: 1 };

  let video_renderer, image_renderer, two_tone, work_dir;

  before(async () => {
    work_dir = await mkdtemp(path.join(tmpdir(), 'eakomadori-legacy-templates-'));
    video_renderer = new VideoRenderer({ settle_ms: 0 });
    image_renderer = new ImageRenderer({ settle_ms: 0 });
    await video_renderer.connect();
    await image_renderer.connect();
    two_tone = await make_two_tone_video({ duration: 2, size: '32x32' });
  });

  after(async () => {
    await video_renderer.close();
    await image_renderer.close();
    await two_tone.cleanup();
    await rm(work_dir, { recursive: true, force: true });
  });

  async function frame_colours(html) {
    const output_path = path.join(work_dir, `${Math.random().toString(36).slice(2)}.mp4`);
    const { frames_dir } = await video_renderer.render_html(html, output_path, FORMAT, {
      video: { duration: 2, fps: 1, keep_frames: true },
    });
    const colours = [];

    for (const name of (await readdir(frames_dir)).sort()) {
      colours.push(await dominant_channel(await readFile(path.join(frames_dir, name))));
    }

    await rm(frames_dir, { recursive: true, force: true });
    return colours;
  }

  const paint = body => `<html><body style="margin:0;height:32px;background:#00ff00"><script>${body}</script></body></html>`;
  const by_frame = (first, second) => `({ frame }) => { document.body.style.background = frame === 0 ? '${first}' : '${second}'; }`;

  test('window.eavexa_render_frame still drives the frames', async () => {
    const html = paint(`window.eavexa_render_frame = ${by_frame('#ff0000', '#0000ff')};`);

    assert.deepEqual(await frame_colours(html), ['red', 'blue']);
  });

  test('a template that defines both hooks gets only the new one called', async () => {
    const html = paint(`
      window.eavexa_render_frame     = ${by_frame('#0000ff', '#0000ff')};
      window.eakomadori_render_frame = ({ frame }) => { if (frame === 1) document.body.style.background = '#ff0000'; };
    `);

    assert.deepEqual(await frame_colours(html), ['green', 'red']);
  });

  for (const prefix of ['--eakomadori-', '--eavexa-']) {
    test(`${prefix}* CSS variables are set for every frame`, async () => {
      const html = `<html><body style="margin:0;background:#ff0000">
        <div style="width:32px;height:32px;background:#0000ff;opacity:var(${prefix}frame, 0.5)"></div>
      </body></html>`;

      assert.deepEqual(await frame_colours(html), ['red', 'blue']);
    });
  }

  for (const attribute of ['data-eakomadori-skip', 'data-eavexa-skip']) {
    test(`${attribute} leaves a <video> alone in videos and images`, async () => {
      const marked = attr => `<html><body style="margin:0">
        <video src="${two_tone.url}" ${attr} style="width:32px;height:32px;object-fit:cover"></video>
        <script>
          const video = document.querySelector('video');
          const pause = video.pause.bind(video);
          video.pause = () => { document.body.innerHTML = '<div style="height:32px;background:#00ff00"></div>'; pause(); };
        </script></body></html>`;

      assert.deepEqual(await frame_colours(marked(attribute)), ['red', 'red']);
      assert.equal(await dominant_channel(await image_renderer.render_html(marked(attribute), FORMAT)), 'red');
      // Control: the same page without the attribute is taken over.
      assert.equal(await dominant_channel(await image_renderer.render_html(marked(''), FORMAT)), 'green');
    });
  }
});
