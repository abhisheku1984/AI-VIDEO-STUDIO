/**
 * THE LEARNING HUB – AI VIDEO STUDIO
 * Core editing model — framework-free, pure, fully unit-tested.
 *
 * The document is the single source of truth for both the browser preview and the
 * FFmpeg render planner. All timeline mutations go through pure operations that
 * validate and throw typed errors; UI code never mutates clips ad-hoc.
 */

export type TrackKind = 'video' | 'audio' | 'text';

export type AssetKind = 'video' | 'audio' | 'image';

export interface Transform {
  /** offset from centre, in fraction of composition width (−0.5..0.5 typical) */
  x: number;
  /** offset from centre, in fraction of composition height */
  y: number;
  scale: number;
  /** degrees */
  rotation: number;
  /** 0..1 */
  opacity: number;
}

export interface MediaAsset {
  id: string;
  kind: AssetKind;
  fileName: string;
  storedPath: string; // relative to app root (server-side)
  mimeType: string;
  sizeBytes: number;
  /** seconds; undefined for images */
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: boolean;
  /** file disappeared on disk */
  missing?: boolean;
}

export interface TextStyle {
  fontFamily: string;
  fontSize: number; // px at composition height 1080
  color: string;
  backgroundColor: string;
  bold: boolean;
  align: 'left' | 'center' | 'right';
}

export type ClipType = 'video' | 'audio' | 'image' | 'text';

export interface Clip {
  id: string;
  trackId: string;
  /** null for text clips */
  assetId: string | null;
  type: ClipType;
  /** timeline position, seconds */
  start: number;
  /** timeline duration, seconds (> 0) */
  duration: number;
  /** source-relative in point, seconds (>= 0) */
  inPoint: number;
  transform: Transform;
  /** 0..2 */
  volume: number;
  /** seconds */
  fadeIn: number;
  fadeOut: number;
  /** text clips */
  text?: string;
  textStyle?: TextStyle;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  locked: boolean;
  muted: boolean;
  hidden: boolean;
}

export interface ProjectDocument {
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  createdAt: string;
  updatedAt: string;
  assets: MediaAsset[];
  tracks: Track[];
  clips: Clip[];
}

export class TimelineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimelineError';
  }
}

export const DEFAULT_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };

export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 72,
  color: '#ffffff',
  backgroundColor: 'transparent',
  bold: true,
  align: 'center',
};

