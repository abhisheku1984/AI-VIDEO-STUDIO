/**
 * Unit tests for Milestone 2-6 core logic: speed, keyframes, filters, audio FX,
 * assistant intent parser, filler detection, shorts heuristics.
 */
import { describe, expect, it } from 'vitest';
import {
  addClip, createDocument, keyframeValueAt, moveClip, removeRange, splitClipAt,
  trimClip, updateClipProps, type MediaAsset,
} from '../src/core/timeline';
import { atempoChain, buildAudioFx, buildKeyframeExpr, buildVisualFilters } from '../server/render';
import { parseAssistantMessage } from '../server/assistant';
import { findFillerCues, isFiller } from '../server/providers';
import { proposeSegments, speechBlocks } from '../server/shorts';

function makeAsset(id: string, duration = 10, kind: MediaAsset['kind'] = 'video'): MediaAsset {
  return {
    id, kind, fileName: `${id}.mp4`, storedPath: `data/media/${id}.mp4`, mimeType: 'video/mp4',
    sizeBytes: 1000, duration: kind === 'image' ? undefined : duration, width: 640, height: 360,
    fps: 30, hasAudio: kind === 'video',
  };
}

describe('Milestone 2 — speed', () => {
  it('halves timeline duration at 2× speed', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, speed: 2 });
    expect(clip.duration).toBeCloseTo(5); // 10s source at 2x = 5s timeline
  });

  it('doubles timeline duration at 0.5× (slow motion)', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 4));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, speed: 0.5 });
    expect(clip.duration).toBeCloseTo(8);
  });

  it('keeps trims source-bounded at speed', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 5, speed: 2 });
    // right trim beyond source: (10-0)/2 = 5s max
    trimClip(doc, clip.id, 'right', 10);
    expect(clip.duration).toBeCloseTo(5);
  });

  it('advances inPoint by delta*speed on left trim', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 2, duration: 4, speed: 2 });
    trimClip(doc, clip.id, 'left', 1);
    expect(clip.inPoint).toBeCloseTo(2); // 1s timeline * 2x speed = 2s source
    expect(clip.duration).toBeCloseTo(3);
  });

  it('splits continue source correctly at speed', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    // 10s source at 2× from 0 → max 5s timeline; take 5
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 5, speed: 2, inPoint: 0 });
    const result = splitClipAt(doc, clip.id, 3);
    expect(result).not.toBeNull();
    const [, right] = result!;
    expect(right.inPoint).toBeCloseTo(6); // 0 + 3*2
    expect(right.duration).toBeCloseTo(2);
  });

  it('removeRange splits a mid-range removal preserving source continuity', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 5, speed: 2 });
    removeRange(doc, 1, 2); // remove 1s of timeline strictly inside the clip
    // the clip fragments into [0,1) and a shifted [2,5) piece with correct inPoints
    const clips = doc.clips.filter((c) => c.assetId === 'a1').sort((a, b) => a.start - b.start);
    expect(clips).toHaveLength(2);
    expect(clips[0].start).toBe(0);
    expect(clips[0].duration).toBeCloseTo(1);
    expect(clips[1].start).toBeCloseTo(1); // ripple closes the removed gap
    expect(clips[1].duration).toBeCloseTo(3);
    expect(clips[1].inPoint).toBeCloseTo(4); // (1 + 1) * 2
  });

  it('updateClipProps speed change keeps source coverage legal', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, duration: 9, speed: 1 });
    updateClipProps(doc, clip.id, { speed: 4 });
    expect(clip.speed).toBe(4);
    expect(clip.duration).toBeCloseTo(2.5); // 10/4
  });
});

