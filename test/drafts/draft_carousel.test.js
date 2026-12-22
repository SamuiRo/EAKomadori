import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import DraftCarousel from '../../src/modules/drafts/draft_carousel.js';
import { RenderError } from '../../src/core/errors.js';

const carousel = new DraftCarousel();

const MEDIA = [
  { position: 1, kind: 'image', description: 'A screenshot', status: 'todo', file: null },
  { position: 2, kind: 'slide', description: 'First', status: 'todo', file: null },
  { position: 3, kind: 'slide', description: 'Second', status: 'todo', file: null },
  { position: 4, kind: 'slide', description: 'Third', status: 'ready', file: 'old.png' },
];

test('slides_from_media keeps only slide items, in position order', () => {
  const shuffled = [MEDIA[3], MEDIA[0], MEDIA[2], MEDIA[1]];
  const slides = carousel.slides_from_media(shuffled);

  assert.deepEqual(slides.map(slide => slide.description), ['First', 'Second', 'Third']);
  assert.deepEqual(slides.map(slide => slide.index), [3, 2, 0]);
});

test('plain text: first line is TITLE, list lines become <ul>, other lines <p>, all escaped', () => {
  const vars = carousel.description_to_vars('\n  The <title>  \nIntro & more\n\n→ one\n- two\n1. three\nOutro', 0, 3);

  assert.equal(vars.TITLE, 'The <title>');
  assert.equal(vars.BODY, '<p>Intro &amp; more</p><ul><li>one</li><li>two</li><li>three</li></ul><p>Outro</p>');
});

test('auto PAGE / TOTAL / VARIANT: cover, text, end', () => {
  assert.deepEqual(
    [0, 1, 2].map(page => {
      const { PAGE, TOTAL, VARIANT } = carousel.description_to_vars('x', page, 3);
      return [PAGE, TOTAL, VARIANT];
    }),
    [['01', '03', 'cover'], ['02', '03', 'text'], ['03', '03', 'end']],
  );
});

test('a JSON-object description is used as the vars and overrides the auto ones', () => {
  const vars = carousel.description_to_vars('{"TITLE":"T","VARIANT":"text","CODE":"<b>x</b>"}', 0, 2);

  assert.deepEqual(vars, { PAGE: '01', TOTAL: '02', VARIANT: 'text', TITLE: 'T', CODE: '<b>x</b>' });
});

test('text that only starts with "{" falls back to the text rules', () => {
  assert.equal(carousel.description_to_vars('{not json} title', 0, 1).TITLE, '{not json} title');
});

test('build_request makes a PDF request with previews under drafts/draft_<id>', () => {
  const request = carousel.build_request({ id: 21, media: MEDIA }, { template: 'example-carousel' });

  assert.deepEqual(request.source, { name: 'example-carousel' });
  assert.equal(request.slides.length, 3);
  assert.deepEqual(request.pdf, { title: 'draft_21', previews: true, mode: 'flat' });
  assert.deepEqual(request.output, { filename: 'draft_21.pdf', dir: 'drafts/draft_21' });
  assert.equal(request.metadata.draft_id, 21);
});

test('build_request makes a flat PDF unless pdf_mode asks for vector', () => {
  const vector = carousel.build_request({ id: 21, media: MEDIA }, { template: 'example-carousel', pdf_mode: 'vector' });
  assert.equal(vector.pdf.mode, 'vector');
});

test('build_request rejects a draft without slides, a missing template, and an unsafe id', () => {
  const cases = [
    [{ id: 1, media: [MEDIA[0]] }, { template: 't' }],
    [{ id: 1, media: MEDIA }, {}],
    [{ id: '../../etc', media: MEDIA }, { template: 't' }],
    [{ id: 1 }, { template: 't' }],
  ];

  for (const [draft, opts] of cases) {
    assert.throws(() => carousel.build_request(draft, opts), error => {
      assert.ok(error instanceof RenderError);
      assert.equal(error.code, 'INVALID_REQUEST');
      return true;
    });
  }
});

test('build_request puts the files straight into an absolute out_dir; -o style output still wins', () => {
  const out_dir = path.resolve('eanyra-media');
  const request = carousel.build_request({ id: 21, media: MEDIA }, { template: 'example-carousel', out_dir });

  assert.deepEqual(request.output, { filename: 'draft_21.pdf', dir: out_dir });

  const explicit = carousel.build_request({ id: 21, media: MEDIA }, {
    template: 'example-carousel', out_dir, output: { filename: 'x.pdf', dir: '/elsewhere' },
  });
  assert.deepEqual(explicit.output, { filename: 'x.pdf', dir: '/elsewhere' });
});

test('build_request rejects an out_dir that is relative, empty or not a string', () => {
  for (const out_dir of ['media', '../up', '', '   ', 42, {}]) {
    assert.throws(() => carousel.build_request({ id: 1, media: MEDIA }, { template: 't', out_dir }), error => {
      assert.equal(error.code, 'INVALID_REQUEST');
      assert.match(error.message, /out_dir/);
      return true;
    });
  }
});

test('apply_result marks slides ready with their preview, leaves other items, drops positions', () => {
  const result = { previews: [{ path: '/out/p-01.png' }, { path: '/out/p-02.png' }, { path: '/out/p-03.png' }] };

  assert.deepEqual(carousel.apply_result(MEDIA, result), [
    { kind: 'image', description: 'A screenshot', status: 'todo' },
    { kind: 'slide', description: 'First', status: 'ready', file: '/out/p-01.png' },
    { kind: 'slide', description: 'Second', status: 'ready', file: '/out/p-02.png' },
    { kind: 'slide', description: 'Third', status: 'ready', file: '/out/p-03.png' },
  ]);
});

test('same_slides compares slide text and order only', () => {
  const other_image = MEDIA.map(item => (item.kind === 'image' ? { ...item, description: 'changed' } : item));
  const other_slide = MEDIA.map(item => (item.description === 'Second' ? { ...item, description: 'Edited' } : item));

  assert.equal(carousel.same_slides(MEDIA, other_image), true);
  assert.equal(carousel.same_slides(MEDIA, other_slide), false);
  assert.equal(carousel.same_slides(MEDIA, MEDIA.slice(0, 3)), false);
});
