/**
 * SRT / WebVTT parsing and serialisation.
 * Used by subtitle import (UI + server) and SRT export.
 */

export interface SubtitleCue {
  start: number; // seconds
  end: number; // seconds
  text: string;
}

function parseTimestamp(raw: string): number {
  const m = raw.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
  if (!m) throw new Error(`Invalid timestamp: ${raw}`);
  const [, h, mm, ss, ms] = m;
  return Number(h ?? 0) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms.padEnd(3, '0')) / 1000;
}

function formatTimestamp(seconds: number, comma: boolean): string {
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const ms = Math.round((total - Math.floor(total)) * 1000);
  const sep = comma ? ',' : '.';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
}

export function parseSubtitles(content: string): SubtitleCue[] {
  const text = content.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
  const isVtt = /^WEBVTT/i.test(text.trim());
  const blocks = text.split(/\n\n+/);
  const cues: SubtitleCue[] = [];
  const timeLine = /(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})/;

  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;
    if (isVtt && (lines[0].trim().toUpperCase().startsWith('WEBVTT') || /^(NOTE|STYLE|REGION)\b/.test(lines[0]))) {
      continue;
    }
    const timeIdx = lines.findIndex((l) => timeLine.test(l));
    if (timeIdx === -1) continue;
    const match = lines[timeIdx].match(timeLine);
    if (!match) continue;
    const body = lines.slice(timeIdx + 1).join('\n').trim();
    if (!body) continue;
    try {
      cues.push({ start: parseTimestamp(match[1]), end: parseTimestamp(match[2]), text: body });
    } catch {
      // skip malformed cue rather than failing the whole import
    }
  }
  return cues;
}

export function toSrt(cues: SubtitleCue[]): string {
  return (
    cues
      .map((c, i) => `${i + 1}\n${formatTimestamp(c.start, true)} --> ${formatTimestamp(c.end, true)}\n${c.text}`)
      .join('\n\n') + '\n'
  );
}

export function toVtt(cues: SubtitleCue[]): string {
  return (
    'WEBVTT\n\n' +
    cues
      .map((c) => `${formatTimestamp(c.start, false)} --> ${formatTimestamp(c.end, false)}\n${c.text}`)
      .join('\n\n') +
    '\n'
  );
}
