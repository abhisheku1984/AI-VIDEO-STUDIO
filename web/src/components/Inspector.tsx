/**
 * Right inspector: clip properties — transform, opacity, volume, fades, text styling.
 * Every control here writes through store.commit → real, undoable edits.
 */
import React from 'react';
import { Clock3, Gauge, KeyRound } from 'lucide-react';
import { useEditor } from '../store';
import { clipEnd } from '../../../src/core/timeline';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 mb-1.5">
      <label className="text-[10px] text-slate-400 w-20 shrink-0">{label}</label>
      {children}
    </div>
  );
}

function Num({
  value, onChange, step = 0.01, min = -100, max = 100, suffix,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
}) {
  return (
    <div className="flex items-center gap-1 flex-1">
      <input
        type="number" className="input w-full" value={Number.isFinite(value) ? Number(value.toFixed(3)) : 0}
        step={step} min={min} max={max}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
      />
      {suffix && <span className="text-[10px] text-slate-500 w-8">{suffix}</span>}
    </div>
  );
}

export default function Inspector() {
  const editor = useEditor();
  const doc = editor.doc;
  const clip = editor.selectedClip();

  if (!doc) return <aside className="w-72 border-l border-[#1d2433] bg-[#0f131d]" />;
  if (!clip) {
    return (
      <aside className="w-72 border-l border-[#1d2433] bg-[#0f131d] p-3 text-[11px] text-slate-500">
        Select a clip on the timeline to edit its properties.
        <div className="mt-3 space-y-1 text-slate-600">
          <div>Project: {doc.width}×{doc.height} @ {doc.fps} fps</div>
          <div>{doc.clips.length} clips · {doc.tracks.length} tracks · {doc.assets.length} assets</div>
        </div>
      </aside>
    );
  }

  const asset = clip.assetId ? doc.assets.find((a) => a.id === clip.assetId) : null;
  const set = (patch: Parameters<typeof editor.updateSelectedProps>[0]) => editor.updateSelectedProps(patch);

  return (
    <aside className="w-72 border-l border-[#1d2433] bg-[#0f131d] overflow-y-auto min-h-0">
      <div className="p-3 border-b border-[#1d2433]">
        <div className="text-xs font-semibold text-slate-200 truncate">{clip.type === 'text' ? 'Text clip' : asset?.fileName ?? 'Clip'}</div>
        <div className="text-[10px] text-slate-500">
          {clip.type.toUpperCase()} · start {clip.start.toFixed(2)}s · dur {clip.duration.toFixed(2)}s · ends {clipEnd(clip).toFixed(2)}s
        </div>
        {asset && clip.type === 'video' && (
          <div className="text-[10px] text-slate-500">in {clip.inPoint.toFixed(2)}s of {asset.duration?.toFixed(2)}s source</div>
        )}
      </div>

      <div className="p-3 border-b border-[#1d2433]">
        <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide">Transform</div>
        <Row label="Position X"><Num value={clip.transform.x} onChange={(v) => set({ transform: { x: v } })} suffix="×W" /></Row>
        <Row label="Position Y"><Num value={clip.transform.y} onChange={(v) => set({ transform: { y: v } })} suffix="×H" /></Row>
        <Row label="Scale"><Num value={clip.transform.scale} onChange={(v) => set({ transform: { scale: Math.max(0.05, v) } })} min={0.05} max={4} /></Row>
        <Row label="Rotation"><Num value={clip.transform.rotation} onChange={(v) => set({ transform: { rotation: v } })} step={1} min={-360} max={360} suffix="°" /></Row>
        <Row label="Opacity">
          <input type="range" className="flex-1 accent-indigo-500" min={0} max={1} step={0.01} value={clip.transform.opacity}
            onChange={(e) => set({ transform: { opacity: Number(e.target.value) } })} />
          <span className="text-[10px] w-8 text-slate-400">{Math.round(clip.transform.opacity * 100)}%</span>
        </Row>
      </div>

      {clip.type !== 'text' && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide">Audio</div>
          <Row label="Volume">
            <input type="range" className="flex-1 accent-emerald-500" min={0} max={2} step={0.05} value={clip.volume}
              onChange={(e) => set({ volume: Number(e.target.value) })} />
            <span className="text-[10px] w-8 text-slate-400">{Math.round(clip.volume * 100)}%</span>
          </Row>
          <div className="text-[9px] text-slate-600 mb-2">Preview clamps volume to 100%; export applies up to 200%.</div>
          <Row label="Fade in"><Num value={clip.fadeIn} onChange={(v) => set({ fadeIn: Math.max(0, v) })} min={0} suffix="s" /></Row>
          <Row label="Fade out"><Num value={clip.fadeOut} onChange={(v) => set({ fadeOut: Math.max(0, v) })} min={0} suffix="s" /></Row>
        </div>
      )}

      {clip.type === 'text' && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide">Text</div>
          <textarea className="input w-full h-16 resize-none" value={clip.text ?? ''} onChange={(e) => set({ text: e.target.value })} />
          <Row label="Size"><Num value={clip.textStyle?.fontSize ?? 72} onChange={(v) => set({ textStyle: { fontSize: Math.max(8, v) } })} step={2} min={8} max={400} /></Row>
          <Row label="Colour"><input type="color" className="h-6 w-10 rounded bg-transparent" value={clip.textStyle?.color ?? '#ffffff'} onChange={(e) => set({ textStyle: { color: e.target.value } })} /></Row>
          <Row label="Background">
            <select className="select flex-1" value={clip.textStyle?.backgroundColor === 'transparent' || !clip.textStyle ? 'transparent' : 'custom'}
              onChange={(e) => set({ textStyle: { backgroundColor: e.target.value === 'transparent' ? 'transparent' : '#000000' } })}>
              <option value="transparent">None</option>
              <option value="custom">Solid black</option>
            </select>
          </Row>
          <Row label="Align">
            <select className="select flex-1" value={clip.textStyle?.align ?? 'center'} onChange={(e) => set({ textStyle: { align: e.target.value as 'left' | 'center' | 'right' } })}>
              <option value="left">Left</option>
              <option value="center">Center</option>
              <option value="right">Right</option>
            </select>
          </Row>
          <Row label="Bold">
            <input type="checkbox" checked={clip.textStyle?.bold ?? true} onChange={(e) => set({ textStyle: { bold: e.target.checked } })} />
          </Row>
        </div>
      )}

      <div className="p-3">
        <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide">Advanced</div>
        <div className="space-y-1.5 text-[10px] text-slate-500">
          <div className="flex items-center gap-1.5"><Gauge size={12} /> Speed / slow motion — Milestone 2</div>
          <div className="flex items-center gap-1.5"><KeyRound size={12} /> Keyframes & animation — Milestone 2</div>
          <div className="flex items-center gap-1.5"><Clock3 size={12} /> Freeze frame / reverse — Milestone 2</div>
        </div>
      </div>
    </aside>
  );
}
