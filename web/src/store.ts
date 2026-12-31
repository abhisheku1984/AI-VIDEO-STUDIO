/**
 * Editor store: single source of truth for the open document + playback state.
 * All timeline mutations go through core operations and the undo history.
 */
import { useSyncExternalStore } from 'react';
import {
  addClip as coreAddClip,
  createDocument,
  createTrack,
  duplicateClip,
  moveClip,
  removeClip,
  removeTrack,
  splitClipAt,
  splitAllAt,
  trimClip,
  updateClipProps,
  updateTrack,
  findFreeSlot,
  docEnd,
  type Clip,
  type MediaAsset,
  type ProjectDocument,
  type TrackKind,
} from '../../src/core/timeline';
import { History, cloneDoc } from '../../src/core/history';
import type { CueDTO } from './api';

export type SelectionState = { clipIds: string[] } | null;

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'success' | 'warn';
  message: string;
}

class EditorStore {
  doc: ProjectDocument | null = null;
  dirty = false;
  playing = false;
  currentTime = 0;
  selection: SelectionState = null;
  zoom = 60; // px per second
  previewZoom: 'fit' | number = 'fit';
  aspect: { w: number; h: number } | null = null; // preview aspect override (null = project)
  toasts: Toast[] = [];
  autosaveEnabled = true;
  lastSavedAt: string | null = null;
  snapEnabled = true;

  private history = new History<ProjectDocument | null>(null);
  private listeners = new Set<() => void>();
  private toastId = 0;
  private snapshotVersion = 0;
  private lastCoalesceKey: string | null = null;
  private lastCoalesceTime = 0;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshotVersion = () => this.snapshotVersion;

  private emit() {
    this.snapshotVersion += 1;
    this.listeners.forEach((l) => l());
  }

  toast(kind: Toast['kind'], message: string) {
    const id = ++this.toastId;
    this.toasts = [...this.toasts, { id, kind, message }];
    this.emit();
    setTimeout(() => {
      this.toasts = this.toasts.filter((t) => t.id !== id);
      this.emit();
    }, kind === 'error' ? 7000 : 3500);
  }