describe('Milestone 2 — keyframes', () => {
  it('interpolates linearly between keyframes', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, {
      assetId: 'a1', type: 'video', start: 0, duration: 10,
      keyframes: [{ time: 0, x: 0 }, { time: 5, x: 0.5 }],
    });
    expect(keyframeValueAt(clip, 2.5, 'x')).toBeCloseTo(0.25);
    expect(keyframeValueAt(clip, -1, 'x')).toBeCloseTo(0);
    expect(keyframeValueAt(clip, 7, 'x')).toBeCloseTo(0.5);
    expect(keyframeValueAt(clip, 3, 'y')).toBeUndefined();
  });

  it('builds nested FFmpeg expressions for piecewise interpolation', () => {
    const expr = buildKeyframeExpr(
      [{ time: 0, x: 0 }, { time: 5, x: 1 }, { time: 10, x: 0 }],
      'x', 1, 10,
    );
    expect(expr).toContain('if(lt(t');
    expect(expr).toContain('t-10.000');
    expect(expr).toContain('t-15.000');
    // single keyframe → constant
    expect(buildKeyframeExpr([{ time: 2, x: 0.3 }], 'x', 1, 0)).toBe('0.30000');
    expect(buildKeyframeExpr([], 'x', 1, 0)).toBeNull();
  });

  it('volume keyframes produce eval=frame volume in the planner (smoke via expr)', () => {
    const expr = buildKeyframeExpr([{ time: 0, volume: 0 }, { time: 4, volume: 1 }], 'volume', 0.8, 2);
    expect(expr).toContain('0.00000');
    expect(expr).toContain('0.80000');
  });
});

describe('Milestone 2 — visual/audio filters', () => {
  it('maps colour adjustments to the eq filter', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, filters: { brightness: 0.1, contrast: 1.2, saturation: 0.8 } });
    const chain = buildVisualFilters(clip);
    expect(chain.some((c) => c.startsWith('eq='))).toBe(true);
    const eq = chain.find((c) => c.startsWith('eq='))!;
    expect(eq).toContain('brightness=0.100');
    expect(eq).toContain('contrast=1.200');
    expect(eq).toContain('saturation=0.800');
  });

  it('maps blur/sharpen/vignette/grain to real filters', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0, filters: { blur: 0.5, sharpen: 0.5, vignette: 0.5, grain: 0.5, temperature: 0.5 } });
    const chain = buildVisualFilters(clip);
    expect(chain.join('|')).toContain('gblur=sigma=10.00');
    expect(chain.join('|')).toContain('unsharp');
    expect(chain.join('|')).toContain('vignette');
    expect(chain.join('|')).toContain('noise=alls=15');
    expect(chain.join('|')).toContain('colorbalance=rs=0.150:bs=-0.150');
  });

  it('empty filters produce no chain', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, { assetId: 'a1', type: 'video', start: 0 });
    expect(buildVisualFilters(clip)).toEqual([]);
  });

  it('maps audio FX to real audio filters', () => {
    const doc = createDocument('t');
    doc.assets.push(makeAsset('a1', 10));
    const clip = addClip(doc, {
      assetId: 'a1', type: 'video', start: 0,
      audioFx: { noiseReduction: 0.5, eqLow: 3, eqHigh: -2, compressor: 0.5, reverb: 0.3, limiter: true },
    });
    const chain = buildAudioFx(clip);
    const j = chain.join('|');
    expect(j).toContain('afftdn=nr=20');
    expect(j).toContain('equalizer=f=150');
    expect(j).toContain('equalizer=f=6000');
    expect(j).toContain('acompressor');
    expect(j).toContain('aecho');
    expect(j).toContain('alimiter');
  });
});

describe('Milestone 2 — atempo chain', () => {
  it('decomposes speeds into valid atempo factors', () => {
    expect(atempoChain(4)).toEqual([2, 2]);
    expect(atempoChain(0.25)).toEqual([0.5, 0.5]);
    expect(atempoChain(1.5)).toEqual([1.5]);
    expect(atempoChain(1)).toEqual([]);
    expect(atempoChain(3)).toEqual([2, 1.5]);
    expect(atempoChain(0.75)).toEqual([0.75]);
  });
});

