// One sync: upload everything that waits, oldest first, then download the bundle.
// Nothing here decides when to sync; that is the sync store.
import { err, ok, type Result } from "ws-error-typescript";
import { makeCatalogApiError } from "@/api/errorMap";
import {
  measureUpload,
  SYNC_MAX_ADJUSTMENTS,
  SYNC_MAX_BODY_BYTES,
  SYNC_MAX_METADATA,
  SYNC_MAX_SESSIONS,
  type SyncApiClient,
  type SyncApiError,
  type UploadItemResult,
  type UploadRequest,
  type UploadResults,
} from "@/api/syncClient";
import type {
  LiftLabDb,
  MetadataDeltaRecord,
  ScheduleAdjustmentRecord,
  SessionRecord,
} from "@/storage/db";
import {
  applyUploadResults,
  getDeviceId,
  type LocalRecords,
  listPending,
  loadDraft,
  loadProgramChoice,
  replaceBundle,
  startDownload,
  type UploadOutcome,
  type WorkoutDbError,
} from "@/storage/workoutDb";

export type SyncPhase = "idle" | "uploading" | "downloading";
export type SyncError = SyncApiError | WorkoutDbError;

export interface SyncFailure {
  readonly error: SyncError;
  /** The server refused the request: only the lifter or the next app start tries again. */
  readonly stopsRetries: boolean;
}

export interface SyncOutcome {
  /** false: another tab is syncing, so nothing was done here. */
  readonly ran: boolean;
  readonly failure: SyncFailure | null;
  /** Changes of notes and profiles that the server dropped for a newer one. */
  readonly keptNewer: readonly MetadataDeltaRecord[];
}

export interface SyncEngineOptions {
  readonly client: () => SyncApiClient;
  readonly db?: LiftLabDb | undefined;
  /** null where the browser has none (no HTTPS). */
  readonly locks?: Pick<LockManager, "request"> | null | undefined;
  /** How long "Sync Now" waits for another tab. */
  readonly lockWaitMs?: number | undefined;
  readonly onPhase?: ((phase: SyncPhase) => void) | undefined;
}

export interface SyncEngine {
  /** A call during a sync gets the running one. */
  run(options?: { readonly manual?: boolean }): Promise<SyncOutcome>;
}

const ENGINE_SOURCE = "sync.engine";
const LOCK_NAME = "lift-lab-sync";
const LOCK_WAIT_MS = 10_000;

type QueueItem = { readonly identity: string; readonly atEpochMs: number } & (
  | { readonly kind: "session"; readonly record: SessionRecord }
  | { readonly kind: "adjustment"; readonly record: ScheduleAdjustmentRecord }
  | { readonly kind: "metadata"; readonly record: MetadataDeltaRecord }
);

const KIND_LIMITS: Readonly<Record<QueueItem["kind"], number>> = {
  session: SYNC_MAX_SESSIONS,
  adjustment: SYNC_MAX_ADJUSTMENTS,
  metadata: SYNC_MAX_METADATA,
};

function toQueue(records: LocalRecords): readonly QueueItem[] {
  const items: readonly QueueItem[] = [
    ...records.sessions.map(
      (record): QueueItem => ({
        kind: "session",
        identity: `session:${record.id}`,
        atEpochMs: record.startedAtEpochMs,
        record,
      }),
    ),
    ...records.adjustments.map(
      (record): QueueItem => ({
        kind: "adjustment",
        identity: `adjustment:${record.id}`,
        atEpochMs: record.createdAtEpochMs,
        record,
      }),
    ),
    ...records.metadata.map(
      (record): QueueItem => ({
        kind: "metadata",
        // A change made during the upload is a new item.
        identity: `metadata:${record.key}:${record.changeId}`,
        atEpochMs: record.value.updatedAtEpochMs,
        record,
      }),
    ),
  ];
  return [...items].sort((a, b) => a.atEpochMs - b.atEpochMs);
}

interface SortedItems {
  readonly sessions: readonly SessionRecord[];
  readonly adjustments: readonly ScheduleAdjustmentRecord[];
  readonly notes: readonly (MetadataDeltaRecord & { readonly kind: "pinned_note" })[];
  readonly profiles: readonly (MetadataDeltaRecord & { readonly kind: "equipment_profile" })[];
}

function sortItems(items: readonly QueueItem[]): SortedItems {
  const metadata = items.flatMap((item) => (item.kind === "metadata" ? [item.record] : []));
  return {
    sessions: items.flatMap((item) => (item.kind === "session" ? [item.record] : [])),
    adjustments: items.flatMap((item) => (item.kind === "adjustment" ? [item.record] : [])),
    notes: metadata.flatMap((record) => (record.kind === "pinned_note" ? [record] : [])),
    profiles: metadata.flatMap((record) => (record.kind === "equipment_profile" ? [record] : [])),
  };
}

