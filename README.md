# THE LEARNING HUB – AI VIDEO STUDIO

**EDIT SMARTER. CREATE FASTER. COMMAND AI.**

A local-first, AI-assisted video editing platform. Milestones 1–5 core plus Milestone 6
foundations are implemented and tested: real media pipeline, multitrack timeline with speed/
keyframes/filters/audio-FX, provider-independent AI (transcription, captions, narration,
long-to-short, assistant), brand kit, templates, publishing packs, thumbnails, proxies and
version history — no mockups, no fake progress, no simulated AI.

## Quick start

```bash
npm install
npm run dev        # API on :8787 + web UI on :5173 (proxied)
npm test           # 80 tests: unit + integration (real FFmpeg + mock AI providers)
```

Open http://localhost:5173 — you land on the **start screen**: pick a platform format (YouTube /
Shorts / Square / LinkedIn), load the **one-click demo project** (two real clips + styled titles,
all generated locally with FFmpeg), or continue a recent project. Then edit on the timeline and
**Export** (H.264/AAC MP4, WebM VP9, MP3, WAV, GIF presets — letterbox or centre-crop
re-targeting).

## What works today (all verified by tests)

| Area | Features |
|---|---|
| Product shell | Start screen (format cards, one-click demo project, recent projects), editable project name, honest tabbed library (Media / Video / Audio / Images / **Text styles** / **Brand kit**), animated dialogs, center play overlay, live watermark preview |
| Import | Video/audio/image via ffprobe; metadata; thumbnail + waveform caches; corrupted files rejected; missing-file detection + relink; 540p proxy generation |
| Timeline | Multi video/audio/text tracks; **drag media from library onto tracks**; drag-move; speed-aware trim/split/ripple; duplicate; **right-click context menu (split/speed/fades/keyframe/silence)**; **Ctrl-click multi-select**; snap toggle; zoom-to-fit; **auto-scroll during playback**; playhead scrub on lanes; resizable panel; waveforms; thumbnails |
| Clip engine | Speed 0.25–4× (slow-mo/fast-mo, source-bounded), keyframed position + volume, colour grading (brightness/contrast/saturation/temperature), blur/sharpen/vignette/grain, audio FX (noise reduction, 3-band EQ, compressor, limiter, reverb) |
| Preview | Real-time compositor with the same transform model as export; **drag the selected clip directly in the preview** (with selection outline); playback rate follows speed; keyframed position/volume animate; aspect/zoom/safe guides/fullscreen |
| Export | Real FFmpeg render planner (overlay compositing, drawtext, setpts/atempo speed, afade/adelay/apad/amix, eq/colorbalance/gblur/unsharp/vignette/noise, afftdn/equalizer/acompressor/alimiter/aecho, watermark), live `-progress`, cancel, error surfacing, history, letterbox + crop modes |
| AI (M3/M4) | Provider-independent transcription + captions (EN/HI lists for fillers), rule-based assistant with honest no-ops, local silence/jump-cut plans, long-to-short proposals (speech × scene heuristics), TTS narration. Works with any OpenAI-compatible endpoint (cloud or fully local); nothing uploads until you configure one |
| Studio (M5) | Brand watermark on exports, templates (save/create), publishing packs (multi-preset batch), thumbnail designer (still-frame render), vertical 9:16 centre-crop shorts |
| Projects (M6 foundations) | SQLite registry, autosave, version history (20 snapshots/project) + restore, undo/redo with **burst coalescing** (slider/text edits = one undo step), duplicate, project settings, **J/K/L + ? shortcut overlay** |
| Transparency | About dialog shows FFmpeg version + licence; unavailable features say so instead of faking buttons |

## Architecture

```
src/core      pure editing model (timeline ops incl. speed/keyframes, history, serialization, subtitles, presets)
server        Express API: media import/probe, render planner + export runner, SQLite store,
              AI providers layer (ASR/TTS), assistant, shorts analysis, proxies, templates, versions
web/src       React UI (toolbar, media library, preview compositor, inspector, timeline, studio tools, dialogs)
docs/         competitive analysis, feature matrix, architecture, schema, roadmap, licences, reports, evidence
tests/        46 unit + 34 integration tests (real server + real FFmpeg + mock AI providers)
```

See `docs/03-architecture.md`, `docs/07-milestone1-report.md`, `docs/08-milestones-2-6-report.md`.

## Principles

- **Local-first** — media/projects stay on disk; no telemetry; AI providers are opt-in, stored locally, and disclosed.
- **Non-destructive** — original media is never modified; every edit is an undoable document change; exports are new files.
- **Real, not simulated** — export progress is FFmpeg's own; AI features without a configured provider are labelled, not faked.
- **Licence-clean** — FFmpeg binaries ship under GPL with notice + source-offer obligations documented in `docs/06-dependencies.md`.

## Verification evidence

`npm test` (80 tests) plus rendered proof frames in `docs/evidence/` — title compositing, image
overlay, colour grading + vignette + grain + watermark, keyframed title, and 9:16 centre-crop —
all produced by the actual render pipeline.
