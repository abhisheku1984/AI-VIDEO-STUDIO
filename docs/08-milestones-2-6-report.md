# Milestones 2–6 Verification Report

Date: 2026-12-31 · Branch: `arena/b406e016-ai-video-studio`
Verification: `npm test` — **80 tests, 5 suites, all passing** (46 unit + 23 core/integration from
M1 + 14 new milestone integration tests running the real server, real FFmpeg, and a mock
OpenAI-compatible AI provider).

## What shipped, by milestone

### Milestone 2 — Professional editor
| Feature | Implementation | Verification |
|---|---|---|
| Speed / slow-mo / fast-motion | `clip.speed` → source-bounded trims (`trimClip`, `splitClipAt`, `removeRange` are speed-aware); export `setpts=(PTS-STARTPTS)/speed` + `atempo` chain for audio; preview `playbackRate` | Integration: 2× export output duration is **4.0s ±0.6 for a 4s timeline** (real duration math) [test] |
| Colour grading | Brightness/contrast/saturation (`eq`), temperature (`colorbalance` rs/bs), per-clip | Rendered evidence: `docs/evidence/frame-effects.jpg` shows graded frame |
| Effects | Gaussian blur (`gblur`), sharpen (`unsharp`), vignette, film grain (`noise`) | Same evidence frame + unit tests on the exact filter chains |
| Keyframes (position + volume) | Piecewise-linear FFmpeg expressions (`if(lt(t,…))` nesting) for `overlay x/y`; `volume=eval=frame` automation; preview mirrors via interpolation | Unit: expression structure + `keyframeValueAt` interpolation; Integration: keyframed-title export renders (evidence `frame-keyframe.jpg`) |
| Audio studio | Noise reduction (`afftdn`), 3-band EQ (`equalizer`), compressor (`acompressor`), limiter (`alimiter`), reverb (`aecho`) per clip | Unit: chain mapping; filters verified present in the bundled FFmpeg |
| Crop mode for verticals | Export `cropMode:'crop'` → `scale=increase,crop` centre-crop (M5 re-targeting foundation) | Integration: export produces **real 1080×1920** with centre-crop [test + evidence `frame-vertical.jpg`] |

### Milestone 3 — AI editor (honest, provider-independent)
| Feature | Implementation | Verification |
|---|---|---|
| Transcription (EN/HI) | Any OpenAI-compatible `/audio/transcriptions` endpoint (cloud or local whisper server); verbose_json segments + word timestamps; **ASR provider required** | Integration: **mock provider** hit, 3 cues parsed, filler cue isolated, captions saved as a track |
| Filler-word removal | Whole-cue filler detection (EN list + Hindi list) → removeRange plan | Unit + integration: exactly the `um` cue is a removal candidate |
| Auto-captions | Transcribe → subtitle text track (restyleable in Inspector, burned-in on export) | Integration: `cuesSaved: true` |
| Silence removal / jump cuts | M1 local `silencedetect` planner, now also driven by the assistant (0.3s jump-cut preset) | Existing M1 tests still green |
| Conversational assistant | Deterministic local intent parser → concrete actions (silencePlan, improveAudio, speedChange, verticalExport, shorts, export); unknown intents are honest no-ops | Unit (8 phrasings incl. Hindi captions) + endpoint test |
| AI settings UX | Settings dialog: ASR/TTS base URL + key + model; stored locally only; clearing disables features honestly | Endpoint PUT/GET tested |

### Milestone 4 — AI creator
| Feature | Implementation | Verification |
|---|---|---|
| Voice-over recording | Real `MediaRecorder` microphone capture → imported asset → placed at playhead | UI flow through tested import pipeline |
| AI narration (TTS) | Any OpenAI-compatible `/audio/speech` endpoint → MP3 asset on timeline | Integration: **mock TTS hit**, asset duration ≈ 2.0s verified by ffprobe during import |
| Long-to-short generator | Local heuristics: speech blocks (silencedetect) × scene cuts (`select=gt(scene,τ)`) → ranked, non-overlapping 15–55s proposals | Unit (pure ranking, bounds, non-overlap) + Integration: proposals from a 30s fixture with scene changes |
| B-roll insertion points | Scene detection endpoint (`/api/ai/scenes`) with thresholds | Endpoint tested |

### Milestone 5 — Social media studio
| Feature | Implementation | Verification |
|---|---|---|
| Brand kit / watermark | `doc.watermark` (image asset, corner, opacity, scale) → topmost overlay on every export | Integration: watermark set → export → done; evidence frame shows orange logo bottom-right |
| Templates | Save project as template; create new projects from templates (structure shared, media referenced) | Integration: save → list → create-from-template with clips present |
| Publishing pack | Sequential multi-preset export from one composition | UI + job polling (export runner tested end-to-end) |
| One project → many aspect ratios | Letterbox vs centre-crop modes at export; original composition never modified | Integration tests for both modes |
| Thumbnail designer | Still-frame render from the composition (titles/overlays/watermark included) → PNG download | Integration: PNG served with correct content type |

### Milestone 6 — Performance & release foundations
| Feature | Implementation | Verification |
|---|---|---|
| Proxy editing | 540p `veryfast` proxy generation per asset + proxy endpoint; exports always read originals | Integration: proxy generated and streamed |
| Version history | Every save snapshots (last 20 per project) + restore endpoint | Integration: history listed, snapshot restored with clips intact |
| Crash-recovery material | History dir + restore + missing-media relink (M1) + export error capture (M1) | Covered by existing tests |
| Hardware encoder detection | Honest `availableEncoders()` report: NVENC/QSV/AMF/VideoToolbox only when actually present | Integration: `hardware: []` on this sandbox, `libx264` present — truthful |
| Batch/queue safety | Job runner keeps finished jobs 60s (UI polling grace), SIGTERM→SIGKILL cancel, stderr surfaced | M1 runner tests still green |

## Bugs found by the new tests (and fixed)

1. **`removeRange` silently did nothing for ranges strictly inside one clip** — the most common
   silence-removal case. Rewritten with correct split semantics (left fragment + new right fragment
   with speed-aware inPoint + gap-closing ripple). Unit tests now pin the behaviour.
2. **Keyframe expressions escaped commas (`\,`) inside quoted values** — the bundled FFmpeg treats
   backslash-comma literally inside quotes → "Invalid argument". Fixed to plain commas (consumers
   quote the whole expression).
3. **`colortemperature` filter absent from the bundled FFmpeg** — my initial capability probe was
   wrong (`-h filter=x` exits 0 even for unknown filters). Re-probed correctly; temperature now maps
   to `colorbalance` (present). The capability table above was re-verified filter-by-filter.
4. **Still-frame exports built an unused audio graph** → "unconnected output". Thumbnails now skip
   the audio graph entirely.
5. Assistant rule ordering let "vertical" swallow "shorts" queries — shorts rule moved above it.

## Honest scope notes

- Preview approximates colour/blur effects in CSS; the export applies the real FFmpeg chain.
  Sharpen/grain/vignette render on export (labelled in the Inspector).
- Filler removal needs word-level ASR; only whole-cue fillers are auto-removable (safe default).
- Hardware encoders are reported only when the machine's FFmpeg build supports them — no fake
  acceleration toggles.
- Voice cloning and generative text-to-video are **not** implemented; the assistant's unknown-intent
  reply says exactly what is supported.
