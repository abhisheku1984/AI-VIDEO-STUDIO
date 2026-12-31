/**
 * THE LEARNING HUB – AI VIDEO STUDIO — API server (Node 22 + Express 5).
 * Local-first: everything under data/. No telemetry, no external calls except
 * user-configured AI providers (none wired by default).
 */
import express from 'express';
import multer from 'multer';
import { createReadStream, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './db.js';
import { MediaProbeError, generateThumbnail, generateWaveform, probeMedia } from './media.js';
import { FFMPEG_PATH, FFPROBE_PATH, run } from './ffmpeg-bin.js';
import { ExportRunner, planRender, RenderPlanError } from './render.js';
import { buildSilencePlan, applyPlan, AIPlan } from './ai.js';
import { getPreset, EXPORT_PRESETS } from '../src/core/presets.js';
import { parseSubtitles, toSrt, toVtt } from '../src/core/subtitles.js';
import { createDocument, makeId, type MediaAsset, type ProjectDocument } from '../src/core/timeline.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.STUDIO_DATA_DIR
  ? path.resolve(process.env.STUDIO_DATA_DIR)
  : path.join(ROOT, 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const CACHE_DIR = path.join(DATA_DIR, 'cache');
const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
for (const d of [DATA_DIR, MEDIA_DIR, PROJECTS_DIR, CACHE_DIR, path.join(CACHE_DIR, 'thumbs'), path.join(CACHE_DIR, 'waves'), EXPORTS_DIR]) {
  mkdirSync(d, { recursive: true });
}

const store = new Store(DATA_DIR);
const runner = new ExportRunner();

const app = express();
app.use(express.json({ limit: '64mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
});

function absFromStored(storedPath: string): string {
  // resolve strictly inside DATA_DIR / media (path traversal guard)
  const abs = path.resolve(ROOT, storedPath);
  if (!abs.startsWith(MEDIA_DIR)) throw new Error('Invalid media path');
  return abs;
}

function assetDocFromDb(projectId: string): MediaAsset[] {
  return store.listAssets(projectId);
}

function projectFilePath(id: string): string {
  return path.join(PROJECTS_DIR, `${id}.json`);
}

function saveDoc(doc: ProjectDocument): void {
  doc.updatedAt = new Date().toISOString();
  writeFileSync(projectFilePath(doc.id), JSON.stringify(doc), 'utf8');
  store.upsertProject(doc);
  store.insertAssets(doc.id, doc.assets);
}

function loadDoc(id: string): ProjectDocument {
  const file = projectFilePath(id);
  if (!existsSync(file)) throw new Error('Project not found');
  const doc = JSON.parse(readFileSync(file, 'utf8')) as ProjectDocument;
  // missing-media detection (never silent)
  for (const asset of doc.assets) {
    const abs = absFromStored(asset.storedPath);
    const missing = !existsSync(abs);
    if (missing !== Boolean(asset.missing)) {
      asset.missing = missing;
      store.setAssetMissing(asset.id, missing);
    }
  }
  return doc;
}

const jobs: Record<string, unknown> = {};
void jobs;

// ---------- health & info ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'THE LEARNING HUB – AI VIDEO STUDIO', version: '0.1.0', milestone: 1 });
});

app.get('/api/system/info', async (_req, res) => {
  const ff = await run(FFMPEG_PATH, ['-version'], 15_000);
  res.json({
    ffmpegVersion: ff.stdout.split('\n')[0] ?? 'unknown',
    ffmpegLicence: (ff.stdout.match(/License[^\n]*/)?.[0] ?? '').trim(),
    ffmpegPath: FFMPEG_PATH,
    ffprobePath: FFPROBE_PATH,
    dataDir: DATA_DIR,
    presets: EXPORT_PRESETS,
  });
});

// ---------- media import ----------
app.post('/api/media/import', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  const assetId = makeId('a');
  const ext = path.extname(originalName).toLowerCase() || '.bin';
  const storedAbs = path.join(MEDIA_DIR, `${assetId}${ext}`);
  const storedRel = path.relative(ROOT, storedAbs);
  try {
    writeFileSync(storedAbs, req.file.buffer);
    const probe = await probeMedia(storedAbs, originalName);
    const asset: MediaAsset = {
      id: assetId,
      kind: probe.kind,
      fileName: originalName,
      storedPath: storedRel,
      mimeType: probe.mimeType,
      sizeBytes: req.file.size,
      duration: probe.duration,
      width: probe.width,
      height: probe.height,
      fps: probe.fps,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      hasAudio: probe.hasAudio,
    };
    // caches (best-effort; regenerate on demand if missing)
    const thumbOk = await generateThumbnail(storedAbs, path.join(CACHE_DIR, 'thumbs', `${assetId}.jpg`), probe.kind, probe.duration);
    if (probe.hasAudio && probe.duration) {
      await generateWaveform(storedAbs, path.join(CACHE_DIR, 'waves', `${assetId}.json`), probe.duration);
    }
    res.json({ asset, thumbnailReady: thumbOk });
  } catch (err) {
    try { unlinkSync(storedAbs); } catch { /* already gone */ }
    if (err instanceof MediaProbeError) {
      return res.status(422).json({ error: err.userMessage, detail: err.message });
    }
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: 'Import failed', detail: message });
  }
});

