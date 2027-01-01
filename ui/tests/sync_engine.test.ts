import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYNC_MAX_BODY_BYTES } from "@/api/syncClient";
import type { LiftLabDb } from "@/storage/db";
import {
  addScheduleAdjustment,
  createDraft,
  discardDraft,
  type LocalRecords,
  listLocalRecords,
  loadBundle,
  loadDraft,
  putMetadataDelta,
} from "@/storage/workoutDb";
import { retryStorage, watchStorage } from "@/stores/storageRecovery";
import { createSyncStore, RETRY_PAUSES_MS, useSyncStore } from "@/stores/syncStore";
import { createWorkoutStore, useWorkoutStore } from "@/stores/workoutStore";
import { nextSplitDayId, phoneNextSplitDayId } from "@/sync/nextSplitDay";
import { createSyncEngine, type SyncEngineOptions } from "@/sync/syncEngine";
import { mergeEquipmentProfiles } from "@/workout/metadata";
import {
  addFinished,
  apiError,
  closeTabs,
  day,
  draft,
  FakeServer,
  freshName,
  MINUTE,
  makeBundle,
  openTab,
  pinned,
  profile,
  recent,
  session,
  skip,
  storeBundle,
  T0,
  value,
} from "./workout_fixtures";

beforeEach(() => {
  // Only the date: fake-indexeddb needs the real timers.
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  closeTabs();
});

async function statuses(db: LiftLabDb): Promise<Record<string, string>> {
  const { sessions, adjustments, metadata } = value(await listLocalRecords(db));
  return Object.fromEntries([
    ...[...sessions, ...adjustments].map((row) => [row.id, row.status]),
    ...metadata.map((row) => [row.key, row.status]),
  ]);
}

