/**
 * FFmpeg / FFprobe binary resolution and command helpers (server side).
 * Binaries come from @ffmpeg-installer / @ffprobe-installer (real static builds).
 */
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import ffprobeInstaller from '@ffprobe-installer/ffprobe';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';

function resolveBinary(p: string): string {
  if (existsSync(p)) {
    try {
      chmodSync(p, 0o755);
    } catch {
      // best effort; may already be executable
    }
  }
  return p;
}

export const FFMPEG_PATH = resolveBinary(ffmpegInstaller.path);
export const FFPROBE_PATH = resolveBinary(ffprobeInstaller.path);

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function run(cmd: string, args: string[], timeoutMs = 120_000): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    const cap = 400_000;
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < cap) stdout += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < cap) stderr += d.toString();
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}
