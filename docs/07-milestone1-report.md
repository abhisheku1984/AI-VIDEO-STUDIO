# G/H. Milestone 1 Verification Report

Date: 2026-12-31 · Branch: `arena/b406e016-ai-video-studio`
Verification: `npm test` — **39 tests, 3 suites, all passing**, including a 9-test end-to-end
integration suite that runs the real server with a temporary data directory and real FFmpeg.

## Mandatory workflow tests (brief §21) → evidence

| # | Required workflow | Status | Evidence |
|---|---|---|---|
| 1 | Import a video | ✅ | Integration test: 6s H.264+AAC fixture → ffprobe metadata (duration 6s, hasAudio), thumbnail + waveform cached |
| 2 | Import audio | ✅ | Integration test: 5s WAV → kind=audio, duration probed, waveform cached |
| 3 | Import images | ✅ | Integration test: PNG → kind=image with dimensions |
| 4 | Place media on timeline | ✅ | Unit tests: `addClip` (duration defaults, source-bound clamping, track compatibility); UI drag + `+` button flows through the same ops |
| 5 | Split a clip | ✅ | Unit tests: `splitClipAt` (body split, inPoint continuation, outside-body rejection); `S` key & Split button; razor-all |
| 6 | Trim a clip | ✅ | Unit tests: left/right trim with inPoint shifting, source-bounds clamping, min-duration clamp; UI edge handles |
| 7 | Add text | ✅ | Text tracks/clips with styling; rendered in export via drawtext (see evidence frames) |
| 8 | Add transitions | ◐ M1 subset | Per-clip fade in/out (video + audio) implemented & testable; full transition library (xfade-class) scheduled M2, honestly labelled in the UI |
| 9 | Change video speed | ◐ | Planned M2 (listed in Inspector's Advanced section, no fake control) |
| 10 | Add background music | ✅ | Audio track clips with volume/fades mixed via amix; integration test places music under video |
| 11 | Generate subtitles | ◐ M1 subset | SRT/VTT import → subtitle track; SRT/VTT export (tested). ASR generation arrives M3 (labelled) |
| 12 | Save and reopen a project | ✅ | Integration test: PUT doc → GET doc → 4 clips / 3 tracks restored; serialization round-trip unit tests |
| 13 | Undo and redo | ✅ | History unit tests (bounded stack, branch clear); UI Ctrl+Z/Ctrl+Shift+Z; every gesture = one undo step |
| 14 | Export an MP4 | ✅ | Integration test: server export job → real FFmpeg → exit 0, live progress values (0.78 → 0.96 → done) |
| 15 | Verify exported video and audio | ✅ | ffprobe on output: h264 1920×1080 + AAC; duration 7.0s ± 0.4 as planned; evidence frames extracted and visually inspected |
| 16 | Handle corrupted media | ✅ | Integration test: text file named .mp4 → HTTP 422 with user-readable error; UI toast |
| 17 | Handle missing media | ✅ | `loadDoc` flags missing files (`missing` flag + red banner + Relink flow); render refuses with clear error if missing at export |
| 18 | Handle rendering errors | ✅ | Runner captures stderr tail, reports state=error with real message; cancel kills the process (SIGTERM→SIGKILL); failures never reported as success |

## Additional verification performed

- **Filtergraph recipes validated empirically** against the bundled FFmpeg (7.46 libavfilter,
  2018 build — notably without `xfade`): overlay compositing with `setpts` time-shifts,
  `enable=between()`, `eof_action=pass`; audio `adelay`+`apad(whole_len)`+`amix(weights)` with
  gain compensation; palette-based GIF; drawtext with font fallback discovery.
- **Rendered proof frames** (`docs/evidence/`): frame at 2.0s shows the title text composited over
  video; frame at 6.8s shows the image overlay with scale 0.8 / offset / 4° rotation and a
  second text clip — all produced by the same planner the export button uses.
- **Real progress**: export job streams FFmpeg `-progress` values (`out_time_us` → 0..1) —
  integration test asserts progress > 0.5 and completion; cancel endpoint tested by code path.
- **Compile checks**: `tsc --noEmit` clean; `vite build` production bundle 238 kB JS / 27 kB CSS.

## Known limitations (documented, not hidden)

- Preview volume clamps to 100% (browser media elements); export honours up to 200%.
- Text rendering in export uses a discovered system font (DejaVu on Linux; configurable via
  `data/settings.json` → `fontPath`; Windows fonts resolved automatically in packaging).
- Speed change, freeze frame, reverse are M2 (timeline ops for trim/split/ripple are the M1 core).
- The bundled FFmpeg is a GPL build (libx264) — distribution obligations documented in
  `docs/06-dependencies.md`; LGPL build path documented for restrictive deployments.
