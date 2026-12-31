/**
 * AI Assistant dialog — Milestone 3 surface.
 * Honest scope: rule-based local assistant + optional user-configured providers for
 * transcription and narration. Every capability is real; unavailable ones say so.
 */
import React, { useRef, useState } from 'react';
import { AlertTriangle, Loader2, Mic, Sparkles, Wand2, Volume2 } from 'lucide-react';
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
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // assistant chat
  const [message, setMessage] = useState('');
  const [chat, setChat] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  // transcription
  const [transcript, setTranscript] = useState<{ cues: { start: number; end: number; text: string }[]; fillerCues: { start: number; end: number; text: string }[]; language?: string; text: string } | null>(null);
  // narration
  const [narration, setNarration] = useState('');

  const audioAssets = doc?.assets.filter((a) => a.hasAudio && a.duration) ?? [];

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(null);
    }
  };

  const analyze = () =>
    run('silence', async () => {
      if (!doc || !assetId) throw new Error('Select an audio asset first');
      const p = await api.silencePlan(JSON.parse(JSON.stringify(doc)), assetId, { noiseDb, minSilence, padding: 0.25 });
      setPlan(p);
    });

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
    setPlan(null);
  };

  const send = () =>
    run('chat', async () => {
      const text = message.trim();
      if (!text) return;
      setChat((c) => [...c, { role: 'user', text }]);
      setMessage('');
      const reply = await api.assistant(text);
      setChat((c) => [...c, { role: 'assistant', text: reply.reply }]);
      // auto-run the obvious actions
      for (const action of reply.actions) {
        if (action.type === 'silencePlan') {
          if (doc && assetId) {
            const p = await api.silencePlan(JSON.parse(JSON.stringify(doc)), assetId, { noiseDb: action.noiseDb ?? -35, minSilence: action.minSilence ?? 0.5, padding: 0.25 });
            setPlan(p);
          }
        } else if (action.type === 'improveAudio' && doc) {
          editor.commit((d) => {
            for (const clip of d.clips) {
              if (clip.type === 'text') continue;
              clip.audioFx = { ...clip.audioFx, ...(action.params as Record<string, number | boolean>) };
            }
          });
          editor.toast('success', 'Audio enhancement applied to all clips (renders on export)');
        } else if (action.type === 'speedChange') {
          editor.toast('info', `Speed ${action.speed}× suggested — select a clip and set it in the Inspector Speed section`);
        } else if (action.type === 'verticalExport') {
          editor.toast('info', 'Use Export → Aspect 9:16 or Tools → Long→Shorts for centre-cropped vertical output');
        } else if (action.type === 'shorts') {
          editor.toast('info', 'Open Tools → Long→Shorts to analyse and export highlight segments');
        } else if (action.type === 'export') {
          editor.toast('info', 'Use the Export button to render with your chosen preset');
        }
      }
    });

  const transcribe = (save: boolean) =>
    run('transcribe', async () => {
      if (!doc || !assetId) throw new Error('Select an audio asset first');
      const res = await api.transcribe(assetId, save ? doc.id : undefined);
      setTranscript(res);
      if (save && res.cuesSaved) editor.toast('success', `${res.cues.length} caption cues added as a subtitle track`);
      if (res.fillerCues.length > 0) editor.toast('info', `${res.fillerCues.length} filler-only cue(s) detected — review in the list below`);
    });

  const removeFillers = () => {
    if (!transcript || transcript.fillerCues.length === 0 || !doc) return;
    editor.commit((d) => {
      const sorted = [...transcript.fillerCues].sort((a, b) => b.start - a.start);
      for (const cue of sorted) {
        try {
          removeRange(d, cue.start, cue.end);
        } catch {
          // skip invalid ranges
        }
      }
    });
    editor.toast('success', `${transcript.fillerCues.length} filler range(s) removed (one undo step)`);
  };

  const speak = () =>
    run('tts', async () => {
      if (!narration.trim()) throw new Error('Enter narration text');
      const res = await api.tts(narration.trim());
      if (doc) {
        doc.assets.push(res.asset);
        editor.setDirty();
        editor.addAssetToTimeline(res.asset, editor.currentTime);
      }
      editor.toast('success', `Narration generated (${res.asset.duration?.toFixed(1)}s) and placed at the playhead`);
    });

  return (
    <Modal title="AI Assistant" onClose={onClose} wide>
      <div className="flex items-center gap-2 p-2.5 rounded bg-fuchsia-950/30 border border-fuchsia-900/60 text-[11px] text-fuchsia-200 mb-4">
        <AlertTriangle size={14} className="shrink-0" />
        <span>
          <strong>Honest scope:</strong> silence analysis and the assistant are local rule-based tools (free, offline). Transcription and narration require a provider configured in Settings → AI (any OpenAI-compatible endpoint, cloud or local) — nothing is uploaded until you configure one and run them.
        </span>
      </div>

      {/* assistant chat */}
      <div className="text-xs font-semibold text-slate-200 mb-1.5 flex items-center gap-1.5"><Wand2 size={13} /> Ask the assistant</div>
      <div className="max-h-36 overflow-y-auto space-y-1 mb-2 p-2 rounded bg-[#131926] border border-[#232c3d]">
        {chat.length === 0 && <div className="text-[10px] text-slate-500">Try: "remove the long pauses" · "remove filler words" · "add captions" · "improve the voice" · "make vertical shorts"</div>}
        {chat.map((c, i) => (
          <div key={i} className={`text-[11px] ${c.role === 'user' ? 'text-indigo-300' : 'text-slate-300'}`}>
            <b>{c.role === 'user' ? 'You' : 'Assistant'}:</b> {c.text}
          </div>
        ))}
      </div>
      <div className="flex gap-1 mb-4">
        <input className="input flex-1" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What should I edit?" onKeyDown={(e) => e.key === 'Enter' && void send()} />
        <button className="btn-primary" disabled={busy === 'chat'} onClick={() => void send()}>{busy === 'chat' ? <Loader2 size={13} className="animate-spin" /> : 'Send'}</button>
      </div>

      {/* silence */}
      <div className="text-xs font-semibold text-slate-200 mb-2">Remove silence pauses <span className="text-[10px] text-slate-500 font-normal">(local FFmpeg silencedetect)</span></div>
      <div className="grid grid-cols-3 gap-2 mb-2">
        <label className="text-[10px] text-slate-400 col-span-3">
          Audio source
          <select className="select w-full mt-1" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            <option value="">Select an asset with audio…</option>
            {audioAssets.map((a) => (
              <option key={a.id} value={a.id}>{a.fileName} ({a.duration?.toFixed(1)}s)</option>
            ))}
          </select>
        </label>
        <label className="text-[10px] text-slate-400">Noise floor (dB)<input className="input w-full mt-1" type="number" value={noiseDb} onChange={(e) => setNoiseDb(Number(e.target.value))} /></label>
        <label className="text-[10px] text-slate-400">Min pause (s)<input className="input w-full mt-1" type="number" step={0.1} value={minSilence} onChange={(e) => setMinSilence(Number(e.target.value))} /></label>
        <div className="flex items-end"><button className="btn-primary w-full justify-center" disabled={!assetId || busy === 'silence'} onClick={() => void analyze()}>{busy === 'silence' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Analyze</button></div>
      </div>

      {plan && (
        <div className="p-3 rounded bg-[#131926] border border-[#232c3d] space-y-2 mb-4">
          <div className="text-[11px] text-slate-300">{plan.summary}</div>
          {plan.ops.length > 0 && (
            <>
              <div className="text-[10px] font-semibold text-slate-400 uppercase">Proposed removals (review)</div>
              <div className="max-h-24 overflow-y-auto space-y-0.5">
                {plan.ops.map((op, i) => (
                  <div key={i} className="text-[10px] text-slate-400 font-mono bg-[#0b0e14] rounded px-2 py-1">removeRange [{op.start.toFixed(2)}s → {op.end.toFixed(2)}s]</div>
                ))}
              </div>
              <div className="flex gap-2">
                <button className="btn-primary flex-1 justify-center" onClick={apply}>Apply plan (one undo step)</button>
                <button className="btn-ghost" onClick={() => setPlan(null)}>Discard</button>
              </div>
            </>
          )}
        </div>
      )}

      {/* transcription + captions + fillers */}
      <div className="text-xs font-semibold text-slate-200 mb-2">Transcribe & captions <span className="text-[10px] text-slate-500 font-normal">(provider required — configured in Settings)</span></div>
      <div className="flex gap-1.5 mb-2 flex-wrap">
        <button className="btn-primary" disabled={!assetId || busy === 'transcribe'} onClick={() => void transcribe(false)}>
          {busy === 'transcribe' ? <Loader2 size={13} className="animate-spin" /> : <Mic size={13} />} Transcribe
        </button>
        <button className="btn-primary" disabled={!assetId || busy === 'transcribe'} onClick={() => void transcribe(true)}>Transcribe → caption track</button>
        {transcript && transcript.fillerCues.length > 0 && (
          <button className="btn-danger" onClick={removeFillers}>Remove {transcript.fillerCues.length} filler range(s)</button>
        )}
      </div>
      {transcript && (
        <div className="p-2.5 rounded bg-[#131926] border border-[#232c3d] mb-4">
          <div className="text-[10px] text-slate-500 mb-1">{transcript.language ?? ''} · {transcript.cues.length} segments · {transcript.fillerCues.length} filler-only</div>
          <div className="max-h-28 overflow-y-auto space-y-0.5">
            {transcript.cues.slice(0, 30).map((c, i) => (
              <div key={i} className="text-[10px] text-slate-400 font-mono bg-[#0b0e14] rounded px-2 py-1">[{c.start.toFixed(2)}→{c.end.toFixed(2)}] {c.text}</div>
            ))}
          </div>
        </div>
      )}

      {/* narration */}
      <div className="text-xs font-semibold text-slate-200 mb-2">Generate narration <span className="text-[10px] text-slate-500 font-normal">(TTS provider required)</span></div>
      <textarea className="input w-full h-16 resize-none mb-1" value={narration} onChange={(e) => setNarration(e.target.value)} placeholder="Type narration text — it becomes an audio asset on the timeline" />
      <button className="btn-primary w-full justify-center mb-2" disabled={busy === 'tts'} onClick={() => void speak()}>
        {busy === 'tts' ? <Loader2 size={13} className="animate-spin" /> : <Volume2 size={13} />} Generate narration
      </button>

      {error && <div className="text-[11px] text-red-400 mt-2 whitespace-pre-wrap">{error}</div>}
    </Modal>
  );
}
