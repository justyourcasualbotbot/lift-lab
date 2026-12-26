// "There are unsaved changes" signal. Editors report it; the update banner asks
// for confirmation before any reload while at least one source is dirty.
//
//   useUnsavedSource("program-builder", isDirty);
import { useEffect, useSyncExternalStore } from "react";

const dirtySources = new Set<string>();
const listeners = new Set<() => void>();

/** Marks one editor (identified by a stable `source` name) as dirty or clean. */
export function setUnsavedChanges(source: string, dirty: boolean): void {
  if (dirtySources.has(source) === dirty) {
    return;
  }
  if (dirty) {
    dirtySources.add(source);
  } else {
    dirtySources.delete(source);
  }
  for (const listener of listeners) {
    listener();
  }
}

export function hasUnsavedChanges(): boolean {
  return dirtySources.size > 0;
}

export function isSourceDirty(source: string): boolean {
  return dirtySources.has(source);
}

let unloadAllowed = false;

/** Call right before a reload the user already agreed to, so the browser does not ask again. */
export function allowUnload(): void {
  unloadAllowed = true;
}

export function shouldWarnBeforeUnload(): boolean {
  return !unloadAllowed && hasUnsavedChanges();
}

export function subscribeUnsavedChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Registers an editor for as long as it is mounted. */
export function useUnsavedSource(source: string, dirty: boolean): void {
  useEffect(() => {
    setUnsavedChanges(source, dirty);
    return () => setUnsavedChanges(source, false);
  }, [source, dirty]);
}

function listUnsavedSources(): string {
  return [...dirtySources].sort().join("\n");
}

/** The dirty sources, one per line (a stable value for React). */
export function useUnsavedSources(): string {
  return useSyncExternalStore(subscribeUnsavedChanges, listUnsavedSources, listUnsavedSources);
}

export function useHasUnsavedChanges(): boolean {
  return useSyncExternalStore(subscribeUnsavedChanges, hasUnsavedChanges, hasUnsavedChanges);
}
