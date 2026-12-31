/**
 * Subtitles dialog: import SRT/VTT into a subtitle track, export SRT/VTT from text clips.
 * Automatic speech recognition arrives in Milestone 3 — labelled honestly here.
 */
import React, { useRef, useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import { Modal } from './ExportDialog';
import { api, type CueDTO } from '../api';
import { useEditor } from '../store';

export default function SubtitlesDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditor();
  const doc = editor.doc;
  const fileRef = useRef<HTMLInputElement>(null);
  const [cues, setCues] = useState<CueDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const res = await api.parseSubtitles(f);
      setCues(res.cues);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    }
  };

  const addToTimeline = () => {
    if (!cues?.length) return;
    const name = `Subtitles ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    editor.addSubtitleTrack(cues, name);
    editor.toast('success', `${cues.length} subtitle cue(s) added as a text track`);
    onClose();
  };

  const exportSubs = async (format: 'srt' | 'vtt') => {
    if (!doc) return;
    const res = await fetch(api.subtitlesExportUrl(format), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc }),
    });
    if (!res.ok) {
      editor.toast('error', 'Subtitle export failed');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.name}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const textClips = doc?.clips.filter((c) => c.type === 'text') ?? [];

  return (
    <Modal title="Captions & subtitles" onClose={onClose} wide>
      <div className="text-[11px] text-slate-400 mb-3">
        Milestone 1 supports SRT/VTT import → subtitle text track, and SRT/VTT export from all text clips.
        <span className="text-amber-400/90"> Automatic speech recognition (English + Hindi) arrives in Milestone 3</span> — the button below does not pretend otherwise.
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="p-3 rounded bg-[#131926] border border-[#232c3d]">
          <div className="text-xs font-semibold text-slate-200 mb-2">Import SRT / VTT</div>
          <button className="btn-primary w-full justify-center" onClick={() => fileRef.current?.click()}>
            <FileUp size={13} /> Choose subtitle file
          </button>
          <input ref={fileRef} type="file" hidden accept=".srt,.vtt,text/vtt,application/x-subrip" onChange={(e) => void importFile(e.target.files?.[0])} />
          {error && <div className="text-[10px] text-red-400 mt-2">{error}</div>}
          {cues && (
            <div className="mt-2">
              <div className="text-[10px] text-slate-400 mb-1">{cues.length} cue(s) parsed:</div>
              <div className="max-h-32 overflow-y-auto space-y-0.5 mb-2">
                {cues.slice(0, 40).map((c, i) => (
                  <div key={i} className="text-[10px] text-slate-400 font-mono bg-[#0b0e14] rounded px-2 py-1">
                    [{c.start.toFixed(2)} → {c.end.toFixed(2)}] {c.text.slice(0, 60)}
                  </div>
                ))}
              </div>
              <button className="btn-primary w-full justify-center" onClick={addToTimeline}>
                Add {cues.length} cue(s) as subtitle track
              </button>
            </div>
          )}
        </div>

        <div className="p-3 rounded bg-[#131926] border border-[#232c3d]">
          <div className="text-xs font-semibold text-slate-200 mb-2">Export from text clips</div>
          <div className="text-[10px] text-slate-500 mb-2">{textClips.length} text clip(s) on the timeline will be exported as cues (sorted by time).</div>
          <div className="flex gap-2">
            <button className="btn-primary flex-1 justify-center" onClick={() => void exportSubs('srt')} disabled={!textClips.length}>
              <Download size={13} /> .SRT
            </button>
            <button className="btn-primary flex-1 justify-center" onClick={() => void exportSubs('vtt')} disabled={!textClips.length}>
              <Download size={13} /> .VTT
            </button>
          </div>
          <div className="text-[10px] text-slate-500 mt-3">
            Burned-in subtitle rendering is available on export for text clips (drawtext); styling comes from each clip's Inspector.
          </div>
        </div>
      </div>
    </Modal>
  );
}
