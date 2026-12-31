/**
 * Right inspector: clip properties — transform, opacity, speed, colour/effects, audio FX,
 * keyframes, volume, fades, text styling. Every control writes through store.commit
 * → real, undoable edits that the render planner uses on export.
 */
import React from 'react';
import { Gauge, Sparkles, AudioLines, KeyRound, Zap } from 'lucide-react';
import { useEditor } from '../store';
import { clipEnd, keyframeValueAt } from '../../../src/core/timeline';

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

function Slider({ label, value, onChange, min, max, step = 0.01, format }: {
  label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; format?: (v: number) => string;
}) {
  return (
    <Row label={label}>
      <input type="range" className="flex-1 accent-indigo-500" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="text-[10px] w-10 text-slate-400 text-right">{format ? format(value) : value.toFixed(2)}</span>
    </Row>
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
          {doc.watermark && <div className="text-emerald-500">Watermark active (export)</div>}
        </div>
      </aside>
    );
  }

  const asset = clip.assetId ? doc.assets.find((a) => a.id === clip.assetId) : null;
  const set = (patch: Parameters<typeof editor.updateSelectedProps>[0], key?: string) =>
    editor.updateSelectedProps(patch, key ? `prop:${clip.id}:${key}` : undefined);
  const f = clip.filters ?? {};
  const fx = clip.audioFx ?? {};
  const hasAudio = asset?.hasAudio || clip.type === 'audio';
  const localT = Math.min(Math.max(0, editor.currentTime - clip.start), clip.duration);
  const kfX = keyframeValueAt(clip, localT, 'x');
  const kfY = keyframeValueAt(clip, localT, 'y');

  const addKeyframe = (kind: 'position' | 'volume') => {
    const t = Number((localT).toFixed(2));
    const kfs = [...(clip.keyframes ?? []).filter((k) => Math.abs(k.time - t) > 0.01)];
    if (kind === 'position') {
      kfs.push({ time: t, x: clip.transform.x, y: clip.transform.y });
      kfs.sort((a, b) => a.time - b.time);
      set({ keyframes: kfs });
    } else {
      kfs.push({ time: t, volume: clip.volume });
      kfs.sort((a, b) => a.time - b.time);
      set({ keyframes: kfs });
    }
    editor.toast('success', `Keyframe added at +${t.toFixed(2)}s (animates position/volume in preview and export)`);
  };

  return (
    <aside className="w-72 border-l border-[#1d2433] bg-[#0f131d] overflow-y-auto min-h-0">
      <div className="p-3 border-b border-[#1d2433]">
        <div className="text-xs font-semibold text-slate-200 truncate">{clip.type === 'text' ? 'Text clip' : asset?.fileName ?? 'Clip'}</div>
        <div className="text-[10px] text-slate-500">
          {clip.type.toUpperCase()} · start {clip.start.toFixed(2)}s · dur {clip.duration.toFixed(2)}s · ends {clipEnd(clip).toFixed(2)}s
        </div>
        {asset && clip.type !== 'text' && (
          <div className="text-[10px] text-slate-500">in {clip.inPoint.toFixed(2)}s · source used {(clip.duration * clip.speed).toFixed(2)}s of {asset.duration?.toFixed(2)}s</div>
        )}
      </div>

      <div className="p-3 border-b border-[#1d2433]">
        <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide">Transform</div>
        {kfX !== undefined || kfY !== undefined ? (
          <div className="text-[9px] text-indigo-400 mb-1">Keyframed position active at playhead: x {kfX?.toFixed(2) ?? clip.transform.x.toFixed(2)}, y {kfY?.toFixed(2) ?? clip.transform.y.toFixed(2)}</div>
        ) : null}
        <Row label="Position X"><Num value={clip.transform.x} onChange={(v) => set({ transform: { x: v } }, 'x')} suffix="×W" /></Row>
        <Row label="Position Y"><Num value={clip.transform.y} onChange={(v) => set({ transform: { y: v } }, 'y')} suffix="×H" /></Row>
        <Row label="Scale"><Num value={clip.transform.scale} onChange={(v) => set({ transform: { scale: Math.max(0.05, v) } }, 'scale')} min={0.05} max={4} /></Row>
        <Row label="Rotation"><Num value={clip.transform.rotation} onChange={(v) => set({ transform: { rotation: v } }, 'rotation')} step={1} min={-360} max={360} suffix="°" /></Row>
        <Row label="Opacity">
          <input type="range" className="flex-1 accent-indigo-500" min={0} max={1} step={0.01} value={clip.transform.opacity}
            onChange={(e) => set({ transform: { opacity: Number(e.target.value) } }, 'opacity')} />
          <span className="text-[10px] w-8 text-slate-400">{Math.round(clip.transform.opacity * 100)}%</span>
        </Row>
      </div>

      {clip.type !== 'text' && clip.type !== 'image' && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide flex items-center gap-1"><Gauge size={11} /> Speed</div>
          <Row label="Speed">
            <select className="select flex-1" value={String(clip.speed)} onChange={(e) => set({ speed: Number(e.target.value) }, 'speed')}>
              {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((s) => (
                <option key={s} value={s}>{s}× {s < 1 ? '(slow motion)' : s > 1 ? '(fast)' : '(normal)'}</option>
              ))}
            </select>
          </Row>
          <div className="text-[9px] text-slate-600">Re-times preview (playback rate) and export (setpts/atempo). Trims stay source-bounded.</div>
        </div>
      )}

      {clip.type !== 'text' && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide flex items-center gap-1"><Sparkles size={11} /> Colour & effects <span className="text-slate-600 normal-case">(renders on export)</span></div>
          <Slider label="Brightness" value={f.brightness ?? 0} onChange={(v) => set({ filters: { brightness: v } }, 'brightness')} min={-1} max={1} />
          <Slider label="Contrast" value={f.contrast ?? 1} onChange={(v) => set({ filters: { contrast: v } }, 'contrast')} min={0} max={3} />
          <Slider label="Saturation" value={f.saturation ?? 1} onChange={(v) => set({ filters: { saturation: v } }, 'saturation')} min={0} max={3} />
          <Slider label="Temp (−cool/+warm)" value={f.temperature ?? 0} onChange={(v) => set({ filters: { temperature: v } }, 'temperature')} min={-1} max={1} />
          <Slider label="Blur" value={f.blur ?? 0} onChange={(v) => set({ filters: { blur: v } }, 'blur')} min={0} max={1} />
          <Slider label="Sharpen" value={f.sharpen ?? 0} onChange={(v) => set({ filters: { sharpen: v } }, 'sharpen')} min={0} max={1} />
          <Slider label="Vignette" value={f.vignette ?? 0} onChange={(v) => set({ filters: { vignette: v } }, 'vignette')} min={0} max={1} />
          <Slider label="Film grain" value={f.grain ?? 0} onChange={(v) => set({ filters: { grain: v } }, 'grain')} min={0} max={1} />
          <button className="btn-ghost mt-1" onClick={() => set({ filters: {} })}>Reset effects</button>
        </div>
      )}

      {clip.type !== 'text' && hasAudio && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide flex items-center gap-1"><AudioLines size={11} /> Audio studio <span className="text-slate-600 normal-case">(applies on export)</span></div>
          <Slider label="Noise reduction" value={fx.noiseReduction ?? 0} onChange={(v) => set({ audioFx: { noiseReduction: v } }, 'noiseReduction')} min={0} max={1} />
          <Slider label="EQ low" value={fx.eqLow ?? 0} onChange={(v) => set({ audioFx: { eqLow: v } }, 'eqLow')} min={-18} max={18} step={0.5} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`} />
          <Slider label="EQ mid" value={fx.eqMid ?? 0} onChange={(v) => set({ audioFx: { eqMid: v } }, 'eqMid')} min={-18} max={18} step={0.5} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`} />
          <Slider label="EQ high" value={fx.eqHigh ?? 0} onChange={(v) => set({ audioFx: { eqHigh: v } }, 'eqHigh')} min={-18} max={18} step={0.5} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`} />
          <Slider label="Compressor" value={fx.compressor ?? 0} onChange={(v) => set({ audioFx: { compressor: v } }, 'compressor')} min={0} max={1} />
          <Slider label="Reverb" value={fx.reverb ?? 0} onChange={(v) => set({ audioFx: { reverb: v } }, 'reverb')} min={0} max={1} />
          <Row label="Limiter">
            <input type="checkbox" checked={Boolean(fx.limiter)} onChange={(e) => set({ audioFx: { limiter: e.target.checked } }, 'limiter')} />
          </Row>
          <button className="btn-ghost mt-1" onClick={() => set({ audioFx: {} })}>Reset audio FX</button>
        </div>
      )}

      {clip.type !== 'text' && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide flex items-center gap-1"><KeyRound size={11} /> Keyframes</div>
          <div className="text-[9px] text-slate-600 mb-1.5">Animates position X/Y (overlay expressions) and volume (volume automation) — preview and export.</div>
          <div className="flex gap-1 flex-wrap">
            <button className="btn-ghost" onClick={() => addKeyframe('position')}><KeyRound size={11} /> Position @ playhead</button>
            <button className="btn-ghost" onClick={() => addKeyframe('volume')}>Volume @ playhead</button>
            {(clip.keyframes?.length ?? 0) > 0 && (
              <button className="btn-ghost !text-red-400" onClick={() => set({ keyframes: [] })}>Clear ({clip.keyframes!.length})</button>
            )}
          </div>
          {(clip.keyframes?.length ?? 0) > 0 && (
            <div className="mt-1.5 max-h-20 overflow-y-auto">
              {clip.keyframes!.slice().sort((a, b) => a.time - b.time).map((k, i) => (
                <div key={i} className="text-[9px] text-slate-500 font-mono">
                  +{k.time.toFixed(2)}s · {k.x !== undefined ? `x ${k.x.toFixed(2)} y ${(k.y ?? 0).toFixed(2)}` : ''}{k.volume !== undefined ? ` vol ${k.volume.toFixed(2)}` : ''}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {clip.type !== 'text' && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide"><Zap size={11} className="inline mr-1" />Audio</div>
          <Row label="Volume">
            <input type="range" className="flex-1 accent-emerald-500" min={0} max={2} step={0.05} value={clip.volume}
              onChange={(e) => set({ volume: Number(e.target.value) }, 'volume')} />
            <span className="text-[10px] w-8 text-slate-400">{Math.round(clip.volume * 100)}%</span>
          </Row>
          <Row label="Fade in"><Num value={clip.fadeIn} onChange={(v) => set({ fadeIn: Math.max(0, v) }, 'fadeIn')} min={0} suffix="s" /></Row>
          <Row label="Fade out"><Num value={clip.fadeOut} onChange={(v) => set({ fadeOut: Math.max(0, v) }, 'fadeOut')} min={0} suffix="s" /></Row>
        </div>
      )}

      {clip.type === 'text' && (
        <div className="p-3 border-b border-[#1d2433]">
          <div className="text-[10px] font-semibold text-slate-400 mb-2 uppercase tracking-wide">Text</div>
          <textarea className="input w-full h-16 resize-none" value={clip.text ?? ''} onChange={(e) => set({ text: e.target.value }, 'text')} />
          <Row label="Size"><Num value={clip.textStyle?.fontSize ?? 72} onChange={(v) => set({ textStyle: { fontSize: Math.max(8, v) } }, 'fontSize')} step={2} min={8} max={400} /></Row>
          <Row label="Colour"><input type="color" className="h-6 w-10 rounded bg-transparent" value={clip.textStyle?.color ?? '#ffffff'} onChange={(e) => set({ textStyle: { color: e.target.value } }, 'color')} /></Row>
          <Row label="Background">
            <select className="select flex-1" value={clip.textStyle?.backgroundColor === 'transparent' || !clip.textStyle ? 'transparent' : 'custom'}
              onChange={(e) => set({ textStyle: { backgroundColor: e.target.value === 'transparent' ? 'transparent' : '#000000' } }, 'background')}>
              <option value="transparent">None</option>
              <option value="custom">Solid black</option>
            </select>
          </Row>
          <Row label="Align">
            <select className="select flex-1" value={clip.textStyle?.align ?? 'center'} onChange={(e) => set({ textStyle: { align: e.target.value as 'left' | 'center' | 'right' } }, 'align')}>
              <option value="left">Left</option>
              <option value="center">Center</option>
              <option value="right">Right</option>
            </select>
          </Row>
          <Row label="Bold">
            <input type="checkbox" checked={clip.textStyle?.bold ?? true} onChange={(e) => set({ textStyle: { bold: e.target.checked } }, 'bold')} />
          </Row>
        </div>
      )}
    </aside>
  );
}
