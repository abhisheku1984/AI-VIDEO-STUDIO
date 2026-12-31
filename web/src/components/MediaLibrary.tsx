/**
 * Left sidebar: media library + honest feature panels.
 * Panels for features arriving in later milestones say so explicitly — no fake buttons.
 */
import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, AudioLines, FileVideo, Image as ImageIcon, Link2, Plus, Type, Upload, Palette, Layers,
} from 'lucide-react';
import { useEditor } from '../store';
import { api, type AssetDTO } from '../api';
import type { ClipPropsPatch, MediaAsset, ProjectDocument } from '../../../src/core/timeline';

type TabId = 'media' | 'video' | 'audio' | 'images' | 'text' | 'brand';

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: 'Media', icon: <Layers size={14} /> },
  { id: 'video', label: 'Video', icon: <FileVideo size={14} /> },
  { id: 'audio', label: 'Audio', icon: <AudioLines size={14} /> },
  { id: 'images', label: 'Images', icon: <ImageIcon size={14} /> },
  { id: 'text', label: 'Text', icon: <Type size={14} /> },
  { id: 'brand', label: 'Brand', icon: <Palette size={14} /> },
];

export default function MediaLibrary() {
  const editor = useEditor();
  const [tab, setTab] = useState<TabId>('media');
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(0);

  const doc = editor.doc;
  const assets = doc?.assets ?? [];

  const filtered = useMemo(() => {
    if (tab === 'media') return assets;
    if (tab === 'video') return assets.filter((a) => a.kind === 'video');
    if (tab === 'audio') return assets.filter((a) => a.kind === 'audio');
    if (tab === 'images') return assets.filter((a) => a.kind === 'image');
    return [];
  }, [assets, tab]);

  const doImport = async (files: FileList | null) => {
    if (!files || !doc) return;
    for (const file of Array.from(files)) {
      setImporting((n) => n + 1);
      try {
        const res = await api.importMedia(file);
        doc.assets.push(res.asset);
        editor.setDirty();
        editor.toast('success', `Imported ${file.name} (${res.asset.kind})`);
      } catch (err) {
        editor.toast('error', err instanceof Error ? err.message : 'Import failed');
      } finally {
        setImporting((n) => n - 1);
      }
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="w-60 border-r border-[#1d2433] bg-[#0f131d] flex flex-col min-h-0">
      <div className="grid grid-cols-3 gap-0.5 p-1.5 border-b border-[#1d2433]">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex flex-col items-center gap-0.5 py-1.5 rounded text-[9.5px] leading-tight ${
              tab === t.id ? 'bg-indigo-600/25 text-indigo-300' : 'text-slate-400 hover:bg-slate-700/40'
            }`}
            title={t.label}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-2 min-h-0">
        {(tab === 'media' || tab === 'video' || tab === 'audio' || tab === 'images') && (
          <>
            <button className="btn-primary w-full justify-center mb-2" onClick={() => fileRef.current?.click()} disabled={!doc}>
              <Upload size={13} /> Import media
            </button>
            <input ref={fileRef} type="file" multiple hidden accept="video/*,audio/*,image/*,.mkv,.flac,.opus,.m4a,.m4v,.ts,.mts" onChange={(e) => void doImport(e.target.files)} />
            {importing > 0 && <div className="text-[10px] text-indigo-300 mb-1">Importing {importing} file(s)…</div>}
            {filtered.length === 0 && <div className="text-[11px] text-slate-500 px-1 py-2">No media yet. Import video, audio or images to begin.</div>}
            <div className="space-y-1.5">
              {filtered.map((asset) => (
                <AssetCard key={asset.id} asset={asset} />
              ))}
            </div>
          </>
        )}

        {tab === 'text' && doc && (
          <div className="space-y-2">
            <div className="text-[10px] text-slate-500">Click a style — it becomes a real text clip at the playhead (restyle it in the Inspector).</div>
            {TEXT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                className="card-lift w-full rounded-lg border border-[#232c3d] bg-[#0b0e14] px-3 py-4 text-center hover:border-indigo-500/60"
                onClick={() => {
                  editor.addTextPreset(preset.sample, editor.currentTime, preset.patch, `text:${preset.id}`);
                  editor.toast('success', `${preset.label} added at playhead`);
                }}
              >
                <div
                  className={`truncate ${preset.previewClass}`}
                  style={{ fontSize: Math.min(22, preset.previewSize), color: preset.patch.textStyle?.color, backgroundColor: preset.patch.textStyle?.backgroundColor === '#000000' ? 'rgba(0,0,0,0.65)' : undefined }}
                >
                  {preset.sample}
                </div>
                <div className="text-[10px] text-slate-500 mt-1.5">{preset.label}</div>
              </button>
            ))}
          </div>
        )}

        {tab === 'brand' && doc && <BrandPanel />}

        {tab !== 'media' && tab !== 'text' && tab !== 'brand' && (
          <div className="text-[11px] text-slate-500 p-1">
            Showing only imported {tab} files. Import more from the Media tab.
          </div>
        )}
      </div>
    </div>
  );
}

const TEXT_PRESETS: {
  id: string; label: string; sample: string; previewSize: number; previewClass: string;
  patch: ClipPropsPatch;
}[] = [
  { id: 'headline', label: 'Headline', sample: 'BIG HEADLINE', previewSize: 22, previewClass: 'font-black tracking-tight', patch: { textStyle: { fontSize: 72, color: '#ffffff', bold: true, align: 'center' }, fadeIn: 0.25, fadeOut: 0.25 } },
  { id: 'sub', label: 'Subtitle', sample: 'Subtitle line', previewSize: 18, previewClass: 'font-medium', patch: { textStyle: { fontSize: 48, color: '#e2e8f0', align: 'center' }, fadeIn: 0.25, fadeOut: 0.25 } },
  { id: 'lower', label: 'Lower third', sample: 'Name — Role', previewSize: 16, previewClass: 'font-semibold', patch: { textStyle: { fontSize: 36, color: '#ffffff', backgroundColor: '#000000', align: 'left' }, transform: { y: 0.3 }, fadeIn: 0.2, fadeOut: 0.2 } },
  { id: 'caption', label: 'Caption bar', sample: 'Caption text here', previewSize: 15, previewClass: 'font-medium', patch: { textStyle: { fontSize: 32, color: '#ffffff', backgroundColor: '#000000', align: 'center' }, transform: { y: 0.36 }, fadeIn: 0.15, fadeOut: 0.15 } },
  { id: 'quote', label: 'Quote', sample: '"A famous quote"', previewSize: 18, previewClass: 'font-serif italic', patch: { textStyle: { fontSize: 54, color: '#fbbf24', align: 'center' }, fadeIn: 0.3, fadeOut: 0.3 } },
  { id: 'pop', label: 'Pop', sample: 'POP!', previewSize: 22, previewClass: 'font-black', patch: { textStyle: { fontSize: 96, color: '#34d399', bold: true }, transform: { scale: 1.15 }, fadeIn: 0.1, fadeOut: 0.1 } },
];

/** Brand kit tab: live watermark configuration (preview + every export). */
function BrandPanel() {
  const editor = useEditor();
  const doc = editor.doc;
  if (!doc) return null;
  const images = doc.assets.filter((a) => a.kind === 'image' && !a.missing);
  const wm = doc.watermark;
  const set = (patch: Partial<NonNullable<ProjectDocument['watermark']>>) => {
    editor.setWatermark({ assetId: wm?.assetId ?? '', position: wm?.position ?? 'br', opacity: wm?.opacity ?? 0.8, scale: wm?.scale ?? 0.18, ...patch });
  };
  return (
    <div className="space-y-3 text-[11px]">
      <div className="text-[10px] text-slate-500">Pick a logo image — it shows in the preview and is rendered into every export. The original media is never modified.</div>
      {images.length === 0 ? (
        <div className="text-slate-500 border border-dashed border-[#2a3244] rounded p-3">No images yet. Import a logo (Media tab) first.</div>
      ) : (
        <>
          <label className="block">
            <span className="text-slate-400">Logo</span>
            <select className="mt-1 w-full bg-[#131926] border border-[#2a3244] rounded px-2 py-1.5 text-slate-200" value={wm?.assetId ?? ''} onChange={(e) => set({ assetId: e.target.value })}>
              <option value="">— none —</option>
              {images.map((a) => <option key={a.id} value={a.id}>{a.fileName}</option>)}
            </select>
          </label>
          <div>
            <span className="text-slate-400">Corner</span>
            <div className="grid grid-cols-4 gap-1 mt-1">
              {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
                <button key={c} className={`py-1 rounded border ${wm?.position === c ? 'border-indigo-500 bg-indigo-600/25 text-indigo-200' : 'border-[#2a3244] text-slate-400 hover:bg-slate-700/40'}`} onClick={() => set({ position: c })}>
                  {c.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="text-slate-400">Opacity {Math.round((wm?.opacity ?? 0.8) * 100)}%</span>
            <input type="range" min={0.1} max={1} step={0.05} value={wm?.opacity ?? 0.8} className="w-full accent-indigo-500" onChange={(e) => set({ opacity: Number(e.target.value) })} />
          </label>
          <label className="block">
            <span className="text-slate-400">Size {Math.round((wm?.scale ?? 0.18) * 100)}% of frame width</span>
            <input type="range" min={0.05} max={0.4} step={0.01} value={wm?.scale ?? 0.18} className="w-full accent-indigo-500" onChange={(e) => set({ scale: Number(e.target.value) })} />
          </label>
          {wm?.assetId && (
            <div className="rounded bg-[#0b0e14] border border-[#232c3d] h-16 relative overflow-hidden">
              <img src={`/api/media/${wm.assetId}/thumb`} alt="" className="h-full w-full object-contain opacity-80" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function AssetCard({ asset }: { asset: MediaAsset }) {
  const editor = useEditor();
  const [relinking, setRelinking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const kindIcon = asset.kind === 'video' ? <FileVideo size={12} /> : asset.kind === 'audio' ? <AudioLines size={12} /> : <ImageIcon size={12} />;

  return (
    <div
      className={`rounded border border-[#232c3d] bg-[#131926] overflow-hidden ${asset.missing ? '' : 'cursor-grab active:cursor-grabbing'}`}
      draggable={!asset.missing}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-studio-asset', JSON.stringify(asset));
        e.dataTransfer.effectAllowed = 'copy';
      }}
      title={asset.missing ? 'File missing — relink it' : 'Drag onto a timeline track, or press Add'}
    >
      <div className="relative h-16 bg-[#0b0e14] flex items-center justify-center">
        {asset.kind !== 'audio' ? (
          <img src={`/api/media/${asset.id}/thumb`} alt="" className="h-full w-full object-contain" draggable={false}
            onError={(e) => ((e.target as HTMLImageElement).style.opacity = '0')} />
        ) : (
          <AudioLines size={22} className="text-emerald-500/70" />
        )}
        {asset.missing && (
          <div className="absolute inset-0 bg-red-950/70 flex items-center justify-center text-red-300 text-[10px] gap-1">
            <AlertTriangle size={12} /> Missing file
          </div>
        )}
        <div className="absolute bottom-0.5 right-1 text-[9px] bg-black/60 rounded px-1 text-slate-300">
          {asset.duration ? `${asset.duration.toFixed(1)}s` : 'image'}
        </div>
      </div>
      <div className="p-1.5">
        <div className="text-[11px] font-medium truncate flex items-center gap-1" title={asset.fileName}>
          {kindIcon} {asset.fileName}
        </div>
        <div className="text-[9px] text-slate-500 truncate">
          {asset.width ? `${asset.width}×${asset.height} ` : ''}
          {asset.videoCodec ?? asset.audioCodec ?? ''} {asset.missing ? '' : `· ${(asset.sizeBytes / 1e6).toFixed(1)} MB`}
        </div>
        <div className="flex gap-1 mt-1">
          {asset.missing ? (
            <>
              <button className="btn-ghost !px-1.5 flex-1 !text-amber-400" onClick={() => fileRef.current?.click()} disabled={relinking}>
                <Link2 size={12} /> Relink
              </button>
              <input
                type="file" hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setRelinking(true);
                  try {
                    await api.relinkMedia(asset.id, f);
                    editor.toast('success', 'Media relinked');
                    const d = editor.doc;
                    if (d) {
                      const a = d.assets.find((x) => x.id === asset.id);
                      if (a) a.missing = false;
                      editor.setDirty();
                    }
                  } catch (err) {
                    editor.toast('error', err instanceof Error ? err.message : 'Relink failed');
                  } finally {
                    setRelinking(false);
                    if (fileRef.current) fileRef.current.value = '';
                  }
                }}
              />
            </>
          ) : (
            <>
              <button className="btn-primary flex-1 justify-center !py-1" onClick={() => editor.addAssetToTimeline(asset)} title="Add to timeline (first free slot on a matching track)">
                <Plus size={12} /> Add
              </button>
              {asset.kind !== 'image' && (
                <button
                  className="btn-ghost !px-1.5"
                  title="Generate 540p editing proxy (smoother preview; exports always use the original)"
                  onClick={async () => {
                    try {
                      await api.generateProxy(asset.id);
                      editor.toast('success', 'Proxy ready — preview will stream it automatically');
                    } catch (err) {
                      editor.toast('error', err instanceof Error ? err.message : 'Proxy failed');
                    }
                  }}
                >
                  ⚡
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
