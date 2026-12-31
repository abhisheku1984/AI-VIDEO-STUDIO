/** Typed API client for the studio server. */

export interface AssetDTO {
  id: string;
  kind: 'video' | 'audio' | 'image';
  fileName: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasAudio: boolean;
  missing?: boolean;
}

export interface PresetDTO {
  id: string;
  label: string;
  platform: string;
  width: number;
  height: number;
  fps: number;
  container: string;
  videoCodec: string;
  audioCodec: string;
  crf?: number;
  audioBitrate?: number;
}

export interface ProjectRowDTO {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  created_at: string;
  updated_at: string;
}

export interface ExportJobDTO {
  id: string;
  projectId: string;
  presetId: string;
  outputPath: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  progress: number;
  fps: number;
  frame: number;
  error?: string;
  startedAt: string;
}

export interface ExportRowDTO {
  id: string;
  project_id: string;
  preset: string;
  output_path: string;
  state: string;
  progress: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface CueDTO {
  start: number;
  end: number;
  text: string;
}

export interface PlanDTO {
  id: string;
  kind: string;
  label: string;
  summary: string;
  warnings: string[];
  ops: { op: string; start: number; end: number; reason: string }[];
  stats: { analysedDuration: number; silenceCount: number; silenceTotal: number; estimatedSaved: number };
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      /* not json */
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{ ok: boolean; version: string; milestone: number }>('/api/health'),
  systemInfo: () => request<{ ffmpegVersion: string; ffmpegLicence: string; dataDir: string; presets: PresetDTO[] }>('/api/system/info'),

