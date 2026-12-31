# F. Dependency & Licence Assessment

Rule (brief §1, §23.6): study public projects, respect licences, copy no proprietary code or
assets. Everything in `src/`, `server/`, `web/` is original implementation.

## 1. Runtime dependencies (Milestone 1)

| Package | Version | Licence | Use | Risk / notes |
|---|---|---|---|---|
| `@ffmpeg-installer/ffmpeg` | 1.1.0 | Ships upstream FFmpeg binary | Encode/decode engine | Binary is **GPLv3** (built with `--enable-gpl`, includes libx264). Distribution must include GPL notice + source offer (below). |
| `@ffprobe-installer/ffprobe` | 2.1.2 | Ships upstream FFprobe binary | Media probing | Same GPL situation as ffmpeg binary. |
| `express` | 5.x | MIT | HTTP API | — |
| `multer` | 2.x | MIT | Upload handling | Kept on patched 2.x line (1.x has advisories). |
| `react`, `react-dom` | 18.3 | MIT | UI | — |
| `lucide-react` | 0.4xx | ISC | UI icons | — |
| `node:sqlite` | Node 22 built-in | MIT (Node) | Projects DB | Zero native-build dependency — chosen over better-sqlite3 for portability. |
| Vite, TypeScript, tsx, vitest, concurrently, @types/* | dev | MIT | Tooling | Dev-only. |

## 2. FFmpeg binary licence handling (binding decision)

The bundled static FFmpeg (johnvansickle build) is compiled with `--enable-gpl` (libx264, libx265,
libxvid, libvidstab, frei0r present) → **GPLv2+ overall** ([FFmpeg LICENSE.md](https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md),
[ffmpeg.org/legal](https://ffmpeg.org/legal.html)). Known trap: projects claiming "LGPL only"
while shipping a GPL/libx264 build ([example issue](https://github.com/FisiFla/replayed/issues/27)).

Therefore, when we distribute installers (Milestone 6):
1. Include FFmpeg's `LICENSE`/`COPYING.GPLv3` text and an "About → Licences" screen listing it.
2. Provide a written offer + download link to the exact FFmpeg source used (johnvansickle sources
   page) in the EULA/about screen.
3. State plainly in the about box: "This application uses FFmpeg, licensed under GPLv3".
4. Alternative documented build path: an LGPL build without `--enable-gpl` (no libx264/x265) for
   restrictive deployments — codec support degrades to VP9/AV1/AAC; documented in packaging docs.

## 3. Referenced open-source projects — what we learned vs. took

| Project | Licence | Taken | Not taken |
|---|---|---|---|
| OpenCut (`opencut-app/editor`) | MIT [1](https://github.com/opencut-app/opencut) | Architectural ideas only: versioned project schema, command-pattern undo, non-destructive doc | No code copied; no UI assets |
| Remotion | Remotion License (free ≤3-person orgs) [1](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) [4](https://www.remotion.dev/pricing) | Concept of programmatic templates | **Not a dependency** of the core editor (embedding render engines in video apps requires company licence) |
| FFmpeg | LGPL/GPL depending on build | Invoked as external binary via CLI | No source vendoring |
| OpenCut (AGPL fork) | AGPL-3.0 [4](https://github.com/justanwarul/opencut) | Feature inspiration only | No code contact |

## 4. AI providers (Milestone 3/4)

- **Local (free, offline, default)**: FFmpeg DSP analysis; whisper.cpp / ONNX models planned —
  model licences checked before bundling; users download models explicitly.
- **Cloud (optional)**: user supplies their own API credentials; stored locally (0600); explicit
  consent dialog before any media leaves the machine; provider list is pluggable. No free-tier
  promises are made in-product.

## 5. Our licence

Repository is proprietary to its owner until the owner chooses; third-party licences above are
respected regardless. A `THIRD-PARTY-NOTICES.md` must accompany any distribution (added M6).
