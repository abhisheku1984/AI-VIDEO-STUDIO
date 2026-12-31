/**
 * Versioned project document serialization.
 * `version` field allows forward migration; unknown versions are rejected loudly.
 */
import type { ProjectDocument } from './timeline';

export interface SerializedProject extends ProjectDocument {
  version: 1;
}

export function serializeProject(doc: ProjectDocument): string {
  const payload: SerializedProject = JSON.parse(JSON.stringify(doc));
  payload.updatedAt = new Date().toISOString();
  return JSON.stringify(payload, null, 2);
}

export interface DeserializeResult {
  doc: ProjectDocument;
  warnings: string[];
}

export function deserializeProject(json: string): DeserializeResult {
  const warnings: string[] = [];
  const raw = JSON.parse(json) as ProjectDocument;
  if (!raw || typeof raw !== 'object') throw new Error('Not a project document');
  if (!raw.version || raw.version > 1) {
    throw new Error(`Unsupported project version ${raw.version}`);
  }
  if (raw.version < 1) {
    // migrate here when versions grow
    warnings.push('Migrated from older schema');
  }
  // Basic shape repair with warnings — never silently drop user content.
  if (!Array.isArray(raw.tracks)) {
    raw.tracks = [];
    warnings.push('Missing tracks array');
  }
  if (!Array.isArray(raw.clips)) {
    raw.clips = [];
    warnings.push('Missing clips array');
  }
  if (!Array.isArray(raw.assets)) {
    raw.assets = [];
    warnings.push('Missing assets array');
  }
  const trackIds = new Set(raw.tracks.map((t) => t.id));
  const dropped = raw.clips.filter((c) => !trackIds.has(c.trackId));
  if (dropped.length) {
    warnings.push(`${dropped.length} clip(s) referenced missing tracks and were kept but hidden`);
  }
  return { doc: raw, warnings };
}
