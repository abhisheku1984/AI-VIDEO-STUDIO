/**
 * Preview: real-time compositor over HTML5 media elements.
 * Same transform model as the FFmpeg export planner (position fractions, scale, rotation, opacity).
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronFirst, ChevronLast, Maximize2, Pause, Play, Shield, ShieldOff, SkipBack, SkipForward, Square,
} from 'lucide-react';
import { useEditor } from '../store';
import { clipEnd, docEnd, keyframeValueAt, type Clip, type TextStyle } from '../../../src/core/timeline';

const ASPECT_OPTIONS: Record<string, { w: number; h: number } | null> = {
  project: null,
  '16:9': { w: 16, h: 9 },
  '9:16': { w: 9, h: 16 },
  '1:1': { w: 1, h: 1 },
  '4:5': { w: 4, h: 5 },
};

function formatTime(t: number, fps: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const frames = Math.floor((s - Math.floor(s)) * fps);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(frames).padStart(2, '0')}`;
}

export default function Preview() {
  const editor = useEditor();
  const doc = editor.doc;
  const containerRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ w: 640, h: 360 });
  const [showSafe, setShowSafe] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const aspect = editor.aspect ?? (doc ? { w: doc.width, h: doc.height } : { w: 16, h: 9 });

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setBoxSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = useMemo(() => {
    const target = aspect.w / aspect.h;
    const byW = boxSize.w / target;
    if (byW <= boxSize.h) return { w: boxSize.w, h: boxSize.w / target };
    return { w: boxSize.h * target, h: boxSize.h };
  }, [boxSize, aspect]);

  const previewZoomFactor = editor.previewZoom === 'fit' ? 1 : editor.previewZoom;
  const stageW = scale.w * previewZoomFactor;
  const stageH = scale.h * previewZoomFactor;

  // rAF playback clock
  const rafRef = useRef<number>(0);
  const lastTsRef = useRef<number>(0);
  useEffect(() => {
    if (!editor.playing) return;
    lastTsRef.current = performance.now();
    const tick = (ts: number) => {
      const dt = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      const end = doc ? docEnd(doc) : 0;
      const next = editor.currentTime + dt;
      if (next >= end) {
        editor.seek(end);
        editor.setPlaying(false);
        return;
      }
      editor.seek(next);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [editor.playing, doc]);

  // direct-manipulation drag state (hook MUST be above the !doc early return)
  const stageDrag = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  if (!doc) {
    return (
      <div ref={containerRef} className="flex-1 flex items-center justify-center text-slate-500 text-sm bg-[#080a10]">
        Create or open a project to preview
      </div>
    );
  }

  const t = editor.currentTime;
  const active = doc.clips.filter((c) => {
    const track = doc.tracks.find((tr) => tr.id === c.trackId);
    if (!track) return false;
    if (track.hidden) return false;
    if (c.type === 'audio') return !track.muted && t >= c.start - 1e-4 && t < clipEnd(c) - 1e-4;
    return t >= c.start - 1e-4 && t < clipEnd(c) - 1e-4;
  });

  const videoOrder = new Map(doc.tracks.map((tr, i) => [tr.id, i]));
  active.sort((a, b) => (videoOrder.get(a.trackId) ?? 0) - (videoOrder.get(b.trackId) ?? 0));

  const heightFactor = stageH / doc.height;

  // direct manipulation: drag the selected (active) clip in the preview to reposition it
  const selectedClip = editor.selectedClip();
  const selectedActive =
    selectedClip && selectedClip.type !== 'audio' && t >= selectedClip.start - 1e-4 && t < clipEnd(selectedClip) - 1e-4;
  const selectedHasPosKf = Boolean(selectedClip?.keyframes?.some((k) => k.x !== undefined || k.y !== undefined));

  return (
    <div className="flex-1 flex flex-col bg-[#080a10] min-h-0">
      <div ref={containerRef} className="flex-1 min-h-0 flex items-center justify-center overflow-auto p-4">
        <div
          className="relative bg-black shadow-[0_0_40px_rgba(0,0,0,0.6)]"
          style={{ width: stageW, height: stageH, cursor: selectedActive && !selectedHasPosKf ? 'move' : undefined }}
          onDoubleClick={() => {
            const el = containerRef.current;
            if (!el) return;
            if (document.fullscreenElement) void document.exitFullscreen();
            else void el.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => undefined);
          }}
          onPointerDown={(e) => {
            if (!selectedActive || selectedHasPosKf || e.button !== 0 || !selectedClip) return;
            stageDrag.current = { startX: e.clientX, startY: e.clientY, origX: selectedClip.transform.x, origY: selectedClip.transform.y };
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = stageDrag.current;
            if (!d || !selectedClip) return;
            const nx = Math.max(-1.5, Math.min(1.5, d.origX + (e.clientX - d.startX) / stageW));
            const ny = Math.max(-1.5, Math.min(1.5, d.origY + (e.clientY - d.startY) / stageH));
            editor.updateSelectedProps({ transform: { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) } }, `previewdrag:${selectedClip.id}`);
          }}
          onPointerUp={() => {
            stageDrag.current = null;
          }}
          onPointerCancel={() => {
            stageDrag.current = null;
          }}
        >
          {/* composited media clips */}
          {active.map((clip) => (
            <ClipLayer key={clip.id} clip={clip} t={t} doc={doc} stageW={stageW} stageH={stageH} heightFactor={heightFactor} playing={editor.playing} />
          ))}

          {/* center play overlay while paused */}
          {!editor.playing && (
            <button
              className="absolute inset-0 flex items-center justify-center group/play pointer-events-auto"
              title="Play (Space)"
              onClick={() => editor.setPlaying(true)}
            >
              <span className="w-16 h-16 rounded-full bg-black/55 backdrop-blur-sm border border-white/25 flex items-center justify-center text-white/95 shadow-xl transition-transform group-hover/play:scale-110">
                <Play size={30} className="ml-1" fill="currentColor" />
              </span>
            </button>
          )}

          {/* live brand watermark (rendered into every export as well) */}
          {doc.watermark?.assetId && (() => {
            const wa = doc.assets.find((a) => a.id === doc.watermark!.assetId);
            if (!wa) return null;
            const pad = Math.round(stageW * 0.028);
            const w = stageW * doc.watermark.scale;
            const pos = doc.watermark.position === 'tl'
              ? { left: pad, top: pad }
              : doc.watermark.position === 'tr'
                ? { right: pad, top: pad }
                : doc.watermark.position === 'bl'
                  ? { left: pad, bottom: pad }
                  : { right: pad, bottom: pad };
            return (
              <img
                src={`/api/media/${wa.id}/file`}
                alt=""
                className="absolute pointer-events-none"
                draggable={false}
                style={{ width: w, opacity: doc.watermark.opacity, ...pos }}
                onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
              />
            );
          })()}

          {/* selection outline over the selected active media clip */}
          {selectedActive && !selectedHasPosKf && selectedClip!.type !== 'text' && (() => {
            const asset = selectedClip!.assetId ? doc.assets.find((a) => a.id === selectedClip!.assetId) : null;
            if (!asset?.width || !asset?.height) return null;
            const ratio = Math.min(stageW / asset.width, stageH / asset.height);
            const w = asset.width * ratio;
            const h = asset.height * ratio;
            const xf = selectedClip!.transform;
            return (
              <div
                className="absolute border border-dashed border-indigo-400/90 pointer-events-none"
                style={{
                  width: w * xf.scale,
                  height: h * xf.scale,
                  left: `${50 + xf.x * 100}%`,
                  top: `${50 + xf.y * 100}%`,
                  transform: 'translate(-50%, -50%)',
                }}
              />
            );
          })()}

          {showSafe && (
            <>
              <div className="absolute border border-yellow-400/40 pointer-events-none" style={{ inset: '5%' }} />
              <div className="absolute border border-yellow-400/25 pointer-events-none" style={{ inset: '10%' }} />
            </>
          )}
        </div>
      </div>

      {/* controls */}
      <div className="h-11 flex items-center gap-1 px-3 border-t border-[#1d2433] bg-[#0d1119] text-xs">
        <button className="btn-ghost" title="Go to start (Home)" onClick={() => editor.seek(0)}>
          <ChevronFirst size={15} />
        </button>
        <button className="btn-ghost" title="Previous frame (←)" onClick={() => editor.seek(editor.currentTime - 1 / doc.fps)}>
          <SkipBack size={15} />
        </button>
        <button
          className="btn-primary !px-3 !py-1.5"
          title="Play / Pause (Space)"
          onClick={() => {
            const end = docEnd(doc);
            if (!editor.playing && editor.currentTime >= end - 1e-3) editor.seek(0);
            editor.setPlaying(!editor.playing);
          }}
        >
          {editor.playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <button className="btn-ghost" title="Next frame (→)" onClick={() => editor.seek(editor.currentTime + 1 / doc.fps)}>
          <SkipForward size={15} />
        </button>
        <button
          className="btn-ghost"
          title="Stop (return to start)"
          onClick={() => {
            editor.setPlaying(false);
            editor.seek(0);
          }}
        >
          <Square size={13} />
        </button>
        <button className="btn-ghost" title="Go to end (End)" onClick={() => editor.seek(docEnd(doc))}>
          <ChevronLast size={15} />
        </button>
        <span className="ml-2 font-mono text-slate-300 tabular-nums">
          {formatTime(editor.currentTime, doc.fps)}
          <span className="text-slate-500"> / {formatTime(docEnd(doc), doc.fps)}</span>
        </span>

        <div className="flex-1" />

        <button className={`btn-ghost ${showSafe ? '!text-yellow-400' : ''}`} title="Toggle safe-area guides" onClick={() => setShowSafe((s) => !s)}>
          {showSafe ? <Shield size={14} /> : <ShieldOff size={14} />}
          Safe
        </button>
        <select
          className="select w-24"
          value={editor.aspect ? Object.entries(ASPECT_OPTIONS).find(([, v]) => v && v.w === editor.aspect!.w && v.h === editor.aspect!.h)?.[0] ?? 'project' : 'project'}
          onChange={(e) => editor.setAspect(ASPECT_OPTIONS[e.target.value])}
          title="Preview aspect ratio (export uses Export dialog)"
        >
          <option value="project">Project</option>
          <option value="16:9">16:9</option>
          <option value="9:16">9:16</option>
          <option value="1:1">1:1</option>
          <option value="4:5">4:5</option>
        </select>
        <select
          className="select w-20"
          value={String(editor.previewZoom)}
          onChange={(e) => editor.setPreviewZoom(e.target.value === 'fit' ? 'fit' : Number(e.target.value))}
          title="Preview zoom"
        >
          <option value="fit">Fit</option>
          <option value="0.5">50%</option>
          <option value="1">100%</option>
          <option value="1.5">150%</option>
          <option value="2">200%</option>
        </select>
        <button className="btn-ghost" title="Fullscreen preview (double-click stage)" onClick={() => {
          const el = containerRef.current;
          if (!el) return;
          if (document.fullscreenElement) void document.exitFullscreen();
          else void el.requestFullscreen().catch(() => undefined);
        }}>
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  );
}

