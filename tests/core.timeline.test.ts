import { describe, expect, it } from 'vitest';
import {
  addClip, createDocument, duplicateClip, findFreeSlot, moveClip, removeClip, removeRange,
  splitAllAt, splitClipAt, TimelineError, trimClip, updateClipProps,
  type MediaAsset,
} from '../src/core/timeline';

function makeAsset(id: string, duration = 10, kind: MediaAsset['kind'] = 'video'): MediaAsset {
  return {
    id, kind, fileName: `${id}.mp4`, storedPath: `data/media/${id}.mp4`, mimeType: 'video/mp4',
    sizeBytes: 1000, duration: kind === 'image' ? undefined : duration, width: 640, height: 360,
    fps: 30, videoCodec: kind === 'image' ? undefined : 'h264', hasAudio: kind === 'video',
  };
}

function docWithAsset() {
  const doc = createDocument('Test');
  doc.assets.push(makeAsset('a1'));
  return doc;
}

describe('addClip', () => {
  it('adds a clip with computed duration', () => {
    const doc = docWithAsset();
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    expect(clip.duration).toBe(4);
    expect(clip.inPoint).toBe(0);
    expect(doc.clips).toHaveLength(1);
  });

  it('defaults duration to asset duration', () => {
    const doc = docWithAsset();
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0 });
    expect(clip.duration).toBe(10);
  });

  it('rejects overlapping clips on the same track', () => {
    const doc = docWithAsset();
    addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 5 });
    expect(() => addClip(doc, { assetId: 'a1', type: 'video', start: 3, duration: 5 })).toThrow(TimelineError);
  });

  it('rejects unknown asset', () => {
    const doc = docWithAsset();
    expect(() => addClip(doc, { assetId: 'nope', type: 'video', start: 0 })).toThrow(TimelineError);
  });

  it('rejects audio asset on a video track', () => {
    const doc = docWithAsset();
    doc.assets.push(makeAsset('a2', 10, 'audio'));
    expect(() => addClip(doc, { assetId: 'a2', type: 'audio', start: 0, trackId: doc.tracks[0].id })).toThrow(TimelineError);
  });

  it('clips to source bounds when inPoint leaves no room', () => {
    const doc = docWithAsset();
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, inPoint: 8, duration: 5 });
    expect(clip.duration).toBeLessThanOrEqual(2);
  });
});

describe('moveClip / trimClip', () => {
  it('moves a clip into a free slot', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    moveClip(doc, c.id, { start: 5 });
    expect(c.start).toBe(5);
  });

  it('refuses move into overlap', () => {
    const doc = docWithAsset();
    const c1 = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    addClip(doc, { assetId: 'a1', type: 'video', start: 4, duration: 4 });
    expect(() => moveClip(doc, c1.id, { start: 5 })).toThrow(TimelineError);
  });

  it('trims right edge within source duration', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    trimClip(doc, c.id, 'right', 6);
    expect(c.duration).toBe(10); // asset is 10s
    trimClip(doc, c.id, 'right', 100);
    expect(c.duration).toBe(10);
  });

  it('trims left edge shifting inPoint', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 2, duration: 6, inPoint: 0 });
    trimClip(doc, c.id, 'left', 1.5);
    expect(c.start).toBe(3.5);
    expect(c.inPoint).toBeCloseTo(1.5);
    expect(c.duration).toBeCloseTo(4.5);
  });

  it('clamps left trim so duration never goes below 0.05', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 1 });
    trimClip(doc, c.id, 'left', 5);
    expect(c.duration).toBeCloseTo(0.05);
  });
});

describe('splitClipAt', () => {
  it('splits a clip into two at the given time', () => {
    const doc = docWithAsset();
    // asset is 10s, inPoint 2 → max duration 8 (clamped by addClip)
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 8, inPoint: 2 });
    const result = splitClipAt(doc, c.id, 4);
    expect(result).not.toBeNull();
    const [l, r] = result!;
    expect(l.duration).toBe(4);
    expect(r.start).toBe(4);
    expect(r.duration).toBe(4);
    expect(r.inPoint).toBe(6);
    expect(doc.clips).toHaveLength(2);
  });

  it('returns null when split point is outside clip body', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    expect(splitClipAt(doc, c.id, 0)).toBeNull();
    expect(splitClipAt(doc, c.id, 4)).toBeNull();
    expect(splitClipAt(doc, c.id, 9)).toBeNull();
  });
});

describe('splitAllAt / removeRange / duplicate', () => {
  it('razor-all splits every clip under the playhead', () => {
    const doc = docWithAsset();
    addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    const audio = doc.tracks.find((t) => t.kind === 'audio')!;
    doc.assets.push(makeAsset('a2', 10, 'audio'));
    addClip(doc, { assetId: 'a2', type: 'audio', start: 0, duration: 4, trackId: audio.id });
    const n = splitAllAt(doc, 2);
    expect(n).toBe(2);
    expect(doc.clips).toHaveLength(4);
  });

  it('removes a time range and ripples', () => {
    const doc = docWithAsset();
    addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    addClip(doc, { assetId: 'a1', type: 'video', start: 4, duration: 4 });
    const removed = removeRange(doc, 1, 3);
    expect(removed).toBeGreaterThanOrEqual(1);
    // no overlaps anywhere
    for (const track of doc.tracks) {
      const clips = doc.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
      for (let i = 1; i < clips.length; i += 1) {
        expect(clips[i].start).toBeGreaterThanOrEqual(clips[i - 1].start + clips[i - 1].duration - 1e-6);
      }
    }
  });

  it('duplicates into the next free slot', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    const copy = duplicateClip(doc, c.id);
    expect(copy.start).toBe(4);
    expect(copy.id).not.toBe(c.id);
    removeClip(doc, c.id);
    expect(doc.clips).toHaveLength(1);
  });

  it('findFreeSlot respects existing clips', () => {
    const doc = docWithAsset();
    addClip(doc, { assetId: 'a1', type: 'video', start: 2, duration: 4 });
    expect(findFreeSlot(doc, doc.tracks[0].id, 2, 0)).toBe(0);
    expect(findFreeSlot(doc, doc.tracks[0].id, 2, 1)).toBe(6);
  });
});

describe('updateClipProps', () => {
  it('clamps volume into 0..2', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    updateClipProps(doc, c.id, { volume: 5 });
    expect(c.volume).toBe(2);
    updateClipProps(doc, c.id, { volume: -1 });
    expect(c.volume).toBe(0);
  });

  it('updates transform and text style', () => {
    const doc = docWithAsset();
    const c = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 4 });
    updateClipProps(doc, c.id, { transform: { scale: 1.5, rotation: 10 } });
    expect(c.transform.scale).toBe(1.5);
    expect(c.transform.rotation).toBe(10);
  });
});
