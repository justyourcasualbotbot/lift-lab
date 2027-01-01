import { err, makeError, ok, type Result, type WsError } from "ws-error-typescript";
import { decodeHydrationBundle, findInvalidNumber, type UploadItemResult } from "@/api/syncClient";
import type {
  HydrationBundle,
  ScheduleAdjustment,
  WorkoutDraft,
  WorkoutSession,
} from "@/api/workoutTypes";
import {
  type DraftRecord,
  hasErrorName,
  type LiftLabDb,
  type LocalRecordStatus,
  type MetadataDelta,
  type MetadataDeltaRecord,
  openDb,
  type Rejection,
  type ScheduleAdjustmentRecord,
  type SessionRecord,
  type StorageErrorCode,
} from "@/storage/db";
import { newUuidV7 } from "@/storage/ids";

export type WorkoutDbErrorCode =
  | StorageErrorCode
  | "DRAFT_EXISTS"
  /** Another tab saved or finished the draft first: load it again. */
  | "DRAFT_CONFLICT"
  | "DRAFT_NOT_FOUND"
  | "RECORD_EXISTS"
  /** The same skipped day or muscle group change is already recorded. */
  | "ALREADY_RECORDED"
  | "RECORD_NOT_FOUND"
  | "INVALID_RECORD"
  | "BUNDLE_INVALID"
  /** Another tab stored a bundle meanwhile: load that one. */
  | "BUNDLE_CONFLICT";

export type WorkoutDbError = WsError<WorkoutDbErrorCode>;

type DbResult<T> = Promise<Result<T, WorkoutDbError>>;

export interface StoredBundle {
  readonly bundle: HydrationBundle;
  /** Phone clock. */
  readonly storedAtEpochMs: number;
}

export interface LocalRecords {
  readonly sessions: readonly SessionRecord[];
  readonly adjustments: readonly ScheduleAdjustmentRecord[];
  readonly metadata: readonly MetadataDeltaRecord[];
}

/** Read before a bundle is requested, and given back with it. */
export interface DownloadStart {
  /** The uploaded records, which the coming bundle will show. */
  readonly shown: LocalRecords;
  /** The stored bundle that the coming one replaces. */
  readonly downloadId: string | null;
}

export interface UploadOutcome {
  readonly sessions?: readonly UploadItemResult[] | undefined;
  readonly adjustments?: readonly UploadItemResult[] | undefined;
  /** `record` is the row as it was read for the upload. */
  readonly metadata?:
    | readonly { readonly record: MetadataDeltaRecord; readonly result: UploadItemResult }[]
    | undefined;
}

export type LocalRecordKind = "session" | "adjustment" | "metadata";

const STORAGE_SOURCE = "storage.workoutDb";
const BUNDLE_ID = "current";
const PROGRAM_CHOICE_META_KEY = "program_choice";
const DEVICE_ID_META_KEY = "device_id";
const PERSIST_ASKED_META_KEY = "persist_asked";

function failure(code: WorkoutDbErrorCode, message: string): Result<never, WorkoutDbError> {
  return err(makeError(code, message, STORAGE_SOURCE));
}

function classify(
  cause: unknown,
  fallback: "STORAGE_READ_FAILED" | "STORAGE_WRITE_FAILED",
  action: string,
): Result<never, WorkoutDbError> {
  const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB failure";
  const code: WorkoutDbErrorCode = hasErrorName(cause, "QuotaExceededError")
    ? "STORAGE_QUOTA_EXCEEDED"
    : hasErrorName(cause, "ConstraintError")
      ? "RECORD_EXISTS"
      : fallback;
  return failure(code, `Failed to ${action}: ${detail}`);
}

async function withDb<T>(
  db: LiftLabDb | undefined,
  fallback: "STORAGE_READ_FAILED" | "STORAGE_WRITE_FAILED",
  action: string,
  body: (target: LiftLabDb) => DbResult<T>,
): DbResult<T> {
  const opened = await openDb(db);
  if (!opened.ok) {
    return opened;
  }
  try {
    return await body(opened.value);
  } catch (cause) {
    return classify(cause, fallback, action);
  }
}

// ---------------------------------------------------------------------------
// Downloaded bundle
// ---------------------------------------------------------------------------