/** One composited layer. Media elements are seeked to the exact frame whenever the time changes. */
function ClipLayer({
  clip, t, doc, stageW, stageH, heightFactor, playing,
}: {
  clip: Clip;
  t: number;
  doc: NonNullable<ReturnType<typeof useEditor>['doc']>;
  stageW: number;
  stageH: number;
  heightFactor: number;
  playing: boolean;
}) {
  const asset = clip.assetId ? doc.assets.find((a) => a.id === clip.assetId) : null;
  const track = doc.tracks.find((tr) => tr.id === clip.trackId);
  const mediaRef = useRef<HTMLVideoElement | HTMLImageElement | null>(null);
  const [ready, setReady] = useState(false);

  const localTime = t - clip.start + clip.inPoint;
  const src = asset ? `/api/media/${asset.id}/file` : '';

  useEffect(() => {
    if (!asset || asset.kind === 'image') return;
    const el = mediaRef.current as HTMLVideoElement | HTMLAudioElement | null;
    if (!el) return;
    const target = Math.min(asset.duration ?? Infinity, Math.max(0, localTime));
    const drift = Math.abs(el.currentTime - target);
    // keyframed volume (animated) + static volume, clamped to browser max 1
    const kfVol = keyframeValueAt(clip, t - clip.start, 'volume');
    const gain = Math.min(1, Math.max(0, (kfVol ?? clip.volume) * (track?.muted ? 0 : 1)));
    if (playing) {
      if (Math.abs(el.playbackRate - (clip.speed || 1)) > 0.01) el.playbackRate = clip.speed || 1;
      if (el.paused && drift < 0.3 * (clip.speed || 1)) {
        el.volume = gain;
        void el.play().catch(() => undefined);
      } else if (drift > 0.4 * (clip.speed || 1)) {
        el.currentTime = target;
        el.volume = gain;
        void el.play().catch(() => undefined);
      }
    } else {
      if (!el.paused) el.pause();
      if (drift > (1 / (doc.fps || 30)) * 1.5 * (clip.speed || 1)) el.currentTime = target;
    }
  }, [localTime, playing, asset, clip.volume, clip.speed, clip.keyframes, track?.muted, doc.fps, t, clip.start, clip]);

  // keyframed position overrides transform x/y in preview (export builds FFmpeg expressions from the same keyframes)
  const kfX = keyframeValueAt(clip, t - clip.start, 'x');
  const kfY = keyframeValueAt(clip, t - clip.start, 'y');
  const xf = { ...clip.transform, x: kfX ?? clip.transform.x, y: kfY ?? clip.transform.y };

  // CSS approximation of the export filter chain (blur/eq/temperature; sharpen/grain/vignette render on export)
  const f = clip.filters ?? {};
  const cssParts: string[] = [];
  if (f.brightness) cssParts.push(`brightness(${1 + f.brightness})`);
  if (f.contrast !== undefined && f.contrast !== 1) cssParts.push(`contrast(${f.contrast})`);
  if (f.saturation !== undefined && f.saturation !== 1) cssParts.push(`saturate(${f.saturation})`);
  if (f.temperature) cssParts.push(f.temperature > 0 ? `sepia(${f.temperature * 0.35})` : `hue-rotate(${f.temperature * 15}deg) saturate(1.1)`);
  if (f.blur) cssParts.push(`blur(${f.blur * 14}px)`);
  const style: React.CSSProperties = {
    position: 'absolute',
    left: `${50 + xf.x * 100}%`,
    top: `${50 + xf.y * 100}%`,
    transform: `translate(-50%, -50%) scale(${xf.scale}) rotate(${xf.rotation}deg)`,
    opacity: xf.opacity,
    maxWidth: '100%',
    maxHeight: '100%',
    pointerEvents: 'none',
    filter: cssParts.length ? cssParts.join(' ') : undefined,
  };

  if (clip.type === 'text') {
    const st = clip.textStyle as TextStyle;
    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: st.align === 'left' ? 'flex-start' : st.align === 'right' ? 'flex-end' : 'center',
        }}
      >
        <div
          style={{
            position: 'relative',
            transform: `translate(${(50 + xf.x * 100) / 1 - 50}%, ${(50 + xf.y * 100) / 1 - 50}%) scale(${xf.scale}) rotate(${xf.rotation}deg)`,
            opacity: xf.opacity,
            fontSize: st.fontSize * heightFactor,
            fontFamily: st.fontFamily,
            fontWeight: st.bold ? 700 : 500,
            color: st.color,
            backgroundColor: st.backgroundColor === 'transparent' ? undefined : st.backgroundColor,
            padding: st.backgroundColor === 'transparent' ? 0 : '0.25em 0.5em',
            borderRadius: 6,
            textAlign: st.align,
            maxWidth: '90%',
            whiteSpace: 'pre-wrap',
            textShadow: '0 2px 6px rgba(0,0,0,0.45)',
          }}
        >
          {clip.text}
        </div>
      </div>
    );
  }

  if (!asset) return null;
  if (asset.kind === 'image') {
    // match export: fit inside the frame preserving aspect, centred
    const fit = fitInside(stageW, stageH, asset.width ?? stageW, asset.height ?? stageH);
    return (
      <img
        src={src}
        style={{ ...style, width: fit.w, height: fit.h }}
        alt=""
        draggable={false}
        onLoad={() => setReady(true)}
        ref={mediaRef as React.RefObject<HTMLImageElement>}
        data-ready={ready}
      />
    );
  }
  if (clip.type === 'audio') {
    return <audio src={src} ref={mediaRef as React.RefObject<HTMLAudioElement>} preload="auto" data-ready={ready} />;
  }
  const fit = asset.width && asset.height ? fitInside(stageW, stageH, asset.width, asset.height) : { w: stageW, h: stageH };
  return (
    <video
      src={src}
      style={{ ...style, width: fit.w, height: fit.h }}
      ref={mediaRef as React.RefObject<HTMLVideoElement>}
      playsInline
      muted={track?.muted}
      preload="auto"
      onLoadedMetadata={() => setReady(true)}
      data-ready={ready}
    />
  );
}

function fitInside(boxW: number, boxH: number, srcW: number, srcH: number): { w: number; h: number } {
  if (!srcW || !srcH) return { w: boxW, h: boxH };
  const ratio = Math.min(boxW / srcW, boxH / srcH);
  return { w: srcW * ratio, h: srcH * ratio };
}
