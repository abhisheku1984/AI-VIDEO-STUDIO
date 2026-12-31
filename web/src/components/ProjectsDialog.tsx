/**
 * Project browser: create, open, duplicate, delete.
 */
import React, { useEffect, useState } from 'react';
import { Copy, FilePlus2, FolderOpen, Trash2 } from 'lucide-react';
import { api, type ProjectRowDTO } from '../api';
import { Modal } from './ExportDialog';
import { useEditor } from '../store';
import type { ProjectDocument } from '../../../src/core/timeline';

const RES_OPTIONS = [
  { label: '1080p (1920×1080)', w: 1920, h: 1080 },
  { label: '4K (3840×2160)', w: 3840, h: 2160 },
  { label: '720p (1280×720)', w: 1280, h: 720 },
  { label: 'Vertical 1080×1920', w: 1080, h: 1920 },
  { label: 'Square 1080×1080', w: 1080, h: 1080 },
];
const FPS_OPTIONS = [24, 25, 30, 50, 60];

export default function ProjectsDialog({ mode, onClose, onOpened }: { mode: 'open' | 'new'; onClose: () => void; onOpened: (doc: ProjectDocument) => void }) {
  const editor = useEditor();
  const [projects, setProjects] = useState<ProjectRowDTO[]>([]);
  const [name, setName] = useState('');
  const [res, setRes] = useState(0);
  const [fps, setFps] = useState(30);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => api.listProjects().then(setProjects).catch((e) => setError(String(e)));
  useEffect(() => {
    void refresh();
  }, []);

  const create = async () => {
    try {
      const opt = RES_OPTIONS[res];
      const doc = (await api.createProject({ name: name || 'Untitled project', width: opt.w, height: opt.h, fps })) as ProjectDocument;
      onOpened(doc);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const open = async (id: string) => {
    try {
      const doc = (await api.getProject(id)) as ProjectDocument;
      onOpened(doc);
      onClose();
    } catch (e) {
      editor.toast('error', e instanceof Error ? e.message : 'Open failed');
    }
  };

  return (
    <Modal title={mode === 'new' ? 'New project' : 'Open project'} onClose={onClose} wide>
      {mode === 'new' && (
        <div className="mb-4 space-y-2">
          <label className="block text-[10px] text-slate-400">
            Name
            <input className="input w-full mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Untitled project" autoFocus />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[10px] text-slate-400">
              Resolution
              <select className="select w-full mt-1" value={res} onChange={(e) => setRes(Number(e.target.value))}>
                {RES_OPTIONS.map((o, i) => (
                  <option key={o.label} value={i}>{o.label}</option>
                ))}
              </select>
            </label>
            <label className="block text-[10px] text-slate-400">
              Frame rate
              <select className="select w-full mt-1" value={fps} onChange={(e) => setFps(Number(e.target.value))}>
                {FPS_OPTIONS.map((f) => (
                  <option key={f} value={f}>{f} fps</option>
                ))}
              </select>
            </label>
          </div>
          <button className="btn-primary w-full justify-center" onClick={() => void create()}>
            <FilePlus2 size={13} /> Create project
          </button>
        </div>
      )}

      <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mb-1.5">Recent projects</div>
      {projects.length === 0 && <div className="text-[11px] text-slate-500 py-2">No projects yet.</div>}
      <div className="space-y-1 max-h-64 overflow-y-auto">
        {projects.map((p) => (
          <div key={p.id} className="flex items-center gap-2 p-2 rounded bg-[#131926] border border-[#232c3d] text-xs">
            <FolderOpen size={14} className="text-indigo-400" />
            <button className="flex-1 text-left hover:text-indigo-300" onClick={() => void open(p.id)}>
              <div className="font-medium">{p.name}</div>
              <div className="text-[9px] text-slate-500">{p.width}×{p.height} @ {p.fps}fps · updated {new Date(p.updated_at).toLocaleString()}</div>
            </button>
            <button className="btn-ghost !px-1.5" title="Duplicate" onClick={async () => { await api.duplicateProject(p.id); void refresh(); }}>
              <Copy size={12} />
            </button>
            <button
              className="btn-ghost !px-1.5 !text-red-400"
              title="Delete project (media files are kept)"
              onClick={async () => {
                if (!confirm(`Delete project "${p.name}"? Media files stay on disk.`)) return;
                await api.deleteProject(p.id);
                void refresh();
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
      {error && <div className="text-[10px] text-red-400 mt-2">{error}</div>}
    </Modal>
  );
}
