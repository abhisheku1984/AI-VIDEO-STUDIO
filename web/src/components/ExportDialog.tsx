/**
 * Export dialog: presets, aspect overrides, real progress, cancel, history.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Download, X, Ban, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { useEditor } from '../store';
import { api, type ExportJobDTO, type ExportRowDTO, type PresetDTO } from '../api';

const ASPECTS = [
  { id: 'project', label: 'Project frame', ratio: null },
  { id: '16:9', label: '16:9 landscape', ratio: 16 / 9 },
  { id: '9:16', label: '9:16 vertical', ratio: 9 / 16 },
  { id: '1:1', label: '1:1 square', ratio: 1 },
  { id: '4:5', label: '4:5 portrait', ratio: 4 / 5 },
];

export default function ExportDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const doc = editor.doc;
  const [presets, setPresets] = useState<PresetDTO[]>([]);
  const [presetId, setPresetId] = useState('youtube_1080p');
  const [aspect, setAspect] = useState('project');
  const [job, setJob] = useState<ExportJobDTO | null>(null);
  const [history, setHistory] = useState<ExportRowDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [finishedPath, setFinishedPath] = useState<string | null>(null);
  const pollRef = useRef<number>(0);

  useEffect(() => {
    api.systemInfo().then((info) => {
      setPresets(info.presets);
    }).catch(() => undefined);
    if (doc) api.projectExports(doc.id).then(setHistory).catch(() => undefined);
    return () => window.clearInterval(pollRef.current);
  }, [doc?.id]);

  const startExport = async () => {
    if (!doc) return;
    setError(null);
    setFinishedPath(null);
    try {
      let override: { width: number; height: number } | undefined;
      if (aspect !== 'project') {
        const ratio = ASPECTS.find((a) => a.id === aspect)!.ratio!;
        const preset = presets.find((p) => p.id === presetId)!;
        const baseH = Math.min(preset.height || doc.height, doc.height);
        override = { width: Math.round((baseH * ratio) / 2) * 2, height: baseH };
      }
      const res = await api.startExport(doc.id, presetId, override);
      const poll = async () => {
        try {
          const j = await api.exportJob(res.jobId);
          setJob(j);
          if (j.state === 'done' || j.state === 'error' || j.state === 'cancelled') {
            window.clearInterval(pollRef.current);
            if (j.state === 'done') {
              setFinishedPath(j.outputPath);
              editor.toast('success', 'Export finished');
            }
            if (j.state === 'error') setError(j.error?.slice(-600) ?? 'Export failed');
            api.projectExports(doc.id).then(setHistory).catch(() => undefined);
          }
        } catch {
          // job finished and disappeared from runner → done
          window.clearInterval(pollRef.current);
          setJob((prev) => (prev ? { ...prev, state: 'done', progress: 1 } : prev));
          setFinishedPath(true as unknown as string);
        }
      };
      setJob({ id: res.jobId, projectId: doc.id, presetId, outputPath: '', state: 'running', progress: 0, fps: 0, frame: 0, startedAt: new Date().toISOString() });
      pollRef.current = window.setInterval(() => void poll(), 500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed to start');
    }
  };

  const cancel = async () => {
    if (!job) return;
    try {
      await api.cancelExport(job.id);
      editor.toast('info', 'Export cancelled');
    } catch {
      editor.toast('warn', 'Job already finished');
    }
  };

  const preset = presets.find((p) => p.id === presetId);

  return (
    <Modal title="Export" onClose={onClose}>
      <div className="grid grid-cols-2 gap-2 mb-3">
        <label className="text-[10px] text-slate-400">
          Preset
          <select className="select w-full mt-1" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>{p.platform} — {p.label}</option>
            ))}
          </select>
        </label>
        <label className="text-[10px] text-slate-400">
          Aspect
          <select className="select w-full mt-1" value={aspect} onChange={(e) => setAspect(e.target.value)}>
            {ASPECTS.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
        </label>
      </div>
      {preset && (
        <div className="text-[10px] text-slate-500 mb-3">
          {preset.width || doc?.width}×{preset.height || doc?.height} · {preset.container.toUpperCase()} · video {preset.videoCodec} · audio {preset.audioCodec}
          {preset.crf !== undefined ? ` · CRF ${preset.crf}` : ''}
          <span className="text-slate-600"> — original composition is never modified.</span>
        </div>
      )}

      {job && (
        <div className="mb-3 p-2.5 rounded bg-[#131926] border border-[#232c3d]">
          <div className="flex items-center gap-2 mb-1.5">
            {job.state === 'running' && <Loader2 size={14} className="animate-spin text-indigo-400" />}
            {job.state === 'done' && <CheckCircle2 size={14} className="text-emerald-400" />}
            {job.state === 'error' && <AlertCircle size={14} className="text-red-400" />}
            {job.state === 'cancelled' && <Ban size={14} className="text-amber-400" />}
            <span className="text-xs font-medium">
              {job.state === 'running' ? 'Rendering (real FFmpeg progress)' : `Export ${job.state}`}
            </span>
            <span className="text-[10px] text-slate-400 ml-auto">{Math.round(job.progress * 100)}% · frame {job.frame} · {job.fps} fps</span>
          </div>
          <div className="h-2 rounded bg-[#0b0e14] overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${Math.round(job.progress * 100)}%` }} />
          </div>
          {job.state === 'running' && (
            <button className="btn-danger mt-2" onClick={() => void cancel()}><Ban size={12} /> Cancel export</button>
          )}
          {finishedPath && (
            <div className="text-[10px] text-emerald-300 mt-2 break-all">
              ✓ Saved: {String(finishedPath)}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="mb-3 p-2 rounded bg-red-950/40 border border-red-900 text-[10px] text-red-300 max-h-28 overflow-auto font-mono whitespace-pre-wrap">{error}</div>
      )}

      <div className="flex gap-2">
        <button className="btn-primary flex-1 justify-center" onClick={() => void startExport()} disabled={!doc}>
          <Download size={13} /> Start export
        </button>
        <button className="btn-ghost" onClick={onClose}>Close</button>
      </div>

      {history.length > 0 && (
        <div className="mt-4">
          <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1.5">Export history</div>
          <div className="max-h-32 overflow-y-auto space-y-1">
            {history.map((h) => (
              <div key={h.id} className="flex items-center gap-2 text-[10px] text-slate-400 p-1.5 rounded bg-[#131926]">
                <span className={h.state === 'done' ? 'text-emerald-400' : h.state === 'error' ? 'text-red-400' : 'text-amber-400'}>●</span>
                <span className="font-mono">{h.preset}</span>
                <span className="text-slate-600">{new Date(h.started_at).toLocaleString()}</span>
                {h.state === 'done' && (
                  <a className="ml-auto text-indigo-400 hover:underline" href={api.exportFileUrl(h.id)} download>download</a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center animate-fade" onClick={onClose}>
      <div
        className={`animate-dialog bg-[#11151f] border border-[#232c3d] rounded-xl shadow-2xl w-full ${wide ? 'max-w-2xl' : 'max-w-md'} max-h-[85vh] overflow-y-auto`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#232c3d]">
          <div className="text-sm font-semibold text-slate-200">{title}</div>
          <button className="btn-ghost !px-1.5" onClick={onClose}><X size={14} /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}
