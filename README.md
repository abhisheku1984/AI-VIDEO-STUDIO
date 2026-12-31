# THE LEARNING HUB – AI VIDEO STUDIO

**EDIT SMARTER. CREATE FASTER. COMMAND AI.**

A local-first, AI-assisted video editing platform. Milestone 1 (basic professional editor) is
implemented and tested: real media import, multitrack timeline, real-time preview, and real
FFmpeg export — no mockups, no fake progress, no simulated AI.

## Quick start

```bash
npm install
npm run dev        # API on :8787 + web UI on :5173 (proxied)
npm test           # unit + integration tests (real FFmpeg)
```

Open http://localhost:5173. Create a project, import media (video / audio / images), drag clips
onto the timeline, edit, then **Export** (H.264/AAC MP4, WebM VP9, MP3, WAV, GIF presets for
YouTube / Shorts / Instagram / LinkedIn / Facebook).

## What works today (Milestone 1 — all verified by tests)

| Area | Features |
|---|---|
| Import | Video/audio/image via ffprobe; duration, codecs, fps, resolution; thumbnail + waveform caches; corrupted files rejected with clear errors; missing-file detection + relink |
| Timeline | Multi video/audio/text tracks; drag-move across compatible tracks; edge trimming with source bounds; split at playhead (S); razor-all; duplicate; delete; ripple range delete; snapping; zoom; track lock/mute/hide; waveforms; thumbnails |
| Preview | Real-time compositor (HTML5 media + same transform model as export); play/pause/space; frame step; scrubbing; aspect-ratio + zoom; safe-area guides; fullscreen |
| Inspector | Position/scale/rotation/opacity; volume; fade in/out; text styling (font size, colour, background, align, bold) |
| Audio | Audio tracks with volume (0–200% on export), fades, mute; waveforms; mixing via amix with loudness-compensated weights |
| Export | Real FFmpeg render planner (overlay compositing, drawtext, afade/adelay/apad/amix), live `-progress` progress, cancel, error surfacing, export history, per-platform presets, aspect override (original composition untouched) |
| Subtitles | SRT/VTT import → subtitle track; SRT/VTT export from text clips; burned-in text on export |
| AI (honest) | Local rule-based silence analysis (FFmpeg silencedetect) → reviewable plan → apply as one undo step. Clearly labelled non-generative |
| Projects | SQLite registry + versioned JSON documents; autosave; open/save/duplicate/delete; undo/redo (Ctrl+Z / Ctrl+Shift+Z) |
| Transparency | About dialog shows the FFmpeg version and licence; panels for future milestones state so instead of faking buttons |

## Architecture

```
src/core      pure editing model (timeline ops, history, serialization, subtitles, presets)
server        Express API: media import/probe, render planner + export runner, SQLite store, AI analysis
web/src       React UI (toolbar, media library, preview compositor, inspector, timeline, dialogs)
docs/         competitive analysis, feature matrix, architecture, schema, roadmap, licences, evidence
tests/        30 unit tests + 9 integration tests (server + real FFmpeg end-to-end)
```

See `docs/03-architecture.md` for the full design and `docs/05-roadmap.md` for the six-milestone plan.

## Principles

- **Local-first** — media/projects stay on disk; no telemetry; cloud AI is opt-in with consent (M3+).
- **Non-destructive** — original media is never modified; every edit is an undoable document change.
- **Real, not simulated** — export progress is FFmpeg's own; AI features without a model are labelled, not faked.
- **Licence-clean** — FFmpeg binaries ship under GPL with notice + source offer obligations documented in `docs/06-dependencies.md`.

## Verification evidence

`npm test` (39 tests) plus rendered proof frames in `docs/evidence/` (title compositing, image
overlay with scale/rotation) exported by the actual render pipeline.
