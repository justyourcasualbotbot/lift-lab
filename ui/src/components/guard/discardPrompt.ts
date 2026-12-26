// One in-page "discard?" question at a time, shared by the router guard and buttons.
import { useSyncExternalStore } from "react";
import { isSourceDirty } from "@/pwa/unsavedChanges";

export interface DiscardPrompt {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
}

const LEAVE_PROMPT: DiscardPrompt = {
  title: "Discard unsaved changes?",
  body: "You have changes that are not saved. If you go on, they are lost.",
  confirmLabel: "Discard changes",
  cancelLabel: "Keep editing",
};

interface PendingPrompt {
  readonly prompt: DiscardPrompt;
  readonly resolve: (discard: boolean) => void;
}

let pending: PendingPrompt | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** True when the user chose to discard. A second question while one is open is refused. */
export function askToDiscard(prompt: DiscardPrompt = LEAVE_PROMPT): Promise<boolean> {
  if (pending !== null) {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    pending = { prompt, resolve };
    emit();
  });
}

/** For Hide and Cancel buttons: asks only when that editor has unsaved changes. */
export function confirmDiscard(source: string): Promise<boolean> {
  return isSourceDirty(source) ? askToDiscard() : Promise.resolve(true);
}

export function isDiscardPromptOpen(): boolean {
  return pending !== null;
}

export function answerDiscardPrompt(discard: boolean): void {
  const current = pending;
  if (current === null) {
    return;
  }
  pending = null;
  emit();
  current.resolve(discard);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function read(): DiscardPrompt | null {
  return pending?.prompt ?? null;
}

export function useDiscardPrompt(): DiscardPrompt | null {
  return useSyncExternalStore(subscribe, read, read);
}