const toRequest = (deviceId: string, sorted: SortedItems): UploadRequest => ({
  deviceId,
  sessions: sorted.sessions.map((record) => record.session),
  adjustments: sorted.adjustments.map((record) => record.adjustment),
  notes: sorted.notes.map((record) => record.value),
  profiles: sorted.profiles.map((record) => record.value),
});

/** The client guarantees one result per item, in request order. */
function pairMetadata(
  sorted: SortedItems,
  results: Pick<UploadResults, "notes" | "profiles">,
): NonNullable<UploadOutcome["metadata"]> {
  const pair = (records: readonly MetadataDeltaRecord[], own: readonly UploadItemResult[]) =>
    records.flatMap((record, i) => {
      const result = own[i];
      return result === undefined ? [] : [{ record, result }];
    });
  return [...pair(sorted.notes, results.notes), ...pair(sorted.profiles, results.profiles)];
}

/** Why this item can never be uploaded, and its size otherwise. */
function checkItem(
  deviceId: string,
  item: QueueItem,
): Result<number, Pick<UploadItemResult, "code" | "message">> {
  const size = measureUpload(toRequest(deviceId, sortItems([item])));
  if (!size.ok) {
    return err({
      code: "not_sendable",
      message: `This entry holds a value that cannot be sent. ${size.error.message ?? ""}`.trim(),
    });
  }
  return size.value > SYNC_MAX_BODY_BYTES
    ? err({ code: "too_large", message: "This entry is too large to be sent." })
    : ok(size.value);
}

function rejectOnPhone(
  item: QueueItem,
  reason: Pick<UploadItemResult, "code" | "message">,
  db: LiftLabDb | undefined,
) {
  const result = (id: string): UploadItemResult => ({ id, status: "rejected", ...reason });
  switch (item.kind) {
    case "session":
      return applyUploadResults({ sessions: [result(item.record.id)] }, db);
    case "adjustment":
      return applyUploadResults({ adjustments: [result(item.record.id)] }, db);
    case "metadata":
      return applyUploadResults(
        { metadata: [{ record: item.record, result: result(item.record.value.id) }] },
        db,
      );
  }
}

/** The oldest items that fit into one request. Sizes add up to at least the real size. */
function takeBatch(
  queue: readonly QueueItem[],
  sizes: ReadonlyMap<string, number>,
  maxItems: number,
): readonly QueueItem[] {
  const counts = { session: 0, adjustment: 0, metadata: 0 };
  let bytes = 0;
  const batch: QueueItem[] = [];
  for (const item of queue) {
    bytes += sizes.get(item.identity) ?? 0;
    counts[item.kind] += 1;
    if (
      batch.length >= maxItems ||
      bytes > SYNC_MAX_BODY_BYTES ||
      counts[item.kind] > KIND_LIMITS[item.kind]
    ) {
      break;
    }
    batch.push(item);
  }
  return batch;
}

const httpStatusOf = (error: SyncError): number | undefined =>
  "httpStatus" in error ? error.httpStatus : undefined;

const isTooLarge = (error: SyncError): boolean =>
  error.code === "PAYLOAD_TOO_LARGE" || httpStatusOf(error) === 413;

const isTimeout = (error: SyncError): boolean =>
  error.code === "TIMEOUT" || httpStatusOf(error) === 504;

function toFailure(error: SyncError): SyncFailure {
  const status = httpStatusOf(error) ?? 0;
  return { error, stopsRetries: status >= 400 && status < 500 && !isTooLarge(error) };
}

