# D. Database & Project Schema

## 1. SQLite (`data/studio.db`) via `node:sqlite`

```sql
CREATE TABLE IF NOT EXISTS projects (
  id          TEXT PRIMARY KEY,          -- nanoid
  name        TEXT NOT NULL,
  width       INTEGER NOT NULL DEFAULT 1920,
  height      INTEGER NOT NULL DEFAULT 1080,
  fps         REAL    NOT NULL DEFAULT 30,
  created_at  TEXT NOT NULL,             -- ISO-8601 UTC
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('video','audio','image')),
  file_name   TEXT NOT NULL,             -- original display name
  stored_path TEXT NOT NULL,             -- path under data/media/
  mime_type   TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL,
  duration_s  REAL,                      -- NULL for images
  width       INTEGER,
  height      INTEGER,
  fps         REAL,
  video_codec TEXT,
  audio_codec TEXT,
  has_audio   INTEGER NOT NULL DEFAULT 0,
  missing     INTEGER NOT NULL DEFAULT 0,-- relink flag
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exports (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  preset      TEXT NOT NULL,             -- preset id (e.g. youtube_1080p)
  output_path TEXT NOT NULL,
  state       TEXT NOT NULL CHECK (state IN ('queued','running','done','error','cancelled')),
  progress    REAL NOT NULL DEFAULT 0,   -- 0..1 from ffmpeg -progress
  error       TEXT,
  started_at  TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                  -- JSON
);
```

Indices: `assets(project_id)`, `exports(project_id, started_at)`.

## 2. Project document (`data/projects/<id>.json`, `version: 1`)

```jsonc
{
  "version": 1,
  "id": "p_ab12cd34",
  "name": "My video",
  "width": 1920, "height": 1080, "fps": 30,
  "createdAt": "2026-12-31T12:00:00.000Z",
  "updatedAt": "2026-12-31T12:05:00.000Z",
  "assets": [
    {
      "id": "a_9f8e7d6c", "kind": "video",
      "fileName": "lecture.mp4",
      "storedPath": "data/media/a_9f8e7d6c.mp4",   // relative to app root
      "mimeType": "video/mp4", "sizeBytes": 83411223,
      "duration": 62.4, "width": 1920, "height": 1080, "fps": 30,
      "videoCodec": "h264", "audioCodec": "aac", "hasAudio": true
    }
  ],
  "tracks": [
    { "id": "t_video_0", "kind": "video", "name": "V1", "locked": false, "muted": false, "hidden": false },
    { "id": "t_audio_0", "kind": "audio", "name": "A1", "locked": false, "muted": false, "hidden": false },
    { "id": "t_text_0",  "kind": "text",  "name": "Titles", "locked": false, "muted": false, "hidden": false }
  ],
  "clips": [
    {
      "id": "c_1a2b3c4d",
      "trackId": "t_video_0",
      "assetId": "a_9f8e7d6c",          // null for text clips
      "start": 0,                        // timeline seconds
      "duration": 12.5,
      "inPoint": 2.0,                    // source-relative seconds
      "type": "video",
      "transform": { "x": 0, "y": 0, "scale": 1, "rotation": 0, "opacity": 1 },
      "volume": 1, "fadeIn": 0, "fadeOut": 0,
      "text": null, "textStyle": null
    }
  ]
}
```

Invariants enforced by `core/timeline.ts` (validated before any write):
- `duration > 0`; `inPoint >= 0`; `inPoint + duration <= asset.duration` for timed assets.
- Clips on one track never overlap (`start >= prev.start + prev.duration`).
- `trackId` exists; `assetId` exists and its kind is compatible with the track kind.
- Text clips have `text != null`; media clips have a valid `assetId`.

## 3. Cache layout (`data/cache/`)

- `thumbs/<assetId>.jpg` — poster frame (t=1s or 10% in).
- `waves/<assetId>.json` — `{ peaks: number[] }` at 50 samples/second bucket.

## 4. Export presets (seeded in code, not db — simple and versioned)

`youtube_1080p`, `youtube_4k`, `shorts_1080p_vertical`, `instagram_reel`, `instagram_feed`,
`linkedin_square`, `facebook_feed`, `web_vp9`, `audio_mp3`, `audio_wav`, `gif` — each with
`{ width, height, fps, videoCodec, audioCodec, crf/bitrate, faststart }`.
