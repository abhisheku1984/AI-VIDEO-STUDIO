/**
 * Render service: plans a real FFmpeg command from the ProjectDocument, runs it as a job,
 * parses `-progress` output for genuine progress, supports cancellation.
 *
 * Filtergraph recipes validated empirically against the bundled FFmpeg build:
 *  - video compositing: color base + per-clip scale/pad + setpts shift + overlay(enable,eof_action=pass)
 *  - audio mixing: per-clip aformat/volume/afade/adelay + apad(whole_len) + amix(weights) + gain compensate
 */
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FFMPEG_PATH } from './ffmpeg-bin.js';
import { clipEnd, docEnd, type Clip, type ProjectDocument } from '../src/core/timeline.js';
import type { ExportPreset } from '../src/core/presets.js';

export interface PlannedRender {
  args: string[];
  totalDuration: number;
  textFiles: string[]; // temp textfiles for drawtext (cleaned up after run)
}

export class RenderPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderPlanError';
  }
}

function esc(s: string): string {
  return s.replace(/\\/g, '\\\\');
}

function findFontFile(): string | null {
  const candidates =
    process.platform === 'win32'
      ? ['C:\\Windows\\Fonts\\arial.ttf', 'C:\\Windows\\Fonts\\segoeui.ttf', 'C:\\Windows\\Fonts\\calibri.ttf']
      : process.platform === 'darwin'
        ? ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']
        : [
            '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
            '/usr/share/fonts/TTF/DejaVuSans.ttf',
          ];
  const custom = readCustomFont();
  if (custom) candidates.unshift(custom);
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

function readCustomFont(): string | null {
  try {
    const cfg = path.join(process.cwd(), 'data', 'settings.json');
    if (existsSync(cfg)) {
      const j = JSON.parse(readFileSync(cfg, 'utf8'));
      if (j.fontPath && existsSync(j.fontPath)) return j.fontPath;
    }
  } catch {
    // ignore
  }
  return null;
}

function colorToFfmpeg(hex: string): string {
  // #rrggbb -> 0xrrggbb; 'transparent' -> black@0
  if (!hex || hex === 'transparent') return 'black@0';
  const m = hex.trim().match(/^#?([0-9a-fA-F]{6})$/);
  if (!m) return 'white';
  return `0x${m[1]}`;
}

export async function planRender(doc: ProjectDocument, preset: ExportPreset): Promise<PlannedRender> {
  const total = docEnd(doc);
  if (total <= 0) throw new RenderPlanError('Timeline is empty — add clips before exporting');

  const W = preset.width > 0 ? preset.width : doc.width;
  const H = preset.height > 0 ? preset.height : doc.height;
  const fps = preset.fps > 0 ? preset.fps : doc.fps;
  const isAudioOnly = preset.videoCodec === 'none' && preset.container !== 'gif';
  const isGif = preset.container === 'gif';
  let finalVideoLabel = 'base0';

  const args: string[] = ['-y', '-v', 'error', '-progress', 'pipe:1'];
  const textFiles: string[] = [];
  const graphParts: string[] = [];
  const audioLabels: string[] = [];
  let inputIdx = 0;
  const SR = 48000;
  const totalSamples = Math.ceil(total * SR);

  const videoClips: Clip[] = [];
  const audioCapable: Clip[] = [];
  const textClips: Clip[] = [];

  const trackOrder = new Map(doc.tracks.map((t, i) => [t.id, i]));
  for (const clip of doc.clips) {
    const track = doc.tracks.find((t) => t.id === clip.trackId);
    if (!track) continue;
    if (track.hidden) continue;
    if (clip.type === 'text') textClips.push(clip);
    else if (track.kind === 'video') videoClips.push(clip);
    else if (track.kind === 'audio' && !track.muted && clip.volume > 0) audioCapable.push(clip);
  }
  videoClips.sort((a, b) => (trackOrder.get(a.trackId) ?? 0) - (trackOrder.get(b.trackId) ?? 0) || a.start - b.start);

  // ---------- audio graph ----------
  const audioChainFor = (clip: Clip, label: string, idx: number): string => {
    const asset = doc.assets.find((a) => a.id === clip.assetId);
    if (!asset || !asset.hasAudio) return '';
    const delayMs = Math.round(clip.start * 1000);
    const chain: string[] = ['aformat=sample_rates=48000:channel_layouts=stereo'];
    if (clip.volume !== 1) chain.push(`volume=${clip.volume.toFixed(4)}`);
    if (clip.fadeIn > 0) chain.push(`afade=t=in:st=0:d=${clip.fadeIn.toFixed(3)}`);
    if (clip.fadeOut > 0) chain.push(`afade=t=out:st=${Math.max(0, clip.duration - clip.fadeOut).toFixed(3)}:d=${clip.fadeOut.toFixed(3)}`);
    chain.push(`adelay=${delayMs}|${delayMs}`);
    chain.push(`apad=whole_len=${totalSamples}`);
    return `[${idx}:a]${chain.join(',')}[${label}]`;
  };

  // base silent track as first audio input (keeps duration bound and constant amix weights)
  if (!isGif) {
    args.push('-f', 'lavfi', '-t', total.toFixed(3), '-i', `anullsrc=r=${SR}:cl=stereo`);
    const baseIdx = inputIdx;
    inputIdx += 1;
    graphParts.push(`[${baseIdx}:a]aformat=sample_rates=48000:channel_layouts=stereo,apad=whole_len=${totalSamples}[a0]`);
    audioLabels.push('[a0]');
    if (!isAudioOnly) {
      for (const clip of videoClips) {
        const asset = doc.assets.find((a) => a.id === clip.assetId);
        if (!asset?.hasAudio || clip.volume <= 0) continue;
        args.push('-ss', clip.inPoint.toFixed(3), '-t', clip.duration.toFixed(3), '-i', asset.storedPath);
        const part = audioChainFor(clip, `av${inputIdx}`, inputIdx);
        if (part) {
          graphParts.push(part);
          audioLabels.push(`[av${inputIdx}]`);
        }
        inputIdx += 1;
      }
    }
    for (const clip of audioCapable) {
      const asset = doc.assets.find((a) => a.id === clip.assetId);
      if (!asset?.hasAudio) continue;
      args.push('-ss', clip.inPoint.toFixed(3), '-t', clip.duration.toFixed(3), '-i', asset.storedPath);
      const part = audioChainFor(clip, `aa${inputIdx}`, inputIdx);
      if (part) {
        graphParts.push(part);
        audioLabels.push(`[aa${inputIdx}]`);
      }
      inputIdx += 1;
    }
    const n = audioLabels.length;
    graphParts.push(
      `[a0]${audioLabels.slice(1).join('')}amix=inputs=${n}:duration=first:dropout_transition=0:weights=${'1 '.repeat(n).trim()},volume=${n.toFixed(2)}[amixraw]`,
    );
    graphParts.push('[amixraw]atrim=0:' + total.toFixed(3) + '[aout]');
  }

  // ---------- video graph ----------
  if (!isAudioOnly) {
    args.push('-f', 'lavfi', '-t', total.toFixed(3), '-i', `color=black:s=${W}x${H}:d=${total.toFixed(3)}:r=${fps}`);
    const baseIdx = inputIdx;
    inputIdx += 1;
    let currentLabel = `[${baseIdx}:v]format=rgba[base0]`;
    graphParts.push(currentLabel);
    let current = 'base0';

    for (const clip of videoClips) {
      const asset = doc.assets.find((a) => a.id === clip.assetId);
      if (!asset) throw new RenderPlanError(`Clip ${clip.id} references missing asset`);
      if (asset.missing) throw new RenderPlanError(`Media file missing: ${asset.fileName}. Relink it in the Media Library first.`);
      if (asset.kind === 'image') {
        args.push('-loop', '1', '-framerate', String(fps), '-t', clip.duration.toFixed(3), '-i', asset.storedPath);
      } else {
        args.push('-ss', clip.inPoint.toFixed(3), '-t', clip.duration.toFixed(3), '-i', asset.storedPath);
      }
      const idx = inputIdx;
      inputIdx += 1;

      const chain: string[] = [
        `scale=${W}:${H}:force_original_aspect_ratio=decrease`,
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`,
        'setsar=1',
      ];
      const s = clip.transform.scale;
      if (Math.abs(s - 1) > 0.001) chain.push(`scale=trunc(iw*${s.toFixed(4)}/2)*2:trunc(ih*${s.toFixed(4)}/2)*2`);
      const rot = clip.transform.rotation;
      if (Math.abs(rot) > 0.01) {
        chain.push(`rotate=${rot.toFixed(3)}*PI/180:ow=hypot(iw\\,ih):oh=hypot(iw\\,ih):c=black@0`);
      }
      chain.push('format=rgba');
      if (clip.fadeIn > 0) chain.push(`fade=t=in:st=0:d=${clip.fadeIn.toFixed(3)}`);
      if (clip.fadeOut > 0) chain.push(`fade=t=out:st=${Math.max(0, clip.duration - clip.fadeOut).toFixed(3)}:d=${clip.fadeOut.toFixed(3)}`);
      const op = Math.min(1, Math.max(0, clip.transform.opacity));
      if (op < 1) chain.push(`colorchannelmixer=aa=${op.toFixed(3)}`);
      chain.push(`setpts=PTS-STARTPTS+${clip.start.toFixed(3)}/TB`);

      graphParts.push(`[${idx}:v]${chain.join(',')}[v${idx}]`);
      const xExpr = `(main_w-overlay_w)/2+${clip.transform.x.toFixed(4)}*main_w`;
      const yExpr = `(main_h-overlay_h)/2+${clip.transform.y.toFixed(4)}*main_h`;
      const end = clipEnd(clip);
      const outLabel = `ovl${idx}`;
      graphParts.push(
        `[${current}][v${idx}]overlay=x=${xExpr}:y=${yExpr}:eof_action=pass:enable='between(t,${clip.start.toFixed(3)},${end.toFixed(3)})'[${outLabel}]`,
      );
      current = outLabel;
    }

    // text clips drawn over the composite
    const font = findFontFile();
    if (textClips.length > 0 && !font) {
      throw new RenderPlanError('No system font found for text rendering — set a font path in data/settings.json (fontPath)');
    }
    for (const clip of textClips) {
      const style = clip.textStyle ?? { fontSize: 72, color: '#ffffff', backgroundColor: 'transparent', align: 'center', bold: false, fontFamily: 'sans' };
      const tmpDir = await mkdtemp(path.join(tmpdir(), 'studio-text-'));
      const tf = path.join(tmpDir, `t${clip.id}.txt`);
      await writeFile(tf, clip.text ?? '', 'utf8');
      textFiles.push(tf);
      const xExpr =
        style.align === 'left'
          ? `(w-text_w)/2+${clip.transform.x.toFixed(4)}*w-w*0.4`
          : style.align === 'right'
            ? `(w-text_w)/2+${clip.transform.x.toFixed(4)}*w+w*0.4`
            : `(w-text_w)/2+${clip.transform.x.toFixed(4)}*w`;
      const yExpr = `(h-text_h)/2+${clip.transform.y.toFixed(4)}*h`;
      const boxPart = style.backgroundColor && style.backgroundColor !== 'transparent'
        ? `:box=1:boxcolor=${colorToFfmpeg(style.backgroundColor)}@0.65:boxborderw=16`
        : '';
      const end = clipEnd(clip);
      graphParts.push(
        `[${current}]drawtext=fontfile=${esc(font!)}:textfile=${esc(tf)}:fontsize=${style.fontSize}:fontcolor=${colorToFfmpeg(style.color)}:x=${xExpr}:y=${yExpr}:shadowcolor=black@0.4:shadowx=2:shadowy=2${boxPart}:enable='between(t,${clip.start.toFixed(3)},${end.toFixed(3)})'[dt${clip.id}]`,
      );
      current = `dt${clip.id}`;
    }

    // final scale to preset frame if different from composition
    if (W !== doc.width || H !== doc.height) {
      graphParts.push(
        `[${current}]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2[vfit]`,
      );
      current = 'vfit';
    }
    if (isGif) {
      graphParts.push(`[${current}]fps=${fps},scale=${W}:-2:flags=lanczos,split[gs0][gs1]`);
      graphParts.push('[gs0]palettegen=max_colors=128[pl]');
      graphParts.push('[gs1][pl]paletteuse[gout]');
      current = 'gout';
    }
    finalVideoLabel = current;
  }

  // ---------- encoding ----------
  const encodeArgs: string[] = [];
  if (preset.container === 'mp4') {
    if (preset.videoCodec === 'h264') encodeArgs.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(preset.crf ?? 18), '-pix_fmt', 'yuv420p');
    else if (preset.videoCodec === 'h265') encodeArgs.push('-c:v', 'libx265', '-crf', String(preset.crf ?? 20), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1');
    if (preset.faststart) encodeArgs.push('-movflags', '+faststart');
    encodeArgs.push('-c:a', 'aac', '-b:a', String(preset.audioBitrate ?? 192_000));
  } else if (preset.container === 'webm') {
    encodeArgs.push('-c:v', 'libvpx-vp9', '-crf', String(preset.crf ?? 32), '-b:v', '0');
    encodeArgs.push('-c:a', 'libopus', '-b:a', String(preset.audioBitrate ?? 128_000));
  } else if (preset.container === 'mp3') {
    encodeArgs.push('-c:a', 'libmp3lame', '-b:a', String(preset.audioBitrate ?? 320_000), '-vn');
  } else if (preset.container === 'wav') {
    encodeArgs.push('-c:a', 'pcm_s16le', '-vn');
  } else if (preset.container === 'gif') {
    // no audio; palette graph already applied
  }

  const maps: string[] = [];
  if (!isAudioOnly && !isGif) maps.push('-map', `[${finalVideoLabel}]`);
  if (!isAudioOnly && isGif) maps.push('-map', '[gout]');
  if (!isGif) maps.push('-map', '[aout]');
  maps.push('-t', total.toFixed(3), '-r', String(fps));

  args.push('-filter_complex', graphParts.join(';'), ...maps, ...encodeArgs);

  return { args, totalDuration: total, textFiles };
}

export interface ExportJob {
  id: string;
  projectId: string;
  presetId: string;
  outputPath: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  fps: number;
  frame: number;
  error?: string;
  startedAt: string;
}

export class ExportRunner {
  private jobs = new Map<string, { job: ExportJob; child: ChildProcessWithoutNullStreams; stderrTail: string; cleanupFiles: string[] }>();

  start(
    jobId: string,
    planned: PlannedRender,
    outputPath: string,
    projectId: string,
    presetId: string,
    onUpdate: (job: ExportJob) => void,
    onDone: (job: ExportJob) => void,
  ): ExportJob {
    const job: ExportJob = {
      id: jobId,
      projectId,
      presetId,
      outputPath,
      state: 'running',
      progress: 0,
      fps: 0,
      frame: 0,
      startedAt: new Date().toISOString(),
    };

    const child = spawn(FFMPEG_PATH, [...planned.args, process.env.STUDIO_FFMPEG_DEBUG ? '-report' : '-nostdin', outputPath], { windowsHide: true }) as ChildProcessWithoutNullStreams;
    const entry = { job, child, stderrTail: '', cleanupFiles: [...planned.textFiles] };
    this.jobs.set(jobId, entry);

    let outBuf = '';
    child.stdout.on('data', (d: Buffer) => {
      outBuf += d.toString();
      const lines = outBuf.split('\n');
      outBuf = lines.pop() ?? '';
      for (const line of lines) {
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        const val = line.slice(eq + 1).trim();
        if (key === 'out_time_us' || key === 'out_time_ms') {
          const us = Number(val);
          if (Number.isFinite(us) && planned.totalDuration > 0) {
            job.progress = Math.min(0.99, Math.max(0, us / 1e6 / planned.totalDuration));
          }
        } else if (key === 'frame') {
          job.frame = Number(val) || job.frame;
        } else if (key === 'fps') {
          job.fps = Number(val) || job.fps;
        } else if (key === 'progress' && val === 'end') {
          job.progress = 0.99;
        }
      }
      onUpdate(job);
    });
    child.stderr.on('data', (d: Buffer) => {
      entry.stderrTail = (entry.stderrTail + d.toString()).slice(-8000);
    });
    child.on('error', (err) => {
      job.state = 'error';
      job.error = `Failed to start FFmpeg: ${err.message}`;
      onUpdate(job);
      onDone(job);
      setTimeout(() => this.jobs.delete(jobId), 60_000); // grace period for UI polling
      void this.cleanup(entry.cleanupFiles);
    });
    child.on('close', (code, signal) => {
      void this.cleanup(entry.cleanupFiles);
      if (job.state === 'cancelled') {
        onUpdate(job);
        onDone(job);
        setTimeout(() => this.jobs.delete(jobId), 60_000);
        return;
      }
      if (code === 0) {
        job.state = 'done';
        job.progress = 1;
      } else {
        job.state = 'error';
        job.error = entry.stderrTail || `FFmpeg exited with code ${code} (signal ${signal})`;
      }
      onUpdate(job);
      onDone(job);
      setTimeout(() => this.jobs.delete(jobId), 60_000);
    });

    return job;
  }

  cancel(jobId: string): boolean {
    const entry = this.jobs.get(jobId);
    if (!entry) return false;
    entry.job.state = 'cancelled';
    entry.child.kill('SIGTERM');
    setTimeout(() => {
      if (entry.child.exitCode === null) entry.child.kill('SIGKILL');
    }, 3000);
    return true;
  }

  get(jobId: string): ExportJob | undefined {
    return this.jobs.get(jobId)?.job;
  }

  private async cleanup(files: string[]): Promise<void> {
    for (const f of files) {
      try {
        await rm(f, { force: true });
        await rm(path.dirname(f), { force: true, recursive: true });
      } catch {
        // best effort
      }
    }
  }
}
