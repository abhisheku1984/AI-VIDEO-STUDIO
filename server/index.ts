/**
 * THE LEARNING HUB – AI VIDEO STUDIO — API server (Node 22 + Express 5).
 * Local-first: everything under data/. No telemetry, no external calls except
 * user-configured AI providers (none wired by default).
 */
import express from 'express';
import multer from 'multer';
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './db.js';
import { MediaProbeError, generateThumbnail, generateWaveform, generateProxy, probeMedia } from './media.js';
import { FFMPEG_PATH, FFPROBE_PATH, run } from './ffmpeg-bin.js';
import { ExportRunner, planRender, RenderPlanError, availableEncoders, resolveEncoder } from './render.js';
import { buildSilencePlan, applyPlan, AIPlan, detectSilence } from './ai.js';
import { getProviders, setProviders, transcribeAudio, ttsToFile, findFillerCues, ProviderError, AiProviders } from './providers.js';
import { parseAssistantMessage } from './assistant.js';
import { analyzeForShorts, detectSceneCuts } from './shorts.js';
import { getPreset, EXPORT_PRESETS } from '../src/core/presets.js';
import { parseSubtitles, toSrt, toVtt } from '../src/core/subtitles.js';
import { addClip, createDocument, makeId, updateClipProps, type MediaAsset, type ProjectDocument } from '../src/core/timeline.js';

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
// API responses must never be cached (project docs, lists and job states change constantly)
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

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
  const file = projectFilePath(doc.id);
  // version history: keep last 20 distinct snapshots for recovery (Milestone 6)
  if (existsSync(file)) {
    const historyDir = path.join(DATA_DIR, 'history', doc.id);
    mkdirSync(historyDir, { recursive: true });
    const versions = existsSync(historyDir) ? readdirSync(historyDir).sort().reverse() : [];
    const prev = versions.length ? readFileSync(path.join(historyDir, versions[0]), 'utf8') : '';
    const next = readFileSync(file, 'utf8');
    if (prev !== next) {
      writeFileSync(path.join(historyDir, `${Date.now()}.json`), next, 'utf8');
      const all = readdirSync(historyDir).sort().reverse();
      for (const old of all.slice(20)) unlinkSync(path.join(historyDir, old));
    }
  }
  writeFileSync(file, JSON.stringify(doc), 'utf8');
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

// Sample project: generates real media locally with FFmpeg, imports it through the
// same probe/thumbnail/waveform pipeline as uploads, and builds a small edit so a
// first-time user can immediately play, edit and export something real.
async function importGeneratedFile(fileName: string, abs: string): Promise<MediaAsset> {
  const assetId = makeId('a');
  const probe = await probeMedia(abs, fileName);
  const asset: MediaAsset = {
    id: assetId,
    kind: probe.kind,
    fileName,
    storedPath: path.relative(ROOT, abs),
    mimeType: probe.mimeType,
    sizeBytes: statSync(abs).size,
    duration: probe.duration,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
    hasAudio: probe.hasAudio,
  };
  await generateThumbnail(abs, path.join(CACHE_DIR, 'thumbs', `${assetId}.jpg`), probe.kind, probe.duration);
  if (probe.hasAudio && probe.duration) {
    await generateWaveform(abs, path.join(CACHE_DIR, 'waves', `${assetId}.json`), probe.duration);
  }
  return asset;
}

