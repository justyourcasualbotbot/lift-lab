// What waits for upload, what was downloaded, and when to sync.
import { err, ok, type Result } from "ws-error-typescript";
import { create } from "zustand";
import { formatCatalogError, isCatalogApiError } from "@/api/errorMap";
import { createSyncApiClient, type SyncApiClient } from "@/api/syncClient";
import type { EquipmentSetupProfile, PinnedNote } from "@/api/types";
import type { ActiveProgramSummary } from "@/api/workoutTypes";
import { serverFetch } from "@/pwa/serverConnection";
import {
  getStorageSummary,
  type LiftLabDb,
  type MetadataDeltaRecord,
  type Rejection,
  type StorageSummary,
} from "@/storage/db";
import {
  type LocalRecordKind,
  type LocalRecords,
  listLocalRecords,
  loadBundle,
  loadBundleId,
  loadDraft,
  loadProgramChoice,
  removeRejected,
  type StoredBundle,
  saveProgramChoice,
  type WorkoutDbError,
} from "@/storage/workoutDb";
import { useShellStore } from "@/stores/shellStore";
import { phoneNextSplitDayId } from "@/sync/nextSplitDay";
import {
  createSyncEngine,
  type SyncEngineOptions,
  type SyncError,
  type SyncPhase,
} from "@/sync/syncEngine";
import { mergeEquipmentProfiles, mergePinnedNotes } from "@/workout/metadata";

/** Automatic retries wait this long after the first, second, … failure in a row. */
export const RETRY_PAUSES_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000];
export const BUNDLE_MAX_AGE_MS = 10 * 60_000;

export interface SyncProblem {
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly atEpochMs: number;
}

export interface SyncCounts {
  readonly pending: number;
  readonly uploaded: number;
  readonly rejected: number;
}

/** Refused for good. Stays on the phone until the lifter removes it. */
export interface RejectedItem {
  readonly kind: LocalRecordKind;
  /** For `removeRejected`. */
  readonly id: string;
  readonly atEpochMs: number;
  readonly reason: Rejection;
}

/** The lifter's change of a note or profile that lost against a newer one from elsewhere. */
export interface LostChange {
  readonly change: MetadataDeltaRecord;
  readonly atEpochMs: number;
}

export interface SyncState {
  /** The local data was read at least once. */
  readonly loaded: boolean;
  readonly phase: SyncPhase;
  /** Why the last sync failed; null after a good one, and when nothing is due any more. */
  readonly error: SyncProblem | null;
  /** The server refused the request: only "Sync Now" or the next app start tries again. */
  readonly retriesStopped: boolean;
  /** Why the local data cannot be read; null once it can. */
  readonly storageError: SyncProblem | null;
  /** An old tab holds back the storage: nothing can be saved until it is closed. */
  readonly storageBlocked: boolean;
  readonly lastSyncAtEpochMs: number | null;
  /** All own records but the running workout. */
  readonly records: LocalRecords;
  readonly counts: SyncCounts;
  readonly rejected: readonly RejectedItem[];
  readonly lostChanges: readonly LostChange[];
  readonly workoutRunning: boolean;
  /** null: nothing downloaded yet. */
  readonly bundle: StoredBundle | null;
  readonly activePrograms: readonly ActiveProgramSummary[];
  readonly programChoice: string | undefined;
  readonly mustChooseProgram: boolean;
  /** With own workouts and skipped days that the bundle does not contain yet. */
  readonly nextSplitDayId: string | undefined;
  /** Downloaded, with the lifter's own changes on top. */
  readonly pinnedNotes: readonly PinnedNote[];
  readonly equipmentProfiles: readonly EquipmentSetupProfile[];
}

export interface SyncActions {
  /** Reads the local data again. Does not sync. */
  refresh: () => Promise<Result<null, WorkoutDbError>>;
  /** "Sync Now": ignores the pause and the stop. */
  syncNow: () => Promise<void>;
  /** Call when the server answered: syncs if something is due. */
  onServerAnswer: () => Promise<void>;
  /** Call after any change of the local data: syncs at once if the server answers. */
  onLocalChange: () => Promise<void>;
  chooseProgram: (programId: string) => Promise<Result<null, WorkoutDbError>>;
  /** For good. Ask the lifter first. */
  removeRejected: (kind: LocalRecordKind, id: string) => Promise<Result<null, WorkoutDbError>>;
  dismissLostChange: (changeId: string) => void;
  /** Replaces what the store works with, and forgets its state. */
  configure: (deps: Partial<SyncStoreDeps>) => void;
}

