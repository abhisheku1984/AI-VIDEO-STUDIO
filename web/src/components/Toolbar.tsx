/**
 * Top toolbar: project, history, import, export, AI assistant, settings, about.
 * Every button performs a real action.
 */
import React, { useRef } from 'react';
import { Download, FilePlus2, FolderOpen, House, Info, Redo2, Save, Settings, Sparkles, Undo2, Upload, Wrench } from 'lucide-react';
import { useEditor } from '../store';
import { api } from '../api';

export default function Toolbar({
  onNewProject, onOpenProjects, onExport, onOpenAi, onOpenSettings, onOpenAbout, onOpenSubtitles, onOpenTools, onHome,
}: {
  onHome: () => void;
  onNewProject: () => void;
  onOpenProjects: () => void;
  onExport: () => void;
  onOpenAi: () => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onOpenSubtitles: () => void;
  onOpenTools: (tab?: 'voice' | 'templates' | 'brand' | 'shorts' | 'publish' | 'thumb' | 'versions') => void;
}) {
  const editor = useEditor();
  const fileRef = useRef<HTMLInputElement>(null);
  const doc = editor.doc;

  const importFiles = async (files: FileList | null) => {
    if (!files || !doc) return;
    for (const file of Array.from(files)) {
      try {
        const res = await api.importMedia(file);
        doc.assets.push(res.asset);
        editor.setDirty();
        editor.toast('success', `Imported ${file.name}`);
      } catch (err) {
        editor.toast('error', err instanceof Error ? err.message : 'Import failed');
      }
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const save = async () => {
    if (!doc) return;
    try {
      await api.saveProjectDoc(doc.id, doc);
      editor.markSaved();
      editor.toast('success', 'Project saved');
    } catch (err) {
      editor.toast('error', err instanceof Error ? err.message : 'Save failed');
    }
  };

  return (
    <header className="h-11 flex items-center gap-1 px-2 bg-[#0d1119] border-b border-[#1d2433] text-xs">
      <div className="flex items-center gap-2 pr-3 mr-1 border-r border-[#1d2433]">
        <div className="w-6 h-6 rounded bg-gradient-to-br from-indigo-500 to-fuchsia-600 flex items-center justify-center text-[10px] font-black">LH</div>
        <div className="leading-tight">
          <div className="font-semibold text-slate-100 text-[11px]">THE LEARNING HUB</div>
          <div className="text-[9px] text-indigo-400">AI VIDEO STUDIO</div>
        </div>
      </div>

      <button className="btn-ghost" onClick={onHome} title="Back to start screen (home)">
        <House size={14} />
      </button>
      <button className="btn-ghost" onClick={onNewProject} title="New project">
        <FilePlus2 size={14} /> New
      </button>
      <button className="btn-ghost" onClick={onOpenProjects} title="Open project">
        <FolderOpen size={14} /> Open
      </button>
      {doc && (
        <input
          key={doc.name}
          className="bg-transparent border border-transparent hover:border-[#2a3244] focus:border-indigo-500 rounded px-2 py-1 text-[12px] text-slate-200 w-44 outline-none transition-colors"
          defaultValue={doc.name}
          title="Project name — click to rename"
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== doc.name) {
              editor.commit((d) => { d.name = v; });
              editor.toast('success', `Renamed to "${v}"`);
            }
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        />
      )}
      <button className="btn-ghost" onClick={() => void save()} disabled={!doc} title="Save (Ctrl+S)">
        <Save size={14} /> Save
      </button>
      <div className="w-px h-5 bg-[#2a3244] mx-1" />
      <button className="btn-ghost" onClick={() => editor.undo()} disabled={!editor.canUndo()} title="Undo (Ctrl+Z)">
        <Undo2 size={14} />
      </button>
      <button className="btn-ghost" onClick={() => editor.redo()} disabled={!editor.canRedo()} title="Redo (Ctrl+Shift+Z)">
        <Redo2 size={14} />
      </button>
      <div className="w-px h-5 bg-[#2a3244] mx-1" />
      <button className="btn-ghost" onClick={() => fileRef.current?.click()} disabled={!doc} title="Import media">
        <Upload size={14} /> Import
      </button>
      <input ref={fileRef} type="file" multiple hidden accept="video/*,audio/*,image/*,.mkv,.flac,.opus,.m4a,.m4v,.ts,.mts" onChange={(e) => void importFiles(e.target.files)} />
      <button className="btn-ghost" onClick={onOpenSubtitles} disabled={!doc} title="Subtitles: import SRT/VTT or export">
        Captions
      </button>
      <button className="btn-ghost" onClick={() => onOpenTools('voice')} disabled={!doc} title="Studio tools: voice-over, templates, brand, shorts, publish pack, thumbnails, history">
        <Wrench size={14} /> Tools
      </button>
      <div className="flex-1" />
      {doc && (
        <span className={`text-[10px] mr-1 ${editor.dirty ? 'text-amber-400' : 'text-slate-500'}`} title={editor.lastSavedAt ?? 'Unsaved changes'}>
          {editor.dirty ? '● unsaved changes' : 'saved'}
        </span>
      )}
      <button className="btn-ghost !text-fuchsia-300" onClick={onOpenAi} disabled={!doc} title="AI assistant">
        <Sparkles size={14} /> AI Assistant
      </button>
      <button className="btn-primary" onClick={onExport} disabled={!doc} title="Export video">
        <Download size={14} /> Export
      </button>
      <button className="btn-ghost" onClick={onOpenSettings} title="Project settings">
        <Settings size={14} />
      </button>
      <button className="btn-ghost" onClick={onOpenAbout} title="About & licences">
        <Info size={14} />
      </button>
    </header>
  );
}
