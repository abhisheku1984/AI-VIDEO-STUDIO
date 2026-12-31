/**
 * App shell: toolbar / sidebar / preview / inspector / timeline + dialogs,
 * keyboard shortcuts and autosave.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import Toolbar from './components/Toolbar';
import MediaLibrary from './components/MediaLibrary';
import Preview from './components/Preview';
import Inspector from './components/Inspector';
import Timeline from './components/Timeline';
import ExportDialog from './components/ExportDialog';
import ProjectsDialog from './components/ProjectsDialog';
import { SettingsDialog, AboutDialog } from './components/SettingsDialog';
import AIDialog from './components/AIDialog';
import SubtitlesDialog from './components/SubtitlesDialog';
import ToolsDialog from './components/ToolsDialog';
import { useEditor } from './store';
import { api } from './api';
import { docEnd } from '../../src/core/timeline';
import type { ProjectDocument } from '../../src/core/timeline';

type Dialog = 'export' | 'projects-open' | 'projects-new' | 'settings' | 'about' | 'ai' | 'subtitles' | 'tools' | null;
type ToolsTab = 'voice' | 'templates' | 'brand' | 'shorts' | 'publish' | 'thumb' | 'versions';

export default function App() {
  const editor = useEditor();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toolsTab, setToolsTab] = useState<ToolsTab>('voice');
  const dialogRef = useRef<Dialog>(null);
  dialogRef.current = dialog;

  // first-run: create/open a project automatically? Show open dialog.
  useEffect(() => {
    if (!editor.doc) setDialog('projects-open');
  }, []);

  const openDoc = useCallback((doc: ProjectDocument) => {
    editor.loadDoc(doc);
    editor.toast('success', `Opened "${doc.name}"`);
  }, [editor]);

  // autosave every 30s when dirty
  useEffect(() => {
    const id = setInterval(async () => {
      if (editor.autosaveEnabled && editor.doc && editor.dirty) {
        try {
          await api.saveProjectDoc(editor.doc.id, editor.doc);
          editor.markSaved();
        } catch {
          // network hiccup; retry next cycle
        }
      }
    }, 30_000);
    return () => clearInterval(id);
  }, [editor]);

  // global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;
      if (dialogRef.current) return;
      const doc = editor.doc;
      if (!doc) return;
      const mod = e.ctrlKey || e.metaKey;

      if (e.code === 'Space') {
        e.preventDefault();
        const end = docEnd(doc);
        if (!editor.playing && editor.currentTime >= end - 1e-3) editor.seek(0);
        editor.setPlaying(!editor.playing);
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) editor.redo();
        else editor.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        editor.redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void api.saveProjectDoc(doc.id, doc).then(() => {
          editor.markSaved();
          editor.toast('success', 'Project saved');
        });
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        editor.duplicateSelected();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        editor.deleteSelected();
      } else if (e.key.toLowerCase() === 's' && !mod) {
        const sel = editor.selection?.clipIds?.[0];
        if (sel) editor.splitAt(sel, editor.currentTime);
        else editor.splitAllAtPlayhead();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        editor.seek(editor.currentTime - (e.shiftKey ? 1 : 1 / doc.fps));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        editor.seek(editor.currentTime + (e.shiftKey ? 1 : 1 / doc.fps));
      } else if (e.key === 'Home') {
        editor.seek(0);
      } else if (e.key === 'End') {
        editor.seek(docEnd(doc));
      } else if (e.key === 'Escape') {
        editor.select([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor]);

  const missingAssets = editor.doc?.assets.filter((a) => a.missing) ?? [];

  return (
    <div className="h-full flex flex-col">
      <Toolbar
        onNewProject={() => setDialog('projects-new')}
        onOpenProjects={() => setDialog('projects-open')}
        onExport={() => setDialog('export')}
        onOpenAi={() => setDialog('ai')}
        onOpenSettings={() => setDialog('settings')}
        onOpenAbout={() => setDialog('about')}
        onOpenSubtitles={() => setDialog('subtitles')}
        onOpenTools={(tab) => {
          if (tab) setToolsTab(tab);
          setDialog('tools');
        }}
      />

      {missingAssets.length > 0 && (
        <div className="bg-red-950/60 border-b border-red-900 text-[11px] text-red-300 px-3 py-1.5 flex items-center gap-2">
          ⚠ {missingAssets.length} media file(s) missing on disk: {missingAssets.map((a) => a.fileName).join(', ')}. Use Relink in the Media Library.
        </div>
      )}

      <div className="flex-1 flex min-h-0">
        <MediaLibrary onOpenAi={() => setDialog('ai')} />
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 flex min-h-0">
            <Preview />
            <Inspector />
          </div>
          <div className="h-[300px] border-t border-[#1d2433] min-h-0">
            <Timeline />
          </div>
        </div>
      </div>

      {/* toasts */}
      <div className="fixed bottom-3 right-3 z-[60] space-y-1.5 w-80">
        {editor.toasts.map((t) => (
          <div
            key={t.id}
            className={`text-xs rounded px-3 py-2 shadow-lg border flex items-start gap-2 ${
              t.kind === 'error'
                ? 'bg-red-950 border-red-800 text-red-200'
                : t.kind === 'warn'
                  ? 'bg-amber-950 border-amber-800 text-amber-200'
                  : t.kind === 'success'
                    ? 'bg-emerald-950 border-emerald-800 text-emerald-200'
                    : 'bg-slate-900 border-slate-700 text-slate-200'
            }`}
          >
            <span className="flex-1">{t.message}</span>
            <button onClick={() => editor.dismissToast(t.id)} className="opacity-60 hover:opacity-100"><X size={12} /></button>
          </div>
        ))}
      </div>

      {dialog === 'export' && <ExportDialog onClose={() => setDialog(null)} />}
      {dialog === 'projects-open' && <ProjectsDialog mode="open" onClose={() => setDialog(null)} onOpened={openDoc} />}
      {dialog === 'projects-new' && <ProjectsDialog mode="new" onClose={() => setDialog(null)} onOpened={openDoc} />}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
      {dialog === 'about' && <AboutDialog onClose={() => setDialog(null)} />}
      {dialog === 'ai' && <AIDialog onClose={() => setDialog(null)} />}
      {dialog === 'subtitles' && <SubtitlesDialog onClose={() => setDialog(null)} />}
      {dialog === 'tools' && (
        <ToolsDialog
          initialTab={toolsTab}
          onClose={() => setDialog(null)}
          onDocReplaced={(doc) => {
            editor.loadDoc(doc);
          }}
        />
      )}
    </div>
  );
}
