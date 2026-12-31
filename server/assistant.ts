/**
 * Conversational editing assistant — Milestone 3 scope, honest by design:
 * a deterministic local intent parser maps free-text requests onto the plan/actions
 * the app can genuinely perform. No fake capability claims; unknown intents say so.
 * (An optional LLM provider can later produce the same action JSON — the IR is stable.)
 */

export type AssistantAction =
  | { type: 'silencePlan'; minSilence?: number; noiseDb?: number }
  | { type: 'fillerRemoval'; requiresTranscript: true }
  | { type: 'captions'; requiresTranscript: true; language?: string }
  | { type: 'improveAudio'; params: { noiseReduction?: number; compressor?: number; limiter?: boolean; eqHigh?: number } }
  | { type: 'verticalExport'; presetId: string }
  | { type: 'shorts'; targetCount: number }
  | { type: 'speedChange'; speed: number }
  | { type: 'export'; presetId?: string }
  | { type: 'noop'; reason: string };

export interface AssistantReply {
  intent: string;
  reply: string;
  actions: AssistantAction[];
}

interface Rule {
  intent: string;
  test: RegExp;
  build: (m: RegExpMatchArray) => { reply: string; actions: AssistantAction[] };
}

const RULES: Rule[] = [
  {
    intent: 'remove_silence',
    test: /(remove|cut|delete|trim)\b.*(silence|pauses?|dead air|quiet)|silence.*(remove|delete)/i,
    build: () => ({
      reply: 'I will analyse the audio with local silence detection and propose removing the quiet ranges. Review the plan before applying — it is one undo step.',
      actions: [{ type: 'silencePlan', minSilence: 0.5, noiseDb: -35 }],
    }),
  },
  {
    intent: 'jump_cuts',
    test: /jump ?cuts?|tighten|fast ?paced|punchy/i,
    build: () => ({
      reply: 'Jump cuts: I will detect pauses ≥ 0.3s and remove them so speech flows quickly. Review the proposed ranges first.',
      actions: [{ type: 'silencePlan', minSilence: 0.3, noiseDb: -30 }],
    }),
  },
  {
    intent: 'shorts',
    test: /(highlights?|best moments?|short (video|clips?)|shorts? from|turn .*(into|to) shorts?|(\d+)\s*shorts?)/i,
    build: (m) => {
      const count = Number(m[2]?.match(/\d+/)?.[0] ?? m[0].match(/\d+/)?.[0] ?? 3);
      return {
        reply: `I will rank speech-dense, visually active segments and propose ${Number.isFinite(count) && count > 0 ? count : 3} short clips you can export as vertical videos.`,
        actions: [{ type: 'shorts', targetCount: Number.isFinite(count) && count > 0 ? count : 3 }],
      };
    },
  },
  {
    intent: 'remove_fillers',
    test: /(remove|cut)\b.*(filler|ums?|uhs?|stumbles?)|filler words/i,
    build: () => ({
      reply: 'Filler-word removal needs a transcript with word timestamps. Run Transcribe first (works with any OpenAI-compatible ASR provider configured in Settings), then I will propose ranges that consist only of fillers (English + Hindi lists).',
      actions: [{ type: 'fillerRemoval', requiresTranscript: true }],
    }),
  },
  {
    intent: 'captions',
    test: /(add|create|generate)\b.*(captions?|subtitles?|cc)|subtitle.*(add|generate)/i,
    build: (m) => {
      const lang = /hindi|हिंदी/i.test(m.input ?? '') ? 'hi' : /english/i.test(m.input ?? '') ? 'en' : undefined;
      return {
        reply: 'Captions need speech-to-text. Use Transcribe (provider configured in Settings → AI) or import an SRT/VTT — both create a subtitle track you can restyle.',
        actions: [{ type: 'captions', requiresTranscript: true, ...(lang ? { language: lang } : {}) }],
      };
    },
  },
  {
    intent: 'improve_audio',
    test: /improve (the )?(audio|voice|sound)|clean (up )?(audio|voice)|denoise|noise removal|make (the )?(audio|voice) (better|clear)/i,
    build: () => ({
      reply: 'I will apply an audio enhancement chain on the selected clips (noise reduction → compressor → limiter, slight high-shelf). These render on export; the preview keeps the original audio.',
      actions: [{ type: 'improveAudio', params: { noiseReduction: 0.6, compressor: 0.4, limiter: true, eqHigh: 2 } }],
    }),
  },
  {
    intent: 'vertical',
    test: /(vertical|9:16|reels?|tiktok)/i,
    build: () => ({
      reply: 'For vertical output I will centre-crop to 9:16 at export (the original composition stays untouched). You can also pick a Shorts preset in the Export dialog.',
      actions: [{ type: 'verticalExport', presetId: 'shorts_1080p' }],
    }),
  },
  {
    intent: 'speed',
    test: /(slow (down|motion)|speed ?up|faster|slower|time.?lapse)/i,
    build: (m) => {
      const speed = /slow/i.test(m.input ?? '') ? 0.5 : /time.?lapse/i.test(m.input ?? '') ? 4 : 1.5;
      return {
        reply: `Select a clip first; I will set its speed to ${speed}× (export re-times audio with atempo, preview uses playback rate).`,
        actions: [{ type: 'speedChange', speed }],
      };
    },
  },
  {
    intent: 'export',
    test: /export|render|produce (the )?video|make (the )?(final|mp4)/i,
    build: () => ({
      reply: 'Open the Export dialog — pick a platform preset (YouTube, Shorts, Reels, LinkedIn, Facebook, WebM, audio) and I will render with real FFmpeg progress.',
      actions: [{ type: 'export' }],
    }),
  },
];

export function parseAssistantMessage(message: string): AssistantReply {
  const input = message ?? '';
  for (const rule of RULES) {
    const m = input.match(rule.test);
    if (m) {
      const { reply, actions } = rule.build(m as RegExpMatchArray & { input?: string });
      return { intent: rule.intent, reply, actions };
    }
  }
  return {
    intent: 'noop',
    reply:
      'I did not recognise a supported editing command. I can currently: remove silence / jump cuts, remove filler words (after transcription), add captions, improve audio, create vertical exports, propose short highlights, change clip speed, and export. Try e.g. "remove the long pauses" or "make vertical shorts".',
    actions: [{ type: 'noop', reason: 'unrecognised intent' }],
  };
}