/** null: nothing downloaded, which includes a row that cannot be read. */
export function loadBundle(db?: LiftLabDb): DbResult<StoredBundle | null> {
  return withDb(db, "STORAGE_READ_FAILED", "load the downloaded bundle", async (target) => {
    const row = await target.hydration.get(BUNDLE_ID);
    if (row === undefined || !ArrayBuffer.isView(row.bytes)) {
      return ok(null);
    }
    const decoded = decodeHydrationBundle(row.bytes);
    return ok(decoded.ok ? { bundle: decoded.value, storedAtEpochMs: row.storedAtEpochMs } : null);
  });
}

/** Changes with every stored bundle; cheaper than reading it. null: nothing is stored. */
export function loadBundleId(db?: LiftLabDb): DbResult<string | null> {
  return withDb(db, "STORAGE_READ_FAILED", "look for a downloaded bundle", async (target) =>
    ok((await target.hydration.get(BUNDLE_ID))?.downloadId ?? null),
  );
}

/** Call this before requesting a bundle. */
export function startDownload(db?: LiftLabDb): DbResult<DownloadStart> {
  return withDb(db, "STORAGE_READ_FAILED", "prepare the download", (target) =>
    target.transaction(
      "r",
      [target.hydration, target.workouts, target.scheduleAdjustments, target.metadataDeltas],
      async () => {
        const shown = await readByStatus(["uploaded"], target);
        const row = await target.hydration.get(BUNDLE_ID);
        return ok({ shown, downloadId: row?.downloadId ?? null });
      },
    ),
  );
}

/**
 * Replaces the bundle and, in the same transaction, deletes the records it now shows. Refused when
 * another tab stored one since `start`: that one may already show more than this one. Also refused
 * (DRAFT_EXISTS) while a workout runs: its targets and history must not change under it.
 */
export function replaceBundle(
  bytes: Uint8Array,
  start: DownloadStart,
  db?: LiftLabDb,
): DbResult<StoredBundle> {
  return withDb(db, "STORAGE_WRITE_FAILED", "store the downloaded bundle", async (target) => {
    const decoded = decodeHydrationBundle(bytes);
    if (!decoded.ok) {
      return failure("BUNDLE_INVALID", decoded.error.message ?? "Unreadable hydration bundle.");
    }
    const storedAtEpochMs = Date.now();
    const { hydration, workouts, scheduleAdjustments, metadataDeltas } = target;
    return target.transaction(
      "rw",
      [hydration, workouts, scheduleAdjustments, metadataDeltas],
      async () => {
        if (((await hydration.get(BUNDLE_ID))?.downloadId ?? null) !== start.downloadId) {
          return failure("BUNDLE_CONFLICT", "Another tab stored a newer download.");
        }
        if (await hasDraft(target)) {
          return failure("DRAFT_EXISTS", "A workout is running. Download after it.");
        }
        await hydration.put({
          id: BUNDLE_ID,
          downloadId: newUuidV7(),
          bytes: bytes.slice(),
          storedAtEpochMs,
        });
        for (const { id } of start.shown.sessions) {
          if ((await workouts.get(id))?.status === "uploaded") {
            await workouts.delete(id);
          }
        }
        for (const { id } of start.shown.adjustments) {
          if ((await scheduleAdjustments.get(id))?.status === "uploaded") {
            await scheduleAdjustments.delete(id);
          }
        }
        for (const { key, changeId } of start.shown.metadata) {
          const row = await metadataDeltas.get(key);
          if (row?.status === "uploaded" && row.changeId === changeId) {
            await metadataDeltas.delete(key);
          }
        }
        return ok({ bundle: decoded.value, storedAtEpochMs });
      },
    );
  });
}

// ---------------------------------------------------------------------------
// Running workout
// ---------------------------------------------------------------------------

/** Call inside a transaction on `workouts`. */
const hasDraft = async ({ workouts }: LiftLabDb): Promise<boolean> =>
  (await workouts.where("status").equals("draft").count()) > 0;

export function loadDraft(db?: LiftLabDb): DbResult<DraftRecord | null> {
  return withDb(db, "STORAGE_READ_FAILED", "load the running workout", async (target) => {
    const row = await target.workouts.where("status").equals("draft").first();
    return ok(row?.status === "draft" ? row : null);
  });
}

export function createDraft(draft: WorkoutDraft, db?: LiftLabDb): DbResult<DraftRecord> {
  return withDb(db, "STORAGE_WRITE_FAILED", "start the workout", (target) =>
    target.transaction("rw", target.workouts, async () => {
      if (await hasDraft(target)) {
        return failure("DRAFT_EXISTS", "Another workout is already running.");
      }
      const record: DraftRecord = {
        id: draft.id,
        status: "draft",
        startedAtEpochMs: draft.startedAtEpochMs,
        revision: 1,
        draft,
      };
      await target.workouts.add(record);
      return ok(record);
    }),
  );
}

