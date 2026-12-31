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

## Milestone 2 — Professional editor (core shipped 2026-12-31)
- [x] Speed 0.25–4× with source-bounded trims + setpts/atempo export + playbackRate preview
- [x] Effects stack per clip: blur (gblur), sharpen (unsharp), vignette, film grain (noise),
      colour grading (eq + colorbalance temperature) with editable parameters
- [x] Keyframes: position (overlay expressions) + volume (volume automation) — preview + export
- [x] Audio studio: EQ, compressor, limiter, reverb, noise reduction (afftdn) per clip
- [x] Proxy editing (540p proxies + endpoint); centre-crop mode for aspect re-targeting
- [ ] Transitions (fade/cross dissolve/wipe/slide/zoom/push) — next up
      (bundled FFmpeg lacks `xfade`; plan: fade-based compositing or newer FFmpeg build)
- [ ] LUT import (lut3d filter available, UI pending); scale/rotation keyframes
- Verification: reference-frame harness (export frame vs preview snapshot), audio filter A/B tests

## Milestone 3 — AI editor (core shipped 2026-12-31)
- [x] Local silence detection → remove-pauses plan; jump-cut preset (0.3s)
- [x] Speech-to-text via any OpenAI-compatible endpoint (cloud or local whisper server); user
      credentials stored locally; segments + word timestamps; captions saved as restyleable track
- [x] Filler-word removal (whole-cue detection, EN + HI lists) with one-undo-step apply
- [x] Conversational assistant v1: deterministic local intent parser → concrete actions;
      honest no-ops for unsupported requests (optional LLM intent parsing later, same IR)
- [ ] Animated caption styles (karaoke/highlight) — captions exist, styling next
- [ ] Hindi ASR quality pass with dedicated EN+HI test set (provider-dependent)
- Verification: end-to-end on sample footage with speech (EN + HI test files); plans are reviewed,
  applied atomically, and fully undoable

## Milestone 4 — AI creator (core shipped 2026-12-31)
- [x] Voice-over recording (MediaRecorder → asset → playhead placement)
- [x] AI narration via any OpenAI-compatible TTS endpoint → audio asset on timeline
- [x] Long-to-short v1: speech-density × scene-activity ranking → 15–55s proposals →
      9:16 centre-crop exports with watermark support
- [x] Scene detection (b-roll insertion points) + honest heuristic labelling
- [ ] Script-to-video assembly (outline → scenes → narration → timeline)
- [ ] Generative B-roll / text-to-video via configurable external services (opt-in, disclosed)
- Verification: generate a ≥30s narrated explainer from a script, fully offline except optional TTS

## Milestone 5 — Social media studio (core shipped 2026-12-31)
- [x] Brand kit: watermark overlay (logo, corner, opacity, scale) applied on every export
- [x] Templates: save project as template / create projects from templates
- [x] Publishing packs: sequential multi-preset exports from one composition
- [x] Aspect-ratio re-targeting (letterbox + centre-crop) without touching the original
- [x] Thumbnail designer: still-frame render from the composition → PNG download
- [ ] Multiple brand profiles; intro/outro slots; title/description suggestions
- Verification: one project → YouTube/Shorts/Reels/LinkedIn/Facebook export bundle

## Milestone 6 — Professional release (foundations shipped 2026-12-31)
- [x] Version history (20 snapshots/project) + restore; media relinking; export error capture
- [x] Proxy generation pipeline; honest hardware-encoder detection endpoint
- [x] Finished-job grace window in the runner (UI polling safety)
- [ ] Tauri desktop shell (server as sidecar), Windows installer (NSIS/MSI), FFmpeg licence notices
- [ ] Hardware encoders on Windows (NVENC/QSV/AMF) — detection is ready and truthful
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