const isAbort = (cause: unknown): boolean =>
  cause instanceof DOMException && (cause.name === "AbortError" || cause.name === "TimeoutError");

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { db } = options;
  const setPhase = (phase: SyncPhase): void => options.onPhase?.(phase);
  let running: Promise<SyncOutcome> | null = null;
  /** Most items per request; smaller after a timeout until an upload went through. */
  let maxItems = Number.POSITIVE_INFINITY;

  async function upload(keptNewer: MetadataDeltaRecord[]): Promise<SyncFailure | null> {
    const sizes = new Map<string, number>();
    /** Answered, or set aside: nothing is sent twice in one sync, so it always ends. */
    const handled = new Set<string>();
    let failure: SyncFailure | null = null;

    // Reads the queue again for every batch: the lifter may add to it meanwhile.
    for (;;) {
      const pending = await listPending(db);
      if (!pending.ok) {
        return toFailure(pending.error);
      }
      const waiting = toQueue(pending.value).filter((item) => !handled.has(item.identity));
      if (waiting.length === 0) {
        maxItems = Number.POSITIVE_INFINITY;
        return failure;
      }
      const device = await getDeviceId(db);
      if (!device.ok) {
        return toFailure(device.error);
      }
      const deviceId = device.value;
      const queue: QueueItem[] = [];
      for (const item of waiting) {
        if (!sizes.has(item.identity)) {
          const size = checkItem(deviceId, item);
          if (!size.ok) {
            const applied = await rejectOnPhone(item, size.error, db);
            if (!applied.ok) {
              return toFailure(applied.error);
            }
            handled.add(item.identity);
            continue;
          }
          sizes.set(item.identity, size.value);
        }
        queue.push(item);
      }
      const batch = takeBatch(queue, sizes, maxItems);
      if (batch.length === 0) {
        // All of them were refused here; the queue is read once more.
        continue;
      }

      setPhase("uploading");
      const sorted = sortItems(batch);
      const sent = await options.client().upload(toRequest(deviceId, sorted));
      if (!sent.ok) {
        const smaller = Math.max(1, Math.floor(batch.length / 2));
        if (isTooLarge(sent.error)) {
          if (batch.length === 1) {
            // Within the server's limit, so something between refused it. That can change:
            // keep the item, and let the others through.
            failure = toFailure(sent.error);
            for (const item of batch) {
              handled.add(item.identity);
            }
          }
          maxItems = smaller;
          continue;
        }
        if (isTimeout(sent.error)) {
          maxItems = smaller;
        }
        return toFailure(sent.error);
      }

      const metadata = pairMetadata(sorted, sent.value);
      const applied = await applyUploadResults(
        { sessions: sent.value.sessions, adjustments: sent.value.adjustments, metadata },
        db,
      );
      if (!applied.ok) {
        return toFailure(applied.error);
      }
      for (const item of batch) {
        handled.add(item.identity);
      }
      keptNewer.push(
        ...metadata.flatMap(({ record, result }) =>
          result.status === "kept_newer" ? [record] : [],
        ),
      );
      const results = [
        ...sent.value.sessions,
        ...sent.value.adjustments,
        ...metadata.map(({ result }) => result),
      ];
      if (results.length < batch.length || results.some(({ status }) => status === "unknown")) {
        failure = toFailure(
          makeCatalogApiError({
            code: "DECODE_ERROR",
            message:
              "The server's answer was not clear for every entry. Those entries stay on this device.",
            source: ENGINE_SOURCE,
          }),
        );
      }
    }
  }

  async function download(): Promise<SyncFailure | null> {
    // Targets and history must not change under a running workout.
    const before = await loadDraft(db);
    if (!before.ok) {
      return toFailure(before.error);
    }
    if (before.value !== null) {
      return null;
    }
    const choice = await loadProgramChoice(db);
    if (!choice.ok) {
      return toFailure(choice.error);
    }
    // Before the request: only what is uploaded by now is sure to be in the answer.
    const start = await startDownload(db);
    if (!start.ok) {
      return toFailure(start.error);
    }
    setPhase("downloading");
    const answer = await options.client().hydrate(choice.value);
    if (!answer.ok) {
      return toFailure(answer.error);
    }
    const stored = await replaceBundle(answer.value.bytes, start.value, db);
    // BUNDLE_CONFLICT: another tab stored a bundle meanwhile, which is as good.
    // DRAFT_EXISTS: a workout was started meanwhile; the download follows after it.
    return stored.ok ||
      stored.error.code === "BUNDLE_CONFLICT" ||
      stored.error.code === "DRAFT_EXISTS"
      ? null
      : toFailure(stored.error);
  }

  async function syncOnce(): Promise<SyncOutcome> {
    const keptNewer: MetadataDeltaRecord[] = [];
    let failure: SyncFailure | null;
    try {
      failure = (await upload(keptNewer)) ?? (await download());
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "Unknown failure";
      failure = toFailure(
        makeCatalogApiError({
          code: "UNKNOWN_ERROR",
          message: `The sync failed: ${detail}`,
          source: ENGINE_SOURCE,
        }),
      );
    }
    return { ran: true, failure, keptNewer };
  }

  async function withLock(manual: boolean): Promise<SyncOutcome> {
    const { locks } = options;
    if (locks === null || locks === undefined) {
      return syncOnce();
    }
    if (!manual) {
      return locks.request(LOCK_NAME, { ifAvailable: true }, (lock) =>
        lock === null ? { ran: false, failure: null, keptNewer: [] } : syncOnce(),
      );
    }
    try {
      const signal = AbortSignal.timeout(options.lockWaitMs ?? LOCK_WAIT_MS);
      return await locks.request(LOCK_NAME, { signal }, () => syncOnce());
    } catch (cause) {
      if (!isAbort(cause)) {
        throw cause;
      }
      // A tab that the phone put to sleep can hold the lock for hours. Two syncs at once do
      // no harm, a button that does nothing does.
      return syncOnce();
    }
  }

  return {
    run({ manual = false } = {}) {
      running ??= withLock(manual).finally(() => {
        running = null;
        setPhase("idle");
      });
      return running;
    },
  };
}
