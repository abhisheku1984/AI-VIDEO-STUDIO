/**
 * SQLite persistence via node:sqlite (Node 22 built-in, no native build step).
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { MediaAsset, ProjectDocument } from '../src/core/timeline.js';

export interface ProjectRow {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  created_at: string;
  updated_at: string;
}

export interface ExportRow {
  id: string;
  project_id: string;
  preset: string;
  output_path: string;
  state: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export class Store {
  private db: DatabaseSync;

  constructor(public readonly dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'studio.db'));
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        width INTEGER NOT NULL DEFAULT 1920,
        height INTEGER NOT NULL DEFAULT 1080,
        fps REAL NOT NULL DEFAULT 30,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('video','audio','image')),
        file_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        duration_s REAL,
        width INTEGER,
        height INTEGER,
        fps REAL,
        video_codec TEXT,
        audio_codec TEXT,
        has_audio INTEGER NOT NULL DEFAULT 0,
        missing INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS exports (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        preset TEXT NOT NULL,
        output_path TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('queued','running','done','error','cancelled')),
        progress REAL NOT NULL DEFAULT 0,
        error TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id);
      CREATE INDEX IF NOT EXISTS idx_exports_project ON exports(project_id, started_at);
    `);
  }

  listProjects(): ProjectRow[] {
    return this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as unknown as ProjectRow[];
  }

  upsertProject(doc: ProjectDocument): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO projects (id, name, width, height, fps, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, width=excluded.width,
           height=excluded.height, fps=excluded.fps, updated_at=excluded.updated_at`,
      )
      .run(doc.id, doc.name, doc.width, doc.height, doc.fps, doc.createdAt, now);
  }

  getProject(id: string): ProjectRow | undefined {
    return this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as unknown as ProjectRow | undefined;
  }

  deleteProject(id: string): void {
    this.db.prepare('DELETE FROM assets WHERE project_id = ?').run(id);
    this.db.prepare('DELETE FROM exports WHERE project_id = ?').run(id);
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  }

  insertAssets(projectId: string, assets: MediaAsset[]): void {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO assets (id, project_id, kind, file_name, stored_path, mime_type, size_bytes,
        duration_s, width, height, fps, video_codec, audio_codec, has_audio, missing, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    );
    for (const a of assets) {
      stmt.run(
        a.id, projectId, a.kind, a.fileName, a.storedPath, a.mimeType, a.sizeBytes,
        a.duration ?? null, a.width ?? null, a.height ?? null, a.fps ?? null,
        a.videoCodec ?? null, a.audioCodec ?? null, a.hasAudio ? 1 : 0, new Date().toISOString(),
      );
    }
  }

  listAssets(projectId: string): MediaAsset[] {
    const rows = this.db
      .prepare('SELECT * FROM assets WHERE project_id = ?')
      .all(projectId) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as string,
      kind: r.kind as MediaAsset['kind'],
      fileName: r.file_name as string,
      storedPath: r.stored_path as string,
      mimeType: r.mime_type as string,
      sizeBytes: Number(r.size_bytes),
      duration: r.duration_s === null || r.duration_s === undefined ? undefined : Number(r.duration_s),
      width: r.width === null || r.width === undefined ? undefined : Number(r.width),
      height: r.height === null || r.height === undefined ? undefined : Number(r.height),
      fps: r.fps === null || r.fps === undefined ? undefined : Number(r.fps),
      videoCodec: (r.video_codec as string) ?? undefined,
      audioCodec: (r.audio_codec as string) ?? undefined,
      hasAudio: Number(r.has_audio) === 1,
      missing: Number(r.missing) === 1,
    }));
  }

  setAssetMissing(assetId: string, missing: boolean): void {
    this.db.prepare('UPDATE assets SET missing = ? WHERE id = ?').run(missing ? 1 : 0, assetId);
  }

  createExport(row: ExportRow): void {
    this.db
      .prepare(
        `INSERT INTO exports (id, project_id, preset, output_path, state, progress, error, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.project_id, row.preset, row.output_path, row.state, row.progress, row.error, row.started_at, row.finished_at);
  }

  updateExport(id: string, patch: Partial<Pick<ExportRow, 'state' | 'progress' | 'error' | 'finished_at' | 'output_path'>>): void {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (patch.state !== undefined) { sets.push('state = ?'); vals.push(patch.state); }
    if (patch.progress !== undefined) { sets.push('progress = ?'); vals.push(patch.progress); }
    if (patch.error !== undefined) { sets.push('error = ?'); vals.push(patch.error); }
    if (patch.finished_at !== undefined) { sets.push('finished_at = ?'); vals.push(patch.finished_at); }
    if (patch.output_path !== undefined) { sets.push('output_path = ?'); vals.push(patch.output_path); }
    if (!sets.length) return;
    vals.push(id);
    this.db.prepare(`UPDATE exports SET ${sets.join(', ')} WHERE id = ?`).run(...(vals as never[]));
  }

  listExports(projectId: string): ExportRow[] {
    return this.db
      .prepare('SELECT * FROM exports WHERE project_id = ? ORDER BY started_at DESC')
      .all(projectId) as unknown as ExportRow[];
  }

  getSetting(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  close(): void {
    this.db.close();
  }
}
