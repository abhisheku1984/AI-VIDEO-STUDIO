/**
 * Timeline: multitrack editing surface — drag/move, trim handles, split, snapping,
 * waveforms, thumbnails, playhead scrubbing, zoom. All edits commit through the store
 * (one gesture = one undo step).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines, Camera, Eye, EyeOff, Image as ImageIcon, Lock, LockOpen, MousePointer2, Plus, Scissors, Text as TextIcon, Trash2, Type, Volume2, VolumeX, Copy,
} from 'lucide-react';
import { useEditor } from '../store';
import { clipEnd, docEnd, type Clip, type ProjectDocument } from '../../../src/core/timeline';

const HEADER_W = 168;
const ROW_H = { video: 60, audio: 52, text: 44 };
const SNAP_PX = 8;

interface DragState {
  kind: 'move' | 'trimL' | 'trimR';
  clipId: string;
  orig: Clip;
  grabOffsetSec: number;
  currentStart: number;
  currentTrackId: string;
  currentIn: number;
  currentDur: number;
}

function fmt(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
}

export default function Timeline() {
  const editor = useEditor();
  const doc = editor.doc;
  const scrollRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  const pxPerSec = editor.zoom;
  const totalDur = doc ? Math.max(docEnd(doc) + 8, 30) : 30;
  const laneW = totalDur * pxPerSec;

  // ruler step adaptive to zoom
  const step = useMemo(() => {
    for (const s of [0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) {
      if (s * pxPerSec >= 70) return s;
    }
    return 600;
  }, [pxPerSec]);

  const xToTime = useCallback(
    (clientX: number): number => {
      const el = laneRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      return Math.max(0, (clientX - rect.left) / pxPerSec);
    },
    [pxPerSec],
  );

  const seekFromClientX = useCallback(
    (clientX: number) => {
      editor.seek(xToTime(clientX));
    },
    [editor, xToTime],
  );

  // ruler scrub
  const onRulerPointerDown = (e: React.PointerEvent) => {
    setScrubbing(true);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  // ---------- clip drag/trim ----------
  const snapTargets = useCallback(
    (excludeClipId?: string): number[] => {
      if (!doc) return [0];
      const targets = [0, editor.currentTime];
      for (const c of doc.clips) {
        if (c.id === excludeClipId) continue;
        targets.push(c.start, clipEnd(c));
      }
      return targets;
    },
    [doc, editor.currentTime],
  );

  const snap = (time: number, exclude?: string): number => {
    const threshold = SNAP_PX / pxPerSec;
    let best = time;
    let bestD = threshold;
    for (const target of snapTargets(exclude)) {
      const d = Math.abs(target - time);
      if (d < bestD) {
        bestD = d;
        best = target;
      }
    }
    return best;
  };

  const beginDrag = (e: React.PointerEvent, clip: Clip, kind: DragState['kind']) => {
    e.stopPropagation();
    const track = doc!.tracks.find((tr) => tr.id === clip.trackId)!;
    if (track.locked) {
      editor.toast('warn', `Track ${track.name} is locked`);
      return;
    }
    editor.select([clip.id]);
    const grabOffset = kind === 'move' ? xToTime(e.clientX) - clip.start : 0;
    setDrag({
      kind,
      clipId: clip.id,
      orig: { ...clip },
      grabOffsetSec: grabOffset,
      currentStart: clip.start,
      currentTrackId: clip.trackId,
      currentIn: clip.inPoint,
      currentDur: clip.duration,
    });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  useEffect(() => {
    if (!drag || !doc) return;
    const onMove = (e: PointerEvent) => {
      const time = xToTime(e.clientX);
      setDrag((d) => {
        if (!d) return d;
        if (d.kind === 'move') {
          const start = Math.max(0, snap(time - d.grabOffsetSec, d.clipId));
          // find compatible track under pointer Y
          const rows = document.elementsFromPoint(e.clientX, e.clientY) as HTMLElement[];
          const laneEl = rows.find((r) => r.dataset?.trackId);
          const targetTrack = laneEl?.dataset.trackId ?? d.currentTrackId;
          return { ...d, currentStart: start, currentTrackId: targetTrack };
        }
        if (d.kind === 'trimL') {
          const delta = time - d.orig.start;
          const maxDelta = d.orig.duration - 0.05;
          const clamped = Math.min(delta, maxDelta);
          const newIn = Math.max(0, d.orig.inPoint + clamped);
          const newStart = Math.max(0, snap(d.orig.start + clamped, d.clipId));
          const applied = newStart - d.orig.start;
          return { ...d, currentStart: newStart, currentIn: d.orig.inPoint + applied, currentDur: d.orig.duration - applied };
        }
        // trimR
        const end = snap(time, d.clipId);
        const maxEnd = d.orig.inPoint + (maxSourceDuration(doc, d.orig) ?? d.orig.duration);
        const newEnd = Math.min(Math.max(d.orig.start + 0.05, end), maxEnd);
        return { ...d, currentDur: newEnd - d.orig.start };
      });
    };
    const onUp = () => {
      setDrag((d) => {
        if (!d) return null;
        const diff = {
          start: d.currentStart - d.orig.start,
          trackId: d.currentTrackId,
          dur: d.currentDur - d.orig.duration,
          in: d.currentIn - d.orig.inPoint,
        };
        if (d.kind === 'move' && (Math.abs(diff.start) > 1e-4 || d.currentTrackId !== d.orig.trackId)) {
          editor.moveClip(d.clipId, d.currentStart, d.currentTrackId);
        } else if (d.kind === 'trimL' && Math.abs(diff.start) > 1e-4) {
          editor.trim(d.clipId, 'left', diff.start);
        } else if (d.kind === 'trimR' && Math.abs(diff.dur) > 1e-4) {
          editor.trim(d.clipId, 'right', diff.dur);
        }
        return null;
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag, doc, editor, xToTime]);

  if (!doc) return <div className="h-full flex items-center justify-center text-slate-500 text-sm">No project</div>;

  const displayClip = (c: Clip): Clip => {
    if (drag && drag.clipId === c.id) {
      return { ...c, start: drag.currentStart, inPoint: drag.currentIn, duration: drag.currentDur, trackId: drag.currentTrackId };
    }
    return c;
  };

  const grouped = doc.tracks.map((track) => ({
    track,
    clips: doc.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start),
  }));

  return (
    <div className="h-full flex flex-col bg-[#0d1119] min-h-0">
      {/* timeline toolbar */}
      <div className="h-9 flex items-center gap-1 px-2 border-b border-[#1d2433] text-xs">
        <button className="btn-ghost" title="Split selected clip at playhead (S)" onClick={() => {
          const sel = editor.selection?.clipIds?.[0];
          if (sel) editor.splitAt(sel, editor.currentTime);
          else editor.splitAllAtPlayhead();
        }}>
          <Scissors size={13} /> Split
        </button>
        <button className="btn-ghost" title="Duplicate selected clip (Ctrl+D)" disabled={!editor.selection} onClick={() => editor.duplicateSelected()}>
          <Copy size={13} /> Duplicate
        </button>
        <button className="btn-ghost !text-red-400" title="Delete selected clip (Del)" disabled={!editor.selection} onClick={() => editor.deleteSelected()}>
          <Trash2 size={13} /> Delete
        </button>
        <div className="w-px h-4 bg-[#2a3244] mx-1" />
        <span className="text-slate-500 flex items-center gap-1">
          <MousePointer2 size={12} /> Drag to move · edges to trim · S split
        </span>
        <div className="flex-1" />
        <button className="btn-ghost" title="Add text track" onClick={() => editor.addTrack('text')}>
          <Type size={13} /> Text
        </button>
        <button className="btn-ghost" title="Add audio track" onClick={() => editor.addTrack('audio')}>
          <AudioLines size={13} /> Audio
        </button>
        <button className="btn-ghost" title="Add video track" onClick={() => editor.addTrack('video')}>
          <Camera size={13} /> Video
        </button>
        <div className="w-px h-4 bg-[#2a3244] mx-1" />
        <button className="btn-ghost" title="Zoom out (-)" onClick={() => editor.setZoom(editor.zoom / 1.4)}>−</button>
        <span className="text-slate-500 w-12 text-center">{Math.round(editor.zoom)}px/s</span>
        <button className="btn-ghost" title="Zoom in (+)" onClick={() => editor.setZoom(editor.zoom * 1.4)}>+</button>
      </div>

      <div className="flex-1 flex min-h-0">
        {/* track headers */}
        <div className="border-r border-[#1d2433] bg-[#0f131d] shrink-0" style={{ width: HEADER_W }}>
          <div className="h-7 border-b border-[#1d2433]" />
          <div className="overflow-hidden">
            {grouped.map(({ track }) => (
              <div
                key={track.id}
                className="flex items-center gap-1 px-2 border-b border-[#161c29]"
                style={{ height: ROW_H[track.kind] }}
              >
                {track.kind === 'video' ? <Camera size={13} className="text-indigo-400" /> : track.kind === 'audio' ? <AudioLines size={13} className="text-emerald-400" /> : <Type size={13} className="text-amber-400" />}
                <span className="text-xs font-medium truncate flex-1" title={track.name}>{track.name}</span>
                {track.kind !== 'text' && (
                  <button
                    className={`p-1 rounded ${track.muted ? 'text-red-400' : 'text-slate-500 hover:text-slate-300'}`}
                    title={track.muted ? 'Unmute' : 'Mute'}
                    onClick={() => editor.updateTrack(track.id, { muted: !track.muted })}
                  >
                    {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                  </button>
                )}
                {track.kind === 'video' && (
                  <button
                    className={`p-1 rounded ${track.hidden ? 'text-red-400' : 'text-slate-500 hover:text-slate-300'}`}
                    title={track.hidden ? 'Show' : 'Hide'}
                    onClick={() => editor.updateTrack(track.id, { hidden: !track.hidden })}
                  >
                    {track.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                )}
                <button
                  className={`p-1 rounded ${track.locked ? 'text-amber-400' : 'text-slate-500 hover:text-slate-300'}`}
                  title={track.locked ? 'Unlock' : 'Lock'}
                  onClick={() => editor.updateTrack(track.id, { locked: !track.locked })}
                >
                  {track.locked ? <Lock size={12} /> : <LockOpen size={12} />}
                </button>
                <button
                  className="p-1 rounded text-slate-500 hover:text-red-400"
                  title="Remove track (must be empty)"
                  onClick={() => {
                    try {
                      editor.removeTrack(track.id);
                    } catch (err) {
                      editor.toast('error', err instanceof Error ? err.message : 'Cannot remove track');
                    }
                  }}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* lanes */}
        <div ref={scrollRef} className="flex-1 overflow-auto relative min-w-0"
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              editor.setZoom(editor.zoom * (e.deltaY < 0 ? 1.15 : 0.87));
            }
          }}
        >
          <div style={{ width: Math.max(laneW + 100, 400) }} className="relative">
            {/* ruler */}
            <div
              className="h-7 sticky top-0 z-20 bg-[#10141f] border-b border-[#1d2433] cursor-ew-resize select-none"
              onPointerDown={onRulerPointerDown}
              onPointerMove={(e) => scrubbing && seekFromClientX(e.clientX)}
              onPointerUp={() => setScrubbing(false)}
            >
              {Array.from({ length: Math.ceil(totalDur / step) + 1 }, (_, i) => {
                const sec = i * step;
                return (
                  <div key={i} className="absolute top-0 h-full flex items-end" style={{ left: sec * pxPerSec }}>
                    <div className="w-px h-2.5 bg-slate-500" />
                    <span className="text-[10px] text-slate-400 ml-1 mb-0.5 font-mono">{fmt(sec)}</span>
                  </div>
                );
              })}
            </div>

            {/* rows */}
            <div ref={laneRef} className="relative" data-lane-root>
              {grouped.map(({ track, clips }) => (
                <div
                  key={track.id}
                  data-track-id={track.kind === 'video' || track.kind === 'audio' || track.kind === 'text' ? track.id : undefined}
                  className={`relative border-b border-[#161c29] ${track.hidden ? 'opacity-40' : ''}`}
                  style={{ height: ROW_H[track.kind], background: 'repeating-linear-gradient(90deg, rgba(255,255,255,0.012) 0 1px, transparent 1px 100%)' }}
                >
                  {clips.map((c) => (
                    <ClipView
                      key={c.id}
                      clip={displayClip(c)}
                      doc={doc}
                      pxPerSec={pxPerSec}
                      height={ROW_H[track.kind]}
                      selected={Boolean(editor.selection?.clipIds.includes(c.id))}
                      locked={track.locked}
                      onPointerDown={(e, kind) => beginDrag(e, c, kind)}
                      onSelect={() => editor.select([c.id])}
                    />
                  ))}
                </div>
              ))}

              {/* playhead */}
              <div
                className="absolute top-0 bottom-0 w-px bg-red-500 z-30 pointer-events-none"
                style={{ left: editor.currentTime * pxPerSec }}
              >
                <div className="w-2.5 h-2.5 -ml-1 rounded-sm bg-red-500" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function maxSourceDuration(doc: ProjectDocument, clip: Clip): number | null {
  if (clip.type === 'text' || clip.type === 'image') return null;
  const asset = doc.assets.find((a) => a.id === clip.assetId);
  return asset?.duration ?? null;
}

function ClipView({
  clip, doc, pxPerSec, height, selected, locked, onPointerDown, onSelect,
}: {
  clip: Clip;
  doc: ProjectDocument;
  pxPerSec: number;
  height: number;
  selected: boolean;
  locked: boolean;
  onPointerDown: (e: React.PointerEvent, kind: DragState['kind']) => void;
  onSelect: () => void;
}) {
  const asset = clip.assetId ? doc.assets.find((a) => a.id === clip.assetId) : null;
  const [wave, setWave] = useState<number[] | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!asset || (clip.type !== 'audio' && !(clip.type === 'video' && asset.hasAudio && height >= 52))) return;
    let cancelled = false;
    fetch(`/api/media/${asset.id}/wave`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j?.peaks) setWave(j.peaks as number[]);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [asset?.id, clip.type]);

  useEffect(() => {
    if (!wave || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const w = Math.max(2, Math.round(clip.duration * pxPerSec));
    canvas.width = w;
    canvas.height = height - 8;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, canvas.height);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.85)';
    const samplesPerSec = 50;
    for (let x = 0; x < w; x += 1) {
      const srcIdx = Math.round(((x / w) * clip.duration + clip.inPoint) * samplesPerSec);
      const p = wave[Math.min(wave.length - 1, Math.max(0, srcIdx))] ?? 0;
      const h = Math.max(1, p * (height - 10));
      ctx.fillRect(x, (canvas.height - h) / 2, 1, h);
    }
  }, [wave, pxPerSec, clip.duration, clip.inPoint, height]);

  const width = Math.max(4, clip.duration * pxPerSec);
  const isText = clip.type === 'text';
  const isImage = clip.type === 'image';

  return (
    <div
      className={`absolute rounded overflow-hidden border cursor-grab active:cursor-grabbing group ${
        selected ? 'border-indigo-400 ring-1 ring-indigo-400' : 'border-black/40'
      } ${locked ? 'opacity-60' : ''}`}
      style={{
        left: clip.start * pxPerSec,
        width,
        top: 4,
        height: height - 10,
        background: isText
          ? 'linear-gradient(180deg,#f59e0bCC,#d97706CC)'
          : clip.type === 'audio'
            ? 'linear-gradient(180deg,#065f46,#064e3b)'
            : isImage
              ? 'linear-gradient(180deg,#4338ca,#3730a3)'
              : 'linear-gradient(180deg,#1e293b,#0f172a)',
      }}
      onPointerDown={(e) => onPointerDown(e, 'move')}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      title={`${asset?.fileName ?? (clip.text ?? 'Text')} · ${clip.duration.toFixed(2)}s`}
    >
      {asset && (clip.type === 'video' || isImage) && (
        <img
          src={`/api/media/${asset.id}/thumb`}
          alt=""
          className="absolute inset-0 w-full h-full object-cover opacity-50 pointer-events-none"
          draggable={false}
          onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
        />
      )}
      {(clip.type === 'audio' || (clip.type === 'video' && asset?.hasAudio)) && wave && (
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" style={{ top: 4 }} />
      )}
      <div className="absolute inset-x-0 top-0 px-1.5 py-0.5 text-[10px] font-medium truncate pointer-events-none flex items-center gap-1 text-white/90">
        {isText ? <TextIcon size={10} /> : clip.type === 'audio' ? <AudioLines size={10} /> : isImage ? <ImageIcon size={10} /> : <Camera size={10} />}
        <span className="truncate">{isText ? clip.text : asset?.fileName ?? '?'}</span>
      </div>
      {/* trim handles */}
      <div
        className="absolute left-0 top-0 bottom-0 w-2 cursor-w-resize bg-indigo-500/0 hover:bg-indigo-500/60 transition-colors"
        onPointerDown={(e) => onPointerDown(e, 'trimL')}
      />
      <div
        className="absolute right-0 top-0 bottom-0 w-2 cursor-e-resize bg-indigo-500/0 hover:bg-indigo-500/60 transition-colors"
        onPointerDown={(e) => onPointerDown(e, 'trimR')}
      />
      {clip.fadeIn > 0 && (
        <div className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-black/70 to-transparent pointer-events-none" style={{ width: clip.fadeIn * pxPerSec }} />
      )}
      {clip.fadeOut > 0 && (
        <div className="absolute right-0 top-0 bottom-0 bg-gradient-to-l from-black/70 to-transparent pointer-events-none" style={{ width: clip.fadeOut * pxPerSec }} />
      )}
    </div>
  );
}
