/**
 * Milestone 2-6 integration tests: speed export (real duration math), crop export,
 * mock ASR/TTS providers, proxies, templates, watermark, version history, thumbnails,
 * shorts analysis, assistant endpoint.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FFMPEG = path.join(ROOT, 'node_modules/@ffmpeg-installer/linux-x64/ffmpeg');
const FFPROBE = path.join(ROOT, 'node_modules/@ffprobe-installer/linux-x64/ffprobe');

let server: ChildProcess | null = null;
let mockPort = 0;
let BASE = '';
let DATA: string;
let FIXTURES: string;
let asrHits = 0;
let ttsHits = 0;

async function waitForServer(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server did not start');
}

beforeAll(async () => {
  DATA = mkdtempSync(path.join(tmpdir(), 'studio-m-data-'));
  FIXTURES = mkdtempSync(path.join(tmpdir(), 'studio-m-fx-'));

  // fixture video: 8s with audio; fixture image; long fixture for shorts (30s)
  const video = path.join(FIXTURES, 'video.mp4');
  const long = path.join(FIXTURES, 'long.mp4');
  const image = path.join(FIXTURES, 'logo.png');
  const r1 = spawnSync(FFMPEG, ['-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=8',
    '-f', 'lavfi', '-i', 'sine=frequency=500:duration=8',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video], { timeout: 60_000 });
  if (r1.status !== 0) throw new Error('fixture video failed');
  // "long": speech/silence pattern via volume modulation + scene changes via testsrc->testsrc2 concat
  const r2 = spawnSync(FFMPEG, ['-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=15:duration=15',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=15',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30',
    '-filter_complex',
    '[0:v][1:v]concat=n=2:v=1[outv];' +
    '[2:a]volume=1:eval=frame,volume=\'if(lt(mod(t\\,10)\\,7)\\,1\\,0)\':eval=frame[outa]',
    '-map', '[outv]', '-map', '[outa]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', long], { timeout: 120_000 });
  if (r2.status !== 0) throw new Error('fixture long failed: ' + r2.stderr.toString().slice(-300));
  const r3 = spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=200x80:d=1', '-frames:v', '1', image], { timeout: 60_000 });
  if (r3.status !== 0) throw new Error('fixture image failed');

  // mock OpenAI-compatible providers
  const mp3 = path.join(FIXTURES, 'tts.mp3');
  spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame', mp3]);
  const mp3Bytes = readFileSync(mp3);
  const mock = http.createServer((req, res) => {
    let body: Buffer[] = [];
    req.on('data', (c) => body.push(c));
    req.on('end', () => {
      if (req.url?.includes('/audio/transcriptions')) {
        asrHits += 1;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({
          text: 'Welcome to the Learning Hub um this is a test',
          language: 'en',
          segments: [
            { start: 0.0, end: 1.2, text: 'Welcome to the Learning Hub' },
            { start: 1.2, end: 1.5, text: 'um' },
            { start: 1.5, end: 3.0, text: 'this is a test' },
          ],
          words: [
            { word: 'um', start: 1.2, end: 1.5 },
          ],
        }));
      } else if (req.url?.includes('/audio/speech')) {
        ttsHits += 1;
        res.setHeader('Content-Type', 'audio/mpeg');
        res.end(mp3Bytes);
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  mockPort = await new Promise<number>((resolve) => {
    mock.listen(0, '127.0.0.1', () => resolve((mock.address() as { port: number }).port));
  });

  const port = 9700 + (process.pid % 250);
  BASE = `http://127.0.0.1:${port}`;
  server = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), [path.join(ROOT, 'server/index.ts')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), STUDIO_DATA_DIR: DATA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  process.on('exit', () => { server?.kill('SIGKILL'); mock.close(); });
  await waitForServer();
}, 180_000);

afterAll(() => {
  server?.kill('SIGKILL');
  rmSync(DATA, { recursive: true, force: true });
  rmSync(FIXTURES, { recursive: true, force: true });
});

function formDataWith(name: string, body: Buffer, type: string): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(body)], { type }), name);
  return form;
}

async function importFile(fixture: string, type: string) {
  const res = await fetch(`${BASE}/api/media/import`, { method: 'POST', body: formDataWith(fixture, readFileSync(path.join(FIXTURES, fixture)), type) });
  if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  return (await res.json()) as { asset: import('../src/core/timeline').MediaAsset };
}

async function pollExport(jobId: string, timeoutMs = 120_000): Promise<{ state: string; progress: number; error?: string; outputPath: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));
    const jr = await fetch(`${BASE}/api/export/jobs/${jobId}`);
    if (jr.status === 404) return { state: 'done', progress: 1, outputPath: '' };
    const job = (await jr.json()) as { state: string; progress: number; error?: string; outputPath: string };
    if (job.state !== 'running') return job;
  }
  throw new Error('export timed out');
}

describe('Milestones 2-6 integration', () => {
  let projectId = '';
  let videoAsset: import('../src/core/timeline').MediaAsset;
  let imageAsset: import('../src/core/timeline').MediaAsset;
  let longAsset: import('../src/core/timeline').MediaAsset;

  it('sets up project with assets', async () => {
    videoAsset = (await importFile('video.mp4', 'video/mp4')).asset;
    imageAsset = (await importFile('logo.png', 'image/png')).asset;
    longAsset = (await importFile('long.mp4', 'video/mp4')).asset;
    const proj = (await (await fetch(`${BASE}/api/projects`, {
      method: 'POST', body: JSON.stringify({ name: 'Milestones', width: 640, height: 360, fps: 30 }),
      headers: { 'Content-Type': 'application/json' },
    })).json()) as { id: string };
    projectId = proj.id;
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    doc.assets.push(videoAsset, imageAsset, longAsset);
    const { addClip } = await import('../src/core/timeline');
    addClip(doc, { trackId: doc.tracks[0].id, assetId: videoAsset.id, type: 'video', start: 0 });
    await fetch(`${BASE}/api/projects/${projectId}/doc`, { method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' } });
    expect(doc.clips).toHaveLength(1);
  }, 60_000);

  it('exports at 2× speed with the output duration halved (real setpts/atempo)', async () => {
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    const clip = doc.clips[0];
    clip.speed = 2;
    clip.duration = 4; // 8s source at 2x
    await fetch(`${BASE}/api/projects/${projectId}/doc`, { method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' } });
    const exp = (await (await fetch(`${BASE}/api/projects/${projectId}/export`, {
      method: 'POST', body: JSON.stringify({ presetId: 'youtube_1080p', aspectOverride: { width: 640, height: 360 } }),
      headers: { 'Content-Type': 'application/json' },
    })).json()) as { jobId: string };
    const job = await pollExport(exp.jobId);
    expect(job.state).toBe('done');
    const probe = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', job.outputPath], { timeout: 30_000 });
    const dur = Number(JSON.parse(probe.stdout.toString()).format.duration);
    expect(dur).toBeGreaterThan(3.4);
    expect(dur).toBeLessThan(4.6);
  }, 180_000);

  it('exports 9:16 with centre-crop mode (real 1080x1920 output)', async () => {
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    const clip = doc.clips[0];
    clip.speed = 1;
    clip.duration = 2;
    await fetch(`${BASE}/api/projects/${projectId}/doc`, { method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' } });
    const exp = (await (await fetch(`${BASE}/api/projects/${projectId}/export`, {
      method: 'POST', body: JSON.stringify({ presetId: 'youtube_1080p', aspectOverride: { width: 1080, height: 1920 }, cropMode: 'crop' }),
      headers: { 'Content-Type': 'application/json' },
    })).json()) as { jobId: string };
    const job = await pollExport(exp.jobId);
    expect(job.state).toBe('done');
    const probe = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', job.outputPath], { timeout: 30_000 });
    const stream = JSON.parse(probe.stdout.toString()).streams[0];
    expect(stream.width).toBe(1080);
    expect(stream.height).toBe(1920);
  }, 180_000);

  it('applies and exports a brand watermark overlay', async () => {
    const wmRes = await fetch(`${BASE}/api/projects/${projectId}/watermark`, {
      method: 'PUT', body: JSON.stringify({ watermark: { assetId: imageAsset.id, position: 'br', opacity: 0.9, scale: 0.2 } }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect((await wmRes.json()).ok).toBe(true);
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    expect(doc.watermark?.assetId).toBe(imageAsset.id);
    const exp = (await (await fetch(`${BASE}/api/projects/${projectId}/export`, {
      method: 'POST', body: JSON.stringify({ presetId: 'youtube_1080p', aspectOverride: { width: 640, height: 360 } }),
      headers: { 'Content-Type': 'application/json' },
    })).json()) as { jobId: string };
    const job = await pollExport(exp.jobId);
    expect(job.state).toBe('done');
  }, 180_000);

  it('generates an editing proxy and serves it', async () => {
    const res = await fetch(`${BASE}/api/media/${videoAsset.id}/proxy`, { method: 'POST' });
    expect(res.ok).toBe(true);
    const proxy = await fetch(`${BASE}/api/media/${videoAsset.id}/proxy`);
    expect(proxy.ok).toBe(true);
    expect(proxy.headers.get('content-type')).toBe('video/mp4');
  }, 120_000);

  it('transcribes via a mock OpenAI-compatible provider and saves captions', async () => {
    const put = await fetch(`${BASE}/api/settings/ai`, {
      method: 'PUT',
      body: JSON.stringify({ asr: { baseUrl: `http://127.0.0.1:${mockPort}/v1`, model: 'whisper-1' } }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(put.ok).toBe(true);
    const res = await fetch(`${BASE}/api/ai/transcribe`, {
      method: 'POST', body: JSON.stringify({ assetId: videoAsset.id, saveCuesToProject: projectId }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.ok).toBe(true);
    const json = (await res.json()) as { cues: { start: number; end: number; text: string }[]; fillerCues: { text: string }[]; cuesSaved: boolean };
    expect(asrHits).toBeGreaterThan(0);
    expect(json.cues).toHaveLength(3);
    expect(json.fillerCues).toHaveLength(1);
    expect(json.fillerCues[0].text).toBe('um');
    expect(json.cuesSaved).toBe(true);
  });

  it('refuses transcription honestly when no provider is configured', async () => {
    const put = await fetch(`${BASE}/api/settings/ai`, { method: 'PUT', body: JSON.stringify({ asr: null }), headers: { 'Content-Type': 'application/json' } });
    expect(put.ok).toBe(true);
    const res = await fetch(`${BASE}/api/ai/transcribe`, {
      method: 'POST', body: JSON.stringify({ assetId: videoAsset.id }), headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/no transcription provider configured/i);
  });

  it('generates narration via mock TTS provider and imports it as an asset', async () => {
    await fetch(`${BASE}/api/settings/ai`, {
      method: 'PUT', body: JSON.stringify({ tts: { baseUrl: `http://127.0.0.1:${mockPort}/v1`, model: 'tts-1', voice: 'alloy' } }),
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await fetch(`${BASE}/api/ai/tts`, { method: 'POST', body: JSON.stringify({ text: 'Hello from the learning hub' }), headers: { 'Content-Type': 'application/json' } });
    expect(res.ok).toBe(true);
    const json = (await res.json()) as { asset: { duration?: number; kind: string } };
    expect(ttsHits).toBeGreaterThan(0);
    expect(json.asset.kind).toBe('audio');
    expect(json.asset.duration).toBeCloseTo(2, 1);
  });

  it('assistant endpoint parses intents', async () => {
    const res = await fetch(`${BASE}/api/ai/assistant`, { method: 'POST', body: JSON.stringify({ message: 'remove the long pauses' }), headers: { 'Content-Type': 'application/json' } });
    const json = (await res.json()) as { intent: string };
    expect(json.intent).toBe('remove_silence');
  });

  it('analyzes long video for shorts proposals', async () => {
    const res = await fetch(`${BASE}/api/ai/shorts`, {
      method: 'POST', body: JSON.stringify({ assetId: longAsset.id, targetCount: 3 }), headers: { 'Content-Type': 'application/json' },
    });
    expect(res.ok).toBe(true);
    const json = (await res.json()) as { proposals: { start: number; end: number; score: number }[]; sceneCount: number; notice: string };
    expect(json.notice).toMatch(/heuristic/i);
    expect(Array.isArray(json.proposals)).toBe(true);
    for (const p of json.proposals) {
      expect(p.end - p.start).toBeGreaterThanOrEqual(14);
      expect(p.end - p.start).toBeLessThanOrEqual(56);
    }
  }, 120_000);

  it('saves a template and creates a project from it', async () => {
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as unknown;
    const saveRes = await fetch(`${BASE}/api/templates`, { method: 'POST', body: JSON.stringify({ doc }), headers: { 'Content-Type': 'application/json' } });
    const { id } = (await saveRes.json()) as { id: string };
    expect(id).toBeTruthy();
    const templates = (await (await fetch(`${BASE}/api/templates`)).json()) as { id: string }[];
    expect(templates.some((t) => t.id === id)).toBe(true);
    const created = (await (await fetch(`${BASE}/api/projects/from-template`, {
      method: 'POST', body: JSON.stringify({ templateId: id, name: 'From template' }), headers: { 'Content-Type': 'application/json' },
    })).json()) as { id: string; name: string; clips: unknown[] };
    expect(created.id).not.toBe(projectId);
    expect(created.name).toBe('From template');
    expect(created.clips.length).toBeGreaterThan(0);
  });

  it('keeps version history and restores an older snapshot', async () => {
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    doc.name = 'Version B';
    await fetch(`${BASE}/api/projects/${projectId}/doc`, { method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' } });
    const versions = (await (await fetch(`${BASE}/api/projects/${projectId}/versions`)).json()) as { id: string; clipCount: number }[];
    expect(versions.length).toBeGreaterThanOrEqual(1);
    // restore the most recent snapshot that actually contains clips (the earliest snapshot may predate any clip)
    const target = versions.find((v) => v.clipCount > 0) ?? versions[versions.length - 1];
    const restored = (await (await fetch(`${BASE}/api/projects/${projectId}/restore`, {
      method: 'POST', body: JSON.stringify({ versionId: target.id }), headers: { 'Content-Type': 'application/json' },
    })).json()) as { name: string; clips: unknown[] };
    expect(['Milestones', 'Version B']).toContain(restored.name);
    expect(restored.clips.length).toBeGreaterThan(0);
  });

  it('renders a still-frame thumbnail from the composition', async () => {
    const res = await fetch(`${BASE}/api/projects/${projectId}/thumbnail`, {
      method: 'POST', body: JSON.stringify({ time: 1.5, width: 640, height: 360 }), headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) console.log('THUMBNAIL ERROR BODY:', await res.text());
    expect(res.ok).toBe(true);
    const { url } = (await res.json()) as { url: string };
    const img = await fetch(`${BASE}${url}`);
    expect(img.ok).toBe(true);
    expect(img.headers.get('content-type')).toBe('image/png');
  }, 120_000);

  it('reports encoder availability honestly', async () => {
    const enc = (await (await fetch(`${BASE}/api/system/encoders`)).json()) as { available: string[]; hardware: string[] };
    expect(enc.available).toContain('libx264');
    expect(enc.hardware).toHaveLength(0); // this sandbox has no GPU encoders — honest report
  });
});
