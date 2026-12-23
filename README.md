# EAKomadori

[![CI](https://github.com/SamuiRo/EAKomadori/actions/workflows/ci.yml/badge.svg)](https://github.com/SamuiRo/EAKomadori/actions/workflows/ci.yml)

*Komadori, Japanese for frame-by-frame shooting. Also a small bird with a loud song.*

EAKomadori renders high-quality social images and deterministic videos from HTML templates.

It uses Playwright + Chromium for pixel-accurate HTML rendering. Image jobs export PNG files. Video jobs capture PNG frames from the same HTML template and encode them with FFmpeg.

> Formerly **EAVexa**. The old command, `EAVEXA_*` variables, webhook headers and template
> hooks still work as deprecated aliases — see [docs/renaming.md](docs/renaming.md).

## What It Does

- Render PNG images from HTML templates.
- Render MP4, WebM, MOV, and MKV videos from animated HTML.
- Render a set of slides into one multi-page PDF (e.g. a 1080×1350 LinkedIn document
  carousel) in one command — vector with selectable text, or flat (one picture per page)
  for LinkedIn, which drops masked backgrounds of vector PDFs.
- Render an EANyra content draft's carousel straight from its media plan and attach the
  PDF/previews back to the draft (`eakomadori draft <id>`).
- Support local fonts, images, SVG, CSS, and JavaScript-driven layouts.
- Composite embedded `<video>` footage deterministically — paused and seeked per captured
  frame, looping clips shorter than the render, with no template code required.
- Inject variables through `{{PLACEHOLDER}}` values in `data/jobs.json`.
- Keep input templates and output artifacts organized per job.

## Requirements

- Node.js 18 or newer.
- npm.
- Playwright Chromium.

FFmpeg is bundled through `ffmpeg-static`, so a system FFmpeg install is not required. If you want to use your own FFmpeg binary, set `FFMPEG_PATH`.

## Install

```bash
npm install
npx playwright install chromium
```

## Run

```bash
npm start
```

The app reads `data/jobs.json`, renders all enabled jobs, and writes results to `data/outputs/<job_id>/`.

## CLI

For one-off renders or pipeline use (n8n, scripts, CI) without a `jobs.json` entry:

```bash
node src/cli/cli.js render -t story_pricing_pro --var TITLE="Launch week" -o ./out.png
node src/cli/cli.js render --file ./my.html --format story -o - > out.png
node src/cli/cli.js render -t example-carousel --slides templates/example-carousel/examples/slides.json -o ./carousel.pdf
node src/cli/cli.js doctor
```

See [docs/cli.md](docs/cli.md) for every command and flag.

## Minimal Image Job

```json
{
  "id": "weekly_tip",
  "enabled": true,
  "template": "template.html",
  "output": "weekly_tip.png",
  "format": "post_square",
  "vars": {
    "TITLE": "Tip of the week"
  }
}
```

Template location:

```text
data/inputs/weekly_tip/template.html
```

## Minimal Video Job

```json
{
  "id": "animated_story",
  "enabled": true,
  "template": "template.html",
  "output": "animated_story.mp4",
  "format": "story",
  "vars": {
    "TITLE": "Launch week"
  },
  "video": {
    "duration": 5,
    "fps": 30,
    "crf": 18,
    "keep_frames": false
  }
}
```

If a job has no `video` block, it renders as PNG. If a job has a `video` block, it renders as video.

## Documentation

Start here:

- [Documentation index](docs/index.md)
- [Getting started](docs/getting_started.md)
- [Jobs configuration](docs/jobs.md)
- [Drafts → carousel (EANyra)](docs/drafts.md)
- [HTML templates](docs/templates.md)
- [HTML to video rendering](docs/video_rendering.md)
- [Architecture](docs/architecture.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Renamed from EAVexa: new names and aliases](docs/renaming.md)

## Project Layout

```text
EAKomadori/
  data/
    jobs.json
    jobs.example.json
    inputs/
      <job_id>/
        template.html
        fonts/
        images/
    outputs/
      <job_id>/
  docs/
  src/
    config/
    modules/
      jobs/
      orchestrator/
      renderer/
    shared/
```

## License

GPL-3.0
