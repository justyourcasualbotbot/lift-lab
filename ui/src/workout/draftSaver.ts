// Saves the running workout after every change, one save after another.
import type { Result } from "ws-error-typescript";
import type { WorkoutDraft } from "@/api/workoutTypes";
import type { DraftRecord } from "@/storage/db";
import type { WorkoutDbError } from "@/storage/workoutDb";

export type SaveState =
  | { readonly status: "saved" }
  | { readonly status: "saving" }
  /** The workout is only in this tab's memory. The next change tries again. */
  | { readonly status: "failed"; readonly error: WorkoutDbError };

export interface DraftSaverOptions {
  readonly save: (
    draft: WorkoutDraft,
    baseRevision: number,
  ) => Promise<Result<DraftRecord, WorkoutDbError>>;
  readonly onState: (state: SaveState) => void;
  /**
   * The stored workout is another one, or gone. Either calls `adopt`, or returns false; the save
   * then counts as failed.
   */
  readonly onConflict: (error: WorkoutDbError) => Promise<boolean>;
}

export interface DraftSaver {
  /** Saves this state. While a save runs, only the newest waiting state is kept. */
  push(draft: WorkoutDraft): void;
  /** What is stored now; drops anything that still waits. */
  adopt(revision: number): void;
  /** Resolves when nothing is being saved. */
  settled(): Promise<void>;
  revision(): number;
}

export function createDraftSaver(options: DraftSaverOptions): DraftSaver {
  let revision = 0;
  let waiting: WorkoutDraft | null = null;
  let running: Promise<void> | null = null;

  async function drain(): Promise<void> {
    while (waiting !== null) {
      const draft = waiting;
      waiting = null;
      options.onState({ status: "saving" });
      const res = await options.save(draft, revision);
      if (res.ok) {
        revision = res.value.revision;
        if (waiting === null) {
          options.onState({ status: "saved" });
        }
        continue;
      }
      const { code } = res.error;
      const lost = code === "DRAFT_CONFLICT" || code === "DRAFT_NOT_FOUND";
      if (lost && (await options.onConflict(res.error))) {
        continue;
      }
      if (waiting === null) {
        options.onState({ status: "failed", error: res.error });
      }
    }
    running = null;
  }

  return {
    push(draft) {
      waiting = draft;
      running ??= drain();
    },
    adopt(next) {
      revision = next;
      waiting = null;
      options.onState({ status: "saved" });
    },
    async settled() {
      while (running !== null) {
        await running;
      }
    },
    revision: () => revision,
  };
}
