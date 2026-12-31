/**
 * Left sidebar: media library + honest feature panels.
 * Panels for features arriving in later milestones say so explicitly — no fake buttons.
 */
import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, AudioLines, Camera, FileVideo, Image as ImageIcon, Link2, Plus, Sparkles, Type, Upload, Wand2, Palette, Shapes, LayoutTemplate, Layers,
} from 'lucide-react';
import { useEditor } from '../store';
import { api, type AssetDTO } from '../api';
import type { MediaAsset } from '../../../src/core/timeline';

type TabId = 'media' | 'video' | 'audio' | 'images' | 'text' | 'transitions' | 'effects' | 'stickers' | 'templates' | 'ai' | 'brand';

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'media', label: 'Media', icon: <Layers size={14} /> },
  { id: 'video', label: 'Video', icon: <FileVideo size={14} /> },
  { id: 'audio', label: 'Audio', icon: <AudioLines size={14} /> },
  { id: 'images', label: 'Images', icon: <ImageIcon size={14} /> },
  { id: 'text', label: 'Text', icon: <Type size={14} /> },
  { id: 'transitions', label: 'Transitions', icon: <Wand2 size={14} /> },
  { id: 'effects', label: 'Effects', icon: <Sparkles size={14} /> },
  { id: 'stickers', label: 'Stickers', icon: <Shapes size={14} /> },
  { id: 'templates', label: 'Templates', icon: <LayoutTemplate size={14} /> },
  { id: 'ai', label: 'AI tools', icon: <Sparkles size={14} /> },
  { id: 'brand', label: 'Brand kit', icon: <Palette size={14} /> },
];

export default function MediaLibrary({ onOpenAi }: { onOpenAi: () => void }) {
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
            onClick={() => {
              setTab(t.id);
              if (t.id === 'ai') onOpenAi();
            }}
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
          <div className="space-y-1.5">
            <div className="text-[10px] text-slate-500 mb-1">Adds a text clip at the playhead</div>
            <button className="btn-ghost w-full justify-start" onClick={() => editor.addTextClip('Your title here', editor.currentTime)}>
              <Type size={13} /> Title
            </button>
            <button className="btn-ghost w-full justify-start" onClick={() => editor.addTextClip('Lower third text', editor.currentTime)}>
              <Type size={13} /> Lower third
            </button>
            <button className="btn-ghost w-full justify-start" onClick={() => editor.addTextClip('Caption', editor.currentTime)}>
              <Type size={13} /> Caption
            </button>
          </div>
        )}

        {tab === 'transitions' && (
          <div className="text-[11px] text-slate-400 space-y-2 p-1">
            <div className="font-medium text-slate-300 text-xs">Transitions — Milestone 2</div>
            <p>Planned: fade, cross dissolve, wipe, slide, zoom, push, spin, blur.</p>
            <p className="text-slate-500">Already available now: per-clip <span className="text-emerald-300">fade in / fade out</span> (video and audio) — set them in the Inspector.</p>
          </div>
        )}
        {tab === 'effects' && (
          <div className="text-[11px] text-slate-400 space-y-2 p-1">
            <div className="font-medium text-slate-300 text-xs">Effects — Milestone 2</div>
            <p>Planned: gaussian blur, sharpen, glow, vignette, film grain, chromatic aberration, colour filters.</p>
            <p className="text-slate-500">Already available now: opacity, scale, rotation, position, volume, fades, track compositing.</p>
          </div>
        )}
        {tab === 'stickers' && <ComingNote milestone="2" what="Stickers and shapes" />}
        {tab === 'templates' && <ComingNote milestone="5" what="Templates" />}
        {tab === 'brand' && <ComingNote milestone="5" what="Brand kit (logos, watermarks, colours, fonts)" />}
      </div>
    </div>
  );
}

function ComingNote({ milestone, what }: { milestone: string; what: string }) {
  return (
    <div className="text-[11px] text-slate-400 space-y-2 p-1">
      <div className="font-medium text-slate-300 text-xs">{what} — Milestone {milestone}</div>
      <p className="text-slate-500">Not implemented yet. This panel will activate in Milestone {milestone}; the button is intentionally not a placeholder that does nothing.</p>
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
