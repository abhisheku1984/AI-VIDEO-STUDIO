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
import { Modal } from './components/ExportDialog';
import { useEditor } from './store';
import { api } from './api';
import { docEnd } from '../../src/core/timeline';
import type { ProjectDocument } from '../../src/core/timeline';

type Dialog = 'export' | 'projects-open' | 'projects-new' | 'settings' | 'about' | 'ai' | 'subtitles' | 'tools' | 'help' | null;
type ToolsTab = 'voice' | 'templates' | 'brand' | 'shorts' | 'publish' | 'thumb' | 'versions';

export default function App() {
  const editor = useEditor();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toolsTab, setToolsTab] = useState<ToolsTab>('voice');
  const [timelineH, setTimelineH] = useState(() => {
    const stored = Number(localStorage.getItem('studio.timelineH'));
    return Number.isFinite(stored) && stored >= 160 ? stored : 320;
  });
  const resizing = useRef(false);
  const dialogRef = useRef<Dialog>(null);
  dialogRef.current = dialog;

  // resizable timeline divider
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!resizing.current) return;
      const h = Math.min(Math.max(160, window.innerHeight - e.clientY), window.innerHeight - 220);
      setTimelineH(h);
    };
    const up = () => {
      if (resizing.current) {
        resizing.current = false;
        setTimelineH((h) => {
          localStorage.setItem('studio.timelineH', String(h));
          return h;
        });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  // first-run: boot straight into a working editor — open the most recent project,
  // or create one if none exists. Only an unreachable API falls back to the dialog.
  useEffect(() => {
    void (async () => {
      try {
        const rows = await api.listProjects();
        if (rows.length > 0) {
          const latest = [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
          const doc = (await api.getProject(latest.id)) as ProjectDocument;
          editor.loadDoc(doc);
          editor.toast('info', `Opened "${doc.name}" — press ? for all shortcuts`);
        } else {
          const created = (await api.createProject({ name: 'Untitled project' })) as { id: string };
          const doc = (await api.getProject(created.id)) as ProjectDocument;
          editor.loadDoc(doc);
          editor.toast('info', 'New project ready — import media, then drag it to the timeline');
        }
      } catch {
        setDialog('projects-open');
      }
    })();
    // run once on mount
  }, []);

  const openDoc = useCallback((doc: ProjectDocument) => {
    editor.loadDoc(doc);
    editor.toast('success', `Opened "${doc.name}"`);
  }, [editor]);

  // debounced autosave: 1.5s after every change (plus a 30s safety net),
  // and a synchronous best-effort save via sendBeacon when the tab closes
  useEffect(() => {
    if (!editor.doc || !editor.dirty) return;
    const id = setTimeout(async () => {
      if (editor.autosaveEnabled && editor.doc && editor.dirty) {
        try {
          await api.saveProjectDoc(editor.doc.id, editor.doc);
          editor.markSaved();
        } catch {
          // network hiccup; the next change re-arms the timer
        }
      }
    }, 1500);
    return () => clearTimeout(id);
  }, [editor.doc, editor.dirty, editor]);

  useEffect(() => {
    const flush = () => {
      if (!editor.doc || !editor.dirty || !editor.autosaveEnabled) return;
      const payload = JSON.stringify(editor.doc);
      if (navigator.sendBeacon) {
        navigator.sendBeacon(`/api/projects/${editor.doc.id}/doc`, new Blob([payload], { type: 'application/json' }));
        editor.markSaved();
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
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
      } else if (e.key.toLowerCase() === 'j') {
        editor.seek(editor.currentTime - (e.shiftKey ? 5 : 1));
      } else if (e.key.toLowerCase() === 'k') {
        editor.setPlaying(false);
      } else if (e.key.toLowerCase() === 'l') {
        if (e.shiftKey) editor.seek(editor.currentTime + 5);
        else editor.setPlaying(true);
      } else if (e.key === '?') {
        setDialog('help');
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
          <div
            className="h-1.5 cursor-row-resize bg-[#161c29] hover:bg-indigo-600/60 transition-colors shrink-0"
            title="Drag to resize the timeline"
            onPointerDown={(e) => {
              if (e.button === 0) resizing.current = true;
            }}
          />
          <div style={{ height: timelineH }} className="border-t border-[#1d2433] min-h-0">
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
      {dialog === 'help' && (
        <Modal title="Keyboard shortcuts" onClose={() => setDialog(null)} wide>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] text-slate-300">
            {[
              ['Space', 'Play / pause'],
              ['← / →', 'Previous / next frame'],
              ['Shift+← / →', 'Jump 1 second'],
              ['J / K / L', 'Rewind / pause / play (Shift: 5s)'],
              ['Home / End', 'Go to start / end'],
              ['S', 'Split selected clip at playhead'],
              ['Ctrl+D', 'Duplicate selected clip'],
              ['Del / Backspace', 'Delete selected clip(s)'],
              ['Ctrl+click clip', 'Add to / remove from selection'],
              ['Right-click clip', 'Context menu (speed, fades, keyframe…)'],
              ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
              ['Ctrl+S', 'Save project'],
              ['Ctrl+wheel on timeline', 'Zoom timeline'],
              ['Drag media → track', 'Insert at that spot'],
              ['?', 'This help'],
            ].map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <span className="font-mono text-indigo-300 w-40 shrink-0">{k}</span>
                <span className="text-slate-400">{v}</span>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