/** Call inside a transaction on `workouts`. */
async function currentDraft(
  target: LiftLabDb,
  id: string,
  baseRevision: number,
): DbResult<DraftRecord> {
  const row = await target.workouts.get(id);
  if (row === undefined) {
    return failure("DRAFT_NOT_FOUND", "The running workout does not exist any more.");
  }
  if (row.status !== "draft" || row.revision !== baseRevision) {
    return failure("DRAFT_CONFLICT", "The workout was changed in another tab. Reload it.");
  }
  return ok(row);
}

export function saveDraft(
  draft: WorkoutDraft,
  baseRevision: number,
  db?: LiftLabDb,
): DbResult<DraftRecord> {
  return withDb(db, "STORAGE_WRITE_FAILED", "save the workout", (target) =>
    target.transaction("rw", target.workouts, async () => {
      const current = await currentDraft(target, draft.id, baseRevision);
      if (!current.ok) {
        return current;
      }
      const record: DraftRecord = {
        id: draft.id,
        status: "draft",
        startedAtEpochMs: draft.startedAtEpochMs,
        revision: baseRevision + 1,
        draft,
      };
      await target.workouts.put(record);
      return ok(record);
    }),
  );
}

/** Turns the draft with the id of `session` into a finished workout that waits for upload. */
export function finishDraft(
  session: WorkoutSession,
  baseRevision: number,
  db?: LiftLabDb,
): DbResult<SessionRecord> {
  return withDb(db, "STORAGE_WRITE_FAILED", "finish the workout", (target) =>
    target.transaction("rw", target.workouts, async () => {
      if (session.completedAtEpochMs === undefined) {
        return failure("INVALID_RECORD", "A finished workout needs its completion time.");
      }
      const invalid = findInvalidNumber({ sessions: [session] });
      if (invalid !== undefined) {
        return failure("INVALID_RECORD", `${invalid} is not a whole number.`);
      }
      const current = await currentDraft(target, session.id, baseRevision);
      if (!current.ok) {
        return current;
      }
      const record: SessionRecord = {
        id: session.id,
        status: "pending",
        startedAtEpochMs: session.startedAtEpochMs,
        revision: baseRevision + 1,
        session,
      };
      await target.workouts.put(record);
      return ok(record);
    }),
  );
}

/** Deletes the running workout. Only on the lifter's explicit request. */
export function discardDraft(id: string, baseRevision: number, db?: LiftLabDb): DbResult<string> {
  return withDb(db, "STORAGE_WRITE_FAILED", "discard the workout", (target) =>
    target.transaction("rw", target.workouts, async () => {
      const current = await currentDraft(target, id, baseRevision);
      if (!current.ok) {
        return current;
      }
      await target.workouts.delete(id);
      return ok(id);
    }),
  );
}

// ---------------------------------------------------------------------------
// Skipped days and metadata changes
// ---------------------------------------------------------------------------

/** Two skips of one day on one date are one, however they are resolved. */
const saysTheSame = (a: ScheduleAdjustment, b: ScheduleAdjustment): boolean =>
  a.mesocycleId === b.mesocycleId &&
  a.plannedSplitDayId === b.plannedSplitDayId &&
  a.occurredDate === b.occurredDate &&
  a.kind === b.kind &&
  (a.kind !== "muscle_group_override" ||
    (a.replacedMuscleGroupId === b.replacedMuscleGroupId &&
      a.substituteMuscleGroupId === b.substituteMuscleGroupId));

/**
 * The server never deletes one, so a double tap must not make two: refused (ALREADY_RECORDED) when
 * an own record says the same. A day cannot be skipped while a workout runs (DRAFT_EXISTS).
 */
export function addScheduleAdjustment(
  adjustment: ScheduleAdjustment,
  db?: LiftLabDb,
): DbResult<ScheduleAdjustmentRecord> {
  return withDb(db, "STORAGE_WRITE_FAILED", "save the skipped day", async (target) => {
    const invalid = findInvalidNumber({ adjustments: [adjustment] });
    if (invalid !== undefined) {
      return failure("INVALID_RECORD", `${invalid} is not a whole number.`);
    }
    const record: ScheduleAdjustmentRecord = {
      id: adjustment.id,
      status: "pending",
      createdAtEpochMs: adjustment.createdAtEpochMs,
      adjustment,
    };
    const { workouts, scheduleAdjustments } = target;
    return target.transaction("rw", [workouts, scheduleAdjustments], async () => {
      if (adjustment.kind === "skipped_day" && (await hasDraft(target))) {
        return failure("DRAFT_EXISTS", "Finish or discard the running workout first.");
      }
      const same = await scheduleAdjustments
        .filter(
          (own) =>
            own.status !== "rejected" &&
            own.id !== adjustment.id &&
            saysTheSame(own.adjustment, adjustment),
        )
        .count();
      if (same > 0) {
        return failure("ALREADY_RECORDED", "This is already recorded for today.");
      }
      await scheduleAdjustments.add(record);
      return ok(record);
    });
  });
}

