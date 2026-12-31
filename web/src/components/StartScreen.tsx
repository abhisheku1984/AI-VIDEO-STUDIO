/**
 * StartScreen — the app's home. Lets a first-time user create a project for their
 * target platform, load a fully-generated demo project (real locally-rendered media),
 * or continue a recent one. Every action performs a real operation.
 */
import React, { useEffect, useState } from 'react';
import {
  ArrowRight, Clapperboard, Film, Instagram, Linkedin, Loader2, Play,
  Plus, Sparkles, Square, Trash2, Youtube,
} from 'lucide-react';
import { useEditor } from '../store';
import { api, type ProjectRowDTO } from '../api';
import type { ProjectDocument } from '../../../src/core/timeline';

const CREATE_PRESETS: { id: string; label: string; sub: string; icon: React.ReactNode; width: number; height: number; fps: number }[] = [
  { id: 'yt', label: 'YouTube', sub: '1920×1080 · 16:9', icon: <Youtube size={22} />, width: 1920, height: 1080, fps: 30 },
  { id: 'shorts', label: 'Shorts / Reels', sub: '1080×1920 · 9:16', icon: <Instagram size={22} />, width: 1080, height: 1920, fps: 30 },
  { id: 'square', label: 'Square post', sub: '1080×1080 · 1:1', icon: <Square size={22} />, width: 1080, height: 1080, fps: 30 },
  { id: 'linkedin', label: 'LinkedIn', sub: '1280×720 · 16:9', icon: <Linkedin size={22} />, width: 1280, height: 720, fps: 30 },
];

