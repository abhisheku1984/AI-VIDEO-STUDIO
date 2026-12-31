/**
 * Provider-independent AI integration layer.
 * Works with ANY OpenAI-compatible endpoint (cloud or local, e.g. whisper.cpp server,
 * faster-whisper-server, openedai-speech). Credentials are stored locally in SQLite
 * (app_settings) and sent only to the base URL the user configured. Nothing is uploaded
 * unless the user has configured a provider AND explicitly runs the feature.
 */
import { writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Store } from './db.js';
import { probeMedia } from './media.js';
import { makeId, type MediaAsset } from '../src/core/timeline.js';

export interface AsrProvider {
  baseUrl: string; // e.g. https://api.openai.com/v1 or http://localhost:9000/v1
  apiKey?: string;
  model: string; // e.g. whisper-1, whisper-large-v3
  language?: string; // optional hint, e.g. 'en', 'hi'
}

export interface TtsProvider {
  baseUrl: string;
  apiKey?: string;
  model: string; // e.g. tts-1
  voice: string; // e.g. alloy, or provider-specific voice id
  speed?: number; // 0.25..4 where supported
}

export interface AiProviders {
  asr?: AsrProvider;
  tts?: TtsProvider;
}

const SETTINGS_KEY = 'ai_providers';

export function getProviders(store: Store): AiProviders {
  const raw = store.getSetting(SETTINGS_KEY);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as AiProviders;
  } catch {
    return {};
  }
}

export function setProviders(store: Store, providers: AiProviders): void {
  // never persist keys in logs; store as-is in local db only
  store.setSetting(SETTINGS_KEY, JSON.stringify(providers));
}

export class ProviderError extends Error {
  constructor(message: string, public userMessage: string) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface TranscriptWord {
  word: string;
  start: number;
  end: number;
}

export interface TranscriptResult {
  text: string;
  language?: string;
  cues: Array<{ start: number; end: number; text: string }>;
  words?: TranscriptWord[];
}

interface VerboseJson {
  text?: string;
  language?: string;
  segments?: Array<{ start: number; end: number; text: string }>;
  words?: Array<{ word: string; start: number; end: number }>;
}

export async function transcribeAudio(
  filePath: string,
  originalName: string,
  provider: AsrProvider,
): Promise<TranscriptResult> {
  const { readFile } = await import('node:fs/promises');
  const buffer = await readFile(filePath);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'application/octet-stream' }), originalName);
  form.append('model', provider.model);
  form.append('response_format', 'verbose_json');
  if (provider.language) form.append('language', provider.language);

  let res: Response;
  try {
    res = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : undefined,
      body: form,
    });
  } catch (err) {
    throw new ProviderError(
      `ASR request failed: ${err instanceof Error ? err.message : String(err)}`,
      `Could not reach the transcription provider at ${provider.baseUrl}. Check the URL and your connection.`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ProviderError(
      `ASR provider returned ${res.status}: ${body.slice(0, 400)}`,
      `Transcription provider error ${res.status}: ${body.slice(0, 200) || res.statusText}`,
    );
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('json')) {
    // plain text fallback (some servers ignore response_format)
    const text = await res.text();
    return { text, cues: [] };
  }
  const json = (await res.json()) as VerboseJson;
  const cues = (json.segments ?? []).map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: (s.text ?? '').trim() }));
  const words = (json.words ?? []).map((w) => ({ word: (w.word ?? '').trim(), start: Number(w.start) || 0, end: Number(w.end) || 0 }));
  return { text: json.text ?? cues.map((c) => c.text).join(' '), language: json.language, cues, words };
}

export async function ttsToFile(
  text: string,
  provider: TtsProvider,
  outDir: string,
): Promise<MediaAsset> {
  let res: Response;
  try {
    res = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: provider.model, input: text, voice: provider.voice, response_format: 'mp3', ...(provider.speed ? { speed: provider.speed } : {}) }),
    });
  } catch (err) {
    throw new ProviderError(
      `TTS request failed: ${err instanceof Error ? err.message : String(err)}`,
      `Could not reach the TTS provider at ${provider.baseUrl}.`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ProviderError(`TTS provider returned ${res.status}: ${body.slice(0, 400)}`, `TTS provider error ${res.status}: ${body.slice(0, 200) || res.statusText}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const assetId = makeId('a');
  const outPath = path.join(outDir, `${assetId}.mp3`);
  await writeFile(outPath, buffer);
  const probe = await probeMedia(outPath, `${assetId}.mp3`);
  const size = await stat(outPath);
  return {
    id: assetId,
    kind: 'audio',
    fileName: `narration_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.mp3`,
    storedPath: path.relative(process.cwd(), outPath),
    mimeType: 'audio/mpeg',
    sizeBytes: size.size,
    duration: probe.duration,
    audioCodec: probe.audioCodec,
    hasAudio: true,
  };
}

// ---------- filler words (word-level removal when word timestamps exist) ----------

export const FILLERS_EN = ['um', 'uh', 'erm', 'er', 'hmm', 'mmm', 'uhm', 'like', 'basically', 'actually'];
export const FILLERS_HI = ['मतलब', 'यानी', 'वो', 'हूँ', 'अच्छा'];

export function isFiller(word: string): boolean {
  const w = word.toLowerCase().replace(/[.,!?;:"'()]+/g, '').trim();
  return FILLERS_EN.includes(w) || FILLERS_HI.includes(w);
}

/** Whole-cue fillers (segments whose entire text is a filler) — safe removal targets. */
export function findFillerCues(cues: Array<{ start: number; end: number; text: string }>): Array<{ start: number; end: number; text: string }> {
  return cues.filter((c) => {
    const words = c.text.split(/\s+/).filter(Boolean);
    return words.length > 0 && words.every((w) => isFiller(w));
  });
}