  dismissToast(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id);
    this.emit();
  }

  // ---------- project lifecycle ----------
  newProject(name: string, width: number, height: number, fps: number) {
    this.doc = createDocument(name, { width, height, fps });
    this.history.reset(cloneDoc(this.doc));
    this.currentTime = 0;
    this.selection = null;
    this.dirty = false;
    this.emit();
  }

  loadDoc(doc: ProjectDocument) {
    this.doc = doc;
    this.history.reset(cloneDoc(doc));
    this.currentTime = 0;
    this.selection = null;
    this.dirty = false;
    this.emit();
  }

  setDirty() {
    this.dirty = true;
    this.emit();
  }

  markSaved() {
    this.dirty = false;
    this.lastSavedAt = new Date().toISOString();
    this.emit();
  }

  /** Commit a mutation through the undo stack. Bursts with the same coalesceKey merge into ONE undo step. */
  commit(mutator: (doc: ProjectDocument) => void, coalesceKey?: string) {
    if (!this.doc) return;
    const next = cloneDoc(this.doc);
    try {
      mutator(next);
    } catch (err) {
      this.toast('error', err instanceof Error ? err.message : 'Operation failed');
      return;
    }
    const now = Date.now();
    const coalesce =
      Boolean(coalesceKey) &&
      coalesceKey === this.lastCoalesceKey &&
      now - this.lastCoalesceTime < 900 &&
      this.history.canUndo();
    this.doc = next;
    this.dirty = true;
    if (coalesce) this.history.replace(cloneDoc(next));
    else this.history.push(cloneDoc(next));
    this.lastCoalesceKey = coalesceKey ?? null;
    this.lastCoalesceTime = now;
    this.emit();
  }

  toggleSnap() {
    this.snapEnabled = !this.snapEnabled;
    this.emit();
  }

  undo() {
    if (!this.doc) return;
    const prev = this.history.undo();
    if (prev) {
      this.doc = prev;
      this.dirty = true;
      this.lastCoalesceKey = null;
      this.emit();
    } else {
      this.toast('info', 'Nothing to undo');
    }
  }

  redo() {
    if (!this.doc) return;
    const next = this.history.redo();
    if (next) {
      this.doc = next;
      this.dirty = true;
      this.lastCoalesceKey = null;
      this.emit();
    } else {
      this.toast('info', 'Nothing to redo');
    }
  }

  canUndo() {
    return this.history.canUndo();
  }

  canRedo() {
    return this.history.canRedo();
  }

  // ---------- playback ----------
  setPlaying(playing: boolean) {
    this.playing = playing;
    this.emit();
  }

  seek(t: number) {
    const end = this.doc ? docEnd(this.doc) : 0;
    this.currentTime = Math.min(Math.max(0, t), end);
    this.emit();
  }

  // ---------- selection ----------
  select(clipIds: string[]) {
    this.selection = clipIds.length ? { clipIds } : null;
    this.emit();
  }

  selectedClip(): Clip | null {
    if (!this.doc || !this.selection || this.selection.clipIds.length !== 1) return null;
    return this.doc.clips.find((c) => c.id === this.selection!.clipIds[0]) ?? null;
  }

  // ---------- ops ----------
  addAssetToTimeline(asset: MediaAsset, start?: number, trackId?: string) {
    this.commit((doc) => {
      const kind: TrackKind = asset.kind === 'audio' ? 'audio' : 'video';
      let track = trackId ?? doc.tracks.find((t) => t.kind === kind)?.id;
      if (!track) {
        track = createTrack(doc, kind).id;
      }
      const dur = asset.kind === 'image' ? 5 : asset.duration ?? 5;
      const s = start ?? findFreeSlot(doc, track, dur, 0);
      coreAddClip(doc, {
        trackId: track,
        assetId: asset.id,
        type: asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'image' : 'video',
        start: s,
        duration: dur,
      });
    });
  }

  addTextClip(text: string, start: number, trackId?: string) {
    this.commit((doc) => {
      let track = trackId ?? doc.tracks.find((t) => t.kind === 'text')?.id;
      if (!track) track = createTrack(doc, 'text').id;
      coreAddClip(doc, { trackId: track, type: 'text', text, start, duration: 4 });
    });
  }

  /** Add a text clip with preset styling + fades in one undo step (text library cards). */
  addTextPreset(text: string, start: number, patch: Parameters<typeof updateClipProps>[2], presetId?: string) {
    this.commit((doc) => {
      const track = doc.tracks.find((t) => t.kind === 'text')?.id ?? createTrack(doc, 'text').id;
      const clip = coreAddClip(doc, { trackId: track, type: 'text', text, start, duration: 4 });
      updateClipProps(doc, clip.id, patch);
      if (patch.textStyle?.fontSize && patch.textStyle.fontSize > 40) {
        const c = doc.clips.find((c) => c.id === clip.id);
        if (c) { c.duration = Math.max(2.5, Math.min(4, 2 + text.length * 0.06)); }
      }
    }, presetId);
  }

  setWatermark(w: ProjectDocument['watermark']) {
    this.commit((doc) => {
      doc.watermark = w;
    }, 'watermark');
  }

  addSubtitleTrack(cues: CueDTO[], trackName: string) {
    this.commit((doc) => {
      const track = createTrack(doc, 'text', trackName);
      for (const cue of cues) {
        coreAddClip(doc, {
          trackId: track.id,
          type: 'text',
          text: cue.text,
          start: cue.start,
          duration: Math.max(0.3, cue.end - cue.start),
        });
      }
    });
  }

  moveClip(clipId: string, start: number, trackId?: string) {
    this.commit((doc) => moveClip(doc, clipId, { start, trackId }));
  }

  trim(clipId: string, edge: 'left' | 'right', delta: number) {
    this.commit((doc) => trimClip(doc, clipId, edge, delta));
  }

  splitAt(clipId: string, time: number) {
    let didSplit = false;
    this.commit((doc) => {
      const result = splitClipAt(doc, clipId, time);
      if (result) didSplit = true;
      else throw new Error('Split point is outside the clip body');
    });
    if (didSplit) this.toast('success', 'Clip split');
  }

  splitAllAtPlayhead() {
    let count = 0;
    this.commit((doc) => {
      count = splitAllAt(doc, this.currentTime);
      if (count === 0) throw new Error('No clip under the playhead to split');
    });
    if (count) this.toast('success', `Split ${count} clip${count > 1 ? 's' : ''}`);
  }

  deleteSelected() {
    const ids = this.selection?.clipIds ?? [];
    if (!ids.length) return;
    this.commit((doc) => {
      for (const id of ids) removeClip(doc, id);
    });
    this.select([]);
  }

  duplicateSelected() {
    const ids = this.selection?.clipIds ?? [];
    if (ids.length !== 1) return;
    this.commit((doc) => duplicateClip(doc, ids[0]));
  }

  updateSelectedProps(patch: Parameters<typeof updateClipProps>[2], coalesceKey?: string) {
    const sel = this.selection?.clipIds ?? [];
    if (!sel.length) return;
    this.commit((doc) => {
      for (const id of sel) updateClipProps(doc, id, patch);
    }, coalesceKey);
  }

  updateTrack(trackId: string, patch: { locked?: boolean; muted?: boolean; hidden?: boolean; name?: string }) {
    this.commit((doc) => updateTrack(doc, trackId, patch));
  }

  addTrack(kind: TrackKind) {
    this.commit((doc) => {
      createTrack(doc, kind);
    });
  }

  removeTrack(trackId: string) {
    this.commit((doc) => removeTrack(doc, trackId));
  }

  setZoom(zoom: number) {
    this.zoom = Math.min(400, Math.max(8, zoom));
    this.emit();
  }

  setPreviewZoom(z: 'fit' | number) {
    this.previewZoom = z;
    this.emit();
  }

  setAspect(aspect: { w: number; h: number } | null) {
    this.aspect = aspect;
    this.emit();
  }
}

export const store = new EditorStore();

export function useEditor() {
  useSyncExternalStore(store.subscribe, store.getSnapshotVersion);
  return store;
}
