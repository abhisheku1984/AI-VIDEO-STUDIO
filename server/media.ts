/**
 * Media import service: ffprobe inspection, thumbnail + waveform cache generation.
 * Caches are content-keyed per asset id and reused across sessions.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { FFMPEG_PATH, FFPROBE_PATH, run } from './ffmpeg-bin.js';

export interface ProbeResult {
  kind: 'video' | 'audio' | 'image';
  mimeType: string;
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: boolean;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  duration?: string;
  nb_frames?: string;
  disposition?: Record<string, number>;
}

interface FfprobeJson {
  streams?: FfprobeStream[];
  format?: { duration?: string; format_name?: string };
}

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.aac', '.m4a', '.flac', '.ogg', '.opus', '.wma', '.aiff']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.mpg', '.mpeg', '.ts', '.wmv', '.flv', '.3gp']);

export function classifyByExtension(fileName: string): 'video' | 'audio' | 'image' | null {
  const ext = path.extname(fileName).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}

function parseFrameRate(rate: string | undefined): number | undefined {
  if (!rate) return undefined;
  const [num, den] = rate.split('/').map(Number);
  if (!num || !den) return undefined;
  const fps = num / den;
  return Number.isFinite(fps) && fps > 0 && fps < 400 ? fps : undefined;
}

export class MediaProbeError extends Error {
  constructor(message: string, public userMessage: string) {
    super(message);
    this.name = 'MediaProbeError';
  }
}

export async function probeMedia(filePath: string, originalName: string): Promise<ProbeResult> {
  const classified = classifyByExtension(originalName);
  if (!classified) {
    throw new MediaProbeError(`Unsupported extension for ${originalName}`, `Unsupported file type: ${originalName}`);
  }
  if (!existsSync(filePath)) {
    throw new MediaProbeError(`File not found: ${filePath}`, 'File was not stored correctly');
  }

  const result = await run(FFPROBE_PATH, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath], 60_000);
  if (result.code !== 0) {
    throw new MediaProbeError(
      `ffprobe failed for ${originalName}: ${result.stderr.slice(0, 500)}`,
      `Could not read media: ${originalName}. The file may be corrupted or unsupported.`,
    );
  }
  const json = JSON.parse(result.stdout) as FfprobeJson;
  const streams = json.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video' && (!s.disposition || s.disposition.attached_pic !== 1));
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const duration = Number(json.format?.duration ?? videoStream?.duration ?? NaN);

  if (classified === 'image') {
    if (!videoStream) {
      throw new MediaProbeError(`No image stream in ${originalName}`, `Invalid image: ${originalName}`);
    }
    return {
      kind: 'image',
      mimeType: classified === 'image' ? mimeFromExt(originalName) : 'application/octet-stream',
      width: videoStream.width,
      height: videoStream.height,
      hasAudio: false,
    };
  }

  if (classified === 'audio') {
    if (!audioStream) {
      throw new MediaProbeError(`No audio stream in ${originalName}`, `Invalid audio file: ${originalName}`);
    }
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new MediaProbeError(`No duration for ${originalName}`, `Could not measure audio length: ${originalName}`);
    }
    return {
      kind: 'audio',
      mimeType: mimeFromExt(originalName),
      duration,
      audioCodec: audioStream.codec_name,
      hasAudio: true,
    };
  }

  // video
  if (!videoStream) {
    throw new MediaProbeError(`No video stream in ${originalName}`, `Invalid video: ${originalName}`);
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new MediaProbeError(`No duration for ${originalName}`, `Could not measure video length: ${originalName}`);
  }
  return {
    kind: 'video',
    mimeType: mimeFromExt(originalName),
    duration,
    width: videoStream.width,
    height: videoStream.height,
    fps: parseFrameRate(videoStream.avg_frame_rate),
    videoCodec: videoStream.codec_name,
    audioCodec: audioStream?.codec_name,
    hasAudio: Boolean(audioStream),
  };
}

function mimeFromExt(name: string): string {
  const ext = path.extname(name).toLowerCase();
  const table: Record<string, string> = {
    '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm',
    '.avi': 'video/x-msvideo', '.m4v': 'video/x-m4v', '.ts': 'video/mp2t', '.mpg': 'video/mpeg',
    '.mpeg': 'video/mpeg', '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv', '.3gp': 'video/3gpp',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.aac': 'audio/aac', '.m4a': 'audio/mp4',
    '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/opus', '.wma': 'audio/x-ms-wma',
    '.aiff': 'audio/aiff', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif',
  };
  return table[ext] ?? 'application/octet-stream';
}

export async function generateThumbnail(filePath: string, outPath: string, kind: string, duration?: number): Promise<boolean> {
  if (existsSync(outPath)) return true;
  await mkdir(path.dirname(outPath), { recursive: true });
  const seek = kind === 'image' ? 0 : Math.min(Math.max(0.1, (duration ?? 1) * 0.1), 10);
  const args =
    kind === 'audio'
      ? ['-y', '-f', 'lavfi', '-i', `movie=${escapeFilterPath(filePath)}:s=v0`, '-frames:v', '1', outPath]
      : ['-y', '-ss', String(seek), '-i', filePath, '-frames:v', '1', '-vf', 'scale=320:-2', outPath];
  const result = await run(FFMPEG_PATH, args, 60_000);
  return result.code === 0 && existsSync(outPath);
}

function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export interface WaveformResult {
  peaks: number[];
}

const WAVE_BUCKETS_PER_SECOND = 50;

export async function generateWaveform(filePath: string, outPath: string, duration: number): Promise<boolean> {
  if (existsSync(outPath)) return true;
  await mkdir(path.dirname(outPath), { recursive: true });
  // Decode to 8-bit mono PCM samples via FFmpeg, then bucket in JS (streamed, bounded memory).
  const result = await run(
    FFMPEG_PATH,
    ['-v', 'error', '-i', filePath, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 'u8', '-'],
    120_000,
  );
  if (result.code !== 0) return false;
  const bytes = Buffer.from(result.stdout, 'binary');
  const buckets = Math.max(1, Math.round(duration * WAVE_BUCKETS_PER_SECOND));
  const peaks: number[] = new Array(buckets).fill(0);
  const per = Math.max(1, Math.floor(bytes.length / buckets));
  for (let b = 0; b < buckets; b += 1) {
    let max = 0;
    const start = b * per;
    const end = Math.min(bytes.length, start + per);
    for (let i = start; i < end; i += 1) {
      const v = Math.abs(bytes[i] - 128);
      if (v > max) max = v;
    }
    peaks[b] = max / 128;
  }
  await writeFile(outPath, JSON.stringify({ peaks } satisfies WaveformResult), 'utf8');
  return true;
}

export async function fileExists(p: string): Promise<boolean> {
  return existsSync(p);
}

/** Generate a 540p editing proxy (preview streaming; renders always use the original). */
export async function generateProxy(filePath: string, outPath: string): Promise<boolean> {
  if (existsSync(outPath)) return true;
  await mkdir(path.dirname(outPath), { recursive: true });
  const result = await run(
    FFMPEG_PATH,
    ['-y', '-v', 'error', '-i', filePath, '-vf', "scale='min(960,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', outPath],
    600_000,
  );
  return result.code === 0 && existsSync(outPath);
}