let idCounter = 0;
export function makeId(prefix: string): string {
  idCounter += 1;
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${rnd}${idCounter}`;
}

export const TRACK_KIND_FOR_ASSET: Record<AssetKind, TrackKind> = {
  video: 'video',
  image: 'video', // images live on video tracks
  audio: 'audio',
};

export const ASSET_KIND_FOR_TRACK: Record<TrackKind, AssetKind[]> = {
  video: ['video', 'image'],
  audio: ['audio'],
  text: [],
};

export function clipEnd(clip: Clip): number {
  return clip.start + clip.duration;
}

export function docEnd(doc: ProjectDocument): number {
  return doc.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
}

export function clipsOnTrack(doc: ProjectDocument, trackId: string): Clip[] {
  return doc.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
}

export function findAsset(doc: ProjectDocument, assetId: string): MediaAsset | undefined {
  return doc.assets.find((a) => a.id === assetId);
}

export function findTrack(doc: ProjectDocument, trackId: string): Track | undefined {
  return doc.tracks.find((t) => t.id === trackId);
}

export function findClip(doc: ProjectDocument, clipId: string): Clip | undefined {
  return doc.clips.find((c) => c.id === clipId);
}

/** Max source duration usable by a clip (images are unbounded). */
export function assetSourceDuration(asset: MediaAsset | undefined, type: ClipType): number {
  if (type === 'text' || type === 'image') return Number.POSITIVE_INFINITY;
  if (!asset) throw new TimelineError('Clip references a missing asset');
  if (asset.duration === undefined || !Number.isFinite(asset.duration)) {
    throw new TimelineError(`Asset ${asset.fileName} has no measurable duration`);
  }
  return asset.duration;
}

export function createTrack(doc: ProjectDocument, kind: TrackKind, name?: string): Track {
  const count = doc.tracks.filter((t) => t.kind === kind).length;
  const track: Track = {
    id: makeId('t'),
    kind,
    name: name ?? (kind === 'video' ? `V${count + 1}` : kind === 'audio' ? `A${count + 1}` : `T${count + 1}`),
    locked: false,
    muted: false,
    hidden: false,
  };
  doc.tracks.push(track);
  return track;
}

export function ensureTrack(doc: ProjectDocument, kind: TrackKind): Track {
  return doc.tracks.find((t) => t.kind === kind) ?? createTrack(doc, kind);
}

function assertNoOverlap(doc: ProjectDocument, clip: Clip, ignoreClipId?: string): void {
  const others = clipsOnTrack(doc, clip.trackId).filter((c) => c.id !== ignoreClipId);
  const start = clip.start;
  const end = clipEnd(clip);
  for (const o of others) {
    if (start < clipEnd(o) - 1e-6 && o.start < end - 1e-6) {
      throw new TimelineError(`Overlap on track: clip would overlap "${o.id}"`);
    }
  }
}

export interface NewClipInput {
  trackId?: string;
  assetId?: string | null;
  type: ClipType;
  start: number;
  duration?: number;
  inPoint?: number;
  text?: string;
  textStyle?: Partial<TextStyle>;
  transform?: Partial<Transform>;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
}

export function addClip(doc: ProjectDocument, input: NewClipInput): Clip {
  const start = Math.max(0, input.start);
  let track: Track | undefined;

  if (input.trackId) {
    track = findTrack(doc, input.trackId);
    if (!track) throw new TimelineError(`Track ${input.trackId} does not exist`);
    const compatible =
      input.type === 'text'
        ? track.kind === 'text'
        : input.assetId
          ? ASSET_KIND_FOR_TRACK[track.kind].includes(findAsset(doc, input.assetId)?.kind as AssetKind)
          : false;
    if (!compatible) throw new TimelineError(`Clip type ${input.type} is not compatible with ${track.kind} track ${track.name}`);
  } else {
    track = ensureTrack(doc, input.type === 'text' ? 'text' : input.type === 'audio' ? 'audio' : 'video');
  }

  const asset = input.assetId ? findAsset(doc, input.assetId) : undefined;
  if (input.type !== 'text' && !asset) throw new TimelineError('Media clip requires an existing asset');
  if (input.type === 'text' && !input.text) throw new TimelineError('Text clip requires text');

  const sourceDuration = assetSourceDuration(asset, input.type);
  let duration = input.duration ?? (input.type === 'text' ? 4 : (asset?.duration ?? 0));
  let inPoint = Math.max(0, input.inPoint ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) throw new TimelineError('Clip duration must be positive');
  duration = Math.min(duration, Math.max(0.01, sourceDuration - inPoint));
  if (inPoint >= sourceDuration) {
    inPoint = 0;
    duration = Math.min(duration, sourceDuration);
  }
  if (duration <= 0) throw new TimelineError('Not enough source media remaining for this clip');

  const clip: Clip = {
    id: makeId('c'),
    trackId: track.id,
    assetId: input.assetId ?? null,
    type: input.type,
    start,
    duration,
    inPoint,
    transform: { ...DEFAULT_TRANSFORM, ...(input.transform ?? {}) },
    volume: input.volume ?? 1,
    fadeIn: Math.max(0, input.fadeIn ?? 0),
    fadeOut: Math.max(0, input.fadeOut ?? 0),
    ...(input.type === 'text'
      ? { text: input.text, textStyle: { ...DEFAULT_TEXT_STYLE, ...(input.textStyle ?? {}) } }
      : {}),
  };
  assertNoOverlap(doc, clip);
  doc.clips.push(clip);
  return clip;
}

/** Find the free gap start >= from where a clip of `duration` fits on the track. */
export function findFreeSlot(doc: ProjectDocument, trackId: string, duration: number, from = 0): number {
  const clips = clipsOnTrack(doc, trackId);
  let cursor = Math.max(0, from);
  for (const c of clips) {
    if (cursor + duration <= c.start + 1e-6) return cursor;
    cursor = Math.max(cursor, clipEnd(c));
  }
  return cursor;
}

export function moveClip(doc: ProjectDocument, clipId: string, opts: { start?: number; trackId?: string }): void {
  const clip = findClip(doc, clipId);
  if (!clip) throw new TimelineError(`Clip ${clipId} not found`);
  const targetTrackId = opts.trackId ?? clip.trackId;
  const targetTrack = findTrack(doc, targetTrackId);
  if (!targetTrack) throw new TimelineError(`Track ${targetTrackId} does not exist`);
  if (targetTrack.locked) throw new TimelineError(`Track ${targetTrack.name} is locked`);

  if (targetTrackId !== clip.trackId) {
    const compatible =
      clip.type === 'text'
        ? targetTrack.kind === 'text'
        : clip.assetId
          ? ASSET_KIND_FOR_TRACK[targetTrack.kind].includes(findAsset(doc, clip.assetId)?.kind as AssetKind)
          : false;
    if (!compatible) throw new TimelineError(`Cannot move a ${clip.type} clip to a ${targetTrack.kind} track`);
  }

  const next: Clip = { ...clip, trackId: targetTrackId, start: Math.max(0, opts.start ?? clip.start) };
  assertNoOverlap(doc, next, clipId);
  Object.assign(clip, next);
}

export interface TrimResult {
  duration: number;
  inPoint: number;
  start: number;
}

/** Trim by edges. edge 'left'/'right' alters duration + inPoint within source bounds. */
export function trimClip(doc: ProjectDocument, clipId: string, edge: 'left' | 'right', delta: number): TrimResult {
  const clip = findClip(doc, clipId);
  if (!clip) throw new TimelineError(`Clip ${clipId} not found`);
  const asset = clip.assetId ? findAsset(doc, clip.assetId) : undefined;
  const sourceDuration = assetSourceDuration(asset, clip.type);

  if (edge === 'left') {
    let newStart = clip.start + delta;
    let newDuration = clip.duration - delta;
    let newIn = clip.inPoint + delta;
    if (newDuration < 0.05) {
      // clamp: don't allow inverted trim
      const allowed = clip.duration - 0.05;
      newStart = clip.start + allowed;
      newDuration = 0.05;
      newIn = clip.inPoint + allowed;
    }
    if (newStart < 0) {
      const shift = -newStart;
      newStart = 0;
      newDuration += shift;
      newIn = Math.max(0, newIn - shift);
    }
    if (newIn < 0) {
      const shift = -newIn;
      newIn = 0;
      newDuration += shift;
      newStart = Math.max(0, newStart - shift);
    }
    if (newIn + newDuration > sourceDuration) {
      const over = newIn + newDuration - sourceDuration;
      newDuration = Math.max(0.05, newDuration - over);
    }
    const next = { ...clip, start: newStart, duration: newDuration, inPoint: newIn };
    assertNoOverlap(doc, next, clipId);
    Object.assign(clip, next);
    return { duration: newDuration, inPoint: newIn, start: newStart };
  }

  // right edge
  let newDuration = clip.duration + delta;
  if (newDuration < 0.05) newDuration = 0.05;
  const maxDuration = sourceDuration - clip.inPoint;
  newDuration = Math.min(newDuration, maxDuration);
  const next = { ...clip, duration: newDuration };
  assertNoOverlap(doc, next, clipId);
  Object.assign(clip, next);
  return { duration: newDuration, inPoint: clip.inPoint, start: clip.start };
}

export function splitClipAt(doc: ProjectDocument, clipId: string, timelineTime: number): [Clip, Clip] | null {
  const clip = findClip(doc, clipId);
  if (!clip) throw new TimelineError(`Clip ${clipId} not found`);
  const offset = timelineTime - clip.start;
  if (offset <= 0.02 || offset >= clip.duration - 0.02) return null; // split point outside clip body

  const left: Clip = { ...clip, duration: offset };
  const right: Clip = {
    ...clip,
    id: makeId('c'),
    start: clip.start + offset,
    duration: clip.duration - offset,
    inPoint: clip.inPoint + offset,
    fadeIn: 0,
  };
  left.fadeOut = 0;
  assertNoOverlap(doc, left, clipId);
  assertNoOverlap(doc, right, clipId);
  const idx = doc.clips.findIndex((c) => c.id === clipId);
  doc.clips.splice(idx, 1, left, right);
  return [left, right];
}

export function removeClip(doc: ProjectDocument, clipId: string): void {
  const idx = doc.clips.findIndex((c) => c.id === clipId);
  if (idx === -1) throw new TimelineError(`Clip ${clipId} not found`);
  doc.clips.splice(idx, 1);
}

export function duplicateClip(doc: ProjectDocument, clipId: string): Clip {
  const clip = findClip(doc, clipId);
  if (!clip) throw new TimelineError(`Clip ${clipId} not found`);
  const copy: Clip = { ...JSON.parse(JSON.stringify(clip)), id: makeId('c') };
  copy.start = findFreeSlot(doc, clip.trackId, clip.duration, clipEnd(clip));
  assertNoOverlap(doc, copy);
  doc.clips.push(copy);
  return copy;
}

export interface ClipPropsPatch {
  transform?: Partial<Transform>;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
  text?: string;
  textStyle?: Partial<TextStyle>;
  speed?: number;
}

export function updateClipProps(doc: ProjectDocument, clipId: string, patch: ClipPropsPatch): void {
  const clip = findClip(doc, clipId);
  if (!clip) throw new TimelineError(`Clip ${clipId} not found`);
  if (patch.transform) clip.transform = { ...clip.transform, ...patch.transform };
  if (patch.volume !== undefined) clip.volume = Math.min(2, Math.max(0, patch.volume));
  if (patch.fadeIn !== undefined) clip.fadeIn = Math.max(0, patch.fadeIn);
  if (patch.fadeOut !== undefined) clip.fadeOut = Math.max(0, patch.fadeOut);
  if (patch.text !== undefined && clip.type === 'text') clip.text = patch.text;
  if (patch.textStyle && clip.type === 'text') {
    clip.textStyle = { ...(clip.textStyle ?? DEFAULT_TEXT_STYLE), ...patch.textStyle };
  }
}

export function updateTrack(doc: ProjectDocument, trackId: string, patch: Partial<Pick<Track, 'locked' | 'muted' | 'hidden' | 'name'>>): void {
  const track = findTrack(doc, trackId);
  if (!track) throw new TimelineError(`Track ${trackId} not found`);
  Object.assign(track, patch);
}

export function removeTrack(doc: ProjectDocument, trackId: string): void {
  const idx = doc.tracks.findIndex((t) => t.id === trackId);
  if (idx === -1) throw new TimelineError(`Track ${trackId} not found`);
  if (doc.clips.some((c) => c.trackId === trackId)) {
    throw new TimelineError('Track still has clips; remove them first');
  }
  doc.tracks.splice(idx, 1);
}

export function createDocument(name: string, opts?: Partial<Pick<ProjectDocument, 'width' | 'height' | 'fps'>>): ProjectDocument {
  const doc: ProjectDocument = {
    version: 1,
    id: makeId('p'),
    name,
    width: opts?.width ?? 1920,
    height: opts?.height ?? 1080,
    fps: opts?.fps ?? 30,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    assets: [],
    tracks: [],
    clips: [],
  };
  createTrack(doc, 'video', 'V1');
  createTrack(doc, 'audio', 'A1');
  createTrack(doc, 'text', 'Titles');
  return doc;
}

/** Split every clip under the playhead (razor-all, standard editing affordance). */
export function splitAllAt(doc: ProjectDocument, time: number): number {
  let count = 0;
  for (const clip of [...doc.clips]) {
    const result = splitClipAt(doc, clip.id, time);
    if (result) count += 1;
  }
  return count;
}

/** Remove a time range across all tracks (ripple delete of a range). */
export function removeRange(doc: ProjectDocument, start: number, end: number): number {
  if (end <= start) throw new TimelineError('Invalid range');
  let removed = 0;
  for (const track of doc.tracks) {
    const clips = clipsOnTrack(doc, track.id);
    for (const clip of clips) {
      const cEnd = clipEnd(clip);
      if (cEnd <= start + 1e-6 || clip.start >= end - 1e-6) continue;
      if (clip.start >= start - 1e-6 && cEnd <= end + 1e-6) {
        removeClip(doc, clip.id);
        removed += 1;
        continue;
      }
      // partial overlap left side
      if (clip.start < start) {
        const trimClipRight = clip.duration - (end - clip.start);
        if (trimClipRight > 0.02) {
          clip.duration = trimClipRight;
          clip.inPoint += end - clip.start;
          removed += 1;
        } else {
          removeClip(doc, clip.id);
          removed += 1;
          continue;
        }
      } else {
        // partial overlap right side
        const shift = end - clip.start;
        clip.start = start;
        clip.inPoint += shift;
        clip.duration -= shift;
        removed += 1;
      }
      void track;
    }
    // ripple: close gaps created in this track
    let cursor = 0;
    for (const clip of clipsOnTrack(doc, track.id)) {
      if (clip.start > cursor + 1e-6) {
        const gap = clip.start - cursor;
        clip.start -= gap;
      }
      cursor = clipEnd(clip);
    }
  }
  return removed;
}
