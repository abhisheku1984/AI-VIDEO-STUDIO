# C. Technical Architecture

## 1. Principles

1. **Local-first**: all media, projects, caches and databases stay on the user's disk. Network is
   used only when the user explicitly configures a cloud AI provider; every such use is disclosed.
2. **Non-destructive editing**: the timeline is a *document* of references to original media plus
   per-clip parameters. Original files are never modified. Exports are new files.
3. **Real, not simulated**: every button maps to a real operation. Export progress comes from
   FFmpeg's `-progress` pipe. AI features that need a model/provider are labelled and disabled
   with an explanation until one is configured.
4. **Modular**: pure core (framework-free), server (media + render services), web (React UI). Each
   layer is testable in isolation.

## 2. System layout (Milestone 1 → desktop packaging in Milestone 6)

```
┌────────────────────────────────────────────────────────────────────┐
│  Web UI (React + TypeScript + Vite + Tailwind)                     │
│  ┌──────────┐ ┌───────────────┐ ┌──────────┐ ┌──────────────────┐  │
│  │ Toolbar  │ │ Left sidebar  │ │ Preview  │ │ Right inspector  │  │
│  └──────────┘ └───────────────┘ └──────────┘ └──────────────────┘  │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ Timeline (canvas + DOM overlays, drag/trim/split)            │  │
│  └──────────────────────────────────────────────────────────────┘  │
│        │  fetch /api/* (localhost)                                 │
├────────┼───────────────────────────────────────────────────────────┤
│  Server (Node 22, Express, TypeScript)                             │
│  ┌────────────┐ ┌─────────────┐ ┌──────────────┐ ┌─────────────┐  │
│  │ Projects   │ │ Media import│ │ Render/Export│ │ AI planner  │  │
│  │ service    │ │ (ffprobe)   │ │ (FFmpeg)     │ │ (local rules│  │
│  │ (SQLite)   │ │ cache mgmt  │ │ -progress    │ │  now, LLM   │  │
│  └────────────┘ └─────────────┘ └──────────────┘ │  later)     │  │
│  └───────────────────────────────────────────────┴─────────────┘  │
│        │ spawns                                                    │
│  ┌──────────────────────────┐  ┌──────────────────────────────┐   │
│  │ FFmpeg / FFprobe binaries│  │ data/ (SQLite db, media,     │   │
│  │ (@ffmpeg-installer)      │  │  projects/, cache/, exports/)│   │
│  └──────────────────────────┘  └──────────────────────────────┘   │
└────────────────────────────────────────────────────────────────────┘
```

In Milestone 6 the same server is embedded behind a Tauri/Rust shell as a sidecar process so the
UI is unchanged; the HTTP boundary becomes an IPC boundary without rewriting the core.

## 3. Core editing model (`src/core`)

Framework-free TypeScript, fully unit-tested:

- `ProjectDocument` — `{ id, name, createdAt, updatedAt, width, height, fps, tracks[], assets[] }`.
  Tracks are typed: `video | audio | text | image`. A `Clip` references an `assetId` (or is a
  text clip), with `start`, `duration`, `inPoint`, `outPoint` (source-relative), transform
  (`x, y, scale, rotation, opacity`), volume, fades and per-clip properties.
- Operations are **pure functions** `(doc, op) => doc` in `timeline.ts`: `addClip`, `moveClip`,
  `trimClip`, `splitClipAt`, `removeClip`, `duplicateClip`, `updateClipProps`, `addTrack`,
  `reorderTrack`, `setTrackFlag`. Every op validates (asset exists, in/out inside source bounds,
  no same-track overlap) and throws typed errors otherwise.
- `history.ts` — bounded undo/redo stack over document snapshots with structural sharing.
- `serialize.ts` — versioned JSON persistence (`version: 1`), forward-migratable.
- `subtitles.ts` — SRT/VTT parse + serialise, used by both the UI and export service.
- Later milestones add `effects.ts`, `keyframes.ts`, `color.ts`, `audio.ts`, `plan.ts` (AI plan
  IR: list of structured editing operations with a preview + approval step).

## 4. Preview architecture

Preview composites HTML5 media elements (`<video>`, `<audio>`, images, text) using the same
transform model as export. A `usePlaybackClock` drives `currentTime` via `requestAnimationFrame`;
clips become visible/active at the playhead, video elements are seeked frame-accurately when
paused and played in sync when playing. Waveforms and thumbnails come from the server cache
(generated once per asset with FFmpeg, stored under `data/cache/`).

Export correctness rule: the preview renderer and the FFmpeg render planner both derive from the
same document, and integration tests assert timeline arithmetic (in/out/start/duration) rather
than pixel output. Milestone 2 adds a reference-frame harness that exports a frame PNG and diffs
it against the preview's canvas snapshot.

## 5. Export pipeline

1. `POST /api/projects/:id/export` → render planner builds an FFmpeg command:
   - inputs per used asset with seek trims (`-ss/-t` on input where the clip starts mid-source),
   - per-input `scale/setsar` + transforms where needed,
   - one `filter_complex` graph: compositing via `overlay=x:y`, opacity via `format=rgba,colorchannelmixer`,
     fades via `fade`, audio mixing via `amix` with per-input `volume`,
   - encoder selection by preset (H.264 `libx264` + AAC default; VP9/WebM, MP3, WAV, GIF supported),
   - `-progress pipe:1 -stats` for real progress parsing.
2. The job runs detached with a job id; `GET /api/export/jobs/:id` reports `{ progress, fps,
   frame, outTimeUs, state }`; `DELETE` kills the process (`SIGKILL` after `SIGTERM` grace).
3. stderr is captured and surfaced verbatim on failure — no fake success.

## 6. AI layer (provider-independent, Milestone 3/4)

- `AIProvider` interface: `{ id, kind: 'local'|'cloud', capabilities[], transcribe?, chat?, tts? }`.
- Built-in `LocalRuleProvider` (free, offline): deterministic analysis (silence detection via
  FFmpeg `silencedetect`, loudness stats, scene cuts via `select=gt(scene,0.4)`) mapped to
  structured editing plans.
- Optional providers (user configures their own credentials; credentials stored locally in the OS
  user config with 0600 perms): OpenAI-compatible chat/transcription endpoints, generic
  whisper-compatible HTTP endpoints. Every request shows "what will be sent" before first use.
- The assistant produces a **plan document** (IR of operations + human-readable rationale). The UI
  shows the plan; nothing is applied until the user approves; applied plans are a single undo step.

## 7. Storage

- `data/studio.db` — SQLite via `node:sqlite` (no native build step): `projects`, `assets`,
  `exports`, `app_settings` tables (schema doc 04).
- `data/projects/<id>.json` — serialised document snapshots (autosave every 30s when dirty).
- `data/media/<assetId><ext>` — imported media copies (library-managed; originals untouched).
- `data/cache/` — thumbnails, waveform peaks, proxy files (M2), keyed by content hash.
- `data/exports/` — render outputs.
- Missing-media detection on open: assets whose files disappeared are flagged in the UI with a
  relink action; the document is never silently dropped.

## 8. Performance plan (implemented M1, extended M6)

- Thumbnails/waveforms cached per asset (content-hash key) — never regenerated per session.
- Preview keeps at most the active clips' elements mounted; media elements are reused per asset.
- Export streams progress; FFmpeg reads inputs with `-ss` before `-i` (fast seek) where valid.
- No full-file reads into memory: server only passes paths to FFmpeg.
- Proxy generation (M2) and hardware-accelerated encoder detection (M6) are planned.
