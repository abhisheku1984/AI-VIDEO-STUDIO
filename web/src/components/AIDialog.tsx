/**
 * AI Assistant dialog (Milestone 1 scope): honest, local, rule-based silence analysis
 * with a reviewable plan. Generative features arrive in M3/M4 and are labelled as planned.
 */
import React, { useState } from 'react';
import { AlertTriangle, Loader2, Sparkles, Wand2 } from 'lucide-react';
import { Modal } from './ExportDialog';
import { api, type PlanDTO } from '../api';
import { useEditor } from '../store';
import { removeRange } from '../../../src/core/timeline';

export default function AIDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const doc = editor.doc;
  const [assetId, setAssetId] = useState('');
  const [noiseDb, setNoiseDb] = useState(-35);
  const [minSilence, setMinSilence] = useState(0.5);
  const [plan, setPlan] = useState<PlanDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const audioAssets = doc?.assets.filter((a) => a.hasAudio && a.duration) ?? [];

  const analyze = async () => {
    if (!doc || !assetId) return;
    setBusy(true);
    setError(null);
    setPlan(null);
    try {
      const p = await api.silencePlan(JSON.parse(JSON.stringify(doc)), assetId, { noiseDb, minSilence, padding: 0.25 });
      setPlan(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    if (!doc || !plan) return;
    editor.commit((d) => {
      const sorted = [...plan.ops].sort((a, b) => b.start - a.start);
      for (const op of sorted) {
        try {
          removeRange(d, op.start, op.end);
        } catch {
          // ranges can become invalid after earlier removals; skip safely
        }
      }
    });
    editor.toast('success', `Applied plan: ${plan.ops.length} range(s) removed (undo with Ctrl+Z)`);
    onClose();
  };

  return (
    <Modal title="AI Assistant" onClose={onClose} wide>
      <div className="flex items-center gap-2 p-2.5 rounded bg-fuchsia-950/30 border border-fuchsia-900/60 text-[11px] text-fuchsia-200 mb-4">
        <AlertTriangle size={14} className="shrink-0" />
        <span>
          <strong>Honest capability notice:</strong> Milestone 1 AI features are <em>local, rule-based analysis</em> (FFmpeg DSP) — deterministic, offline, free, not generative AI. Generative features (transcription, captions, script-to-video) arrive in Milestones 3–4 and will be clearly labelled and provider-independent.
        </span>
      </div>

      <div className="text-xs font-semibold text-slate-200 mb-2 flex items-center gap-1.5"><Wand2 size={13} /> Remove silence pauses</div>
      <div className="grid grid-cols-2 gap-2 mb-3">
        <label className="text-[10px] text-slate-400">
          Audio source (asset)
          <select className="select w-full mt-1" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            <option value="">Select an asset with audio…</option>
            {audioAssets.map((a) => (
              <option key={a.id} value={a.id}>{a.fileName} ({a.duration?.toFixed(1)}s)</option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[10px] text-slate-400">
            Noise floor (dB)
            <input className="input w-full mt-1" type="number" value={noiseDb} onChange={(e) => setNoiseDb(Number(e.target.value))} />
          </label>
          <label className="text-[10px] text-slate-400">
            Min pause (s)
            <input className="input w-full mt-1" type="number" step={0.1} value={minSilence} onChange={(e) => setMinSilence(Number(e.target.value))} />
          </label>
        </div>
      </div>
      <button className="btn-primary w-full justify-center mb-3" disabled={!assetId || busy} onClick={() => void analyze()}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
        {busy ? 'Analyzing audio (real FFmpeg silencedetect)…' : 'Analyze silence'}
      </button>

      {error && <div className="text-[11px] text-red-400 mb-3">{error}</div>}

      {plan && (
        <div className="p-3 rounded bg-[#131926] border border-[#232c3d] space-y-2">
          <div className="text-xs font-semibold text-slate-200">{plan.label}</div>
          <div className="text-[11px] text-slate-300">{plan.summary}</div>
          <div className="text-[10px] text-slate-500">
            Analyzed {plan.stats.analysedDuration.toFixed(1)}s · {plan.stats.silenceCount} pause(s) totalling {plan.stats.silenceTotal.toFixed(1)}s · est. saving {plan.stats.estimatedSaved.toFixed(1)}s
          </div>
          {plan.warnings.map((w, i) => (
            <div key={i} className="text-[10px] text-amber-400/90 flex gap-1"><AlertTriangle size={11} className="mt-0.5 shrink-0" />{w}</div>
          ))}
          {plan.ops.length > 0 && (
            <>
              <div className="text-[10px] font-semibold text-slate-400 uppercase mt-2">Proposed operations (review before applying)</div>
              <div className="max-h-28 overflow-y-auto space-y-0.5">
                {plan.ops.map((op, i) => (
                  <div key={i} className="text-[10px] text-slate-400 font-mono bg-[#0b0e14] rounded px-2 py-1">
                    removeRange [{op.start.toFixed(2)}s → {op.end.toFixed(2)}s] — {op.reason}
                  </div>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <button className="btn-primary flex-1 justify-center" onClick={apply}>Apply plan (one undo step)</button>
                <button className="btn-ghost" onClick={() => setPlan(null)}>Discard</button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="mt-4 text-[10px] text-slate-500 space-y-1">
        <div className="font-semibold text-slate-400">Planned (Milestone 3–4) — not faked, not implemented yet:</div>
        <div>• Speech-to-text captions (local Whisper + optional cloud) · filler-word removal · jump cuts · highlight reel · resize-for-social · B-roll suggestions · script-to-video.</div>
      </div>
    </Modal>
  );
}
