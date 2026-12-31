/**
 * Project settings + About (FFmpeg/licence transparency).
 */
import React, { useEffect, useState } from 'react';
import { Modal } from './ExportDialog';
import { api } from '../api';
import { useEditor } from '../store';

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const doc = editor.doc;
  const [name, setName] = useState('');
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);
  const [fps, setFps] = useState(30);

  // AI provider config (Milestone 3)
  const [asrUrl, setAsrUrl] = useState('');
  const [asrKey, setAsrKey] = useState('');
  const [asrModel, setAsrModel] = useState('whisper-1');
  const [ttsUrl, setTtsUrl] = useState('');
  const [ttsKey, setTtsKey] = useState('');
  const [ttsModel, setTtsModel] = useState('tts-1');
  const [ttsVoice, setTtsVoice] = useState('alloy');

  useEffect(() => {
    if (!doc) return;
    setName(doc.name);
    setWidth(doc.width);
    setHeight(doc.height);
    setFps(doc.fps);
  }, [doc?.id]);

  useEffect(() => {
    api.aiSettings().then((s) => {
      if (s.asr?.configured) {
        setAsrUrl(s.asr.baseUrl ?? '');
        setAsrModel(s.asr.model ?? 'whisper-1');
      }
      if (s.tts?.configured) {
        setTtsUrl(s.tts.baseUrl ?? '');
        setTtsModel(s.tts.model ?? 'tts-1');
        setTtsVoice(s.tts.voice ?? 'alloy');
      }
    }).catch(() => undefined);
  }, []);

  const apply = async () => {
    if (!doc) return;
    editor.commit((d) => {
      d.name = name || d.name;
      d.width = Math.max(16, Math.round(width / 2) * 2);
      d.height = Math.max(16, Math.round(height / 2) * 2);
      d.fps = fps;
    });
    try {
      await api.saveAiSettings({
        asr: asrUrl ? { baseUrl: asrUrl, apiKey: asrKey || undefined, model: asrModel || 'whisper-1' } : null,
        tts: ttsUrl ? { baseUrl: ttsUrl, apiKey: ttsKey || undefined, model: ttsModel || 'tts-1', voice: ttsVoice || 'alloy' } : null,
      });
    } catch (err) {
      editor.toast('error', err instanceof Error ? err.message : 'AI settings save failed');
      return;
    }
    editor.toast('success', 'Settings saved (stored locally only)');
    onClose();
  };

  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-2">Project</div>
      <label className="block text-[10px] text-slate-400 mb-2">
        Name
        <input className="input w-full mt-1" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="grid grid-cols-3 gap-2 mb-3">
        <label className="text-[10px] text-slate-400">
          Width
          <input className="input w-full mt-1" type="number" value={width} onChange={(e) => setWidth(Number(e.target.value))} step={2} />
        </label>
        <label className="text-[10px] text-slate-400">
          Height
          <input className="input w-full mt-1" type="number" value={height} onChange={(e) => setHeight(Number(e.target.value))} step={2} />
        </label>
        <label className="text-[10px] text-slate-400">
          FPS
          <select className="select w-full mt-1" value={fps} onChange={(e) => setFps(Number(e.target.value))}>
            {[24, 25, 30, 50, 60].map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="text-[9px] text-slate-500 mb-4">Clips already on the timeline keep their timings; the frame is re-letterboxed on export.</div>

      <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-2">AI providers (optional — stored locally, sent nowhere else)</div>
      <div className="text-[10px] text-slate-500 mb-2">
        Works with any OpenAI-compatible endpoint: cloud APIs or fully local servers (whisper.cpp, faster-whisper-server, openedai-speech).
        Clearing the URL disables the provider — features then say so honestly instead of faking results.
      </div>
      <div className="grid grid-cols-3 gap-2 mb-1.5">
        <label className="text-[10px] text-slate-400 col-span-3">Transcription (ASR) base URL</label>
        <input className="input col-span-3" value={asrUrl} onChange={(e) => setAsrUrl(e.target.value)} placeholder="http://localhost:9000/v1  (empty = disabled)" />
        <label className="text-[10px] text-slate-400">API key (optional)</label>
        <input className="input col-span-3" type="password" value={asrKey} onChange={(e) => setAsrKey(e.target.value)} placeholder="sk-…" />
        <label className="text-[10px] text-slate-400">Model</label>
        <input className="input" value={asrModel} onChange={(e) => setAsrModel(e.target.value)} placeholder="whisper-1" />
      </div>
      <div className="grid grid-cols-3 gap-2 mb-3">
        <label className="text-[10px] text-slate-400 col-span-3">Text-to-speech (TTS) base URL</label>
        <input className="input col-span-3" value={ttsUrl} onChange={(e) => setTtsUrl(e.target.value)} placeholder="http://localhost:8000/v1  (empty = disabled)" />
        <label className="text-[10px] text-slate-400">API key (optional)</label>
        <input className="input col-span-3" type="password" value={ttsKey} onChange={(e) => setTtsKey(e.target.value)} placeholder="sk-…" />
        <label className="text-[10px] text-slate-400">Model</label>
        <input className="input" value={ttsModel} onChange={(e) => setTtsModel(e.target.value)} placeholder="tts-1" />
        <label className="text-[10px] text-slate-400">Voice</label>
        <input className="input" value={ttsVoice} onChange={(e) => setTtsVoice(e.target.value)} placeholder="alloy" />
      </div>

      <button className="btn-primary w-full justify-center" onClick={() => void apply()}>Save settings</button>
    </Modal>
  );
}

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<{ ffmpegVersion: string; ffmpegLicence: string; dataDir: string } | null>(null);
  useEffect(() => {
    api.systemInfo().then(setInfo).catch(() => undefined);
  }, []);
  return (
    <Modal title="About & licences" onClose={onClose} wide>
      <div className="text-xs text-slate-300 space-y-2">
        <div className="font-semibold">THE LEARNING HUB – AI VIDEO STUDIO</div>
        <div className="text-slate-400 text-[11px]">EDIT SMARTER. CREATE FASTER. COMMAND AI. — Milestone 1 build</div>
        {info && (
          <div className="mt-3 p-2.5 rounded bg-[#131926] border border-[#232c3d] text-[11px]">
            <div className="font-medium text-slate-300 mb-1">Media engine</div>
            <div className="text-slate-400 font-mono break-all">{info.ffmpegVersion}</div>
            <div className="text-slate-400 mt-1">{info.ffmpegLicence || ' licence: see FFmpeg docs'}</div>
            <div className="text-slate-500 mt-1 break-all">Data dir: {info.dataDir}</div>
            <div className="text-amber-400/90 mt-2 text-[10px]">
              The bundled FFmpeg binary is built with GPL components (libx264/libx265). Distribution must
              include the GPLv3 notice and a written source offer — see docs/06-dependencies.md.
            </div>
          </div>
        )}
        <div className="mt-3 text-[11px] text-slate-400 space-y-1">
          <div>• Local-first: media and projects stay in the data directory. No telemetry, no uploads.</div>
          <div>• AI features in Milestone 1 are rule-based local analysis (FFmpeg DSP) and are labelled as such.</div>
          <div>• Cloud AI providers arrive in Milestone 3/4 and will always be opt-in with consent prompts.</div>
        </div>
      </div>
    </Modal>
  );
}
