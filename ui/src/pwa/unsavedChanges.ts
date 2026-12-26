// "There are unsaved changes" signal. Editors report it; the update banner asks
// for confirmation before any reload while at least one source is dirty.
//
//   useEffect(() => {
//     setUnsavedChanges("program-builder", isDirty);
//     return () => setUnsavedChanges("program-builder", false);
//   }, [isDirty]);
import { useSyncExternalStore } from "react";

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

export function subscribeUnsavedChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHasUnsavedChanges(): boolean {
  return useSyncExternalStore(subscribeUnsavedChanges, hasUnsavedChanges, hasUnsavedChanges);
}
