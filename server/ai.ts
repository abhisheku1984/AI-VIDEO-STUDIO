/**
 * Local AI analysis service (free, offline, rule-based — no provider needed).
 * Real FFmpeg DSP analysis → structured editing plans the user reviews before applying.
 * This is honestly labelled: it is deterministic analysis, not generative AI.
 */
import { FFMPEG_PATH, run } from './ffmpeg-bin.js';
import { removeRange, type ProjectDocument } from '../src/core/timeline.js';

export interface SilenceRange {
  start: number;
  end: number;
}

export interface PlanOp {
  op: 'removeRange';
  start: number;
  end: number;
  reason: string;
}

export interface AIPlan {
  id: string;
  kind: 'remove-silence';
  label: string;
  summary: string;
  warnings: string[];
  ops: PlanOp[];
  stats: {
    analysedDuration: number;
    silenceCount: number;
    silenceTotal: number;
    estimatedSaved: number;
  };
}

interface DetectResult {
  ranges: SilenceRange[];
  raw: string;
}

export async function detectSilence(
  mediaPath: string,
  duration: number,
  noiseDb: number,
  minSilence: number,
): Promise<DetectResult> {
  const res = await run(
    FFMPEG_PATH,
    [
      '-ss', '0', '-t', duration.toFixed(3),
      '-i', mediaPath,
      '-map', '0:a:0',
      '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilence.toFixed(2)}`,
      '-f', 'null', '-',
    ],
    180_000,
  );
  if (res.code !== 0 && !res.stderr.includes('silence_start')) {
    throw new Error(`silencedetect failed: ${res.stderr.slice(-400)}`);
  }
  const ranges: SilenceRange[] = [];
  let pendingStart: number | null = null;
  const re = /silence_(start|end):\s*(-?[\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(res.stderr)) !== null) {
    if (m[1] === 'start') {
      pendingStart = Math.max(0, Number(m[2]));
    } else if (pendingStart !== null) {
      const end = Number(m[2]);
      if (end > pendingStart) ranges.push({ start: pendingStart, end });
      pendingStart = null;
    }
  }
  if (pendingStart !== null) ranges.push({ start: pendingStart, end: duration });
  return { ranges, raw: res.stderr };
}

export interface BuildPlanInput {
  doc: ProjectDocument;
  assetId: string;
  noiseDb?: number; // default -35
  minSilence?: number; // seconds, default 0.5
  padding?: number; // keep padding around speech, default 0.25
}

export async function buildSilencePlan(input: BuildPlanInput): Promise<AIPlan> {
  const asset = input.doc.assets.find((a) => a.id === input.assetId);
  if (!asset) throw new Error('Unknown asset');
  if (!asset.hasAudio || asset.duration === undefined) {
    throw new Error('Asset has no audio track to analyse');
  }
  const noiseDb = input.noiseDb ?? -35;
  const minSilence = input.minSilence ?? 0.5;
  const padding = input.padding ?? 0.25;

  const detected = await detectSilence(asset.storedPath, asset.duration, noiseDb, minSilence);

  // Silence must sit inside the clip(s) of this asset to be removable.
  const clipsUsing = input.doc.clips.filter((c) => c.assetId === input.assetId);
  if (clipsUsing.length === 0) {
    throw new Error('Asset is not used on the timeline yet');
  }

  const ops: PlanOp[] = [];
  for (const range of detected.ranges) {
    const start = range.start + padding;
    const end = range.end - padding;
    if (end - start < 0.15) continue; // keep short gaps; only trim meaningful silence
    ops.push({ op: 'removeRange', start, end, reason: `Silence ${(range.end - range.start).toFixed(1)}s detected (below ${noiseDb}dB)` });
  }
  const silenceTotal = detected.ranges.reduce((s, r) => s + (r.end - r.start), 0);

  return {
    id: `plan_${Date.now().toString(36)}`,
    kind: 'remove-silence',
    label: 'Remove silence pauses',
    summary:
      ops.length === 0
        ? 'No significant silence found — nothing to remove.'
        : `${ops.length} silence pause(s) found; removing about ${silenceTotal.toFixed(1)}s from the ${asset.fileName} timeline section(s).`,
    warnings: [
      'Local rule-based analysis (FFmpeg silencedetect) — not generative AI.',
      'Pauses are removed on all tracks spanning the same time range (ripple).',
    ],
    ops,
    stats: {
      analysedDuration: asset.duration,
      silenceCount: detected.ranges.length,
      silenceTotal,
      estimatedSaved: ops.reduce((s, o) => s + (o.end - o.start), 0),
    },
  };
}

/**
 * Apply a plan to a document (used by both server preview and the UI approval flow).
 * Returns a NEW document; original is untouched (non-destructive).
 */
export function applyPlan(doc: ProjectDocument, plan: AIPlan): { doc: ProjectDocument; applied: number } {
  const next: ProjectDocument = JSON.parse(JSON.stringify(doc));
  let applied = 0;
  // apply ranges in reverse so earlier removals don't shift later coordinates
  const sorted = [...plan.ops].sort((a, b) => b.start - a.start);
  for (const op of sorted) {
    try {
      removeRange(next, op.start, op.end);
      applied += 1;
    } catch {
      // overlapping removals can become invalid after earlier removals; skip
    }
  }
  return { doc: next, applied };
}
