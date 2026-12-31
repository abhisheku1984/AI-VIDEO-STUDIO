# E. Development Roadmap

Six milestones, each ends with a working, tested build. No feature is "done" when only its UI
exists (brief §21–23); every milestone lists its verification evidence.

## Milestone 1 — Basic video editor ✅ (this delivery)
- [x] Media import (video/audio/image) with real ffprobe metadata, thumbnails, waveform peaks
- [x] Multitrack timeline: video/audio/text tracks, drag-drop, move, trim, split (S), duplicate, delete
- [x] Preview: play/pause, frame step, seek, zoom, aspect ratio, safe-area guides, fit-to-frame
- [x] Text clips with styling (font size/colour/align), audio volume/fade, track mute/lock/hide
- [x] Undo/redo, autosave, save/reopen, project list, project settings
- [x] Real MP4 export (H.264/AAC) with live FFmpeg progress + cancel; MP3/WAV/WebM/GIF presets
- [x] SRT/VTT subtitle import → subtitle-track clips; SRT export
- [x] Corrupted-file rejection with structured errors; missing-media detection + relink
- Verification: `npm test` (unit: timeline ops, history, serializers, subtitle codec; integration:
  end-to-end project round-trip + real FFmpeg export of a generated clip asserting duration/streams)

## Milestone 2 — Professional editor
- [ ] Transitions (fade/cross dissolve/wipe/slide/zoom/push) — FFmpeg `xfade` + preview shaders
- [ ] Effects stack per clip (blur, sharpen, glow, vignette, grain, chromatic aberration) with
      editable parameters
- [ ] Keyframes: position/scale/rotation/opacity/volume with curve editor
- [ ] Colour grading: exposure/contrast/saturation/temperature/wheels + LUT import (`lut3d` filter)
- [ ] Audio studio: EQ (`equalizer`), compressor (`acompressor`), limiter (`alimiter`), reverb
      (`aecho/areverb`), ducking (`sidechaincompress`), noise reduction (`afftdn`), voice enhance
      (`highpass/lowpass + acompressor + loudnorm`)
- [ ] Proxy editing (half-res proxies + toggles), background render queue
- Verification: reference-frame harness (export frame vs preview snapshot), audio filter A/B tests

## Milestone 3 — AI editor
- [ ] Local silence detection (`silencedetect`) → remove-pauses plan with preview of resulting
      timeline; filler-word removal requires transcription (labelled)
- [ ] Speech-to-text: local whisper.cpp/ONNX integration + OpenAI-compatible cloud endpoint option
      (user credentials, explicit consent dialog); word-level timestamps → animated captions
- [ ] Conversational assistant v1: maps free-text requests onto the plan IR (local rules first;
      optional LLM provider for intent parsing, disclosed)
- [ ] Long-to-short v1: scene-cut detection + ranked segments → 9:16 crops with captions
- Verification: end-to-end on sample footage with speech (EN + HI test files); plans are reviewed,
  applied atomically, and fully undoable

## Milestone 4 — AI creator
- [ ] Script-to-video: outline → scenes → narration (TTS provider or local Piper) → stock/B-roll
      suggestions → assembled timeline
- [ ] Voice studio: TTS integration, speed/pitch, voice-over recording, sync to timeline
- [ ] Generative B-roll / text-to-video via configurable external services (opt-in, disclosed)
- Verification: generate a ≥30s narrated explainer from a script, fully offline except optional TTS

## Milestone 5 — Social media studio
- [ ] Brand kit (logos, watermarks, colours, fonts, intros/outros) with multiple profiles
- [ ] Templates (parameterised project presets) + publishing packs (per-platform export bundles)
- [ ] Aspect-ratio re-targeting without destroying the original composition (safe-area aware)
- [ ] Thumbnail designer, title/description suggestions (local heuristics; optional LLM)
- Verification: one project → YouTube/Shorts/Reels/LinkedIn/Facebook export bundle

## Milestone 6 — Professional release
- [ ] Tauri desktop shell (server as sidecar), Windows installer (NSIS/MSI), FFmpeg sidecar + licence
      notices, source-offer compliance
- [ ] Performance: proxies, hardware encoder detection (NVENC/QSV/AMF), memory budgets, lazy loading
- [ ] Crash recovery, version history, project backup/restore, media relinking wizard
- [ ] Full test pass of brief §21's 18 mandatory workflows on Windows 10/11 hardware
- Verification: installer smoke-test on a clean Windows VM; recovery drill (kill during export)

## Risk register
| Risk | Mitigation |
|---|---|
| Remotion licence restricts embedding | Not a dependency of the core; only optional, user-installed integration (doc 06) |
| GPL ffmpeg sidecar (libx264) vs "LGPL claim" | Ship GPL notice + written source offer; never misstate licence (doc 06) |
| ASR quality for Hindi | Accept multiple engines; test set with EN+HI; manual-correction UI is first-class |
| Browser preview ≠ FFmpeg render | Shared transform model + reference-frame diff harness (M2) |
| Scope explosion | Milestone gates; no new milestone until previous verification evidence passes |