export type SyncStore = SyncState & SyncActions;

export interface SyncStoreDeps {
  readonly client: SyncApiClient;
  /** undefined: the database of the app. */
  readonly db: LiftLabDb | undefined;
  readonly now: () => number;
  readonly locks: SyncEngineOptions["locks"];
  /** false: an attempt can only fail. The answer that ends this calls `onServerAnswer`. */
  readonly isServerReachable: () => boolean;
  readonly publishSummary: (summary: StorageSummary) => void;
}

const defaultDeps = (): SyncStoreDeps => ({
  client: createSyncApiClient({
    fetchFn: serverFetch,
    apiBasePath: () => useShellStore.getState().uiConfig.api_base_path,
  }),
  db: undefined,
  now: () => Date.now(),
  locks: typeof navigator === "undefined" ? null : (navigator.locks ?? null),
  isServerReachable: () => useShellStore.getState().serverReachable !== false,
  publishSummary: (summary) => useShellStore.getState().setStorageSummary(summary),
});

const NO_RECORDS: LocalRecords = { sessions: [], adjustments: [], metadata: [] };

const initialState = (): SyncState => ({
  loaded: false,
  phase: "idle",
  error: null,
  retriesStopped: false,
  storageError: null,
  storageBlocked: false,
  lastSyncAtEpochMs: null,
  records: NO_RECORDS,
  counts: { pending: 0, uploaded: 0, rejected: 0 },
  rejected: [],
  lostChanges: [],
  workoutRunning: false,
  bundle: null,
  activePrograms: [],
  programChoice: undefined,
  mustChooseProgram: false,
  nextSplitDayId: undefined,
  pinnedNotes: [],
  equipmentProfiles: [],
});

function countRecords({ sessions, adjustments, metadata }: LocalRecords): SyncCounts {
  const counts = { pending: 0, uploaded: 0, rejected: 0 };
  for (const { status } of [...sessions, ...adjustments, ...metadata]) {
    counts[status] += 1;
  }
  return counts;
}

function listRejectedItems(records: LocalRecords): readonly RejectedItem[] {
  const reasonOf = (row: { readonly rejection?: Rejection | undefined }): Rejection =>
    row.rejection ?? { code: "unknown", message: "No reason was given." };
  const items: readonly (RejectedItem | null)[] = [
    ...records.sessions.map((row) =>
      row.status === "rejected"
        ? {
            kind: "session" as const,
            id: row.id,
            atEpochMs: row.startedAtEpochMs,
            reason: reasonOf(row),
          }
        : null,
    ),
    ...records.adjustments.map((row) =>
      row.status === "rejected"
        ? {
            kind: "adjustment" as const,
            id: row.id,
            atEpochMs: row.createdAtEpochMs,
            reason: reasonOf(row),
          }
        : null,
    ),
    ...records.metadata.map((row) =>
      row.status === "rejected"
        ? {
            kind: "metadata" as const,
            id: row.key,
            atEpochMs: row.value.updatedAtEpochMs,
            reason: reasonOf(row),
          }
        : null,
    ),
  ];
  return items
    .filter((item): item is RejectedItem => item !== null)
    .sort((a, b) => b.atEpochMs - a.atEpochMs);
}

function storageTitle(code: string): string {
  switch (code) {
    case "STORAGE_BLOCKED":
      return "Close Other Lift Lab Tabs";
    case "STORAGE_QUOTA_EXCEEDED":
      return "Storage Is Full";
    case "STORAGE_UNAVAILABLE":
      return "No Storage Available";
    default:
      return "Storage Problem";
  }
}

function toProblem(error: SyncError, atEpochMs: number): SyncProblem {
  const { title, detail } = isCatalogApiError(error)
    ? formatCatalogError(error)
    : {
        title: storageTitle(error.code),
        detail: error.message ?? "The data on this device could not be read or saved.",
      };
  return { code: error.code, title, detail, atEpochMs };
}