describe("next split day", () => {
  // The cases of `next_split_day_id` in tests/cpp/session_sync_system_test.cpp.
  const days = [day("c", 7), day("a", 1), day("b", 3)];
  const trained = (splitDayId: string, startedAtEpochMs: number) => ({
    splitDayId,
    startedAtEpochMs,
  });
  const skipped = (
    plannedSplitDayId: string,
    createdAtEpochMs: number,
    resolutionMode: "shift_schedule" | "skip_and_continue" | "redistribute_undertrained",
  ) => ({ plannedSplitDayId, createdAtEpochMs, resolutionMode });

  it.each([
    ["no record", undefined, undefined, "a"],
    ["after a session", trained("a", 10), undefined, "b"],
    ["last day wraps", trained("c", 10), undefined, "a"],
    ["day left the program", trained("gone", 10), undefined, "a"],
    ["session newer than skip", trained("b", 20), skipped("c", 10, "shift_schedule"), "c"],
    ["skip and continue", trained("c", 10), skipped("a", 20, "skip_and_continue"), "b"],
    ["redistribute", trained("c", 10), skipped("b", 20, "redistribute_undertrained"), "c"],
    ["shift repeats the day", trained("c", 10), skipped("b", 20, "shift_schedule"), "b"],
    ["shift of a removed day", undefined, skipped("gone", 20, "shift_schedule"), "a"],
    ["skip alone", undefined, skipped("c", 20, "skip_and_continue"), "a"],
    ["equal times: session wins", trained("a", 10), skipped("c", 10, "shift_schedule"), "b"],
  ])("%s", (_name, own, skippedDay, expected) => {
    expect(nextSplitDayId(days, own, skippedDay)).toBe(expected);
  });

  it("has none without days", () => {
    expect(nextSplitDayId([], trained("a", 1))).toBeUndefined();
  });

  const records = (
    sessions: readonly ReturnType<typeof session>[],
    skips: readonly ReturnType<typeof skip>[] = [],
    status: "pending" | "uploaded" | "rejected" = "pending",
  ): LocalRecords => ({
    sessions: sessions.map((own) => ({
      id: own.id,
      status,
      startedAtEpochMs: own.startedAtEpochMs,
      revision: 2,
      session: own,
    })),
    adjustments: skips.map((own) => ({
      id: own.id,
      status,
      createdAtEpochMs: own.createdAtEpochMs,
      adjustment: own,
    })),
    metadata: [],
  });
  const next = (own: LocalRecords, bundle = makeBundle({ nextSplitDayId: "day-c" })) =>
    phoneNextSplitDayId(bundle, own, T0);

  it("takes the day of the bundle, moved by own records that wait or are uploaded", () => {
    expect(next(records([]))).toBe("day-c");
    expect(next(records([session("w", T0)]))).toBe("day-b");
    expect(next(records([session("w", T0)], [], "uploaded"))).toBe("day-b");
    expect(next(records([], [skip("k", T0)]))).toBe("day-a");
  });

  it("ignores refused records, other mesocycles, overrides, and wrong dates", () => {
    expect(next(records([session("w", T0)], [], "rejected"))).toBe("day-c");
    expect(next(records([], [skip("k", T0)], "rejected"))).toBe("day-c");
    expect(next(records([session("w", T0, { mesocycleId: "old" })]))).toBe("day-c");
    expect(next(records([], [skip("k", T0, { kind: "muscle_group_override" })]))).toBe("day-c");
    expect(next(records([session("w", T0 + 25 * 60 * MINUTE)]))).toBe("day-c");
  });

  it("is not moved by a record the bundle contains, or one older than its history", () => {
    const bundle = makeBundle({ nextSplitDayId: "day-c", recentSessions: [recent("w", T0 - 10)] });
    expect(next(records([session("w", T0 - 10)]), bundle)).toBe("day-c");
    expect(next(records([session("late", T0 - 20)]), bundle)).toBe("day-c");
    expect(next(records([session("new", T0 - 5)]), bundle)).toBe("day-b");
  });

  it("knows the entries of the exercise history too, but only those of this mesocycle", () => {
    const entry = (sessionId: string, startedAtEpochMs: number, mesocycleId = "meso") => {
      const own = session(sessionId);
      const [exercise] = own.exercises;
      if (exercise === undefined) {
        throw new Error("fixture");
      }
      const { splitDayId, phaseTag, notes } = own;
      return { sessionId, mesocycleId, splitDayId, phaseTag, startedAtEpochMs, exercise, notes };
    };
    const withHistory = (...entries: readonly ReturnType<typeof entry>[]) =>
      makeBundle({
        nextSplitDayId: "day-c",
        exerciseHistory: [{ actualExerciseRefId: "bench", entries }],
      });
    expect(next(records([session("w", T0)]), withHistory(entry("w", T0)))).toBe("day-c");
    expect(next(records([session("w", T0 - 5)]), withHistory(entry("x", T0)))).toBe("day-c");
    expect(next(records([session("w", T0 - 5)]), withHistory(entry("x", T0, "old")))).toBe("day-b");
    // At the same time as the newest known one, the own record counts.
    expect(next(records([session("w", T0)]), withHistory(entry("x", T0)))).toBe("day-b");
  });

  it("ignores skips of another mesocycle, and takes the later of two records made at once", () => {
    expect(next(records([], [skip("k", T0, { mesocycleId: "old" })]))).toBe("day-c");
    const twice = [session("a", T0), session("b", T0, { splitDayId: "day-b" })];
    expect(next(records(twice))).toBe("day-c");
  });

  it("takes the server's time as the limit when the phone is behind", () => {
    const own = records([session("w", T0)]);
    const bundle = makeBundle({ nextSplitDayId: "day-c" });
    expect(phoneNextSplitDayId(bundle, own, T0 - 48 * 60 * MINUTE)).toBe("day-b");
  });

  it("is not held back by a history entry dated far ahead", () => {
    const bundle = makeBundle({
      nextSplitDayId: "day-c",
      recentSessions: [recent("x", T0 + 48 * 60 * MINUTE)],
    });
    expect(next(records([session("w", T0)]), bundle)).toBe("day-b");
  });
});

