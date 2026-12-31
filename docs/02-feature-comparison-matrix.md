# B. Feature Comparison Matrix

Status legend: **✓ Shipped in Milestone 1** · **◐ Partial / infrastructure present** · **○ Planned** · **✗ Not our focus**

| Capability | Resolve | Premiere | CapCut | Descript | Runway | OpenCut | **Our Studio (M1)** | Target milestone |
|---|---|---|---|---|---|---|---|---|
| Local-first, no account | ✓ | ◐ | ✗ | ✗ | ✗ | ✓ | **✓** | M1 |
| Import video / audio / image | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | **✓** (real ffprobe metadata, thumbnails, waveforms) | M1 |
| Multitrack timeline | ✓ | ✓ | ✓ | ◐ | ✗ | ✓ | **✓** (V/A tracks, drag, move, trim, split, delete, duplicate) | M1 |
| Real-time preview + scrubbing | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | **✓** (media-element compositor, play/pause, frame step, zoom) | M1 |
| Trim / split / ripple | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ | **✓** (pure, tested operations) | M1 |
| Undo / redo | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | **✓** | M1 |
| Save / reopen project | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | **✓** (SQLite + JSON document) | M1 |
| MP4 export (real FFmpeg) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | **✓** (H.264/AAC, real `-progress`, cancel) | M1 |
| Transitions (fade/dissolve/wipe…) | ✓ | ✓ | ✓ | ◐ | ◐ | ◐ | **○** | M2 |
| Effects / blur / glow / grain | ✓ | ✓ | ✓ | ◐ | ✓ | ◐ | **○** | M2 |
| Keyframes + animation | ✓ | ✓ | ✓ | ◐ | ◐ | ✓ | **○** | M2 |
| Advanced colour grading + LUT | ✓ | ✓ | ◐ | ◐ | ◐ | ◐ | **○** | M2 |
| Audio EQ / compressor / ducking / noise reduction | ✓ | ✓ | ◐ | ◐ | ◐ | ◐ | **○** (volume/fade/mute in M1) | M2 |
| Automatic captions / ASR (EN + HI) | ◐ | ◐ | ✓ | ✓ | ◐ | ✓ | **○** (SRT/VTT import in M1) | M3 |
| Silence / filler removal | ✗ | ◐ | ◐ | ✓ | ✗ | ✓ | **◐** (local silence detection planned; rule-based planner scaffold) | M3 |
| Conversational editing assistant | ✗ | ✗ | ◐ | ✓ | ✓ | ◐ | **◐** (plan-only, clearly labelled local rules) | M3 |
| Script-to-video / AI narration / B-roll | ✗ | ✗ | ◐ | ◐ | ✓ | ◐ | **○** (provider-independent, opt-in) | M4 |
| Long-to-short generator | ✗ | ✗ | ✓ | ✓ | ◐ | ✓ | **○** | M4 |
| Brand kit + templates + social presets | ◐ | ◐ | ✓ | ◐ | ◐ | ◐ | **◐** (export presets table in M1) | M5 |
| Proxy / waveform / thumbnail caching | ✓ | ✓ | ◐ | ◐ | ◐ | ◐ | **◐** (thumbnail + waveform cache on disk) | M1 → M6 |
| Windows installer + recovery | ✓ | ✓ | ◐ | ◐ | ✗ | ◐ | **○** | M6 |

## Milestone 1 acceptance trace

| Requirement from brief | Implementation in this repo |
|---|---|
| Import video/audio/image | `POST /api/media/import` → ffprobe → `MediaAsset` with duration, dimensions, fps, codecs, thumbnail, waveform peaks |
| Place media on timeline | drag from Media Library onto tracks, or click `+` button; overlap-safe placement |
| Preview | `<Preview>` renders active video/image clips with HTML5 media elements + transforms; play/pause, frame step, seek, zoom, aspect ratio, safe guides |
| Trim / split | left/right trim handles with pointer capture; `S` key or split button at playhead; pure functions in `src/core/timeline.ts` |
| Audio | separate audio tracks, volume/fade/mute, waveform display, audio-only media |
| MP4 export | `POST /api/export` → real FFmpeg `filter_complex` → `-progress pipe:1`, cancel, error reporting |
| Save / reopen | SQLite (`data/studio.db`) + project JSON snapshots in `data/projects/` |
| Undo / redo | `src/core/history.ts` with bounded stack, keyboard `Ctrl+Z` / `Ctrl+Shift+Z` |
| Handle corrupted media | ffprobe failure returns structured 422 error + user-visible toast; project detects missing files |