export default function StartScreen({ onOpenDoc, onEnterEditor }: { onOpenDoc: (doc: ProjectDocument) => void; onEnterEditor: () => void }) {
  const editor = useEditor();
  const [recent, setRecent] = useState<ProjectRowDTO[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = () => {
    api.listProjects()
      .then((rows) => setRecent([...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))))
      .catch(() => setRecent([]));
  };
  useEffect(refresh, []);

  const create = async (p: (typeof CREATE_PRESETS)[number]) => {
    setBusy(p.id);
    try {
      const doc = (await api.createProject({ name: `${p.label} video`, width: p.width, height: p.height, fps: p.fps })) as ProjectDocument;
      onOpenDoc(doc);
      editor.toast('info', `${p.label} project ready — import media, then drag it to the timeline`);
    } catch (err) {
      editor.toast('error', err instanceof Error ? err.message : 'Create failed');
    } finally {
      setBusy(null);
    }
  };

  const demo = async () => {
    setBusy('demo');
    try {
      const doc = (await api.createSampleProject()) as ProjectDocument;
      onOpenDoc(doc);
      editor.toast('success', 'Demo project loaded — press play, edit it, then Export');
    } catch (err) {
      editor.toast('error', err instanceof Error ? err.message : 'Sample project failed');
    } finally {
      setBusy(null);
    }
  };

  const open = async (row: ProjectRowDTO) => {
    setBusy(row.id);
    try {
      const doc = (await api.getProject(row.id)) as ProjectDocument;
      onOpenDoc(doc);
    } catch (err) {
      editor.toast('error', err instanceof Error ? err.message : 'Open failed');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (row: ProjectRowDTO) => {
    if (!window.confirm(`Delete project "${row.name}"? Exports stay on disk; this cannot be undone.`)) return;
    try {
      await api.deleteProject(row.id);
      refresh();
      editor.toast('info', `Deleted "${row.name}"`);
    } catch (err) {
      editor.toast('error', err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const latest = recent && recent.length > 0 ? recent[0] : null;
  const fmtDate = (iso: string) => { try { return new Date(iso).toLocaleString(); } catch { return iso; } };

  return (
    <div className="h-full home-gradient overflow-y-auto text-slate-200">
      <div className="max-w-5xl mx-auto px-6 py-8">
        {/* header */}
        <div className="flex items-center gap-3 mb-8">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-fuchsia-600 flex items-center justify-center font-black">LH</div>
          <div>
            <div className="font-bold tracking-tight">THE LEARNING HUB</div>
            <div className="text-xs text-indigo-400">AI VIDEO STUDIO · local-first video editing</div>
          </div>
          <div className="flex-1" />
          {editor.doc && (
            <button className="btn-ghost" onClick={onEnterEditor} title="Back to the editor with the current project">
              <ArrowRight size={14} /> Back to editor
            </button>
          )}
        </div>

        <h1 className="text-3xl font-bold tracking-tight mb-1">What do you want to create today?</h1>
        <p className="text-sm text-slate-400 mb-7">Pick a format, or load a working demo project first. Everything renders locally with real FFmpeg.</p>

        {/* demo / continue */}
        <div className="flex flex-wrap gap-3 mb-9">
          <button
            className="btn-primary !px-5 !py-2.5 !text-sm card-lift"
            onClick={() => void demo()}
            disabled={busy !== null}
            title="Generates two real video clips + titles locally and opens a ready-made edit"
          >
            {busy === 'demo' ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
            {busy === 'demo' ? 'Rendering demo media… (15–40s)' : 'Load demo project'}
          </button>
          {latest && (
            <button className="btn-ghost !px-4 !py-2.5 card-lift" disabled={busy !== null} onClick={() => void open(latest)}>
              <Film size={15} /> Continue “{latest.name}”
            </button>
          )}
        </div>

        {/* create presets */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-10">
          {CREATE_PRESETS.map((p) => (
            <button
              key={p.id}
              className="card-lift rounded-xl border border-[#232c3d] bg-[#121826] p-4 text-left hover:border-indigo-500/60 disabled:opacity-50"
              disabled={busy !== null}
              onClick={() => void create(p)}
            >
              <div className="text-indigo-400 mb-2">{busy === p.id ? <Loader2 size={22} className="animate-spin" /> : p.icon}</div>
              <div className="font-semibold text-sm">{p.label}</div>
              <div className="text-[11px] text-slate-500">{p.sub}</div>
              <div className="text-[10px] text-indigo-400/80 mt-2 flex items-center gap-1"><Plus size={11} /> new project</div>
            </button>
          ))}
        </div>

        {/* recent projects */}
        <div className="flex items-center gap-2 mb-3">
          <Clapperboard size={15} className="text-slate-400" />
          <h2 className="text-sm font-semibold tracking-wide text-slate-300">RECENT PROJECTS</h2>
        </div>
        {recent === null ? (
          <div className="text-xs text-slate-500 py-6 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading…</div>
        ) : recent.length === 0 ? (
          <div className="text-xs text-slate-500 py-6">No projects yet — create one above or load the demo.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {recent.slice(0, 9).map((row) => (
              <div key={row.id} className="card-lift group rounded-xl border border-[#232c3d] bg-[#121826] overflow-hidden">
                <button className="block w-full text-left p-4" onClick={() => void open(row)} disabled={busy !== null} title="Open project">
                  <div className="flex items-start gap-3">
                    <div className="w-14 h-10 rounded bg-gradient-to-br from-indigo-600/40 to-fuchsia-600/30 flex items-center justify-center shrink-0">
                      <Film size={16} className="text-indigo-300" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{row.name}</div>
                      <div className="text-[10px] text-slate-500">{row.width}×{row.height} @ {row.fps}fps</div>
                      <div className="text-[10px] text-slate-600">updated {fmtDate(row.updated_at)}</div>
                    </div>
                  </div>
                </button>
                <div className="px-3 pb-2 flex justify-end">
                  <button className="p-1 text-slate-600 hover:text-red-400 transition-colors" title="Delete project" onClick={() => void remove(row)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* footer notes */}
        <div className="mt-10 pt-5 border-t border-[#1d2433] flex flex-wrap gap-x-6 gap-y-1 text-[10px] text-slate-500">
          <span className="flex items-center gap-1"><Sparkles size={11} className="text-fuchsia-400" /> AI features work with any provider you configure — or not at all</span>
          <span>Media & projects stay on this machine</span>
          <span>Exports render with real FFmpeg</span>
          <span>Press <b>?</b> in the editor for shortcuts</span>
        </div>
      </div>
    </div>
  );
}