describe("sync engine", () => {
  function setup(options: Partial<SyncEngineOptions> = {}) {
    const db = openTab();
    const server = new FakeServer();
    const phases: string[] = [];
    const engine = createSyncEngine({
      client: () => server,
      db,
      locks: null,
      onPhase: (phase) => phases.push(phase),
      ...options,
    });
    return { db, server, engine, phases };
  }

  it("uploads everything oldest first, then downloads and drops what the bundle shows", async () => {
    const { db, server, engine, phases } = setup();
    await addFinished(db, session("w-2", T0 - 10));
    await addFinished(db, session("w-1", T0 - 30));
    value(await addScheduleAdjustment(skip("k", T0 - 20), db));
    value(await putMetadataDelta({ kind: "pinned_note", value: pinned("n") }, db));
    value(await putMetadataDelta({ kind: "equipment_profile", value: profile("p") }, db));
    const outcome = await engine.run();
    expect(outcome).toEqual({ ran: true, failure: null, keptNewer: [] });
    expect(server.uploads).toHaveLength(1);
    expect(server.uploads[0]?.sessions?.map(({ id }) => id)).toEqual(["w-1", "w-2"]);
    expect([...server.received].sort()).toEqual(["k", "n", "p", "w-1", "w-2"]);
    expect(phases).toEqual(["uploading", "downloading", "idle"]);
    expect(await statuses(db)).toEqual({});
    expect(value(await loadBundle(db))?.bundle.program?.id).toBe("prog");
  });

  it("keeps to the limits of one request, oldest first", async () => {
    const { db, server, engine } = setup();
    for (let i = 0; i < 21; i += 1) {
      await addFinished(db, session(`w-${i}`, T0 + i));
    }
    await engine.run();
    expect(server.uploads.map((request) => request.sessions?.length)).toEqual([20, 1]);
    expect(server.received).toEqual(Array.from({ length: 21 }, (_, i) => `w-${i}`));
  });

  it("splits by size", async () => {
    const { db, server, engine } = setup();
    for (const id of ["a", "b", "c"]) {
      const text = "x".repeat(SYNC_MAX_BODY_BYTES * 0.45);
      await addFinished(db, session(id, T0, { contextTags: [text] }));
    }
    await engine.run();
    expect(server.uploads.map((request) => request.sessions?.length)).toEqual([2, 1]);
  });

  it("refuses an item on the phone that is too large or cannot be encoded, and sends the rest", async () => {
    const { db, server, engine } = setup();
    const huge = "x".repeat(SYNC_MAX_BODY_BYTES + 1);
    await addFinished(db, session("huge", T0 - 3, { contextTags: [huge] }));
    const broken = session("broken", T0 - 2);
    const [first] = broken.exercises;
    const exercises = first === undefined ? [] : [{ ...first, executionOrder: 0.5 }];
    await addFinished(db, { ...broken, exercises });
    await addFinished(db, session("good", T0));
    const outcome = await engine.run();
    expect(outcome.failure).toBeNull();
    expect(server.received).toEqual(["good"]);
    expect(await statuses(db)).toEqual({ huge: "rejected", broken: "rejected" });
    const reasons = value(await listLocalRecords(db)).sessions.map((row) => row.rejection?.code);
    expect(reasons).toEqual(["too_large", "not_sendable"]);
  });

  it.each([
    ["no network", "NETWORK_ERROR", undefined],
    ["500", "INTERNAL", 500],
    ["503", "UNAVAILABLE", 503],
  ] as const)("keeps everything after %s and does not stop", async (_name, errorCode, status) => {
    const { db, server, engine } = setup();
    await addFinished(db, session("w"));
    server.onUpload = async () => apiError(errorCode, status);
    const outcome = await engine.run();
    expect(outcome.failure).toMatchObject({ error: { code: errorCode }, stopsRetries: false });
    expect(await statuses(db)).toEqual({ w: "pending" });
    expect(server.hydrates).toEqual([]);
  });

  it.each([
    ["TIMEOUT", undefined],
    ["UNAVAILABLE", 504],
  ] as const)("sends less the next time after %s %s", async (errorCode, status) => {
    const { db, server, engine } = setup();
    for (let i = 0; i < 4; i += 1) {
      await addFinished(db, session(`w-${i}`, T0 + i));
    }
    server.onUpload = async () => apiError(errorCode, status);
    expect((await engine.run()).failure?.stopsRetries).toBe(false);
    server.onUpload = async () => undefined;
    await engine.run();
    await addFinished(db, session("x-1"));
    await addFinished(db, session("x-2"));
    await addFinished(db, session("x-3"));
    await engine.run();
    expect(server.uploads.map((request) => request.sessions?.length)).toEqual([4, 2, 2, 3]);
  });

  it("halves the batch at once after 413", async () => {
    const { db, server, engine } = setup();
    for (let i = 0; i < 4; i += 1) {
      await addFinished(db, session(`w-${i}`, T0 + i));
    }
    server.onUpload = async (request) =>
      (request.sessions?.length ?? 0) > 1 ? apiError("PAYLOAD_TOO_LARGE", 413) : undefined;
    expect((await engine.run()).failure).toBeNull();
    expect(server.uploads.map((request) => request.sessions?.length)).toEqual([4, 2, 1, 1, 1, 1]);
    expect(await statuses(db)).toEqual({});
  });

  it("keeps a single item that gets 413, and lets the others through", async () => {
    const { db, server, engine } = setup();
    await addFinished(db, session("odd", T0 - 1));
    await addFinished(db, session("good", T0));
    server.onUpload = async (request) =>
      request.sessions?.some(({ id }) => id === "odd")
        ? apiError("PAYLOAD_TOO_LARGE", 413)
        : undefined;
    const outcome = await engine.run();
    expect(outcome.failure).toMatchObject({
      error: { code: "PAYLOAD_TOO_LARGE" },
      stopsRetries: false,
    });
    expect(await statuses(db)).toEqual({ odd: "pending", good: "uploaded" });
  });

  it.each([400, 403, 404, 409, 415])("stops after %i and keeps everything", async (status) => {
    const { db, server, engine } = setup();
    await addFinished(db, session("w"));
    server.onUpload = async () => apiError("INVALID_ARGUMENT", status);
    expect((await engine.run()).failure?.stopsRetries).toBe(true);
    expect(await statuses(db)).toEqual({ w: "pending" });
  });

  it("applies the clear results, keeps the unknown one, and ends with an error", async () => {
    const { db, server, engine } = setup();
    await addFinished(db, session("odd", T0 - 1));
    await addFinished(db, session("bad", T0));
    await addFinished(db, session("good", T0 + 1));
    server.statusOf = (id) => (id === "odd" ? "unknown" : id === "bad" ? "rejected" : "stored");
    const outcome = await engine.run();
    expect(outcome.failure?.error.code).toBe("DECODE_ERROR");
    expect(server.uploads).toHaveLength(1);
    expect(server.hydrates).toEqual([]);
    expect(await statuses(db)).toEqual({ odd: "pending", bad: "rejected", good: "uploaded" });
  });

  it("goes on after a crash between upload and download", async () => {
    const { db, server, engine } = setup();
    await addFinished(db, session("w"));
    server.onHydrate = async () => apiError("NETWORK_ERROR");
    expect((await engine.run()).failure?.error.code).toBe("NETWORK_ERROR");
    expect(await statuses(db)).toEqual({ w: "uploaded" });
    server.onHydrate = async () => undefined;
    expect((await engine.run()).failure).toBeNull();
    expect(server.uploads).toHaveLength(1);
    expect(await statuses(db)).toEqual({});
  });

  it("sends a note again that was changed during its upload", async () => {
    const { db, server, engine } = setup();
    value(await putMetadataDelta({ kind: "pinned_note", value: pinned("n") }, db));
    server.onUpload = async () => {
      if (server.uploads.length === 1) {
        const value2 = pinned("n", { content: "New text" });
        value(await putMetadataDelta({ kind: "pinned_note", value: value2 }, db));
      }
      return undefined;
    };
    await engine.run();
    expect(server.uploads.map((request) => request.notes?.[0]?.content)).toEqual([
      "Elbows in",
      "New text",
    ]);
    expect(server.uploads[1]?.notes?.[0]?.version).toBe(2);
  });

  it("also sends what is finished during the upload", async () => {
    const { db, server, engine } = setup();
    await addFinished(db, session("w-1"));
    server.onUpload = async () => {
      if (server.uploads.length === 1) {
        await addFinished(db, session("w-2"));
      }
      return undefined;
    };
    await engine.run();
    expect(server.received).toEqual(["w-1", "w-2"]);
  });

  it("only uploads while a workout is running", async () => {
    const { db, server, engine } = setup();
    await addFinished(db, session("w"));
    value(await createDraft(draft("running"), db));
    expect((await engine.run()).failure).toBeNull();
    expect(server.received).toEqual(["w"]);
    expect(server.hydrates).toEqual([]);
    expect(value(await loadDraft(db))?.id).toBe("running");
  });

  it("drops a download during which a workout was started", async () => {
    const { db, server, engine } = setup();
    server.onHydrate = async () => {
      value(await createDraft(draft("running"), db));
      return undefined;
    };
    expect((await engine.run()).failure).toBeNull();
    expect(value(await loadBundle(db))).toBeNull();
  });

  it("ends with an error when the results cannot be saved, and sends the item again", async () => {
    const { db, server, engine } = setup();
    await addFinished(db, session("w"));
    vi.spyOn(db.workouts, "put").mockRejectedValueOnce(new Error("disk"));
    expect((await engine.run()).failure).toMatchObject({
      error: { code: "STORAGE_WRITE_FAILED" },
      stopsRetries: false,
    });
    expect(server.hydrates).toEqual([]);
    expect(await statuses(db)).toEqual({ w: "pending" });
    server.statusOf = () => "already_stored";
    expect((await engine.run()).failure).toBeNull();
    expect(server.received).toEqual(["w", "w"]);
  });

  it("does not delete a record uploaded after the download began", async () => {
    const { db, server, engine } = setup();
    const other = createSyncEngine({ client: () => new FakeServer(), db, locks: null });
    server.onHydrate = async () => {
      await addFinished(db, session("late"));
      const blocked = new FakeServer();
      blocked.onHydrate = async () => apiError("NETWORK_ERROR");
      await createSyncEngine({ client: () => blocked, db, locks: null }).run();
      return undefined;
    };
    await engine.run();
    expect(await statuses(db)).toEqual({ late: "uploaded" });
    await other.run();
    expect(await statuses(db)).toEqual({});
  });

  it("runs once per tab, and is harmless in two tabs at once", async () => {
    const name = freshName();
    const server = new FakeServer();
    const [one, two] = [openTab(name), openTab(name)].map((db) =>
      createSyncEngine({ client: () => server, db, locks: null }),
    );
    await addFinished(openTab(name), session("w"));
    const first = one?.run();
    expect(one?.run()).toBe(first);
    const outcomes = await Promise.all([first, two?.run()]);
    expect(outcomes.map((outcome) => outcome?.failure)).toEqual([null, null]);
    expect(await statuses(openTab(name))).toEqual({});
    expect(value(await loadBundle(openTab(name)))).not.toBeNull();
  });

  describe("with locks", () => {
    /** One lock, as `navigator.locks` gives it. */
    function fakeLocks(held: boolean): NonNullable<SyncEngineOptions["locks"]> {
      const request = async (
        _name: string,
        options: LockOptions,
        run: (lock: Lock | null) => unknown,
      ) => {
        if (!held) {
          return run({ name: "x", mode: "exclusive" });
        }
        if (options.ifAvailable === true) {
          return run(null);
        }
        return new Promise((_, reject) => {
          options.signal?.addEventListener("abort", () => reject(options.signal?.reason));
        });
      };
      return { request } as NonNullable<SyncEngineOptions["locks"]>;
    }

    it("leaves an automatic sync to the tab that is syncing", async () => {
      const { server, engine } = setup({ locks: fakeLocks(true) });
      expect((await engine.run()).ran).toBe(false);
      expect(server.hydrates).toEqual([]);
    });

    it("runs Sync Now anyway when the other tab does not finish", async () => {
      const { server, engine } = setup({ locks: fakeLocks(true), lockWaitMs: 10 });
      expect((await engine.run({ manual: true })).ran).toBe(true);
      expect(server.hydrates).toHaveLength(1);
    });

    it("runs with a free lock", async () => {
      const { engine } = setup({ locks: fakeLocks(false) });
      expect((await engine.run()).ran).toBe(true);
    });
  });
});