/** Everything that follows from the local data. */
function derive(
  base: Pick<SyncState, "records" | "bundle" | "programChoice">,
  now: number,
): Partial<SyncState> {
  const { records, programChoice } = base;
  const bundle = base.bundle?.bundle ?? null;
  const activePrograms = bundle?.activePrograms ?? [];
  const chosen = activePrograms.some((program) => program.programId === programChoice);
  return {
    ...base,
    counts: countRecords(records),
    rejected: listRejectedItems(records),
    activePrograms,
    mustChooseProgram:
      bundle !== null && bundle.program === undefined && activePrograms.length > 1 && !chosen,
    nextSplitDayId: bundle === null ? undefined : phoneNextSplitDayId(bundle, records, now),
    pinnedNotes: mergePinnedNotes(bundle, records.metadata),
    equipmentProfiles: mergeEquipmentProfiles(bundle, records.metadata),
  };
}

type Trigger = "answer" | "change" | "manual";
const TRIGGER_RANK: Readonly<Record<Trigger, number>> = { answer: 0, change: 1, manual: 2 };

export function createSyncStore(overrides: Partial<SyncStoreDeps> = {}) {
  return create<SyncStore>((set, get) => {
    let deps: SyncStoreDeps = { ...defaultDeps(), ...overrides };
    let engine = newEngine();
    /** Changes with `configure`, so that older work no longer touches the state. */
    let generation = 0;
    let refreshes = 0;
    let latestRefresh: Promise<Result<null, WorkoutDbError>> = Promise.resolve(ok(null));
    let bundleId: string | null = null;
    let failures = 0;
    let failedAtEpochMs = 0;
    let running: Promise<void> | null = null;
    let next: Trigger | null = null;

    function newEngine() {
      return createSyncEngine({
        client: () => deps.client,
        db: deps.db,
        locks: deps.locks,
        onPhase: (phase) => {
          if (get().phase !== phase) {
            set({ phase });
          }
        },
      });
    }

    /**
     * A call that a newer one overtook gives the answer of the newer one.
     * @param justFailed keeps the new error, even if nothing is due
     */
    function refresh(justFailed = false): Promise<Result<null, WorkoutDbError>> {
      refreshes += 1;
      latestRefresh = readLocalData(refreshes, justFailed);
      return latestRefresh;
    }

    async function readLocalData(
      mine: number,
      justFailed: boolean,
    ): Promise<Result<null, WorkoutDbError>> {
      const { db } = deps;
      const fail = (error: WorkoutDbError): Promise<Result<null, WorkoutDbError>> => {
        if (mine !== refreshes) {
          return latestRefresh;
        }
        set({
          storageError: toProblem(error, deps.now()),
          storageBlocked: error.code === "STORAGE_BLOCKED",
        });
        return Promise.resolve(err(error));
      };
      // The records first: if another tab stores a bundle right now, a workout is then seen
      // twice, which is sorted out by its id, and not in neither of them.
      const records = await listLocalRecords(db);
      if (!records.ok) {
        return fail(records.error);
      }
      const [draft, choice, storedId] = [
        await loadDraft(db),
        await loadProgramChoice(db),
        await loadBundleId(db),
      ];
      if (!draft.ok) {
        return fail(draft.error);
      }
      if (!choice.ok) {
        return fail(choice.error);
      }
      if (!storedId.ok) {
        return fail(storedId.error);
      }
      let bundle = get().bundle;
      if (storedId.value !== bundleId || !get().loaded) {
        const loaded = await loadBundle(db);
        if (!loaded.ok) {
          return fail(loaded.error);
        }
        bundle = loaded.value;
      }
      const summary = await getStorageSummary(db);
      if (mine !== refreshes) {
        return latestRefresh;
      }
      const isNewBundle = get().loaded && storedId.value !== bundleId;
      bundleId = storedId.value;
      const downloadedAt = bundle?.storedAtEpochMs ?? 0;
      set({
        ...derive({ records: records.value, bundle, programChoice: choice.value }, deps.now()),
        loaded: true,
        storageError: null,
        storageBlocked: false,
        workoutRunning: draft.value !== null,
        lastSyncAtEpochMs: Math.max(get().lastSyncAtEpochMs ?? 0, downloadedAt) || null,
      });
      // A new bundle means that a sync went through, here or in another tab.
      const nothingDue = get().counts.pending === 0 && !isDownloadDue();
      if (isNewBundle || (nothingDue && !justFailed)) {
        failures = 0;
        set({ error: null, retriesStopped: false });
      }
      if (summary.ok) {
        deps.publishSummary(summary.value);
      }
      return ok(null);
    }

    function isDownloadDue(): boolean {
      const { workoutRunning, bundle, counts, programChoice, activePrograms } = get();
      if (workoutRunning) {
        return false;
      }
      if (bundle === null) {
        return true;
      }
      const age = deps.now() - bundle.storedAtEpochMs;
      const otherProgram =
        bundle.bundle.program?.id !== programChoice &&
        activePrograms.some((program) => program.programId === programChoice);
      // `uploaded` records mean that an earlier sync ended before its download.
      return age >= BUNDLE_MAX_AGE_MS || age < 0 || counts.uploaded > 0 || otherProgram;
    }

    function isDue(trigger: Exclude<Trigger, "manual">): boolean {
      if (get().retriesStopped || !deps.isServerReachable()) {
        return false;
      }
      const pause = RETRY_PAUSES_MS[Math.min(failures, RETRY_PAUSES_MS.length) - 1] ?? 0;
      const sinceFailure = deps.now() - failedAtEpochMs;
      if (trigger === "answer" && sinceFailure >= 0 && sinceFailure < pause) {
        return false;
      }
      return get().counts.pending > 0 || isDownloadDue();
    }

    async function cycle(trigger: Trigger): Promise<void> {
      const mine = generation;
      const read = await refresh();
      if (mine !== generation || !read.ok) {
        return;
      }
      if (trigger === "manual") {
        set({ retriesStopped: false });
      } else if (!isDue(trigger)) {
        return;
      }
      const outcome = await engine.run({ manual: trigger === "manual" });
      if (mine !== generation) {
        return;
      }
      const now = deps.now();
      if (outcome.keptNewer.length > 0) {
        const lost = outcome.keptNewer.map((change) => ({ change, atEpochMs: now }));
        set({ lostChanges: [...get().lostChanges, ...lost] });
      }
      if (outcome.failure !== null) {
        failures += 1;
        failedAtEpochMs = now;
        set({
          error: toProblem(outcome.failure.error, now),
          retriesStopped: outcome.failure.stopsRetries,
        });
      } else if (outcome.ran) {
        failures = 0;
        set({ error: null, lastSyncAtEpochMs: now });
      }
      await refresh(outcome.failure !== null);
    }

    /** One at a time. What is asked for meanwhile runs after it, once. */
    function request(trigger: Trigger): Promise<void> {
      if (running !== null) {
        // The next answer comes by itself.
        if (trigger !== "answer" && TRIGGER_RANK[trigger] > TRIGGER_RANK[next ?? "answer"]) {
          next = trigger;
        }
        return running;
      }
      const mine = generation;
      const run = async (): Promise<void> => {
        let current: Trigger | null = trigger;
        try {
          while (current !== null) {
            await cycle(current);
            if (mine !== generation) {
              return;
            }
            current = next;
            next = null;
          }
        } finally {
          if (mine === generation) {
            running = null;
          }
        }
      };
      running = run();
      return running;
    }

    return {
      ...initialState(),
      refresh: () => refresh(),
      syncNow: () => request("manual"),
      onServerAnswer: () => request("answer"),
      onLocalChange: () => request("change"),

      chooseProgram: async (programId) => {
        const saved = await saveProgramChoice(programId, deps.db);
        if (!saved.ok) {
          return saved;
        }
        const read = await refresh();
        void request("change");
        return read;
      },

      removeRejected: async (kind, id) => {
        const removed = await removeRejected(kind, id, deps.db);
        return removed.ok ? refresh() : removed;
      },

      dismissLostChange: (changeId) => {
        set({
          lostChanges: get().lostChanges.filter(({ change }) => change.changeId !== changeId),
        });
      },

      configure: (changes) => {
        deps = { ...deps, ...changes };
        generation += 1;
        refreshes += 1;
        latestRefresh = Promise.resolve(ok(null));
        bundleId = null;
        failures = 0;
        failedAtEpochMs = 0;
        running = null;
        next = null;
        engine = newEngine();
        set(initialState());
      },
    };
  });
}

export const useSyncStore = createSyncStore();
