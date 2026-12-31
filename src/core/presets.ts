/**
 * Export presets shared by UI and render service.
 * fps=0 means "match project fps".
 */
export interface ExportPreset {
  id: string;
  label: string;
  platform: string;
  width: number;
  height: number;
  fps: number; // 0 = project fps
  container: 'mp4' | 'webm' | 'gif' | 'mp3' | 'wav';
  videoCodec: 'h264' | 'h265' | 'vp9' | 'none';
  audioCodec: 'aac' | 'mp3' | 'flac' | 'opus' | 'pcm_s16le' | 'none';
  /** constant rate factor or bitrate bits/s */
  crf?: number;
  videoBitrate?: number;
  audioBitrate?: number;
  faststart?: boolean;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'youtube_1080p', label: 'YouTube 1080p', platform: 'YouTube', width: 1920, height: 1080, fps: 0, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', crf: 18, audioBitrate: 192_000, faststart: true },
  { id: 'youtube_4k', label: 'YouTube 4K', platform: 'YouTube', width: 3840, height: 2160, fps: 0, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', crf: 20, audioBitrate: 320_000, faststart: true },
  { id: 'shorts_1080p', label: 'YouTube Shorts 9:16', platform: 'YouTube Shorts', width: 1080, height: 1920, fps: 0, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', crf: 18, audioBitrate: 192_000, faststart: true },
  { id: 'instagram_reel', label: 'Instagram Reels 9:16', platform: 'Instagram', width: 1080, height: 1920, fps: 30, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', crf: 18, audioBitrate: 192_000, faststart: true },
  { id: 'instagram_feed', label: 'Instagram Feed 1:1', platform: 'Instagram', width: 1080, height: 1080, fps: 30, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', crf: 18, audioBitrate: 192_000, faststart: true },
  { id: 'linkedin_square', label: 'LinkedIn Square 1:1', platform: 'LinkedIn', width: 1080, height: 1080, fps: 30, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', crf: 18, audioBitrate: 192_000, faststart: true },
  { id: 'facebook_feed', label: 'Facebook Feed 16:9', platform: 'Facebook', width: 1280, height: 720, fps: 30, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', crf: 20, audioBitrate: 160_000, faststart: true },
  { id: 'web_vp9', label: 'WebM VP9', platform: 'Web', width: 1920, height: 1080, fps: 0, container: 'webm', videoCodec: 'vp9', audioCodec: 'opus', crf: 32, audioBitrate: 128_000 },
  { id: 'audio_mp3', label: 'Audio MP3', platform: 'Audio', width: 0, height: 0, fps: 0, container: 'mp3', videoCodec: 'none', audioCodec: 'mp3', audioBitrate: 320_000 },
  { id: 'audio_wav', label: 'Audio WAV', platform: 'Audio', width: 0, height: 0, fps: 0, container: 'wav', videoCodec: 'none', audioCodec: 'pcm_s16le' },
  { id: 'gif', label: 'Animated GIF', platform: 'Image', width: 640, height: 360, fps: 12, container: 'gif', videoCodec: 'none', audioCodec: 'none' },
];

export function getPreset(id: string): ExportPreset | undefined {
  return EXPORT_PRESETS.find((p) => p.id === id);
}
