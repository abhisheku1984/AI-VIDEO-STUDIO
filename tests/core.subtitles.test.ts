import { describe, expect, it } from 'vitest';
import { parseSubtitles, toSrt, toVtt } from '../src/core/subtitles';
import { History, cloneDoc } from '../src/core/history';
import { createDocument, addClip } from '../src/core/timeline';
import { deserializeProject, serializeProject } from '../src/core/serialize';
import { getPreset, EXPORT_PRESETS } from '../src/core/presets';

describe('subtitles codec', () => {
  it('round-trips SRT', () => {
    const srt = '1\n00:00:01,000 --> 00:00:03,500\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\nmulti\n';
    const cues = parseSubtitles(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0].start).toBe(1);
    expect(cues[0].end).toBe(3.5);
    expect(cues[1].text).toContain('multi');
    const back = parseSubtitles(toSrt(cues));
    expect(back).toEqual(cues);
  });

  it('parses WebVTT including hours-less stamps', () => {
    const vtt = `WEBVTT\n\n00:10.000 --> 00:12.000\nHi there\n\n01:00:05.000 --> 01:00:07.000\nLater\n`;
    const cues = parseSubtitles(vtt);
    expect(cues).toHaveLength(2);
    expect(cues[0].start).toBeCloseTo(10);
    expect(cues[1].start).toBe(3605);
  });

  it('skips malformed cues without failing', () => {
    const bad = `WEBVTT\n\nNOTE this is a comment\n\ninvalid block here\n\n00:01.000 --> 00:02.000\nGood cue\n`;
    const cues = parseSubtitles(bad);
    expect(cues).toHaveLength(1);
    expect(cues[0].text).toBe('Good cue');
  });
});

describe('history', () => {
  it('supports bounded undo/redo', () => {
    let state = 0;
    const h = new History<number>(state, 3);
    for (const v of [1, 2, 3, 4, 5]) state = h.push(v);
    expect(h.get()).toBe(5);
    h.undo(); h.undo(); h.undo(); h.undo();
    expect(h.get()).toBe(2);
    expect(h.canUndo()).toBe(false); // bounded at 3 past states
    h.redo(); h.redo(); h.redo();
    expect(h.get()).toBe(5);
    expect(h.canRedo()).toBe(false);
  });

  it('pushing after undo clears redo branch', () => {
    const h = new History<number>(0);
    h.push(1);
    h.push(2);
    h.undo();
    h.push(3);
    expect(h.canRedo()).toBe(false);
    expect(h.get()).toBe(3);
  });
});

describe('serialization', () => {
  it('round-trips a project document', () => {
    const doc = createDocument('Round trip');
    doc.assets.push({
      id: 'a1', kind: 'video', fileName: 'x.mp4', storedPath: 'data/media/a1.mp4', mimeType: 'video/mp4',
      sizeBytes: 1, duration: 10, width: 1920, height: 1080, fps: 30, hasAudio: true,
    });
    addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 5 });
    const json = serializeProject(doc);
    const { doc: back, warnings } = deserializeProject(json);
    expect(warnings).toHaveLength(0);
    expect(back.name).toBe('Round trip');
    expect(back.clips).toHaveLength(1);
    expect(back.tracks.map((t) => t.kind)).toEqual(['video', 'audio', 'text']);
  });

  it('rejects unknown versions loudly', () => {
    expect(() => deserializeProject(JSON.stringify({ version: 99, id: 'x' }))).toThrow(/Unsupported project version/);
  });

  it('repairs missing arrays with warnings instead of crashing', () => {
    const { warnings } = deserializeProject(JSON.stringify({ version: 1, id: 'p1', name: 'x' }));
    expect(warnings.length).toBeGreaterThanOrEqual(3);
  });
});

describe('cloneDoc deep copy', () => {
  it('does not share nested references', () => {
    const doc = createDocument('t');
    const copy = cloneDoc(doc);
    copy.tracks[0].name = 'CHANGED';
    expect(doc.tracks[0].name).not.toBe('CHANGED');
  });
});

describe('export presets', () => {
  it('includes all required platform presets', () => {
    const ids = EXPORT_PRESETS.map((p) => p.id);
    for (const id of ['youtube_1080p', 'youtube_4k', 'shorts_1080p', 'instagram_reel', 'instagram_feed', 'linkedin_square', 'facebook_feed', 'web_vp9', 'audio_mp3', 'audio_wav', 'gif']) {
      expect(ids).toContain(id);
    }
  });
  it('looks up presets by id', () => {
    expect(getPreset('youtube_1080p')?.height).toBe(1080);
    expect(getPreset('nope')).toBeUndefined();
  });
});