app.get('/api/media/:assetId/file', (req, res) => {
  try {
    const asset = findAssetGlobal(req.params.assetId);
    if (!asset) return res.status(404).json({ error: 'Unknown asset' });
    const abs = absFromStored(asset.storedPath);
    if (!existsSync(abs)) return res.status(404).json({ error: 'Media file missing on disk' });
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.sendFile(abs, (err) => {
      if (err && !res.headersSent) res.status(500).end();
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unknown error' });
  }
});

app.get('/api/media/:assetId/thumb', (req, res) => {
  const p = path.join(CACHE_DIR, 'thumbs', `${req.params.assetId}.jpg`);
  if (existsSync(p)) return res.sendFile(p);
  res.status(404).end();
});

app.get('/api/media/:assetId/wave', (req, res) => {
  const p = path.join(CACHE_DIR, 'waves', `${req.params.assetId}.json`);
  if (existsSync(p)) return res.sendFile(p);
  res.status(404).end();
});

app.post('/api/media/:assetId/relink', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const asset = findAssetGlobal(String(req.params.assetId));
  if (!asset) return res.status(404).json({ error: 'Unknown asset' });
  const abs = absFromStored(asset.storedPath);
  writeFileSync(abs, req.file.buffer);
  try {
    const probe = await probeMedia(abs, asset.fileName);
    store.setAssetMissing(asset.id, false);
    await generateThumbnail(abs, path.join(CACHE_DIR, 'thumbs', `${asset.id}.jpg`), probe.kind, probe.duration);
    if (probe.hasAudio && probe.duration) {
      await generateWaveform(abs, path.join(CACHE_DIR, 'waves', `${asset.id}.json`), probe.duration);
    }
    res.json({ ok: true });
  } catch (err) {
    store.setAssetMissing(asset.id, true);
    res.status(422).json({ error: err instanceof MediaProbeError ? err.userMessage : 'Relink failed: file does not match' });
  }
});

function findAssetGlobal(assetId: string): MediaAsset | undefined {
  const rows = store.listProjects();
  for (const p of rows) {
    const assets = store.listAssets(p.id);
    const found = assets.find((a) => a.id === assetId);
    if (found) return found;
  }
  return undefined;
}

// ---------- projects ----------
app.post('/api/projects', (req, res) => {
  const { name, width, height, fps } = req.body as { name?: string; width?: number; height?: number; fps?: number };
  const doc = createDocument(name && name.trim() ? name.trim() : 'Untitled project', {
    width: width ?? 1920,
    height: height ?? 1080,
    fps: fps ?? 30,
  });
  saveDoc(doc);
  res.json(doc);
});

app.get('/api/projects', (_req, res) => {
  res.json(store.listProjects());
});

app.get('/api/projects/:id', (req, res) => {
  try {
    res.json(loadDoc(req.params.id));
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Not found' });
  }
});

app.put('/api/projects/:id/doc', (req, res) => {
  const doc = req.body as ProjectDocument;
  if (!doc || doc.id !== req.params.id) {
    return res.status(400).json({ error: 'Document id mismatch' });
  }
  try {
    saveDoc(doc);
    res.json({ ok: true, updatedAt: doc.updatedAt });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Save failed' });
  }
});

app.delete('/api/projects/:id', (req, res) => {
  try {
    store.deleteProject(req.params.id);
    const f = projectFilePath(req.params.id);
    if (existsSync(f)) unlinkSync(f);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Delete failed' });
  }
});

app.post('/api/projects/:id/duplicate', (req, res) => {
  try {
    const src = loadDoc(req.params.id);
    const copy: ProjectDocument = JSON.parse(JSON.stringify(src));
    copy.id = makeId('p');
    copy.name = `${src.name} (copy)`;
    copy.createdAt = new Date().toISOString();
    copy.updatedAt = copy.createdAt;
    saveDoc(copy);
    res.json(copy);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Duplicate failed' });
  }
});

// ---------- export ----------
app.get('/api/presets', (_req, res) => {
  res.json(EXPORT_PRESETS);
});

app.post('/api/projects/:id/export', async (req, res) => {
  const { presetId, aspectOverride } = (req.body ?? {}) as { presetId?: string; aspectOverride?: { width: number; height: number } };
  const preset = getPreset(presetId ?? '');
  if (!preset) return res.status(400).json({ error: `Unknown preset ${presetId}` });
  let doc: ProjectDocument;
  try {
    doc = loadDoc(req.params.id);
  } catch (err) {
    return res.status(404).json({ error: err instanceof Error ? err.message : 'Not found' });
  }
  const effective = aspectOverride ? { ...preset, width: aspectOverride.width, height: aspectOverride.height } : preset;
  try {
    const planned = await planRender(doc, effective);
    const jobId = randomUUID();
    const outputPath = path.join(EXPORTS_DIR, `${doc.name.replace(/[^\w\- ]+/g, '_')}_${effective.id}_${jobId.slice(0, 8)}.${effective.container}`);
    store.createExport({
      id: jobId,
      project_id: doc.id,
      preset: effective.id,
      output_path: outputPath,
      state: 'running',
      progress: 0,
      error: null,
      started_at: new Date().toISOString(),
      finished_at: null,
    });
    runner.start(
      jobId,
      planned,
      outputPath,
      doc.id,
      effective.id,
      (job) => {
        store.updateExport(job.id, { state: job.state === 'running' ? 'running' : job.state, progress: job.progress });
      },
      (job) => {
        store.updateExport(job.id, {
          state: job.state,
          progress: job.progress,
          error: job.error ?? null,
          finished_at: new Date().toISOString(),
        });
      },
    );
    res.json({ jobId, estimated: estimateSize(doc, effective), command: planned.args.join(' '), args: planned.args });
  } catch (err) {
    if (err instanceof RenderPlanError) return res.status(422).json({ error: err.message });
    res.status(500).json({ error: err instanceof Error ? err.message : 'Export planning failed' });
  }
});

function estimateSize(doc: ProjectDocument, preset: { videoBitrate?: number; audioBitrate?: number }): number | null {
  if (!preset.videoBitrate && !preset.audioBitrate) return null;
  const dur = Math.max(...doc.clips.map((c) => c.start + c.duration), 0);
  const rate = (preset.videoBitrate ?? 0) + (preset.audioBitrate ?? 0);
  return Math.round((rate / 8) * dur);
}

app.get('/api/export/jobs/:id', (req, res) => {
  const job = runner.get(req.params.id);
  if (job) return res.json(job);
  res.status(404).json({ error: 'Job not found or finished' });
});

app.delete('/api/export/jobs/:id', (req, res) => {
  const ok = runner.cancel(req.params.id);
  if (!ok) return res.status(404).json({ error: 'No running job with that id' });
  res.json({ ok: true });
});

app.get('/api/projects/:id/exports', (req, res) => {
  res.json(store.listExports(req.params.id));
});

app.get('/api/exports/:id/file', (req, res) => {
  const rows = store.listProjects();
  for (const p of rows) {
    const found = store.listExports(p.id).find((e) => e.id === req.params.id);
    if (found && existsSync(found.output_path)) {
      res.setHeader('Content-Type', 'application/octet-stream');
      return res.sendFile(found.output_path);
    }
  }
  res.status(404).json({ error: 'Export not found' });
});

// ---------- subtitles ----------
app.post('/api/subtitles/export', (req, res) => {
  const doc = req.body.doc as ProjectDocument;
  if (!doc) return res.status(400).json({ error: 'Missing doc' });
  const cues = doc.clips
    .filter((c) => c.type === 'text')
    .sort((a, b) => a.start - b.start)
    .map((c) => ({ start: c.start, end: c.start + c.duration, text: c.text ?? '' }));
  const format = (req.query.format === 'vtt' ? 'vtt' : 'srt');
  const body = format === 'vtt' ? toVtt(cues) : toSrt(cues);
  res.setHeader('Content-Type', format === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${doc.name}.${format}"`);
  res.send(body);
});

app.post('/api/subtitles/parse', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  try {
    const text = Buffer.from(req.file.buffer).toString('utf8');
    const cues = parseSubtitles(text);
    res.json({ cues, count: cues.length });
  } catch (err) {
    res.status(422).json({ error: err instanceof Error ? err.message : 'Parse failed' });
  }
});

// ---------- AI (local, rule-based; honestly labelled) ----------
app.post('/api/ai/silence-plan', async (req, res) => {
  const { doc, assetId, noiseDb, minSilence, padding } = req.body as {
    doc: ProjectDocument; assetId: string; noiseDb?: number; minSilence?: number; padding?: number;
  };
  if (!doc || !assetId) return res.status(400).json({ error: 'Missing doc or assetId' });
  try {
    const plan = await buildSilencePlan({ doc, assetId, noiseDb, minSilence, padding });
    res.json(plan);
  } catch (err) {
    res.status(422).json({ error: err instanceof Error ? err.message : 'Analysis failed' });
  }
});

app.post('/api/ai/apply-plan', (req, res) => {
  const { doc, plan } = req.body as { doc: ProjectDocument; plan: AIPlan };
  if (!doc || !plan) return res.status(400).json({ error: 'Missing doc or plan' });
  const result = applyPlan(doc, plan);
  res.json({ doc: result.doc, applied: result.applied });
});

// ---------- production static ----------
const webDist = path.join(ROOT, 'web', 'dist');
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

// error handler
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : 'Unknown server error';
  res.status(500).json({ error: message });
});

const PORT = Number(process.env.PORT ?? 8787);
if (process.env.STUDIO_NO_LISTEN !== '1') {
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`THE LEARNING HUB – AI VIDEO STUDIO API listening on http://0.0.0.0:${PORT}`);
    console.log(`FFmpeg: ${FFMPEG_PATH}`);
    console.log(`Data dir: ${DATA_DIR}`);
  });
  server.on('error', (err) => {
    console.error(`FATAL: API server could not bind port ${PORT}:`, err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

export { app, store };
