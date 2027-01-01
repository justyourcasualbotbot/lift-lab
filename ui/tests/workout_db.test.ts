import "fake-indexeddb/auto";
import { toBinary } from "@bufbuild/protobuf";
import Dexie from "dexie";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isErr, isOk, type Result, type WsError } from "ws-error-typescript";
import { toProtoHydrationBundle } from "@/api/protoMapping";
import type { UploadItemResult, UploadStatus } from "@/api/syncClient";
import type { PinnedNote } from "@/api/types";
import type { ScheduleAdjustment, WorkoutDraft, WorkoutSession } from "@/api/workoutTypes";
import { HydrationBundleSchema } from "@/generated/proto/sync_api_pb";
import {
  getStorageSummary,
  LiftLabDb,
  loadCachedUiConfig,
  loadShellPreferences,
} from "@/storage/db";
import { localDate, newUuidV7 } from "@/storage/ids";
import {
  addScheduleAdjustment,
  applyUploadResults,
  createDraft,
  discardDraft,
  finishDraft,
  getDeviceId,
  listLocalRecords,
  listPending,
  listRejected,
  loadBundle,
  loadDraft,
  loadProgramChoice,
  putMetadataDelta,
  removeRejected,
  replaceBundle,
  saveDraft,
  saveProgramChoice,
  startDownload,
} from "@/storage/workoutDb";

let dbCount = 0;
const opened: LiftLabDb[] = [];

function openTab(name: string): LiftLabDb {
  const db = new LiftLabDb(name);
  opened.push(db);
  return db;
}

function freshName(): string {
  dbCount += 1;
  return `workout-db-${dbCount}`;
}

const freshDb = (): LiftLabDb => openTab(freshName());

afterEach(() => {
  vi.restoreAllMocks();
  for (const db of opened.splice(0)) {
    db.close();
  }
});

