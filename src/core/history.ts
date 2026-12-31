/**
 * Bounded undo/redo history over immutable document snapshots (structural sharing).
 */
import type { ProjectDocument } from './timeline';

export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private current: T;

  constructor(initial: T, private limit = 100) {
    this.current = initial;
  }

  get(): T {
    return this.current;
  }

  /** Push a new state. Returns the new state. */
  push(next: T): T {
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.current = next;
    return next;
  }

  /** Replace the current state WITHOUT pushing history (undo coalescing for bursts). */
  replace(state: T): void {
    this.current = state;
  }

  undo(): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(this.current);
    this.current = prev;
    return this.current;
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(this.current);
    this.current = next;
    return this.current;
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.current = state;
  }
}

export function cloneDoc(doc: ProjectDocument): ProjectDocument {
  return JSON.parse(JSON.stringify(doc)) as ProjectDocument;
}
