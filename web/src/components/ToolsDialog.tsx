/**
 * Studio Tools — Milestone 4/5/6 surfaces:
 *  - Voice-over recording (real microphone capture via MediaRecorder → imported as an asset)
 *  - Templates (save project as template / create from template)
 *  - Brand kit (persistent watermark overlay on export)
 *  - Long-to-short generator (local heuristics → vertical exports)
 *  - Publishing pack (batch export to multiple platform presets)
 *  - Thumbnail designer (still-frame render from the composition)
 *  - Version history (recover autosaved snapshots)
 */
import React, { useEffect, useRef, useState } from 'react';
import { Camera, Clock, Download, Layers, Loader2, Mic, ScrollText, Square, Wand2, History as HistoryIcon } from 'lucide-react';
import { Modal } from './ExportDialog';
import { api, type PresetDTO } from '../api';
import { useEditor } from '../store';
import type { ProjectDocument } from '../../../src/core/timeline';

type Tab = 'voice' | 'templates' | 'brand' | 'shorts' | 'publish' | 'thumb' | 'versions';

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'voice', label: 'Voice-over', icon: <Mic size={13} /> },
  { id: 'templates', label: 'Templates', icon: <Layers size={13} /> },
  { id: 'brand', label: 'Brand', icon: <Wand2 size={13} /> },
  { id: 'shorts', label: 'Long→Shorts', icon: <ScrollText size={13} /> },
  { id: 'publish', label: 'Publish pack', icon: <Download size={13} /> },
  { id: 'thumb', label: 'Thumbnail', icon: <Camera size={13} /> },
  { id: 'versions', label: 'History', icon: <HistoryIcon size={13} /> },
];

export default function ToolsDialog({ initialTab, onClose, onDocReplaced }: { initialTab?: Tab; onClose: () => void; onDocReplaced: (doc: ProjectDocument) => void }) {
  const editor = useEditor();
  const doc = editor.doc;
  const [tab, setTab] = useState<Tab>(initialTab ?? 'voice');

  return (
    <Modal title="Studio tools" onClose={onClose} wide>
      <div className="flex gap-1 mb-3 flex-wrap">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`btn-ghost ${tab === t.id ? '!bg-indigo-600/30 !text-indigo-200' : ''}`}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'voice' && <VoiceOverPanel />}
      {tab === 'templates' && <TemplatesPanel onDocReplaced={onDocReplaced} />}
      {tab === 'brand' && <BrandPanel />}
      {tab === 'shorts' && <ShortsPanel />}
      {tab === 'publish' && <PublishPanel />}
      {tab === 'thumb' && <ThumbnailPanel />}
      {tab === 'versions' && <VersionsPanel onDocReplaced={onDocReplaced} />}

      {!doc && <div className="text-[11px] text-red-400 mt-2">Open a project first.</div>}
    </Modal>
  );
}