function value<T>(result: Result<T, WsError>): T {
  if (!isOk(result)) {
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function code(result: Result<unknown, WsError>): string {
  return isErr(result) ? result.error.code : "ok";
}

function draft(id = "s-1"): WorkoutDraft {
  return {
    id,
    userId: "",
    mesocycleId: "meso-1",
    splitDayId: "day-1",
    phaseTag: "initial",
    startedAtEpochMs: 1000,
    deviceId: "dev-1",
    contextTags: [],
    exercises: [],
    notes: [],
    timerState: { phase: "idle" },
  };
}

function session(id: string, startedAtEpochMs = 1000): WorkoutSession {
  return {
    id,
    userId: "",
    mesocycleId: "meso-1",
    splitDayId: "day-1",
    phaseTag: "initial",
    startedAtEpochMs,
    completedAtEpochMs: startedAtEpochMs + 1,
    deviceId: "dev-1",
    syncStatus: "pending_sync",
    contextTags: [],
    exercises: [],
    notes: [],
  };
}

function adjustment(id: string, createdAtEpochMs = 1000): ScheduleAdjustment {
  return {
    id,
    userId: "",
    mesocycleId: "meso-1",
    plannedSplitDayId: `day-${id}`,
    occurredDate: "2027-01-01",
    kind: "skipped_day",
    resolutionMode: "shift_schedule",
    applyToFutureProposalFlag: false,
    createdAtEpochMs,
  };
}

function note(id: string, content = "cue", updatedAtEpochMs = 1000): PinnedNote {
  return {
    id,
    userId: "",
    exerciseRefId: "ex-1",
    content,
    status: "active",
    updatedAtEpochMs,
    version: 1,
  };
}

const result = (id: string, status: UploadStatus): UploadItemResult => ({
  id,
  status,
  code: status === "rejected" ? "validation_failed" : "",
  message: status === "rejected" ? "bad" : "",
});

function bundleBytes(hydrationEpochMs: number): Uint8Array {
  return toBinary(
    HydrationBundleSchema,
    toProtoHydrationBundle({
      hydrationEpochMs,
      activePrograms: [],
      masterExercises: [],
      overlays: [],
      equipmentProfiles: [],
      pinnedNotes: [],
      muscleGroups: [],
      exerciseHistory: [],
      historyTruncated: false,
      muscleGroupBalance: [],
      recentSessions: [],
    }),
  );
}

const uploaded = async (db: LiftLabDb) => value(await startDownload(db)).shown;

/** Downloads once, as the engine does. */
async function download(db: LiftLabDb, hydrationEpochMs: number): Promise<void> {
  const start = value(await startDownload(db));
  value(await replaceBundle(bundleBytes(hydrationEpochMs), start, db));
}

async function addFinished(db: LiftLabDb, id: string, startedAtEpochMs = 1000): Promise<void> {
  const created = value(await createDraft({ ...draft(id), startedAtEpochMs }, db));
  value(await finishDraft(session(id, startedAtEpochMs), created.revision, db));
}

describe("upgrade from version 1", () => {
  it("keeps the old data and replaces pendingQueue with the new tables", async () => {
    const name = freshName();
    const old = new Dexie(name);
    old.version(1).stores({
      appMeta: "key",
      cachedConfigs: "id",
      pendingQueue: "++seq, id, kind, status, createdAt",
    });
    await old.table("appMeta").put({ key: "shell_preferences", value: "{}", updatedAt: 1 });
    await old.table("cachedConfigs").put({ id: "ui_runtime_config", config: {}, cachedAt: 2 });
    await old.table("pendingQueue").add({ id: "q", kind: "k", status: "pending", createdAt: 3 });
    old.close();

    const db = openTab(name);
    await db.open();

    expect([...db.backendDB().objectStoreNames].sort()).toEqual([
      "appMeta",
      "cachedConfigs",
      "hydration",
      "metadataDeltas",
      "scheduleAdjustments",
      "workouts",
    ]);
    expect((await db.appMeta.get("shell_preferences"))?.updatedAt).toBe(1);
    expect((await db.cachedConfigs.get("ui_runtime_config"))?.cachedAt).toBe(2);
    expect(value(await getStorageSummary(db)).pendingQueueCount).toBe(0);
  });

  it("reports an upgrade blocked by an old tab, writes nothing later, and recovers", async () => {
    const name = freshName();
    const oldTab = await new Promise<IDBDatabase>((resolve, reject) => {
      // Dexie's version 1 is version 10 of IndexedDB. This connection never closes by itself.
      const open = indexedDB.open(name, 10);
      open.onupgradeneeded = () => {
        open.result.createObjectStore("appMeta", { keyPath: "key" });
        open.result.createObjectStore("cachedConfigs", { keyPath: "id" });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const db = openTab(name);

    expect(code(await createDraft(draft(), db))).toBe("STORAGE_BLOCKED");
    expect(code(await loadDraft(db))).toBe("STORAGE_BLOCKED");
    // The app start waits for these.
    expect(code(await loadShellPreferences(db))).toBe("STORAGE_BLOCKED");
    expect(code(await loadCachedUiConfig(db))).toBe("STORAGE_BLOCKED");
    expect(code(await getStorageSummary(db))).toBe("STORAGE_BLOCKED");

    oldTab.close();
    await db.open();
    expect(value(await loadDraft(db))).toBeNull();
    expect(code(await createDraft(draft(), db))).toBe("ok");
    // A later open is not taken for a blocked one.
    db.close();
    expect(value(await loadDraft(db))?.id).toBe("s-1");
  });

  it("reports a full disk while opening", async () => {
    const db = freshDb();
    vi.spyOn(db, "open").mockReturnValue(
      Dexie.Promise.reject(new DOMException("disk full", "QuotaExceededError")),
    );
    expect(code(await createDraft(draft(), db))).toBe("STORAGE_QUOTA_EXCEEDED");
  });

  it("writes with strict durability", async () => {
    // Before opening: Dexie may keep its own reference to the method.
    const transaction = vi.spyOn(IDBDatabase.prototype, "transaction");
    const db = freshDb();
    value(await createDraft(draft(), db));
    const writes = transaction.mock.calls.filter((call) => call[1] === "readwrite");
    expect(writes.length).toBeGreaterThan(0);
    for (const call of writes) {
      expect(call[2]).toEqual({ durability: "strict" });
    }
  });
});

describe("running workout", () => {
  it("survives a reload with its revision and UI states", async () => {
    const name = freshName();
    const first = openTab(name);
    const created = value(await createDraft(draft(), first));
    value(await saveDraft({ ...draft(), accordionState: { active: 1 } }, created.revision, first));
    first.close();

    const row = value(await loadDraft(openTab(name)));
    expect(row?.revision).toBe(2);
    expect(row?.draft.accordionState).toEqual({ active: 1 });
    expect(row?.draft.timerState).toEqual({ phase: "idle" });
  });

  it("allows one draft, also when two tabs start at once", async () => {
    const name = freshName();
    const results = await Promise.all([
      createDraft(draft("a"), openTab(name)),
      createDraft(draft("b"), openTab(name)),
    ]);
    expect(results.map(code).sort()).toEqual(["DRAFT_EXISTS", "ok"]);
  });

  it("refuses the slower of two tabs", async () => {
    const name = freshName();
    const [a, b] = [openTab(name), openTab(name)];
    value(await createDraft(draft(), a));
    value(await saveDraft({ ...draft(), contextTags: ["a"] }, 1, a));

    expect(code(await saveDraft({ ...draft(), contextTags: ["b"] }, 1, b))).toBe("DRAFT_CONFLICT");
    expect(code(await finishDraft(session("s-1"), 1, b))).toBe("DRAFT_CONFLICT");
    expect(code(await discardDraft("s-1", 1, b))).toBe("DRAFT_CONFLICT");
    expect(value(await loadDraft(b))?.draft.contextTags).toEqual(["a"]);
  });

  it("finishes into a pending workout that a late save cannot turn back", async () => {
    const db = freshDb();
    value(await createDraft(draft(), db));
    value(await finishDraft(session("s-1"), 1, db));

    expect(value(await loadDraft(db))).toBeNull();
    expect(value(await listPending(db)).sessions.map((r) => r.session)).toEqual([session("s-1")]);
    expect(code(await saveDraft(draft(), 2, db))).toBe("DRAFT_CONFLICT");
    expect(code(await discardDraft("s-1", 2, db))).toBe("DRAFT_CONFLICT");
    expect(code(await saveDraft(draft("gone"), 1, db))).toBe("DRAFT_NOT_FOUND");
  });

  it("keeps the draft when the finish has no completion time", async () => {
    const db = freshDb();
    value(await createDraft(draft(), db));
    const { completedAtEpochMs: _, ...running } = session("s-1");
    expect(code(await finishDraft(running, 1, db))).toBe("INVALID_RECORD");
    expect(value(await loadDraft(db))?.revision).toBe(1);
  });

  it("discards on request", async () => {
    const db = freshDb();
    value(await createDraft(draft(), db));
    value(await discardDraft("s-1", 1, db));
    expect(value(await loadDraft(db))).toBeNull();
  });

  it("reports a full disk and keeps the last saved state", async () => {
    const db = freshDb();
    value(await createDraft(draft(), db));
    db.workouts.hook("updating", () => {
      throw new DOMException("disk full", "QuotaExceededError");
    });
    const saved = await saveDraft({ ...draft(), contextTags: ["x"] }, 1, db);
    expect(code(saved)).toBe("STORAGE_QUOTA_EXCEEDED");
    expect(value(await loadDraft(db))?.revision).toBe(1);
  });
});

describe("queue", () => {
  it("lists pending records oldest first and counts only them", async () => {
    const db = freshDb();
    await addFinished(db, "late", 3000);
    await addFinished(db, "early", 2000);
    value(await addScheduleAdjustment(adjustment("a-late", 20), db));
    value(await addScheduleAdjustment(adjustment("a-early", 10), db));
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n-late", "c", 2) }, db));
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n-early", "c", 1) }, db));
    value(await createDraft(draft("running"), db));

    const pending = value(await listPending(db));
    expect(pending.sessions.map((r) => r.id)).toEqual(["early", "late"]);
    expect(pending.adjustments.map((r) => r.id)).toEqual(["a-early", "a-late"]);
    expect(pending.metadata.map((r) => r.value.id)).toEqual(["n-early", "n-late"]);
    expect(value(await getStorageSummary(db)).pendingQueueCount).toBe(6);

    value(await applyUploadResults({ sessions: [result("early", "stored")] }, db));
    expect(value(await getStorageSummary(db)).pendingQueueCount).toBe(5);
  });

  it("does not overwrite a skipped day with the same id", async () => {
    const db = freshDb();
    value(await addScheduleAdjustment(adjustment("a"), db));
    expect(code(await addScheduleAdjustment(adjustment("a", 5), db))).toBe("RECORD_EXISTS");
    expect(value(await listPending(db)).adjustments[0]?.createdAtEpochMs).toBe(1000);
  });

  it("records the same skipped day once, also from two tabs at once", async () => {
    const name = freshName();
    const [a, b] = [openTab(name), openTab(name)];
    const skip = { ...adjustment("a"), plannedSplitDayId: "day" };
    const again = { ...skip, id: "b", resolutionMode: "skip_and_continue" } as const;
    const results = await Promise.all([
      addScheduleAdjustment(skip, a),
      addScheduleAdjustment(again, b),
    ]);
    expect(results.map(code).sort()).toEqual(["ALREADY_RECORDED", "ok"]);
    // An uploaded one counts too, a refused one does not.
    const id = value(await listPending(a)).adjustments[0]?.id ?? "";
    value(await applyUploadResults({ adjustments: [result(id, "stored")] }, a));
    const third = { ...skip, id: "c" };
    expect(code(await addScheduleAdjustment(third, a))).toBe("ALREADY_RECORDED");
    for (const other of [
      { mesocycleId: "meso-2" },
      { plannedSplitDayId: "other" },
      { occurredDate: "2027-01-02" },
    ]) {
      const own = { ...skip, ...other, id: JSON.stringify(other) };
      expect(code(await addScheduleAdjustment(own, a))).toBe("ok");
    }
  });

  it("lets a refused skipped day be recorded again", async () => {
    const db = freshDb();
    const skip = { ...adjustment("a"), plannedSplitDayId: "day" };
    value(await addScheduleAdjustment(skip, db));
    value(await applyUploadResults({ adjustments: [result("a", "rejected")] }, db));
    expect(code(await addScheduleAdjustment({ ...skip, id: "b" }, db))).toBe("ok");
  });

  it("records each muscle group change once, also during a workout", async () => {
    const db = freshDb();
    value(await createDraft(draft(), db));
    const change = {
      ...adjustment("a"),
      plannedSplitDayId: "day",
      kind: "muscle_group_override",
      resolutionMode: "replace_muscle_group",
      replacedMuscleGroupId: "chest",
      substituteMuscleGroupId: "back",
    } as const;
    const add = async (id: string, fields: object = {}) =>
      code(await addScheduleAdjustment({ ...change, ...fields, id }, db));
    expect(await add("a")).toBe("ok");
    expect(await add("b")).toBe("ALREADY_RECORDED");
    expect(await add("c", { replacedMuscleGroupId: "arms" })).toBe("ok");
    expect(await add("d", { substituteMuscleGroupId: "legs" })).toBe("ok");
  });

  it("skips no day while a workout runs", async () => {
    const db = freshDb();
    const created = value(await createDraft(draft(), db));
    expect(code(await addScheduleAdjustment(adjustment("a"), db))).toBe("DRAFT_EXISTS");
    value(await finishDraft(session("s-1"), created.revision, db));
    expect(code(await addScheduleAdjustment(adjustment("a"), db))).toBe("ok");
  });

  it("keeps one row per note, the newest change", async () => {
    const db = freshDb();
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n", "old") }, db));
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n", "new") }, db));
    const rows = value(await listPending(db)).metadata;
    expect(rows.map((r) => [r.key, r.value])).toEqual([
      ["pinned_note:n", { ...note("n", "new"), version: 2 }],
    ]);
  });

  it("never lets a later change have a lower version", async () => {
    const db = freshDb();
    const put = async (version: number) =>
      value(await putMetadataDelta({ kind: "pinned_note", value: { ...note("n"), version } }, db))
        .value.version;
    expect(await put(7)).toBe(7);
    expect(await put(6)).toBe(8);
    expect(await put(12)).toBe(12);
  });

  it("forgets an old refusal when the note is changed again", async () => {
    const db = freshDb();
    const sent = value(await putMetadataDelta({ kind: "pinned_note", value: note("n") }, db));
    const refused = { metadata: [{ record: sent, result: result("n", "rejected") }] };
    value(await applyUploadResults(refused, db));
    // A late answer to the same upload does not undo the refusal.
    const late = { metadata: [{ record: sent, result: result("n", "stored") }] };
    value(await applyUploadResults(late, db));
    expect(value(await listRejected(db)).metadata).toHaveLength(1);
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n", "better") }, db));
    expect(value(await listPending(db)).metadata[0]).not.toHaveProperty("rejection");
  });

  it("refuses times and versions that would be sent as 0", async () => {
    const db = freshDb();
    const bad = { ...note("n"), version: Number.NaN };
    expect(code(await putMetadataDelta({ kind: "pinned_note", value: bad }, db))).toBe(
      "INVALID_RECORD",
    );
    const badProfile = {
      id: "p",
      userId: "",
      exerciseRefId: "ex-1",
      profileName: "Rack",
      isDefault: false,
      attributes: { customKv: {} },
      loadIncrementKg: 2.5,
      updatedAtEpochMs: Number.NaN,
      version: 1,
    };
    expect(code(await putMetadataDelta({ kind: "equipment_profile", value: badProfile }, db))).toBe(
      "INVALID_RECORD",
    );
    expect(code(await addScheduleAdjustment(adjustment("a", 1.5), db))).toBe("INVALID_RECORD");
    value(await createDraft(draft(), db));
    const broken = { ...session("s-1"), completedAtEpochMs: Number.NaN };
    expect(code(await finishDraft(broken, 1, db))).toBe("INVALID_RECORD");
    expect(value(await loadDraft(db))?.revision).toBe(1);
  });

  it("applies every status", async () => {
    const db = freshDb();
    const statuses: readonly UploadStatus[] = [
      "stored",
      "already_stored",
      "kept_newer",
      "rejected",
      "unknown",
    ];
    for (const status of statuses) {
      value(await addScheduleAdjustment(adjustment(status), db));
      await addFinished(db, status);
    }
    value(
      await applyUploadResults(
        {
          sessions: statuses.map((s) => result(s, s)),
          adjustments: statuses.map((s) => result(s, s)),
        },
        db,
      ),
    );

    for (const key of ["sessions", "adjustments"] as const) {
      const ids = (rows: readonly { readonly id: string }[]) => rows.map((r) => r.id).sort();
      expect(ids((await uploaded(db))[key])).toEqual(["already_stored", "kept_newer", "stored"]);
      expect(ids(value(await listPending(db))[key])).toEqual(["unknown"]);
      expect(value(await listRejected(db))[key].map((r) => r.rejection)).toEqual([
        { code: "validation_failed", message: "bad" },
      ]);
    }
  });

  it("leaves a note pending that changed during the upload", async () => {
    const db = freshDb();
    const sent = value(
      await putMetadataDelta({ kind: "pinned_note", value: note("n", "sent") }, db),
    );
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n", "newer") }, db));
    value(
      await applyUploadResults({ metadata: [{ record: sent, result: result("n", "stored") }] }, db),
    );
    expect(value(await listPending(db)).metadata.map((r) => r.status)).toEqual(["pending"]);
  });

  it("does not take the answer to an old upload for a change made since", async () => {
    const name = freshName();
    const [a, b] = [openTab(name), openTab(name)];
    const sent = value(await putMetadataDelta({ kind: "pinned_note", value: note("n") }, a));
    const answer = { metadata: [{ record: sent, result: result("n", "stored") }] };
    // Tab B uploads the same row and downloads, which deletes it. Then the note is changed.
    value(await applyUploadResults(answer, b));
    await download(b, 5);
    expect(value(await listLocalRecords(b)).metadata).toEqual([]);
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n", "newer") }, b));
    // Only now tab A gets its answer.
    value(await applyUploadResults(answer, a));
    expect(value(await listPending(a)).metadata.map((r) => r.value)).toMatchObject([
      { content: "newer" },
    ]);
  });

  it("applies the results all or nothing", async () => {
    const db = freshDb();
    await addFinished(db, "s");
    value(await addScheduleAdjustment(adjustment("a"), db));
    db.scheduleAdjustments.hook("updating", () => {
      throw new Error("boom");
    });
    const applied = await applyUploadResults(
      { sessions: [result("s", "stored")], adjustments: [result("a", "stored")] },
      db,
    );
    expect(code(applied)).toBe("STORAGE_WRITE_FAILED");
    expect(value(await listPending(db)).sessions).toHaveLength(1);
  });

  it("lets a late result or bundle change only records in the expected state", async () => {
    const db = freshDb();
    await addFinished(db, "s");
    value(await addScheduleAdjustment(adjustment("a"), db));
    const waiting = value(await listPending(db));
    value(await replaceBundle(bundleBytes(5), { shown: waiting, downloadId: null }, db));
    expect(value(await listPending(db)).sessions).toHaveLength(1);
    expect(value(await listPending(db)).adjustments).toHaveLength(1);

    const refused = { sessions: [result("s", "rejected")], adjustments: [result("a", "rejected")] };
    value(await applyUploadResults(refused, db));
    const late = { sessions: [result("s", "stored")], adjustments: [result("a", "stored")] };
    value(await applyUploadResults(late, db));
    expect(value(await listRejected(db)).sessions).toHaveLength(1);
    expect(value(await listRejected(db)).adjustments).toHaveLength(1);
  });

  it("removes refused records only", async () => {
    const db = freshDb();
    await addFinished(db, "bad");
    await addFinished(db, "waiting");
    value(await createDraft(draft("running"), db));
    const delta = value(await putMetadataDelta({ kind: "pinned_note", value: note("n") }, db));
    value(
      await applyUploadResults(
        {
          sessions: [result("bad", "rejected")],
          metadata: [{ record: delta, result: result("n", "rejected") }],
        },
        db,
      ),
    );

    expect(code(await removeRejected("session", "waiting", db))).toBe("RECORD_NOT_FOUND");
    expect(code(await removeRejected("session", "running", db))).toBe("RECORD_NOT_FOUND");
    value(await removeRejected("session", "bad", db));
    value(await removeRejected("metadata", delta.key, db));
    const left = value(await listLocalRecords(db));
    expect(left.sessions.map((r) => r.id)).toEqual(["waiting"]);
    expect(left.metadata).toEqual([]);
    expect(value(await loadDraft(db))?.id).toBe("running");
  });
});

describe("downloaded bundle", () => {
  async function uploadedRecords(db: LiftLabDb): Promise<void> {
    await addFinished(db, "done");
    value(await addScheduleAdjustment(adjustment("a"), db));
    const delta = value(await putMetadataDelta({ kind: "pinned_note", value: note("n") }, db));
    value(
      await applyUploadResults(
        {
          sessions: [result("done", "stored")],
          adjustments: [result("a", "stored")],
          metadata: [{ record: delta, result: result("n", "stored") }],
        },
        db,
      ),
    );
  }

  it("is nothing downloaded when missing or unreadable", async () => {
    const db = freshDb();
    expect(value(await loadBundle(db))).toBeNull();
    const row = { id: "current", downloadId: "d", storedAtEpochMs: 1 } as const;
    await db.hydration.put({ ...row, bytes: new Uint8Array([9, 9, 9]) });
    expect(value(await loadBundle(db))).toBeNull();
    await db.hydration.put({ ...row, bytes: "text" as never });
    expect(value(await loadBundle(db))).toBeNull();
    // The next download replaces it.
    await download(db, 5);
    expect(value(await loadBundle(db))?.bundle.hydrationEpochMs).toBe(5);
  });

  it("is replaced as a whole and deletes what it shows", async () => {
    const db = freshDb();
    await uploadedRecords(db);
    const start = value(await startDownload(db));
    // Uploaded after the request: this bundle cannot show it.
    await addFinished(db, "after");
    value(await applyUploadResults({ sessions: [result("after", "stored")] }, db));
    await addFinished(db, "waiting");

    value(await replaceBundle(bundleBytes(5), start, db));

    expect(value(await loadBundle(db))?.bundle.hydrationEpochMs).toBe(5);
    const left = value(await listLocalRecords(db));
    expect(left.sessions.map((r) => r.id)).toEqual(["after", "waiting"]);
    expect(left.adjustments).toEqual([]);
    expect(left.metadata).toEqual([]);
  });

  it("does not delete a note changed or a record queued again since it was listed", async () => {
    const db = freshDb();
    await uploadedRecords(db);
    const start = value(await startDownload(db));
    value(await putMetadataDelta({ kind: "pinned_note", value: note("n", "newer") }, db));
    value(await replaceBundle(bundleBytes(5), start, db));
    expect(value(await listPending(db)).metadata).toHaveLength(1);
  });

  it("does not delete a note that was changed and uploaded again since it was listed", async () => {
    const db = freshDb();
    await uploadedRecords(db);
    const start = value(await startDownload(db));
    const newer = value(
      await putMetadataDelta({ kind: "pinned_note", value: note("n", "newer") }, db),
    );
    const answer = { metadata: [{ record: newer, result: result("n", "stored") }] };
    value(await applyUploadResults(answer, db));
    value(await replaceBundle(bundleBytes(5), start, db));
    expect((await uploaded(db)).metadata.map((r) => r.value)).toMatchObject([{ content: "newer" }]);
  });

  it("does not replace the bundle under a running workout", async () => {
    const db = freshDb();
    await download(db, 5);
    const start = value(await startDownload(db));
    const created = value(await createDraft(draft(), db));
    expect(code(await replaceBundle(bundleBytes(6), start, db))).toBe("DRAFT_EXISTS");
    expect(value(await loadBundle(db))?.bundle.hydrationEpochMs).toBe(5);
    value(await discardDraft("s-1", created.revision, db));
    expect(code(await replaceBundle(bundleBytes(6), start, db))).toBe("ok");
  });

  it("refuses a bundle when another tab stored one since the request", async () => {
    const name = freshName();
    const [a, b] = [openTab(name), openTab(name)];
    await download(a, 5);
    const slow = value(await startDownload(a));
    await uploadedRecords(b);
    await download(b, 9);
    expect(code(await replaceBundle(bundleBytes(7), slow, a))).toBe("BUNDLE_CONFLICT");
    expect(value(await loadBundle(a))?.bundle.hydrationEpochMs).toBe(9);
    // An older server time alone is no reason: its clock may have been set back.
    await download(a, 7);
    expect(value(await loadBundle(a))?.bundle.hydrationEpochMs).toBe(7);
  });

  it("keeps the old bundle and the records when the new one is unreadable", async () => {
    const db = freshDb();
    await download(db, 5);
    await uploadedRecords(db);
    const start = value(await startDownload(db));
    expect(code(await replaceBundle(new Uint8Array(), start, db))).toBe("BUNDLE_INVALID");
    expect(value(await loadBundle(db))?.bundle.hydrationEpochMs).toBe(5);
    expect((await uploaded(db)).sessions).toHaveLength(1);
  });

  it("stores and deletes all or nothing", async () => {
    const db = freshDb();
    await download(db, 5);
    await uploadedRecords(db);
    const start = value(await startDownload(db));
    db.scheduleAdjustments.hook("deleting", () => {
      throw new Error("boom");
    });
    expect(code(await replaceBundle(bundleBytes(6), start, db))).toBe("STORAGE_WRITE_FAILED");
    expect(value(await loadBundle(db))?.bundle.hydrationEpochMs).toBe(5);
    expect((await uploaded(db)).sessions).toHaveLength(1);
  });
});

describe("device settings and ids", () => {
  it("keeps one device id, also when two tabs ask first", async () => {
    const name = freshName();
    const ids = await Promise.all([getDeviceId(openTab(name)), getDeviceId(openTab(name))]);
    const [first, second] = ids.map(value);
    expect(first).toBe(second);
    expect(value(await getDeviceId(openTab(name)))).toBe(first);
  });

  it("saves and removes the program choice", async () => {
    const db = freshDb();
    expect(value(await loadProgramChoice(db))).toBeUndefined();
    value(await saveProgramChoice("prog-1", db));
    expect(value(await loadProgramChoice(db))).toBe("prog-1");
    value(await saveProgramChoice(undefined, db));
    expect(value(await loadProgramChoice(db))).toBeUndefined();
  });

  it("makes UUIDv7 ids with the time in front, increasing within one millisecond", () => {
    const now = Date.now() + 60_000;
    // More than the 4096 values of the counter.
    const ids = Array.from({ length: 5000 }, () => newUuidV7(now));
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Number.parseInt(ids[0]?.replace("-", "").slice(0, 12) ?? "", 16)).toBe(now);
    const earlier = newUuidV7(now - 10);
    expect(earlier > (ids.at(-1) ?? "")).toBe(true);
  });

  it("formats the local date", () => {
    expect(localDate(new Date(2027, 0, 2, 0, 0, 1).getTime())).toBe("2027-01-02");
    expect(localDate(new Date(2026, 11, 31, 23, 59, 59).getTime())).toBe("2026-12-31");
  });
});