describe('Milestone 3 — assistant parser', () => {
  it('maps remove-silence phrasing', () => {
    const r = parseAssistantMessage('remove all unnecessary pauses from my video');
    expect(r.intent).toBe('remove_silence');
    expect(r.actions[0].type).toBe('silencePlan');
  });
  it('maps jump cuts to tighter silence thresholds', () => {
    const r = parseAssistantMessage('make it punchy with jump cuts');
    expect(r.intent).toBe('jump_cuts');
    expect((r.actions[0] as { minSilence?: number }).minSilence).toBeLessThan(0.5);
  });
  it('filler removal requires transcript', () => {
    const r = parseAssistantMessage('remove all the ums and uhs');
    expect(r.intent).toBe('remove_fillers');
    expect(r.actions[0].type).toBe('fillerRemoval');
  });
  it('captions intent', () => {
    const r = parseAssistantMessage('add subtitles for youtube');
    expect(r.intent).toBe('captions');
  });
  it('improve audio intent with real params', () => {
    const r = parseAssistantMessage('improve the voice quality please');
    expect(r.intent).toBe('improve_audio');
    const params = (r.actions[0] as unknown as { params: Record<string, number> }).params;
    expect(params.noiseReduction).toBeGreaterThan(0);
  });
  it('vertical + shorts intents', () => {
    expect(parseAssistantMessage('make this 9:16 for reels').intent).toBe('vertical');
    const s = parseAssistantMessage('create 5 short clips from highlights');
    expect(s.intent).toBe('shorts');
    expect((s.actions[0] as { targetCount: number }).targetCount).toBe(5);
  });
  it('unknown commands are honest no-ops', () => {
    const r = parseAssistantMessage('make me a sandwich');
    expect(r.intent).toBe('noop');
    expect(r.reply).toMatch(/did not recognise/i);
  });
});

describe('Milestone 3 — filler detection (EN + HI)', () => {
  it('detects English and Hindi fillers', () => {
    expect(isFiller('um')).toBe(true);
    expect(isFiller('UH,')).toBe(true);
    expect(isFiller('मतलब')).toBe(true);
    expect(isFiller('learning')).toBe(false);
  });
  it('only whole-cue fillers are removal candidates', () => {
    const cues = [
      { start: 1, end: 1.4, text: 'um' },
      { start: 2, end: 3, text: 'welcome to the learning hub' },
      { start: 4, end: 4.6, text: 'uh uh' },
    ];
    const fillers = findFillerCues(cues);
    expect(fillers).toHaveLength(2);
    expect(fillers[0].start).toBe(1);
    expect(fillers[1].start).toBe(4);
  });
});

describe('Milestone 4 — shorts heuristics', () => {
  it('speech blocks invert silence correctly', () => {
    const blocks = speechBlocks([{ start: 2, end: 5 }, { start: 8, end: 9 }], 12);
    expect(blocks).toEqual([
      { start: 0, end: 2 },
      { start: 5, end: 8 },
      { start: 9, end: 12 },
    ]);
  });

  it('proposes bounded, non-overlapping, speech-dense segments', () => {
    const duration = 600;
    const scenes = [30, 90, 150, 210, 270, 330, 400, 470];
    const speech: Array<{ start: number; end: number }> = [];
    for (let t = 0; t < 600; t += 20) speech.push({ start: t, end: t + 14 }); // dense speech
    const props = proposeSegments(duration, scenes, speech, 3, 15, 55);
    expect(props.length).toBeGreaterThan(0);
    expect(props.length).toBeLessThanOrEqual(3);
    for (const p of props) {
      expect(p.end - p.start).toBeGreaterThanOrEqual(15);
      expect(p.end - p.start).toBeLessThanOrEqual(55);
      expect(p.end).toBeLessThanOrEqual(duration);
    }
    for (let i = 1; i < props.length; i += 1) {
      expect(props[i].start).toBeGreaterThanOrEqual(props[i - 1].end);
    }
  });

  it('returns nothing for ultra-short videos', () => {
    expect(proposeSegments(8, [], [{ start: 0, end: 8 }], 3)).toEqual([]);
  });
});