/**
 * Replaces any earlier change of the same note or profile and queues it again. The version goes
 * above the one of that earlier change, so that the server never takes the older text for newer.
 */
export function putMetadataDelta(
  delta: MetadataDelta,
  db?: LiftLabDb,
): DbResult<MetadataDeltaRecord> {
  return withDb(db, "STORAGE_WRITE_FAILED", "save the change", (target) =>
    target.transaction("rw", target.metadataDeltas, async () => {
      const invalid = findInvalidNumber(
        delta.kind === "pinned_note" ? { notes: [delta.value] } : { profiles: [delta.value] },
      );
      if (invalid !== undefined) {
        return failure("INVALID_RECORD", `${invalid} is not a whole number.`);
      }
      const key = `${delta.kind}:${delta.value.id}`;
      const previous = await target.metadataDeltas.get(key);
      const version = Math.max(delta.value.version, (previous?.value.version ?? 0) + 1);
      const queued = { key, status: "pending", changeId: newUuidV7() } as const;
      const record: MetadataDeltaRecord =
        delta.kind === "pinned_note"
          ? { ...queued, kind: delta.kind, value: { ...delta.value, version } }
          : { ...queued, kind: delta.kind, value: { ...delta.value, version } };
      await target.metadataDeltas.put(record);
      return ok(record);
    }),
  );
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

function oldestFirst<T>(
  rows: readonly T[],
  time: (row: T) => number,
  id: (row: T) => string,
): readonly T[] {
  return [...rows].sort((a, b) => time(a) - time(b) || id(a).localeCompare(id(b)));
}

/** Call inside a transaction on the three tables. */
async function readByStatus(
  statuses: readonly LocalRecordStatus[],
  { workouts, scheduleAdjustments, metadataDeltas }: LiftLabDb,
): Promise<LocalRecords> {
  const wanted = [...statuses];
  const sessions = (await workouts.where("status").anyOf(wanted).toArray()).filter(
    (row): row is SessionRecord => row.status !== "draft",
  );
  const adjustments = await scheduleAdjustments.where("status").anyOf(wanted).toArray();
  const metadata = await metadataDeltas.where("status").anyOf(wanted).toArray();
  return {
    sessions: oldestFirst(
      sessions,
      (r) => r.startedAtEpochMs,
      (r) => r.id,
    ),
    adjustments: oldestFirst(
      adjustments,
      (r) => r.createdAtEpochMs,
      (r) => r.id,
    ),
    metadata: oldestFirst(
      metadata,
      (r) => r.value.updatedAtEpochMs,
      (r) => r.key,
    ),
  };
}

function listByStatus(
  statuses: readonly LocalRecordStatus[],
  db: LiftLabDb | undefined,
): DbResult<LocalRecords> {
  return withDb(db, "STORAGE_READ_FAILED", "read the local records", (target) =>
    target.transaction(
      "r",
      [target.workouts, target.scheduleAdjustments, target.metadataDeltas],
      async () => ok(await readByStatus(statuses, target)),
    ),
  );
}

/** Everything that waits for upload, each list oldest first. */
export function listPending(db?: LiftLabDb): DbResult<LocalRecords> {
  return listByStatus(["pending"], db);
}

export function listRejected(db?: LiftLabDb): DbResult<LocalRecords> {
  return listByStatus(["rejected"], db);
}

/** All records but the running workout. */
export function listLocalRecords(db?: LiftLabDb): DbResult<LocalRecords> {
  return listByStatus(["pending", "uploaded", "rejected"], db);
}

/** undefined: leave the record as it is. */
function settled(
  result: UploadItemResult,
): { readonly status: LocalRecordStatus; readonly rejection?: Rejection } | undefined {
  switch (result.status) {
    case "stored":
    case "already_stored":
    // The server holds a newer row, which the next bundle brings.
    case "kept_newer":
      return { status: "uploaded" };
    case "rejected":
      return { status: "rejected", rejection: { code: result.code, message: result.message } };
    case "unknown":
      return undefined;
  }
}

/**
 * Marks the pending records by their results, all or nothing. A metadata row changed since it was
 * read stays pending. Also used for items the phone itself refuses (status "rejected").
 */
export function applyUploadResults(outcome: UploadOutcome, db?: LiftLabDb): DbResult<null> {
  return withDb(db, "STORAGE_WRITE_FAILED", "record the upload results", (target) => {
    const { workouts, scheduleAdjustments, metadataDeltas } = target;
    return target.transaction("rw", [workouts, scheduleAdjustments, metadataDeltas], async () => {
      for (const result of outcome.sessions ?? []) {
        const change = settled(result);
        const row = await workouts.get(result.id);
        if (change !== undefined && row?.status === "pending") {
          await workouts.put({ ...row, ...change });
        }
      }
      for (const result of outcome.adjustments ?? []) {
        const change = settled(result);
        const row = await scheduleAdjustments.get(result.id);
        if (change !== undefined && row?.status === "pending") {
          await scheduleAdjustments.put({ ...row, ...change });
        }
      }
      for (const { record, result } of outcome.metadata ?? []) {
        const change = settled(result);
        const row = await metadataDeltas.get(record.key);
        if (change !== undefined && row?.status === "pending" && row.changeId === record.changeId) {
          await metadataDeltas.put({ ...row, ...change });
        }
      }
      return ok(null);
    });
  });
}

/** Removes a refused record; `id` is the key for metadata. Nothing else can be removed. */
export function removeRejected(
  kind: LocalRecordKind,
  id: string,
  db?: LiftLabDb,
): DbResult<string> {
  return withDb(db, "STORAGE_WRITE_FAILED", "remove the refused record", (target) => {
    const table =
      kind === "session"
        ? target.workouts
        : kind === "adjustment"
          ? target.scheduleAdjustments
          : target.metadataDeltas;
    return target.transaction("rw", table, async () => {
      const row: { readonly status: string } | undefined = await table.get(id);
      if (row?.status !== "rejected") {
        return failure("RECORD_NOT_FOUND", "There is no refused record with this id.");
      }
      await table.delete(id);
      return ok(id);
    });
  });
}

// ---------------------------------------------------------------------------
// Device settings
// ---------------------------------------------------------------------------

export function loadProgramChoice(db?: LiftLabDb): DbResult<string | undefined> {
  return withDb(db, "STORAGE_READ_FAILED", "load the program choice", async (target) => {
    const row = await target.appMeta.get(PROGRAM_CHOICE_META_KEY);
    return ok(row?.value);
  });
}

/** undefined removes the choice. */
export function saveProgramChoice(
  programId: string | undefined,
  db?: LiftLabDb,
): DbResult<string | undefined> {
  return withDb(db, "STORAGE_WRITE_FAILED", "save the program choice", async (target) => {
    if (programId === undefined) {
      await target.appMeta.delete(PROGRAM_CHOICE_META_KEY);
    } else {
      await target.appMeta.put({
        key: PROGRAM_CHOICE_META_KEY,
        value: programId,
        updatedAt: Date.now(),
      });
    }
    return ok(programId);
  });
}

/** This browser's id, made on first use. */
export function getDeviceId(db?: LiftLabDb): DbResult<string> {
  return withDb(db, "STORAGE_WRITE_FAILED", "read the device id", (target) =>
    target.transaction("rw", target.appMeta, async () => {
      const row = await target.appMeta.get(DEVICE_ID_META_KEY);
      if (row !== undefined) {
        return ok(row.value);
      }
      const id = newUuidV7();
      await target.appMeta.add({ key: DEVICE_ID_META_KEY, value: id, updatedAt: Date.now() });
      return ok(id);
    }),
  );
}

/** true for the first caller only: some browsers show a question each time they are asked. */
export function claimPersistRequest(db?: LiftLabDb): DbResult<boolean> {
  return withDb(db, "STORAGE_WRITE_FAILED", "remember the storage request", (target) =>
    target.transaction("rw", target.appMeta, async () => {
      if ((await target.appMeta.get(PERSIST_ASKED_META_KEY)) !== undefined) {
        return ok(false);
      }
      await target.appMeta.add({
        key: PERSIST_ASKED_META_KEY,
        value: "true",
        updatedAt: Date.now(),
      });
      return ok(true);
    }),
  );
}
