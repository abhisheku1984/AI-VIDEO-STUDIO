/**
 * Long-to-short heuristics (Milestone 4 v1): deterministic, local, honest.
 * Signals: speech blocks (from silencedetect) + visual cuts (scene detection).
 * Ranks candidate windows by speech density + visual activity; proposes 15–60s segments.
 * These are suggestions for the user to review — no generative claims.
 */
import { FFMPEG_PATH, run } from './ffmpeg-bin.js';
import { detectSilence } from './ai.js';

export interface Segment {
  start: number;
  end: number;
  score: number;
  reasons: string[];
}

export async function detectSceneCuts(mediaPath: string, duration: number, threshold = 0.3): Promise<number[]> {
  const res = await run(
    FFMPEG_PATH,
    ['-t', duration.toFixed(3), '-i', mediaPath, '-vf', `select='gt(scene,${threshold})',showinfo`, '-an', '-f', 'null', '-'],
    300_000,
  );
  const times: number[] = [];
  const re = /pts_time:([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(res.stderr)) !== null) {
    const t = Number(m[1]);
    if (Number.isFinite(t) && t > 0 && t < duration) times.push(t);
  }
  return times.sort((a, b) => a - b);
}

export interface SilenceRangeLike {
  start: number;
  end: number;
}

/** Invert silence ranges into speech blocks. */
export function speechBlocks(silences: SilenceRangeLike[], duration: number): SilenceRangeLike[] {
  const blocks: SilenceRangeLike[] = [];
  let cursor = 0;
  for (const s of silences) {
    if (s.start > cursor + 0.2) blocks.push({ start: cursor, end: Math.min(s.start, duration) });
    cursor = Math.max(cursor, s.end);
  }
  if (cursor < duration - 0.2) blocks.push({ start: cursor, end: duration });
  return blocks;
}

/**
 * Pure ranking function (unit-tested): propose up to `targetCount` windows of `minLen`..`maxLen`
 * seconds that maximise speech density and contain visual cuts.
 */
export function proposeSegments(
  duration: number,
  scenes: number[],
  speech: SilenceRangeLike[],
  targetCount = 3,
  minLen = 15,
  maxLen = 55,
): Segment[] {
  if (duration <= minLen + 1) return [];
  const candidates: Segment[] = [];
  // seed candidate starts: speech block starts + scene cuts, dedup + sort
  const starts = Array.from(new Set([...speech.map((s) => s.start), ...scenes, 0]))
    .filter((t) => t >= 0 && t <= duration - minLen)
    .sort((a, b) => a - b);

  const boundaries = Array.from(new Set([0, ...scenes, ...speech.flatMap((s) => [s.start, s.end]), duration])).sort((a, b) => a - b);

  for (const start of starts) {
    // choose end: latest boundary within maxLen, at least minLen (respecting duration)
    const inRange = boundaries.filter((b) => b > start + minLen && b <= start + maxLen && b <= duration);
    let end: number;
    if (inRange.length > 0) end = inRange[inRange.length - 1];
    else if (start + minLen <= duration) end = Math.min(duration, start + maxLen);
    else continue;
    if (end - start < minLen) continue;

    const speechInside = speech.reduce((acc, s) => acc + Math.max(0, Math.min(end, s.end) - Math.max(start, s.start)), 0);
    const speechDensity = speechInside / (end - start);
    const cutsInside = scenes.filter((t) => t > start && t < end).length;
    // hook bonus: openings of the video and right after long pauses tend to retain viewers
    const hookBonus = start === 0 ? 0.08 : 0;
    const score = speechDensity * 0.75 + Math.min(1, cutsInside / 4) * 0.2 + hookBonus;
    const reasons: string[] = [];
    if (speechDensity > 0.8) reasons.push('dense speech');
    else if (speechDensity > 0.55) reasons.push('mostly speech');
    if (cutsInside >= 2) reasons.push(`${cutsInside} visual changes`);
    if (start === 0) reasons.push('strong opening');
    candidates.push({ start: Number(start.toFixed(2)), end: Number(end.toFixed(2)), score: Number(score.toFixed(3)), reasons });
  }

  // non-overlapping top-N by score
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const picked: Segment[] = [];
  for (const cand of sorted) {
    if (picked.some((p) => cand.start < p.end && p.start < cand.end)) continue;
    picked.push(cand);
    if (picked.length >= targetCount) break;
  }
  return picked.sort((a, b) => a.start - b.start);
}

export interface ShortProposal extends Segment {
  label: string;
}

export async function analyzeForShorts(
  mediaPath: string,
  duration: number,
  targetCount = 3,
): Promise<{ proposals: ShortProposal[]; scenes: number[] }> {
  const [silence, scenes] = await Promise.all([
    detectSilence(mediaPath, duration, -35, 0.6),
    detectSceneCuts(mediaPath, duration).catch(() => [] as number[]),
  ]);
  const speech = speechBlocks(silence.ranges, duration);
  const proposals = proposeSegments(duration, scenes, speech, targetCount).map((p, i) => ({
    ...p,
    label: `Short ${i + 1} · ${fmt(p.start)}–${fmt(p.end)} (${(p.end - p.start).toFixed(0)}s)`,
  }));
  return { proposals, scenes };
}

function fmt(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