describe("sync store", () => {
  function setup() {
    const db = openTab();
    const server = new FakeServer();
    const link = { reachable: true };
    const publishSummary = vi.fn();
    const store = createSyncStore({
      client: server,
      db,
      locks: null,
      isServerReachable: () => link.reachable,
      publishSummary,
    });
    return { db, server, store, link, publishSummary, state: store.getState };
  }
  const pass = (ms: number): void => {
    vi.setSystemTime(Date.now() + ms);
  };

  it("downloads on the first answer, and again only after 10 minutes", async () => {
    const { server, state } = setup();
    await state().onServerAnswer();
    expect(state()).toMatchObject({ error: null, phase: "idle", nextSplitDayId: "day-a" });
    expect(state().lastSyncAtEpochMs).toBe(T0);
    pass(10 * MINUTE - 1);
    await state().onServerAnswer();
    expect(server.hydrates).toHaveLength(1);
    pass(1);
    await state().onServerAnswer();
    expect(server.hydrates).toHaveLength(2);
  });

  it("waits longer after every failure, and starts over after a success", async () => {
    const { db, server, state } = setup();
    await addFinished(db, session("w"));
    server.onUpload = async () => apiError("NETWORK_ERROR");
    await state().onServerAnswer();
    for (const pause of [...RETRY_PAUSES_MS, 300_000]) {
      const before = server.uploads.length;
      pass(pause - 1);
      await state().onServerAnswer();
      expect(server.uploads).toHaveLength(before);
      pass(1);
      await state().onServerAnswer();
      expect(server.uploads).toHaveLength(before + 1);
    }
    expect(state().error).toMatchObject({ code: "NETWORK_ERROR", title: "Connection Unavailable" });
    expect(state().counts.pending).toBe(1);
    // A local change does not wait for the pause.
    server.onUpload = async () => undefined;
    await state().onLocalChange();
    expect(state()).toMatchObject({ error: null, counts: { pending: 0 } });
  });

  it("stops after 400 until Sync Now", async () => {
    const { db, server, state } = setup();
    await addFinished(db, session("w"));
    server.onUpload = async () => apiError("INVALID_ARGUMENT", 400);
    await state().onServerAnswer();
    expect(state()).toMatchObject({ retriesStopped: true, error: { code: "INVALID_ARGUMENT" } });
    pass(60 * MINUTE);
    await state().onServerAnswer();
    await state().onLocalChange();
    expect(server.uploads).toHaveLength(1);
    server.onUpload = async () => undefined;
    await state().syncNow();
    expect(state()).toMatchObject({ retriesStopped: false, error: null, counts: { pending: 0 } });
  });

  it("ignores the pause for Sync Now", async () => {
    const { server, state } = setup();
    server.onHydrate = async () => apiError("TIMEOUT");
    await state().onServerAnswer();
    await state().syncNow();
    expect(server.hydrates).toHaveLength(2);
  });

  it("does not try while the server cannot be reached", async () => {
    const { db, server, state, link } = setup();
    link.reachable = false;
    await addFinished(db, session("w"));
    await state().onLocalChange();
    expect(server.uploads).toEqual([]);
    expect(state()).toMatchObject({ counts: { pending: 1 }, error: null });
    link.reachable = true;
    await state().onServerAnswer();
    expect(server.received).toEqual(["w"]);
  });

  it("downloads soon when an earlier sync ended before its download", async () => {
    const { db, server, state } = setup();
    await storeBundle(db);
    await addFinished(db, session("w"));
    server.onHydrate = async () => apiError("NETWORK_ERROR");
    await state().onServerAnswer();
    expect(state().counts).toEqual({ pending: 0, uploaded: 1, rejected: 0 });
    server.onHydrate = async () => undefined;
    pass(5_000);
    await state().onServerAnswer();
    expect(state().counts.uploaded).toBe(0);
    expect(server.uploads).toHaveLength(1);
  });

  it("runs again for a change that came during a sync", async () => {
    const { db, server, state } = setup();
    let again: Promise<void> | undefined;
    server.onHydrate = async () => {
      if (server.hydrates.length === 1) {
        await addFinished(db, session("w"));
        again = state().onLocalChange();
      }
      return undefined;
    };
    await state().onServerAnswer();
    await again;
    expect(server.received).toEqual(["w"]);
    expect(state().counts.pending).toBe(0);
  });

  it("tries again at once when the clock was set back", async () => {
    const { db, server, state } = setup();
    await addFinished(db, session("w"));
    server.onUpload = async () => apiError("NETWORK_ERROR");
    await state().onServerAnswer();
    pass(-60 * MINUTE);
    await state().onServerAnswer();
    expect(server.uploads).toHaveLength(2);
  });

  it("downloads again when the bundle is from the future", async () => {
    const { server, state } = setup();
    await state().onServerAnswer();
    pass(-60 * MINUTE);
    await state().onServerAnswer();
    expect(server.hydrates).toHaveLength(2);
  });

  it("does not lose Sync Now behind a queued change", async () => {
    const { db, server, state } = setup();
    await storeBundle(db);
    await addFinished(db, session("w"));
    let first = true;
    server.onUpload = async () => {
      if (!first) {
        return undefined;
      }
      first = false;
      void state().onLocalChange();
      void state().syncNow();
      void state().onLocalChange();
      return apiError("INVALID_ARGUMENT", 400);
    };
    await state().onServerAnswer();
    expect(server.received).toEqual(["w"]);
    expect(state()).toMatchObject({ retriesStopped: false, error: null });
  });

  it("drops the error when another tab stored a newer bundle", async () => {
    const { db, server, state } = setup();
    await storeBundle(db);
    await addFinished(db, session("w"));
    server.onUpload = async () => apiError("INVALID_ARGUMENT", 400);
    await state().onServerAnswer();
    value(await state().refresh());
    expect(state()).toMatchObject({ retriesStopped: true, error: { code: "INVALID_ARGUMENT" } });
    await storeBundle(db);
    value(await state().refresh());
    expect(state()).toMatchObject({ retriesStopped: false, error: null });
  });

  it("drops the error of a download that a workout holds back", async () => {
    const { db, server, state } = setup();
    server.onHydrate = async () => apiError("NETWORK_ERROR");
    await state().onServerAnswer();
    value(await state().refresh());
    expect(state().error?.code).toBe("NETWORK_ERROR");
    value(await createDraft(draft("running"), db));
    value(await state().refresh());
    expect(state().error).toBeNull();
  });

  it("shows why Sync Now failed, also when nothing was due", async () => {
    const { server, state } = setup();
    await state().onServerAnswer();
    server.onHydrate = async () => apiError("NETWORK_ERROR");
    await state().syncNow();
    expect(state().error?.code).toBe("NETWORK_ERROR");
  });

  it("lists refused items with their reason until the lifter removes them", async () => {
    const { db, server, state, publishSummary } = setup();
    await addFinished(db, session("w"));
    server.statusOf = () => "rejected";
    await state().onServerAnswer();
    expect(state().rejected).toEqual([
      {
        kind: "session",
        id: "w",
        atEpochMs: T0,
        reason: { code: "validation_failed", message: "Bad value" },
      },
    ]);
    expect(state().error).toBeNull();
    value(await state().removeRejected("session", "w"));
    expect(state().rejected).toEqual([]);
    expect(publishSummary).toHaveBeenLastCalledWith(
      expect.objectContaining({ pendingQueueCount: 0 }),
    );
  });

  it("reports a change that lost against a newer one, and downloads after the workout", async () => {
    const { db, server, state } = setup();
    await storeBundle(db);
    const running = value(await createDraft(draft("running"), db));
    const lost = pinned("note-1", { version: 5, content: "Mine" });
    value(await putMetadataDelta({ kind: "pinned_note", value: lost }, db));
    server.statusOf = () => "kept_newer";
    await state().onLocalChange();
    expect(state()).toMatchObject({ error: null, rejected: [], workoutRunning: true });
    expect(state().lostChanges.map(({ change }) => change.value)).toEqual([lost]);
    expect(server.hydrates).toEqual([]);
    // An upload alone is a sync too.
    pass(MINUTE);
    await state().syncNow();
    expect(state().lastSyncAtEpochMs).toBe(T0 + MINUTE);
    value(await discardDraft("running", running.revision, db));
    await state().onLocalChange();
    expect(server.hydrates).toHaveLength(1);
    state().dismissLostChange(state().lostChanges[0]?.change.changeId ?? "");
    expect(state().lostChanges).toEqual([]);
  });

  it("asks for a program, remembers the choice, and downloads it", async () => {
    const { server, state, db } = setup();
    const activePrograms = ["prog", "other"].map((programId) => ({ programId, name: programId }));
    const { program, nextSplitDayId: _next, ...rest } = makeBundle({ activePrograms });
    server.bundle = rest;
    await state().onServerAnswer();
    expect(state()).toMatchObject({ mustChooseProgram: true, activePrograms });
    server.bundle = makeBundle({ activePrograms, program });
    value(await state().chooseProgram("prog"));
    await vi.waitFor(() => expect(state().bundle?.bundle.program?.id).toBe("prog"));
    expect(server.hydrates).toEqual([undefined, "prog"]);
    expect(state()).toMatchObject({ mustChooseProgram: false, programChoice: "prog" });
    const reloaded = createSyncStore({ client: server, db, locks: null }).getState;
    value(await reloaded().refresh());
    expect(reloaded()).toMatchObject({ programChoice: "prog", mustChooseProgram: false });
  });

  it("sees what another tab downloaded", async () => {
    const { db, state } = setup();
    value(await state().refresh());
    expect(state().bundle).toBeNull();
    await storeBundle(db, makeBundle({ nextSplitDayId: "day-b" }));
    value(await state().refresh());
    expect(state().nextSplitDayId).toBe("day-b");
    await storeBundle(db, makeBundle({ nextSplitDayId: "day-c" }));
    value(await state().refresh());
    expect(state().nextSplitDayId).toBe("day-c");
  });

  it("says that an old tab blocks the storage, and recovers", async () => {
    const name = freshName();
    const old = new Dexie(name);
    old.version(1).stores({ appMeta: "key", cachedConfigs: "id", pendingQueue: "++seq" });
    // As the old app, which keeps its connection open.
    await old.open();
    old.on("versionchange", () => false);
    const server = new FakeServer();
    const { getState } = createSyncStore({ client: server, db: openTab(name), locks: null });
    await getState().syncNow();
    expect(getState()).toMatchObject({
      storageBlocked: true,
      storageError: { code: "STORAGE_BLOCKED" },
    });
    expect(server.hydrates).toEqual([]);
    old.close();
    await vi.waitFor(async () => value(await getState().refresh()));
    expect(getState()).toMatchObject({ storageBlocked: false, storageError: null });
  });

  it("reads the storage again when an old tab closes or the page is opened", async () => {
    const name = freshName();
    const old = new Dexie(name);
    old.version(1).stores({ appMeta: "key", cachedConfigs: "id", pendingQueue: "++seq" });
    await old.open();
    old.on("versionchange", () => false);
    const db = openTab(name);
    const sync = createSyncStore({ client: new FakeServer(), db, locks: null });
    const workout = createWorkoutStore({ db });
    const page = Object.assign(new EventTarget(), { hidden: false });
    const retry = vi.fn(() => {
      void sync.getState().refresh();
      void workout.getState().load();
    });
    const stop = watchStorage(db, page, retry);
    await Promise.all([sync.getState().refresh(), workout.getState().load()]);
    expect(sync.getState().storageBlocked).toBe(true);
    expect(workout.getState().status).toBe("unreadable");
    expect(retry).not.toHaveBeenCalled();
    old.close();
    await vi.waitFor(() => expect(workout.getState().status).toBe("none"));
    expect(sync.getState()).toMatchObject({ storageBlocked: false, loaded: true });

    retry.mockClear();
    page.dispatchEvent(new Event("visibilitychange"));
    expect(retry).toHaveBeenCalledTimes(1);
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    stop();
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("retries only what has a problem", () => {
    const refresh = vi.fn(async () => ({ ok: true, value: null }) as const);
    const load = vi.fn(async () => ({ ok: true, value: null }) as const);
    const before = { sync: useSyncStore.getState(), workout: useWorkoutStore.getState() };
    useSyncStore.setState({ refresh });
    useWorkoutStore.setState({ load, status: "none" });
    retryStorage();
    expect([refresh.mock.calls.length, load.mock.calls.length]).toEqual([0, 0]);
    const storageError = { code: "STORAGE_BLOCKED", title: "", detail: "", atEpochMs: 1 };
    useSyncStore.setState({ storageError });
    useWorkoutStore.setState({ status: "unreadable" });
    retryStorage();
    expect([refresh.mock.calls.length, load.mock.calls.length]).toEqual([1, 1]);
    useSyncStore.setState(before.sync, true);
    useWorkoutStore.setState(before.workout, true);
  });

  it("shows own notes and profiles over the bundle, but not refused ones", async () => {
    const { db, server, state } = setup();
    await storeBundle(db);
    const mine = pinned("note-1", { version: 5, content: "Mine" });
    value(await putMetadataDelta({ kind: "pinned_note", value: mine }, db));
    value(await state().refresh());
    expect(state().pinnedNotes.map((note) => note.content)).toEqual(["Mine"]);
    server.statusOf = () => "rejected";
    await state().syncNow();
    expect(state().pinnedNotes.map((note) => note.content)).toEqual(["Elbows in"]);
    const old = pinned("note-1", { version: 3, content: "Old" });
    const record = { key: "pinned_note:note-1", kind: "pinned_note", value: old } as const;
    await db.metadataDeltas.put({ ...record, status: "uploaded", changeId: "1" });
    value(await state().refresh());
    expect(state().pinnedNotes.map((note) => note.content)).toEqual(["Elbows in"]);
    const gone = pinned("note-1", { version: 9, status: "dismissed" });
    value(await putMetadataDelta({ kind: "pinned_note", value: gone }, db));
    value(await state().refresh());
    expect(state().pinnedNotes).toEqual([]);
  });

  it("has one default profile per exercise", () => {
    const record = {
      key: "equipment_profile:new",
      kind: "equipment_profile",
      value: profile("new", { updatedAtEpochMs: 5 }),
      status: "pending",
      changeId: "1",
    } as const;
    const merged = mergeEquipmentProfiles(makeBundle(), [record]);
    expect(merged.map((row) => [row.id, row.isDefault])).toEqual([
      ["old-rack", false],
      ["rack", false],
      ["press-setup", true],
      ["new", true],
    ]);
  });
});