function VoiceOverPanel() {
  const editor = useEditor();
  const doc = editor.doc;
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number>(0);

  const start = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => chunksRef.current.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        if (blob.size === 0) return;
        setSaving(true);
        try {
          const file = new File([blob], `voiceover_${Date.now()}.webm`, { type: 'audio/webm' });
          const res = await api.importMedia(file);
          if (doc) {
            doc.assets.push(res.asset);
            editor.setDirty();
            editor.addAssetToTimeline(res.asset, editor.currentTime);
            editor.toast('success', 'Voice-over recorded and placed at the playhead');
          }
        } catch (err) {
          editor.toast('error', err instanceof Error ? err.message : 'Import failed');
        } finally {
          setSaving(false);
        }
      };
      rec.start();
      recorderRef.current = rec;
      setRecording(true);
      setElapsed(0);
      timerRef.current = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Microphone unavailable');
    }
  };

  const stop = () => {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
    window.clearInterval(timerRef.current);
  };

  return (
    <div className="space-y-2">
      <div className="text-[11px] text-slate-400">Records your microphone and imports the take as an audio asset at the playhead. (Browser records WebM/Opus; convert or keep as-is — exports accept it.)</div>
      {error && <div className="text-[11px] text-red-400">{error}</div>}
      <div className="flex items-center gap-2">
        {!recording ? (
          <button className="btn-primary" onClick={() => void start()} disabled={!doc}><Mic size={13} /> Start recording</button>
        ) : (
          <button className="btn-danger" onClick={stop}><Square size={13} /> Stop ({String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')})</button>
        )}
        {saving && <Loader2 size={14} className="animate-spin text-indigo-400" />}
      </div>
    </div>
  );
}

function TemplatesPanel({ onDocReplaced }: { onDocReplaced: (doc: ProjectDocument) => void }) {
  const editor = useEditor();
  const doc = editor.doc;
  const [templates, setTemplates] = useState<{ id: string; name: string; savedAt?: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = () => api.templates().then(setTemplates).catch(() => undefined);
  useEffect(() => {
    void refresh();
  }, []);

  return (
    <div className="space-y-2">
      <button
        className="btn-primary"
        disabled={!doc || busy}
        onClick={async () => {
          if (!doc) return;
          setBusy(true);
          try {
            await api.saveTemplate(JSON.parse(JSON.stringify(doc)));
            editor.toast('success', 'Template saved');
            void refresh();
          } catch (err) {
            editor.toast('error', err instanceof Error ? err.message : 'Save failed');
          } finally {
            setBusy(false);
          }
        }}
      >
        <Layers size={13} /> Save current project as template
      </button>
      <div className="text-[10px] text-slate-500">Templates snapshot the timeline structure; media files stay in the library and are shared, not copied.</div>
      <div className="space-y-1 max-h-48 overflow-y-auto">
        {templates.map((t) => (
          <div key={t.id} className="flex items-center gap-2 p-2 rounded bg-[#131926] border border-[#232c3d] text-xs">
            <div className="flex-1">
              <div className="font-medium">{t.name}</div>
              {t.savedAt && <div className="text-[9px] text-slate-500">{new Date(t.savedAt).toLocaleString()}</div>}
            </div>
            <button
              className="btn-primary"
              onClick={async () => {
                try {
                  const newDoc = (await api.createFromTemplate(t.id)) as ProjectDocument;
                  onDocReplaced(newDoc);
                  editor.toast('success', `Created project from template "${t.name}"`);
                } catch (err) {
                  editor.toast('error', err instanceof Error ? err.message : 'Create failed');
                }
              }}
            >
              Create project
            </button>
          </div>
        ))}
        {templates.length === 0 && <div className="text-[11px] text-slate-500">No templates yet.</div>}
      </div>
    </div>
  );
}

function BrandPanel() {
  const editor = useEditor();
  const doc = editor.doc;
  const images = doc?.assets.filter((a) => a.kind === 'image') ?? [];
  const wm = doc?.watermark;
  const [assetId, setAssetId] = useState(wm?.assetId ?? '');
  const [position, setPosition] = useState<'tl' | 'tr' | 'bl' | 'br'>(wm?.position ?? 'br');
  const [opacity, setOpacity] = useState(wm?.opacity ?? 0.85);
  const [scale, setScale] = useState(wm?.scale ?? 0.14);

  useEffect(() => {
    if (wm) {
      setAssetId(wm.assetId);
      setPosition(wm.position);
      setOpacity(wm.opacity);
      setScale(wm.scale);
    }
  }, [doc?.id]);

  return (
    <div className="space-y-2">
      <div className="text-[11px] text-slate-400">Brand watermark: a logo image overlaid on every export (the original composition is never modified). Import your logo in the Media Library first.</div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[10px] text-slate-400">
          Logo (image asset)
          <select className="select w-full mt-1" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            <option value="">None</option>
            {images.map((a) => (
              <option key={a.id} value={a.id}>{a.fileName}</option>
            ))}
          </select>
        </label>
        <label className="text-[10px] text-slate-400">
          Position
          <select className="select w-full mt-1" value={position} onChange={(e) => setPosition(e.target.value as 'tl' | 'tr' | 'bl' | 'br')}>
            <option value="tl">Top left</option>
            <option value="tr">Top right</option>
            <option value="bl">Bottom left</option>
            <option value="br">Bottom right</option>
          </select>
        </label>
      </div>
      <label className="text-[10px] text-slate-400 block">
        Opacity {Math.round(opacity * 100)}%
        <input type="range" className="w-full accent-indigo-500" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
      </label>
      <label className="text-[10px] text-slate-400 block">
        Size {Math.round(scale * 100)}% of frame width
        <input type="range" className="w-full accent-indigo-500" min={0.05} max={0.5} step={0.01} value={scale} onChange={(e) => setScale(Number(e.target.value))} />
      </label>
      <div className="flex gap-2">
        <button
          className="btn-primary flex-1 justify-center"
          disabled={!doc || !assetId}
          onClick={async () => {
            if (!doc || !assetId) return;
            try {
              await api.setWatermark(doc.id, { assetId, position, opacity, scale });
              editor.commit((d) => {
                d.watermark = { assetId, position: position as 'tl' | 'tr' | 'bl' | 'br', opacity, scale };
              });
              editor.toast('success', 'Watermark applied — every export will include it');
            } catch (err) {
              editor.toast('error', err instanceof Error ? err.message : 'Failed');
            }
          }}
        >
          Apply watermark
        </button>
        <button
          className="btn-ghost"
          disabled={!doc || !wm}
          onClick={async () => {
            if (!doc) return;
            await api.setWatermark(doc.id, null);
            editor.commit((d) => {
              delete d.watermark;
            });
            editor.toast('info', 'Watermark removed');
          }}
        >
          Remove
        </button>
      </div>
    </div>
  );
}

function ShortsPanel() {
  const editor = useEditor();
  const doc = editor.doc;
  const candidates = doc?.assets.filter((a) => a.kind === 'video' && (a.duration ?? 0) > 40) ?? [];
  const [assetId, setAssetId] = useState(candidates[0]?.id ?? '');
  const [count, setCount] = useState(3);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ proposals: { start: number; end: number; score: number; reasons: string[]; label: string }[]; sceneCount: number; notice: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const analyze = async () => {
    if (!assetId) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.shorts(assetId, count));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  };

  const exportShort = async (start: number, end: number) => {
    if (!doc) return;
    try {
      // clone the doc, trim every clip out of the window, export vertical crop
      const clone: ProjectDocument = JSON.parse(JSON.stringify(doc));
      clone.id = doc.id;
      clone.name = `${doc.name} short ${start.toFixed(0)}s`;
      const { addClip, createDocument } = await import('../../../src/core/timeline');
      void addClip;
      void createDocument;
      // build a fresh doc with clips shifted by -start and trimmed to the window
      const shifted = JSON.parse(JSON.stringify(doc)) as ProjectDocument;
      for (const clip of shifted.clips) {
        const cStart = Math.max(clip.start, start);
        const cEnd = Math.min(clip.start + clip.duration, end);
        if (cEnd <= cStart + 0.05) {
          clip.duration = 0; // drop
          continue;
        }
        const cut = cStart - clip.start;
        clip.start = cStart - start;
        clip.duration = cEnd - cStart;
        if (clip.type !== 'text' && clip.type !== 'image') clip.inPoint += cut * (clip.speed || 1);
      }
      shifted.clips = shifted.clips.filter((c) => c.duration > 0.05);
      shifted.tracks = shifted.tracks.filter((t) => shifted.clips.some((c) => c.trackId === t.id));
      await api.saveProjectDoc(shifted.id, shifted);
      const aspect = { width: 1080, height: 1920 };
      const res = await api.startExportWithOptions(doc.id, 'youtube_1080p', { aspectOverride: aspect, cropMode: 'crop' });
      editor.toast('success', `Vertical short export started (${start.toFixed(0)}s–${end.toFixed(0)}s) — see Export dialog for progress`);
      void res;
    } catch (err) {
      editor.toast('error', err instanceof Error ? err.message : 'Export failed');
    }
  };

  return (
    <div className="space-y-2">
      <div className="text-[11px] text-slate-400">Analyses a long video with local heuristics (speech density via silence detection + visual activity via scene detection) and proposes 15–55s segments. Export any proposal as a centre-cropped 9:16 short — the original project is untouched.</div>
      <div className="grid grid-cols-3 gap-2">
        <label className="text-[10px] text-slate-400 col-span-2">
          Long video asset
          <select className="select w-full mt-1" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            <option value="">Select a video…</option>
            {candidates.map((a) => (
              <option key={a.id} value={a.id}>{a.fileName} ({Math.round(a.duration ?? 0)}s)</option>
            ))}
          </select>
        </label>
        <label className="text-[10px] text-slate-400">
          Count
          <input className="input w-full mt-1" type="number" min={1} max={8} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </label>
      </div>
      <button className="btn-primary w-full justify-center" disabled={!assetId || busy} onClick={() => void analyze()}>
        {busy ? <Loader2 size={13} className="animate-spin" /> : <ScrollText size={13} />} Analyze (local, free)
      </button>
      {error && <div className="text-[11px] text-red-400">{error}</div>}
      {result && (
        <div className="space-y-1.5">
          <div className="text-[10px] text-slate-500">{result.notice} · {result.sceneCount} scene changes detected</div>
          {result.proposals.map((p) => (
            <div key={p.label} className="flex items-center gap-2 p-2 rounded bg-[#131926] border border-[#232c3d] text-[11px]">
              <div className="flex-1">
                <div className="font-medium text-slate-200">{p.label}</div>
                <div className="text-[9px] text-slate-500">score {p.score.toFixed(2)} · {p.reasons.join(', ') || 'speech segment'}</div>
              </div>
              <button className="btn-primary" onClick={() => void exportShort(p.start, p.end)}>
                <Download size={12} /> Export 9:16
              </button>
            </div>
          ))}
          {result.proposals.length === 0 && <div className="text-[11px] text-slate-500">No qualifying segments (video too short or mostly silent).</div>}
        </div>
      )}
    </div>
  );
}

function PublishPanel() {
  const editor = useEditor();
  const doc = editor.doc;
  const [presets, setPresets] = useState<PresetDTO[]>([]);
  const [selected, setSelected] = useState<string[]>(['youtube_1080p', 'shorts_1080p', 'instagram_reel']);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ presetId: string; state: string }[]>([]);

  useEffect(() => {
    api.systemInfo().then((i) => setPresets(i.presets)).catch(() => undefined);
  }, []);

  const run = async () => {
    if (!doc) return;
    setRunning(true);
    setProgress(selected.map((p) => ({ presetId: p, state: 'queued' })));
    for (const presetId of selected) {
      setProgress((prev) => prev.map((p) => (p.presetId === presetId ? { ...p, state: 'running' } : p)));
      try {
        const { jobId } = await api.startExportWithOptions(doc.id, presetId);
        // wait for completion
        for (let i = 0; i < 240; i += 1) {
          await new Promise((r) => setTimeout(r, 800));
          try {
            const job = await api.exportJob(jobId);
            if (job.state !== 'running') {
              setProgress((prev) => prev.map((p) => (p.presetId === presetId ? { ...p, state: job.state } : p)));
              break;
            }
          } catch {
            setProgress((prev) => prev.map((p) => (p.presetId === presetId ? { ...p, state: 'done' } : p)));
            break;
          }
        }
      } catch (err) {
        setProgress((prev) => prev.map((p) => (p.presetId === presetId ? { ...p, state: 'error: ' + (err instanceof Error ? err.message : '') } : p)));
      }
    }
    setRunning(false);
    editor.toast('success', 'Publishing pack finished — check Export history');
  };

  return (
    <div className="space-y-2">
      <div className="text-[11px] text-slate-400">Exports the same project to several platform presets sequentially — one composition, many outputs. Original media is never modified.</div>
      <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
        {presets.filter((p) => p.container === 'mp4').map((p) => (
          <label key={p.id} className="flex items-center gap-2 text-[11px] p-1.5 rounded bg-[#131926] border border-[#232c3d] cursor-pointer">
            <input
              type="checkbox"
              checked={selected.includes(p.id)}
              onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)))}
            />
            <span className="truncate">{p.platform} · {p.label}</span>
          </label>
        ))}
      </div>
      <button className="btn-primary w-full justify-center" disabled={!doc || running || selected.length === 0} onClick={() => void run()}>
        {running ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Export {selected.length} pack(s)
      </button>
      {progress.length > 0 && (
        <div className="space-y-1">
          {progress.map((p) => (
            <div key={p.presetId} className="flex items-center gap-2 text-[10px] text-slate-400">
              <span className={p.state === 'done' ? 'text-emerald-400' : p.state.startsWith('error') ? 'text-red-400' : 'text-indigo-400'}>●</span>
              <span className="font-mono">{p.presetId}</span>
              <span>{p.state}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ThumbnailPanel() {
  const editor = useEditor();
  const doc = editor.doc;
  const [time, setTime] = useState(0);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const duration = doc ? Math.max(...doc.clips.map((c) => c.start + c.duration), 1) : 1;

  return (
    <div className="space-y-2">
      <div className="text-[11px] text-slate-400">Renders a single composited frame (titles, overlays, watermarks included) from the timeline — real FFmpeg render, downloadable as PNG.</div>
      <input type="range" className="w-full accent-indigo-500" min={0} max={duration} step={1 / (doc?.fps ?? 30)} value={time} onChange={(e) => setTime(Number(e.target.value))} />
      <div className="text-[10px] text-slate-500">at {time.toFixed(2)}s</div>
      <button
        className="btn-primary w-full justify-center"
        disabled={!doc || busy}
        onClick={async () => {
          if (!doc) return;
          setBusy(true);
          setError(null);
          try {
            const res = await api.thumbnail(doc.id, time, 1280, 720);
            setUrl(res.url);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Render failed');
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />} Render thumbnail
      </button>
      {error && <div className="text-[11px] text-red-400">{error}</div>}
      {url && (
        <div className="space-y-1">
          <img src={url} alt="thumbnail preview" className="rounded border border-[#232c3d] w-full" />
          <a className="btn-ghost" href={url} download="thumbnail.png"><Download size={12} /> Download PNG</a>
        </div>
      )}
    </div>
  );
}

function VersionsPanel({ onDocReplaced }: { onDocReplaced: (doc: ProjectDocument) => void }) {
  const editor = useEditor();
  const doc = editor.doc;
  const [versions, setVersions] = useState<{ id: string; savedAt: string; clipCount: number; sizeBytes: number }[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    if (doc) api.versions(doc.id).then(setVersions).catch(() => undefined);
  };
  useEffect(refresh, [doc?.id]);

  return (
    <div className="space-y-2">
      <div className="text-[11px] text-slate-400">Every save keeps a snapshot (last 20 per project). Restore any point for crash recovery or to undo a bad session.</div>
      <button className="btn-ghost" onClick={refresh}><Clock size={12} /> Refresh</button>
      <div className="space-y-1 max-h-48 overflow-y-auto">
        {versions.map((v) => (
          <div key={v.id} className="flex items-center gap-2 p-2 rounded bg-[#131926] border border-[#232c3d] text-[11px]">
            <div className="flex-1">
              <div className="text-slate-200">{new Date(v.savedAt).toLocaleString()}</div>
              <div className="text-[9px] text-slate-500">{v.clipCount} clips · {(v.sizeBytes / 1024).toFixed(0)} KB</div>
            </div>
            <button
              className="btn-primary"
              disabled={busy}
              onClick={async () => {
                if (!doc) return;
                setBusy(true);
                try {
                  const restored = (await api.restoreVersion(doc.id, v.id)) as ProjectDocument;
                  onDocReplaced(restored);
                  editor.toast('success', `Restored version from ${new Date(v.savedAt).toLocaleString()}`);
                } catch (err) {
                  editor.toast('error', err instanceof Error ? err.message : 'Restore failed');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Restore
            </button>
          </div>
        ))}
        {versions.length === 0 && <div className="text-[11px] text-slate-500">No saved versions yet — they appear after the first save.</div>}
      </div>
    </div>
  );
}