app.post('/api/sample-project', async (_req, res) => {
  try {
    const stamp = Date.now();
    const genA = path.join(MEDIA_DIR, `sample-fractal-${stamp}.mp4`);
    const genB = path.join(MEDIA_DIR, `sample-cells-${stamp}.mp4`);
    await run(FFMPEG_PATH, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'mandelbrot=s=960x540:rate=24:end_scale=0.002', '-f', 'lavfi', '-i', 'sine=frequency=523:duration=6', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', genA], 90_000);
    await run(FFMPEG_PATH, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'life=s=1280x720:rate=24:mold=10:life_color=#38bdf8:death_color=#1e293b', '-f', 'lavfi', '-i', 'sine=frequency=392:duration=6', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', genB], 90_000);
    const assetA = await importGeneratedFile('sample-fractal.mp4', genA);
    const assetB = await importGeneratedFile('sample-cells.mp4', genB);

    const doc = createDocument('Sample — Learning Hub Demo', { width: 1280, height: 720, fps: 30 });
    doc.assets.push(assetA, assetB);
    const videoTrack = doc.tracks.find((t) => t.kind === 'video')!;
    const textTrack = doc.tracks.find((t) => t.kind === 'text')!;
    const c1 = addClip(doc, { trackId: videoTrack.id, assetId: assetA.id, type: 'video', start: 0, duration: 3 });
    updateClipProps(doc, c1.id, { fadeIn: 0.6 });
    const c2 = addClip(doc, { trackId: videoTrack.id, assetId: assetB.id, type: 'video', start: 3, duration: 3 });
    updateClipProps(doc, c2.id, { fadeOut: 0.8, filters: { saturation: 1.25, contrast: 1.1 } });
    const title = addClip(doc, { trackId: textTrack.id, type: 'text', text: 'THE LEARNING HUB', start: 0.4, duration: 2.2 });
    updateClipProps(doc, title.id, { textStyle: { fontSize: 88, color: '#ffffff', bold: true, align: 'center' }, fadeIn: 0.3, fadeOut: 0.3 });
    const sub = addClip(doc, { trackId: textTrack.id, type: 'text', text: 'Edit · Create · Learn', start: 2.6, duration: 2.4 });
    updateClipProps(doc, sub.id, { textStyle: { fontSize: 44, color: '#fbbf24', align: 'center' }, fadeIn: 0.3, fadeOut: 0.4 });
    saveDoc(doc);
    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Sample project failed' });
  }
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

// POST alias so the browser can flush a save via navigator.sendBeacon on tab close
app.post('/api/projects/:id/doc', (req, res) => {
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
  const { presetId, aspectOverride, cropMode, encoder, still } = (req.body ?? {}) as {
    presetId?: string;
    aspectOverride?: { width: number; height: number };
    cropMode?: 'letterbox' | 'crop';
    encoder?: string;
    still?: { time: number; size?: { width: number; height: number } };
  };
  const preset = getPreset(presetId ?? '');
  if (!preset) return res.status(400).json({ error: `Unknown preset ${presetId}` });
  let doc: ProjectDocument;
  try {
    doc = loadDoc(req.params.id);
  } catch (err) {
    return res.status(404).json({ error: err instanceof Error ? err.message : 'Not found' });
  }
  const effective = aspectOverride ? { ...preset, width: aspectOverride.width, height: aspectOverride.height } : preset;
  const encoderId = await resolveEncoder(encoder);
  try {
    const planned = await planRender(doc, effective, { cropMode, encoder: encoderId, still });
    const jobId = randomUUID();
    const outputPath = options_still_output_path(doc, effective, jobId, still);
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

function options_still_output_path(doc: ProjectDocument, effective: { id: string; container: string }, jobId: string, still?: { time: number }): string {
  const ext = still ? 'png' : effective.container;
  return path.join(EXPORTS_DIR, `${doc.name.replace(/[^\w\- ]+/g, '_')}_${effective.id}_${jobId.slice(0, 8)}.${ext}`);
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

// ---------- AI providers (user-configured, local-first; nothing leaves the machine unconfigured) ----------
app.get('/api/settings/ai', (req, res) => {
  const providers = getProviders(store);
  res.json({ asr: providers.asr ? { baseUrl: providers.asr.baseUrl, model: providers.asr.model, language: providers.asr.language, configured: true } : { configured: false }, tts: providers.tts ? { baseUrl: providers.tts.baseUrl, model: providers.tts.model, voice: providers.tts.voice, configured: true } : { configured: false } });
});

app.put('/api/settings/ai', (req, res) => {
  const { asr, tts } = (req.body ?? {}) as { asr?: { baseUrl?: string; apiKey?: string; model?: string; language?: string } | null; tts?: { baseUrl?: string; apiKey?: string; model?: string; voice?: string; speed?: number } | null };
  const current = getProviders(store);
  const next: AiProviders = {
    asr: asr === null ? undefined : asr ? { baseUrl: String(asr.baseUrl ?? ''), apiKey: asr.apiKey, model: String(asr.model ?? 'whisper-1'), language: asr.language } : current.asr,
    tts: tts === null ? undefined : tts ? { baseUrl: String(tts.baseUrl ?? ''), apiKey: tts.apiKey, model: String(tts.model ?? 'tts-1'), voice: String(tts.voice ?? 'alloy'), speed: tts.speed } : current.tts,
  };
  setProviders(store, next);
  res.json({ ok: true });
});

// ---------- transcription (any OpenAI-compatible ASR endpoint) ----------
app.post('/api/ai/transcribe', async (req, res) => {
  const { assetId, saveCuesToProject } = (req.body ?? {}) as { assetId?: string; saveCuesToProject?: string };
  if (!assetId) return res.status(400).json({ error: 'Missing assetId' });
  const { asr } = getProviders(store);
  if (!asr?.baseUrl) {
    return res.status(400).json({
      error: 'No transcription provider configured. Add one in Settings → AI providers (any OpenAI-compatible endpoint works — cloud or a local whisper.cpp/faster-whisper server). Nothing is uploaded until a provider is configured and you run this command.',
    });
  }
  const asset = findAssetGlobal(assetId);
  if (!asset) return res.status(404).json({ error: 'Unknown asset' });
  const abs = absFromStored(asset.storedPath);
  if (!existsSync(abs)) return res.status(404).json({ error: 'Media file missing on disk' });
  try {
    const transcript = await transcribeAudio(abs, asset.fileName, asr);
    const fillers = findFillerCues(transcript.cues);
    let cuesSaved = false;
    if (saveCuesToProject && transcript.cues.length) {
      try {
        const doc = loadDoc(saveCuesToProject);
        doc.assets.push(asset);
        const textTrack = doc.tracks.find((t) => t.kind === 'text') ?? createDocument('tmp').tracks[0];
        void textTrack;
        const { createTrack } = await import('../src/core/timeline.js');
        const track = createTrack(doc, 'text', `Captions ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
        const { addClip } = await import('../src/core/timeline.js');
        for (const cue of transcript.cues) {
          addClip(doc, { trackId: track.id, type: 'text', text: cue.text, start: cue.start, duration: Math.max(0.3, cue.end - cue.start) });
        }
        saveDoc(doc);
        cuesSaved = true;
      } catch (err) {
        return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save captions to project' });
      }
    }
    res.json({ text: transcript.text, language: transcript.language, cues: transcript.cues, words: transcript.words ?? [], fillerCues: fillers, cuesSaved });
  } catch (err) {
    if (err instanceof ProviderError) return res.status(502).json({ error: err.userMessage, detail: err.message });
    res.status(500).json({ error: err instanceof Error ? err.message : 'Transcription failed' });
  }
});

// ---------- text-to-speech narration (any OpenAI-compatible TTS endpoint) ----------
app.post('/api/ai/tts', async (req, res) => {
  const { text } = (req.body ?? {}) as { text?: string };
  if (!text?.trim()) return res.status(400).json({ error: 'Missing text' });
  const { tts } = getProviders(store);
  if (!tts?.baseUrl) {
    return res.status(400).json({ error: 'No TTS provider configured. Add one in Settings → AI providers (e.g. a local openedai-speech server or a cloud endpoint).' });
  }
  try {
    const asset = await ttsToFile(text.trim(), tts, MEDIA_DIR);
    res.json({ asset });
  } catch (err) {
    if (err instanceof ProviderError) return res.status(502).json({ error: err.userMessage, detail: err.message });
    res.status(500).json({ error: err instanceof Error ? err.message : 'TTS failed' });
  }
});

// ---------- conversational assistant (local rule-based intent parser) ----------
app.post('/api/ai/assistant', (req, res) => {
  const { message } = (req.body ?? {}) as { message?: string };
  if (!message) return res.status(400).json({ error: 'Missing message' });
  res.json(parseAssistantMessage(message));
});

// ---------- long-to-short analysis (local heuristics) ----------
app.post('/api/ai/shorts', async (req, res) => {
  const { assetId, targetCount } = (req.body ?? {}) as { assetId?: string; targetCount?: number };
  if (!assetId) return res.status(400).json({ error: 'Missing assetId' });
  const asset = findAssetGlobal(assetId);
  if (!asset || asset.duration === undefined) return res.status(404).json({ error: 'Unknown asset or no duration' });
  const abs = absFromStored(asset.storedPath);
  if (!existsSync(abs)) return res.status(404).json({ error: 'Media file missing on disk' });
  try {
    const result = await analyzeForShorts(abs, asset.duration, Math.min(8, Math.max(1, targetCount ?? 3)));
    res.json({
      assetId,
      proposals: result.proposals,
      sceneCount: result.scenes.length,
      notice: 'Heuristic local analysis (speech density + scene changes) — review and edit before exporting.',
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Shorts analysis failed' });
  }
});

// ---------- scene detection (b-roll insertion points) ----------
app.post('/api/ai/scenes', async (req, res) => {
  const { assetId, threshold } = (req.body ?? {}) as { assetId?: string; threshold?: number };
  if (!assetId) return res.status(400).json({ error: 'Missing assetId' });
  const asset = findAssetGlobal(assetId);
  if (!asset || asset.duration === undefined) return res.status(404).json({ error: 'Unknown asset or no duration' });
  const abs = absFromStored(asset.storedPath);
  try {
    const scenes = await detectSceneCuts(abs, asset.duration, threshold ?? 0.3);
    res.json({ assetId, sceneTimes: scenes, count: scenes.length });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Scene detection failed' });
  }
});

// ---------- proxies (performance: preview uses proxies, renders always use originals) ----------
app.post('/api/media/:id/proxy', async (req, res) => {
  const asset = findAssetGlobal(String(req.params.id));
  if (!asset) return res.status(404).json({ error: 'Unknown asset' });
  if (asset.kind === 'image') return res.status(400).json({ error: 'Images do not need proxies' });
  const abs = absFromStored(asset.storedPath);
  if (!existsSync(abs)) return res.status(404).json({ error: 'Media file missing on disk' });
  const proxyPath = path.join(CACHE_DIR, 'proxies', `${asset.id}.mp4`);
  const ok = await generateProxy(abs, proxyPath);
  if (!ok) return res.status(500).json({ error: 'Proxy generation failed' });
  res.json({ ok: true, proxyReady: true });
});

app.get('/api/media/:id/proxy', (req, res) => {
  const proxyPath = path.join(CACHE_DIR, 'proxies', `${String(req.params.id)}.mp4`);
  if (!existsSync(proxyPath)) return res.status(404).end();
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.sendFile(proxyPath);
});

// ---------- templates (save current project as reusable template) ----------
app.get('/api/templates', (_req, res) => {
  const dir = path.join(DATA_DIR, 'templates');
  mkdirSync(dir, { recursive: true });
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const templates = files.map((f) => {
    try {
      const j = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { id?: string; name?: string; width?: number; height?: number; fps?: number; savedAt?: string };
      return { id: f.replace(/\.json$/, ''), name: j.name ?? f, width: j.width, height: j.height, fps: j.fps, savedAt: j.savedAt };
    } catch {
      return { id: f.replace(/\.json$/, ''), name: f };
    }
  });
  res.json(templates);
});

app.post('/api/templates', (req, res) => {
  const { doc } = req.body as { doc?: ProjectDocument };
  if (!doc) return res.status(400).json({ error: 'Missing doc' });
  const dir = path.join(DATA_DIR, 'templates');
  mkdirSync(dir, { recursive: true });
  const id = makeId('tpl');
  const payload = { ...JSON.parse(JSON.stringify(doc)), id, name: `${doc.name} template`, savedAt: new Date().toISOString(), clips: doc.clips };
  writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(payload), 'utf8');
  res.json({ ok: true, id });
});

app.post('/api/projects/from-template', (req, res) => {
  const { templateId, name } = (req.body ?? {}) as { templateId?: string; name?: string };
  if (!templateId) return res.status(400).json({ error: 'Missing templateId' });
  const file = path.join(DATA_DIR, 'templates', `${templateId}.json`);
  if (!existsSync(file)) return res.status(404).json({ error: 'Template not found' });
  const template = JSON.parse(readFileSync(file, 'utf8')) as ProjectDocument & { savedAt?: string };
  const doc: ProjectDocument = JSON.parse(JSON.stringify(template));
  doc.id = makeId('p');
  if (name) doc.name = name;
  doc.createdAt = new Date().toISOString();
  doc.updatedAt = doc.createdAt;
  saveDoc(doc);
  res.json(doc);
});

// ---------- brand kit (watermark applied on export; profile stored per project doc) ----------
app.put('/api/projects/:id/watermark', (req, res) => {
  try {
    const doc = loadDoc(req.params.id);
    const wm = (req.body ?? {}).watermark as ProjectDocument['watermark'] | null;
    doc.watermark = wm ?? undefined;
    saveDoc(doc);
    res.json({ ok: true, watermark: doc.watermark ?? null });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to set watermark' });
  }
});

// ---------- version history (recovery, Milestone 6) ----------
app.get('/api/projects/:id/versions', (req, res) => {
  const dir = path.join(DATA_DIR, 'history', String(req.params.id));
  if (!existsSync(dir)) return res.json([]);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse();
  const versions = files.map((f) => {
    const full = path.join(dir, f);
    const st = statSync(full);
    let clipCount = -1;
    try {
      clipCount = (JSON.parse(readFileSync(full, 'utf8')) as { clips?: unknown[] }).clips?.length ?? -1;
    } catch { /* corrupt snapshot */ }
    return { id: f.replace(/\.json$/, ''), sizeBytes: st.size, savedAt: new Date(Number(f.replace(/\.json$/, ''))).toISOString(), clipCount };
  });
  res.json(versions);
});

app.post('/api/projects/:id/restore', (req, res) => {
  const { versionId } = (req.body ?? {}) as { versionId?: string };
  if (!versionId) return res.status(400).json({ error: 'Missing versionId' });
  const file = path.join(DATA_DIR, 'history', String(req.params.id), `${versionId}.json`);
  if (!existsSync(file)) return res.status(404).json({ error: 'Version not found' });
  try {
    const doc = JSON.parse(readFileSync(file, 'utf8')) as ProjectDocument;
    saveDoc(doc);
    res.json(doc);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Restore failed' });
  }
});

// ---------- thumbnail designer (still-frame export from the composition) ----------
app.post('/api/projects/:id/thumbnail', async (req, res) => {
  const { time, width, height } = (req.body ?? {}) as { time?: number; width?: number; height?: number };
  let doc: ProjectDocument;
  try {
    doc = loadDoc(req.params.id);
  } catch (err) {
    return res.status(404).json({ error: err instanceof Error ? err.message : 'Not found' });
  }
  const preset = getPreset('youtube_1080p')!;
  const size = { width: width ?? 1280, height: height ?? 720 };
  try {
    const planned = await planRender(doc, { ...preset, width: size.width, height: size.height }, { still: { time: Math.max(0, time ?? 0), size } });
    const jobId = randomUUID();
    const outPath = path.join(DATA_DIR, 'cache', 'project-thumbs', `${doc.id}_${jobId.slice(0, 8)}.png`);
    mkdirSync(path.dirname(outPath), { recursive: true });
    const result = await run(FFMPEG_PATH, [...planned.args, outPath], 300_000);
    if (result.code !== 0 || !existsSync(outPath)) {
      return res.status(500).json({ error: 'Thumbnail render failed', detail: result.stderr.slice(-400) });
    }
    res.json({ ok: true, url: `/api/project-thumbnails/${path.basename(outPath)}` });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Thumbnail failed' });
  }
});

app.get('/api/project-thumbnails/:file', (req, res) => {
  const safe = path.basename(String(req.params.file));
  const p = path.join(DATA_DIR, 'cache', 'project-thumbs', safe);
  if (!existsSync(p)) return res.status(404).end();
  res.setHeader('Content-Type', 'image/png');
  res.sendFile(p);
});

// ---------- hardware encoder detection (honest availability reporting) ----------
app.get('/api/system/encoders', async (_req, res) => {
  const encoders = await availableEncoders();
  const interesting = ['libx264', 'libx265', 'libvpx-vp9', 'h264_nvenc', 'hevc_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox', 'gif'];
  res.json({
    available: interesting.filter((e) => encoders.includes(e)),
    hardware: ['h264_nvenc', 'hevc_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'].filter((e) => encoders.includes(e)),
    note: 'Hardware encoders appear here only when your machine + FFmpeg build support them. Software encoders always work.',
  });
});


// ---------- production static ----------
// Serve the built web app (web/dist) alongside the API. Caching strategy:
// index.html must never be cached (each build's hashed assets are pruned, so a
// stale cached index.html would 404 its bundle and render a blank page), while
// hashed /assets files are immutable and cacheable forever.
const webDist = path.join(ROOT, 'web', 'dist');
if (existsSync(webDist)) {
  app.use(
    express.static(webDist, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.set('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }),
  );
  // SPA fallback for any non-API GET (Express 5: regex instead of '*')
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    // sendFile applies its own cache headers — pass no-store through its options
    res.sendFile(path.join(webDist, 'index.html'), { headers: { 'Cache-Control': 'no-store' } });
  });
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
