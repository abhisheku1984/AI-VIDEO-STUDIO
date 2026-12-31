/**
 * End-to-end integration test against the real server + real FFmpeg:
 * 1. Import generated media (video with audio, image, audio-only).
 * 2. Build a timeline via the core ops.
 * 3. Save/reopen the project.
 * 4. Export MP4 → verify output duration + streams with ffprobe.
 * 5. Silence plan on a file with real silence.
 * 6. Corrupted media import is rejected with a structured error.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FFMPEG = path.join(ROOT, 'node_modules/@ffmpeg-installer/linux-x64/ffmpeg');
const FFPROBE = path.join(ROOT, 'node_modules/@ffprobe-installer/linux-x64/ffprobe');

let serverProcess: ReturnType<typeof spawn> | null = null;
let BASE = '';
let DATA: string;
let FIXTURES: string;

async function waitForServer(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server did not start in time');
}

beforeAll(async () => {
  DATA = mkdtempSync(path.join(tmpdir(), 'studio-data-'));
  FIXTURES = mkdtempSync(path.join(tmpdir(), 'studio-fixtures-'));

  // fixture: 4s video 320x180 30fps with sine audio; 3s of silence at 0.5-3.5
  const video = path.join(FIXTURES, 'video.mp4');
  const audio = path.join(FIXTURES, 'audio.wav');
  const image = path.join(FIXTURES, 'image.png');
  const corrupt = path.join(FIXTURES, 'corrupt.mp4');

  const r1 = spawnSync(FFMPEG, ['-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=600:duration=6',
    '-af', 'volume=1.0',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video], { timeout: 60_000 });
  if (r1.status !== 0) throw new Error('fixture video failed: ' + r1.stderr.toString());
  const r2 = spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-c:a', 'pcm_s16le', audio], { timeout: 60_000 });
  if (r2.status !== 0) throw new Error('fixture audio failed');
  const r3 = spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:duration=1', '-frames:v', '1', image], { timeout: 60_000 });
  if (r3.status !== 0) throw new Error('fixture image failed');
  writeFileSync(corrupt, 'this is not a video file, just text');

  const port = 8899 + (process.pid % 500);
  BASE = `http://127.0.0.1:${port}`;
  // spawn the tsx binary directly so SIGKILL reaches the real server process
  serverProcess = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), [path.join(ROOT, 'server/index.ts')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), STUDIO_DATA_DIR: DATA, STUDIO_NO_LISTEN: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  serverProcess.stdout?.on('data', (d) => { serverLog += d.toString(); });
  serverProcess.stderr?.on('data', (d) => { serverLog += d.toString(); });
  process.on('exit', () => serverProcess?.kill('SIGKILL'));
  try {
    await waitForServer();
  } catch (err) {
    throw new Error(`Server failed: ${serverLog}`);
  }
}, 120_000);

afterAll(() => {
  serverProcess?.kill('SIGKILL');
  rmSync(DATA, { recursive: true, force: true });
  rmSync(FIXTURES, { recursive: true, force: true });
});

async function importFile(name: string, body: Buffer, type: string) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(body)], { type }), name);
  const res = await fetch(`${BASE}/api/media/import`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`import failed for ${name}: ${res.status} ${await res.text()}`);
  return (await res.json()) as { asset: import('../src/core/timeline').MediaAsset; thumbnailReady: boolean };
}

function formDataWith(name: string, body: Buffer, type: string): FormData {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(body)], { type }), name);
  return form;
}

describe('THE LEARNING HUB – AI VIDEO STUDIO — integration', () => {
  type AssetJson = import('../src/core/timeline').MediaAsset;
  let videoAsset: AssetJson | null = null;
  let audioAsset: AssetJson | null = null;
  let imageAsset: AssetJson | null = null;
  let silenceAsset: AssetJson | null = null;
  let videoAssetId = '';
  let audioAssetId = '';
  let imageAssetId = '';
  let projectId = '';

  it('health + system info report real FFmpeg', async () => {
    const health = (await (await fetch(`${BASE}/api/health`)).json()) as { ok: boolean };
    expect(health.ok).toBe(true);
    const info = (await (await fetch(`${BASE}/api/system/info`)).json()) as { ffmpegVersion: string };
    expect(info.ffmpegVersion).toContain('ffmpeg version');
  });

  it('imports a video with probe metadata + thumbnail + waveform', async () => {
    const body = await importFile('video.mp4', await (await import('node:fs/promises')).readFile(path.join(FIXTURES, 'video.mp4')), 'video/mp4');
    expect(body.asset.kind).toBe('video');
    expect(body.asset.duration).toBeCloseTo(6, 1);
    expect(body.asset.hasAudio).toBe(true);
    videoAssetId = body.asset.id;
    videoAsset = body.asset;
    const thumb = await fetch(`${BASE}/api/media/${videoAssetId}/thumb`);
    expect(thumb.ok).toBe(true);
    const wave = await fetch(`${BASE}/api/media/${videoAssetId}/wave`);
    expect(wave.ok).toBe(true);
  }, 60_000);

  it('imports audio and image assets', async () => {
    const readFile = (await import('node:fs/promises')).readFile;
    const wav = await importFile('audio.wav', await readFile(path.join(FIXTURES, 'audio.wav')), 'audio/wav');
    expect(wav.asset.kind).toBe('audio');
    expect(wav.asset.duration).toBeCloseTo(5, 1);
    audioAssetId = wav.asset.id;
    audioAsset = wav.asset;

    const img = await importFile('image.png', await readFile(path.join(FIXTURES, 'image.png')), 'image/png');
    expect(img.asset.kind).toBe('image');
    imageAssetId = img.asset.id;
    imageAsset = img.asset;
  }, 60_000);

  it('rejects corrupted media with a structured 422 error', async () => {
    const res = await fetch(`${BASE}/api/media/import`, {
      method: 'POST',
      body: formDataWith('corrupt.mp4', Buffer.from('definitely not media'), 'text/plain'),
    });
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error).toMatch(/corrupt|could not read/i);
  });

  it('creates a project, builds a timeline, saves and reopens it', async () => {
    const proj = (await (await fetch(`${BASE}/api/projects`, {
      method: 'POST', body: JSON.stringify({ name: 'Integration test', width: 640, height: 360, fps: 30 }),
      headers: { 'Content-Type': 'application/json' },
    })).json()) as { id: string };
    projectId = proj.id;

    // fetch project doc, mutate with core ops via a small node module import
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    // mirror the real UI flow: full import responses (with metadata) become project assets
    doc.assets.push(videoAsset!, audioAsset!, imageAsset!);

    const { addClip } = await import('../src/core/timeline');
    const videoTrack = doc.tracks.find((t) => t.kind === 'video')!;
    const audioTrack = doc.tracks.find((t) => t.kind === 'audio')!;
    const textTrack = doc.tracks.find((t) => t.kind === 'text')!;
    addClip(doc, { trackId: videoTrack.id, assetId: videoAssetId, type: 'video', start: 0, duration: 5, inPoint: 1 });
    addClip(doc, { trackId: videoTrack.id, assetId: imageAssetId, type: 'image', start: 5, duration: 2 });
    addClip(doc, { trackId: audioTrack.id, assetId: audioAssetId, type: 'audio', start: 0, duration: 4, volume: 0.8, fadeIn: 0.5, fadeOut: 1 });
    addClip(doc, { trackId: textTrack.id, type: 'text', text: 'Integration title', start: 0.5, duration: 2.5 });

    const saveRes = await fetch(`${BASE}/api/projects/${projectId}/doc`, {
      method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' },
    });
    expect(saveRes.ok).toBe(true);

    const reopened = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as typeof doc;
    expect(reopened.clips).toHaveLength(4);
    expect(reopened.tracks).toHaveLength(3);
  });

  it('exports a real MP4 (H.264 + AAC) whose duration and streams verify with ffprobe', async () => {
    const startRes = (await (await fetch(`${BASE}/api/projects/${projectId}/export`, {
      method: 'POST', body: JSON.stringify({ presetId: 'youtube_1080p' }), headers: { 'Content-Type': 'application/json' },
    })).json()) as { jobId: string };
    expect(startRes.jobId).toBeTruthy();

    // poll until done (max 90s)
    const deadline = Date.now() + 90_000;
    let state = 'running';
    let progress = 0;
    let lastError = '';
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 800));
      const jobRes = await fetch(`${BASE}/api/export/jobs/${startRes.jobId}`);
      if (jobRes.status === 404) { state = 'done'; break; }
      const job = (await jobRes.json()) as { state: string; progress: number; error?: string };
      progress = job.progress;
      state = job.state;
      lastError = job.error ?? '';
      if (state !== 'running') break;
    }
    expect(state).toBe('done');
    expect(progress).toBeGreaterThan(0.5);

    const exportsList = (await (await fetch(`${BASE}/api/projects/${projectId}/exports`)).json()) as { output_path: string }[];
    const outPath = exportsList[0].output_path;
    expect(outPath.endsWith('.mp4')).toBe(true);

    const probe = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-show_entries', 'stream=codec_name,codec_type', '-of', 'json', outPath], { timeout: 30_000 });
    expect(probe.status).toBe(0);
    const parsed = JSON.parse(probe.stdout.toString());
    const streams = parsed.streams as { codec_name: string; codec_type: string }[];
    expect(streams.some((s) => s.codec_name === 'h264' && s.codec_type === 'video')).toBe(true);
    expect(streams.some((s) => s.codec_name === 'aac' && s.codec_type === 'audio')).toBe(true);
    const duration = Number(parsed.format.duration);
    expect(duration).toBeGreaterThan(6.5);
    expect(duration).toBeLessThan(7.9);
  }, 120_000);

  it('silence plan finds real silence via FFmpeg (local rule-based AI)', async () => {
    // fixture with deliberate silence: use the video asset; analyse the asset directly
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    // make a dedicated silent-gap fixture asset by importing /tmp/fx generated in beforeAll? Use video asset (constant sine → little silence)
    // Instead: import the silence fixture generated here:
    const sil = path.join(FIXTURES, 'withsilence.wav');
    spawnSync(FFMPEG, ['-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=500:duration=1.5',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
      '-f', 'lavfi', '-i', 'sine=frequency=500:duration=1.5',
      '-filter_complex', '[0:a]aformat=sample_rates=44100:channel_layouts=mono[a0];[1:a]aformat=sample_rates=44100:channel_layouts=mono,atrim=0:2[a1];[2:a]aformat=sample_rates=44100:channel_layouts=mono[a2];[a0][a1][a2]concat=n=3:v=0:a=1[out]',
      '-map', '[out]', '-c:a', 'pcm_s16le', sil], { timeout: 60_000 });
    const readFile = (await import('node:fs/promises')).readFile;
    const res = await fetch(`${BASE}/api/media/import`, {
      method: 'POST', body: formDataWith('withsilence.wav', await readFile(sil), 'audio/wav'),
    });
    const { asset } = (await res.json()) as { asset: import('../src/core/timeline').MediaAsset };

    // put it on the timeline via core ops
    const { addClip } = await import('../src/core/timeline');
    silenceAsset = asset;
    doc.assets.push(silenceAsset);
    const audioTrack = doc.tracks.find((t) => t.kind === 'audio')!;
    addClip(doc, { trackId: audioTrack.id, assetId: asset.id, type: 'audio', start: 8, duration: 5.5 });
    await fetch(`${BASE}/api/projects/${projectId}/doc`, { method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' } });

    const planRes = await fetch(`${BASE}/api/ai/silence-plan`, {
      method: 'POST', body: JSON.stringify({ doc, assetId: asset.id, minSilence: 0.4, noiseDb: -40, padding: 0.2 }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(planRes.ok).toBe(true);
    const plan = (await planRes.json()) as { ops: { start: number; end: number }[]; stats: { silenceCount: number } };
    // fixture: 1.5s tone + 2s silence + 1.5s tone → expect at least one detected silence >= 1.5s
    expect(plan.stats.silenceCount).toBeGreaterThanOrEqual(1);
    const total = plan.ops.reduce((s, o) => s + (o.end - o.start), 0);
    expect(total).toBeGreaterThan(0.8);
  }, 90_000);

  it('parses SRT subtitles', async () => {
    const srt = '1\n00:00:00,500 --> 00:00:02,000\nHello world\n';
    const res = await fetch(`${BASE}/api/subtitles/parse`, { method: 'POST', body: formDataWith('test.srt', Buffer.from(srt), 'text/plain') });
    const json = (await res.json()) as { cues: { start: number; end: number; text: string }[] };
    expect(json.cues).toHaveLength(1);
    expect(json.cues[0].text).toBe('Hello world');
  });

  it('exports subtitles as SRT from text clips', async () => {
    const doc = (await (await fetch(`${BASE}/api/projects/${projectId}`)).json()) as import('../src/core/timeline').ProjectDocument;
    const res = await fetch(`${BASE}/api/subtitles/export?format=srt`, {
      method: 'POST', body: JSON.stringify({ doc }), headers: { 'Content-Type': 'application/json' },
    });
    const text = await res.text();
    expect(text).toContain('-->');
    expect(text).toContain('Integration title');
  });
});