  importMedia: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ asset: AssetDTO; thumbnailReady: boolean }>('/api/media/import', { method: 'POST', body: form });
  },

  relinkMedia: (assetId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ ok: boolean }>(`/api/media/${assetId}/relink`, { method: 'POST', body: form });
  },

  listProjects: () => request<ProjectRowDTO[]>('/api/projects'),
  createProject: (body: { name: string; width?: number; height?: number; fps?: number }) =>
    request('/api/projects', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  createSampleProject: () => request('/api/sample-project', { method: 'POST' }),
  getProject: (id: string) => request('/api/projects/' + id),
  saveProjectDoc: (id: string, doc: unknown) =>
    request<{ ok: boolean }>(`/api/projects/${id}/doc`, { method: 'PUT', body: JSON.stringify(doc), headers: { 'Content-Type': 'application/json' } }),
  deleteProject: (id: string) => request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  duplicateProject: (id: string) => request(`/api/projects/${id}/duplicate`, { method: 'POST' }),

  startExport: (projectId: string, presetId: string, aspectOverride?: { width: number; height: number }, opts?: { cropMode?: 'letterbox' | 'crop'; encoder?: string }) =>
    request<{ jobId: string; estimated: number | null; command?: string; args?: string[] }>(`/api/projects/${projectId}/export`, {
      method: 'POST',
      body: JSON.stringify({ presetId, aspectOverride, ...opts }),
      headers: { 'Content-Type': 'application/json' },
    }),
  exportJob: (id: string) => request<ExportJobDTO>(`/api/export/jobs/${id}`),
  cancelExport: (id: string) => request<{ ok: boolean }>(`/api/export/jobs/${id}`, { method: 'DELETE' }),
  projectExports: (projectId: string) => request<ExportRowDTO[]>(`/api/projects/${projectId}/exports`),
  exportFileUrl: (exportId: string) => `/api/exports/${exportId}/file`,

  parseSubtitles: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ cues: CueDTO[]; count: number }>('/api/subtitles/parse', { method: 'POST', body: form });
  },
  subtitlesExportUrl: (format: 'srt' | 'vtt') => `/api/subtitles/export?format=${format}`,

  silencePlan: (doc: unknown, assetId: string, opts?: { noiseDb?: number; minSilence?: number; padding?: number }) =>
    request<PlanDTO>('/api/ai/silence-plan', {
      method: 'POST',
      body: JSON.stringify({ doc, assetId, ...opts }),
      headers: { 'Content-Type': 'application/json' },
    }),

  // Milestone 3-6 additions
  aiSettings: () => request<{ asr: { configured: boolean; baseUrl?: string; model?: string; language?: string }; tts: { configured: boolean; baseUrl?: string; model?: string; voice?: string } }>(
    '/api/settings/ai',
  ),
  saveAiSettings: (body: unknown) =>
    request<{ ok: boolean }>('/api/settings/ai', { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  transcribe: (assetId: string, saveCuesToProject?: string) =>
    request<{ text: string; language?: string; cues: CueDTO[]; words: { word: string; start: number; end: number }[]; fillerCues: CueDTO[]; cuesSaved: boolean }>('/api/ai/transcribe', {
      method: 'POST',
      body: JSON.stringify({ assetId, saveCuesToProject }),
      headers: { 'Content-Type': 'application/json' },
    }),
  tts: (text: string) => request<{ asset: AssetDTO }>('/api/ai/tts', { method: 'POST', body: JSON.stringify({ text }), headers: { 'Content-Type': 'application/json' } }),
  assistant: (message: string) => request<{ intent: string; reply: string; actions: { type: string; presetId?: string; speed?: number; targetCount?: number; params?: Record<string, number | boolean>; minSilence?: number; noiseDb?: number }[] }>('/api/ai/assistant', {
    method: 'POST',
    body: JSON.stringify({ message }),
    headers: { 'Content-Type': 'application/json' },
  }),
  shorts: (assetId: string, targetCount: number) =>
    request<{ assetId: string; proposals: { start: number; end: number; score: number; reasons: string[]; label: string }[]; sceneCount: number; notice: string }>('/api/ai/shorts', {
      method: 'POST',
      body: JSON.stringify({ assetId, targetCount }),
      headers: { 'Content-Type': 'application/json' },
    }),
  scenes: (assetId: string) => request<{ assetId: string; sceneTimes: number[]; count: number }>('/api/ai/scenes', {
    method: 'POST', body: JSON.stringify({ assetId }), headers: { 'Content-Type': 'application/json' },
  }),
  generateProxy: (assetId: string) => request<{ ok: boolean }>(`/api/media/${assetId}/proxy`, { method: 'POST' }),
  templates: () => request<{ id: string; name: string; savedAt?: string }[]>('/api/templates'),
  saveTemplate: (doc: unknown) => request<{ ok: boolean; id: string }>('/api/templates', { method: 'POST', body: JSON.stringify({ doc }), headers: { 'Content-Type': 'application/json' } }),
  createFromTemplate: (templateId: string, name?: string) =>
    request('/api/projects/from-template', { method: 'POST', body: JSON.stringify({ templateId, name }), headers: { 'Content-Type': 'application/json' } }),
  setWatermark: (projectId: string, watermark: { assetId: string; position: string; opacity: number; scale: number } | null) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/watermark`, { method: 'PUT', body: JSON.stringify({ watermark }), headers: { 'Content-Type': 'application/json' } }),
  versions: (projectId: string) => request<{ id: string; savedAt: string; clipCount: number; sizeBytes: number }[]>(`/api/projects/${projectId}/versions`),
  restoreVersion: (projectId: string, versionId: string) =>
    request('/api/projects/' + projectId + '/restore', { method: 'POST', body: JSON.stringify({ versionId }), headers: { 'Content-Type': 'application/json' } }),
  thumbnail: (projectId: string, time: number, width?: number, height?: number) =>
    request<{ ok: boolean; url: string }>(`/api/projects/${projectId}/thumbnail`, { method: 'POST', body: JSON.stringify({ time, width, height }), headers: { 'Content-Type': 'application/json' } }),
  encoders: () => request<{ available: string[]; hardware: string[]; note: string }>('/api/system/encoders'),

  startExportWithOptions: (projectId: string, presetId: string, opts?: { aspectOverride?: { width: number; height: number }; cropMode?: 'letterbox' | 'crop'; encoder?: string }) =>
    request<{ jobId: string; estimated: number | null; command?: string }>(`/api/projects/${projectId}/export`, {
      method: 'POST',
      body: JSON.stringify({ presetId, ...opts }),
      headers: { 'Content-Type': 'application/json' },
    }),
};
