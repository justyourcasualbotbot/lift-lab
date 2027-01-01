import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fromProtoWorkoutSession, toProtoWorkoutSession } from "@/api/protoMapping";
import { createSyncApiClient, measureUpload } from "@/api/syncClient";
import type {
  DraftExercise,
  PerformedSet,
  SetClusterEntry,
  WorkoutSession,
} from "@/api/workoutTypes";
import { hasUnsavedChanges } from "@/pwa/unsavedChanges";
import type { LiftLabDb } from "@/storage/db";
import { localDate } from "@/storage/ids";
import {
  createDraft,
  discardDraft,
  listLocalRecords,
  listPending,
  loadDraft,
  saveDraft,
} from "@/storage/workoutDb";
import { createSyncStore } from "@/stores/syncStore";
import { createWorkoutStore } from "@/stores/workoutStore";
import { restoreRunning } from "@/workout/runningWorkout";
import { validateWorkout } from "@/workout/validateWorkout";
import {
  closeTabs,
  code,
  draft,
  FakeServer,
  freshName,
  makeBundle,
  openTab,
  profile,
  recent,
  session,
  storeBundle,
  T0,
  value,
} from "./workout_fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  closeTabs();
});

async function openApp(name = freshName(), bundle = makeBundle()) {
  const db = openTab(name);
  // As the app: nothing is downloaded while a workout runs.
  if (value(await loadDraft(db)) === null) {
    await storeBundle(db, bundle);
  }
  const clock = { now: T0 };
  const sync = createSyncStore({
    client: new FakeServer(),
    db,
    locks: null,
    now: () => clock.now,
    isServerReachable: () => false,
    publishSummary: () => undefined,
  });
  value(await sync.getState().refresh());
  const onLocalChange = vi.fn(() => sync.getState().onLocalChange());
  const requestPersist = vi.fn(async () => true);
  const store = createWorkoutStore({
    db,
    now: () => clock.now,
    requestPersist,
    sync: {
      bundle: () => sync.getState().bundle?.bundle ?? null,
      equipmentProfiles: () => sync.getState().equipmentProfiles,
      onLocalChange,
      refresh: () => sync.getState().refresh(),
    },
  });
  value(await store.getState().load());
  const state = store.getState;
  const exercise = (ref: string): DraftExercise => {
    const found = state().draft?.exercises.find((own) => own.actualExerciseRefId === ref);
    if (found === undefined) {
      throw new Error(`no exercise ${ref}`);
    }
    return found;
  };
  const setId = (ref: string, index: number): string => exercise(ref).sets[index]?.id ?? "";
  const enter = (ref: string, index: number, weightKg: number, reps: number): void => {
    value(state().changeCluster(setId(ref, index), 0, { weightKg, reps }));
  };
  const pass = (sec: number): void => {
    clock.now += sec * 1000;
  };
  const card = (ref: string) =>
    state().accordion.cards.find((own) => own.slots.some((s) => s.slotId === exercise(ref).id));
  const saved = async () => {
    await state().retrySave();
    await vi.waitFor(() => expect(state().save.status).toBe("saved"));
    return value(await loadDraft(db));
  };
  return {
    db,
    name,
    clock,
    sync,
    state,
    exercise,
    setId,
    enter,
    pass,
    card,
    saved,
    onLocalChange,
    requestPersist,
  };
}

async function started(name?: string, bundle?: ReturnType<typeof makeBundle>) {
  const app = await openApp(name, bundle);
  value(await app.state().startWorkout("day-a"));
  return app;
}

type App = Awaited<ReturnType<typeof openApp>>;

/** A reload: new stores over the same database. */
const reload = async (app: App): Promise<App> => openApp(app.name);

const finishedSets = (own: WorkoutSession, ref: string): readonly PerformedSet[] =>
  own.exercises.find((e) => e.actualExerciseRefId === ref)?.sets ?? [];

async function pendingSessions(db: LiftLabDb): Promise<readonly WorkoutSession[]> {
  return value(await listPending(db)).sessions.map((row) => row.session);
}

describe("start", () => {
  it("copies the day into the draft and leaves every field empty", async () => {
    const app = await started();
    const stored = value(await loadDraft(app.db))?.draft;
    expect(stored).toMatchObject({
      userId: "me",
      mesocycleId: "meso",
      splitDayId: "day-a",
      phaseTag: "initial",
      startedAtEpochMs: T0,
      splitDay: { id: "day-a" },
    });
    expect(stored?.exercises.map((e) => [e.actualExerciseRefId, e.sets.length])).toEqual([
      ["bench", 3],
      ["row", 3],
      ["curl", 2],
      ["raise", 2],
    ]);
    expect(app.exercise("bench").sets.map((s) => s.setKind)).toEqual([
      "warmup",
      "working",
      "working",
    ]);
    const clusters = stored?.exercises.flatMap((e) => e.sets.flatMap((s) => s.draftClusters));
    expect(clusters?.every((c) => c.weightKg === undefined && c.reps === undefined)).toBe(true);
    expect(app.exercise("bench").equipmentProfileSnapshot?.id).toBe("rack");
    // The superset is one card.
    expect(app.state().accordion.cards.map((c) => c.slots.length)).toEqual([1, 2, 1]);
  });

  it("takes the unit, the rep pool, and the default setup of the plan", async () => {
    const app = await openApp();
    value(await app.state().startWorkout("day-b"));
    const bench = app.exercise("bench");
    expect(bench.totalRepPoolTarget).toBe(40);
    expect(bench.sets.map((s) => s.draftClusters[0]?.weightUnit)).toEqual(["lb", "lb"]);
    // The slot names no setup, and the first one of the exercise is not the default.
    expect(bench.equipmentProfileSnapshot?.id).toBe("rack");
    await vi.waitFor(() => expect(app.sync.getState().workoutRunning).toBe(true));
  });

  it("refuses a day outside the program, and a second workout", async () => {
    const app = await openApp();
    expect(code(await app.state().startWorkout("nope"))).toBe("NO_PLAN");
    value(await app.state().startWorkout("day-a"));
    expect(code(await app.state().startWorkout("day-b"))).toBe("WORKOUT_RUNNING");
  });

  it("refuses a mesocycle without a phase", async () => {
    const all = makeBundle();
    const meso = all.program?.activeMesocycle;
    if (all.program === undefined || meso === undefined) {
      throw new Error("fixture");
    }
    const activeMesocycle = { ...meso, currentPhase: "unspecified" } as const;
    const app = await openApp(undefined, { ...all, program: { ...all.program, activeMesocycle } });
    expect(code(await app.state().startWorkout("day-a"))).toBe("NO_PLAN");
  });

  it("shows the running workout of another tab instead of starting a second one", async () => {
    const one = await openApp();
    const two = await openApp(one.name);
    const id = value(await one.state().startWorkout("day-a"));
    expect(code(await two.state().startWorkout("day-b"))).toBe("DRAFT_EXISTS");
    expect(two.state()).toMatchObject({
      status: "running",
      notice: "changed_elsewhere",
      draft: { id },
    });
  });

  it("asks the browser once to keep the data", async () => {
    const app = await started();
    await vi.waitFor(() => expect(app.requestPersist).toHaveBeenCalledTimes(1));
    value(await app.state().discardWorkout());
    value(await app.state().startWorkout("day-a"));
    const again = await reload(app);
    value(await again.state().discardWorkout());
    value(await again.state().startWorkout("day-a"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.requestPersist).toHaveBeenCalledTimes(1);
    expect(again.requestPersist).not.toHaveBeenCalled();
  });
});

describe("saving", () => {
  it("restores everything after a reload in the middle of a workout", async () => {
    const app = await started();
    const cardId = app.card("bench")?.cardId ?? "";
    value(app.state().openCard(cardId));
    app.enter("bench", 0, 20, 5);
    value(app.state().tapTimer());
    app.pass(30);
    value(app.state().setSessionNote("Slept badly"));
    value(app.state().setReadiness("low"));
    value(app.state().setJointFlag(app.exercise("bench").id, "tight"));
    await app.saved();

    const again = await reload(app);
    expect(again.state().status).toBe("running");
    expect(again.state().draft).toEqual(app.state().draft);
    expect(again.state().accordion).toEqual(app.state().accordion);
    expect(again.state().timer).toEqual(app.state().timer);
    expect(again.state().timer.phase).toMatchObject({
      mode: "set_active",
      setId: app.setId("bench", 1),
    });
    again.clock.now = app.clock.now + 10_000;
    value(again.state().tapTimer());
    expect(again.state().timer.sets[app.setId("bench", 1)]?.setDurationSec).toBe(40);
  });

  it("saves many quick changes in order, and the last one wins", async () => {
    const app = await started();
    const id = app.setId("bench", 1);
    for (let reps = 1; reps <= 30; reps += 1) {
      value(app.state().changeCluster(id, 0, { reps }));
    }
    expect(app.state().save.status).toBe("saving");
    const stored = await app.saved();
    expect(stored?.draft.exercises[0]?.sets[1]?.draftClusters[0]?.reps).toBe(30);
  });

  it("shows a failed save, keeps the change, and saves it with the next one", async () => {
    const app = await started();
    const put = vi.spyOn(app.db.workouts, "put");
    put.mockRejectedValueOnce(new DOMException("full", "QuotaExceededError"));
    app.enter("bench", 0, 20, 5);
    await vi.waitFor(() => expect(app.state().save.status).toBe("failed"));
    expect(app.state().save).toMatchObject({ error: { code: "STORAGE_QUOTA_EXCEEDED" } });
    expect(hasUnsavedChanges()).toBe(true);
    expect(app.exercise("bench").sets[0]?.draftClusters[0]?.reps).toBe(5);
    app.enter("bench", 1, 80, 8);
    const stored = await app.saved();
    expect(hasUnsavedChanges()).toBe(false);
    const sets = stored?.draft.exercises[0]?.sets;
    expect(sets?.map((s) => s.draftClusters[0]?.reps)).toEqual([5, 8, undefined]);
  });

  it("can try a failed save again, and a finish needs no earlier save", async () => {
    const app = await started();
    const put = vi.spyOn(app.db.workouts, "put");
    put.mockRejectedValueOnce(new Error("disk"));
    app.enter("bench", 0, 20, 5);
    await vi.waitFor(() => expect(app.state().save.status).toBe("failed"));
    await app.state().retrySave();
    expect(app.state().save.status).toBe("saved");
    put.mockRejectedValueOnce(new Error("disk"));
    app.enter("bench", 1, 80, 8);
    const finished = value(await app.state().finishWorkout());
    expect(finishedSets(finished.session, "bench")).toHaveLength(2);
  });

  it("takes the stored workout when another tab was faster, and says so", async () => {
    const one = await started();
    const two = await reload(one);
    one.enter("bench", 0, 20, 5);
    await one.saved();
    two.enter("bench", 0, 30, 3);
    await vi.waitFor(() => expect(two.state().notice).toBe("changed_elsewhere"));
    expect(two.exercise("bench").sets[0]?.draftClusters[0]).toMatchObject({
      weightKg: 20,
      reps: 5,
    });
    expect(two.state().save.status).toBe("saved");
    // It goes on from there.
    two.enter("bench", 1, 80, 8);
    const stored = await two.saved();
    expect(stored?.draft.exercises[0]?.sets[0]?.draftClusters[0]?.weightKg).toBe(20);
    expect(two.state().notice).toBe("changed_elsewhere");
    two.state().dismissNotice();
    expect(two.state().notice).toBeNull();
  });

  it("picks up the changes of another tab when it loads again", async () => {
    const one = await started();
    const two = await reload(one);
    one.enter("bench", 0, 20, 5);
    await one.saved();
    value(await two.state().load());
    expect(two.exercise("bench").sets[0]?.draftClusters[0]?.reps).toBe(5);
  });

  it("ends the workout here when another tab finished it", async () => {
    const one = await started();
    const two = await reload(one);
    one.enter("bench", 0, 20, 5);
    value(await one.state().finishWorkout());
    value(await two.state().load());
    expect(two.state()).toMatchObject({ status: "none", draft: null, notice: "ended_elsewhere" });
  });

  it("keeps the workout of this tab when the stored one is gone", async () => {
    const app = await started();
    await app.db.workouts.clear();
    app.enter("bench", 0, 20, 5);
    await vi.waitFor(() => expect(app.state().save.status).toBe("failed"));
    expect(app.state().save).toMatchObject({ error: { code: "DRAFT_NOT_FOUND" } });
    expect(app.state().status).toBe("running");
    value(await app.state().load());
    expect(app.state().status).toBe("running");
    value(await app.state().keepWorkout());
    // Nothing to do for a workout that is stored.
    value(await app.state().keepWorkout());
    app.enter("bench", 1, 80, 8);
    const stored = await app.saved();
    const reps = stored?.draft.exercises[0]?.sets.map((s) => s.draftClusters[0]?.reps);
    expect(reps).toEqual([5, 8, undefined]);
  });

  it("ends a gone workout that the server has", async () => {
    const app = await started();
    const id = app.state().draft?.id ?? "";
    await app.db.workouts.clear();
    await storeBundle(app.db, makeBundle({ recentSessions: [recent(id, T0)] }));
    value(await app.sync.getState().refresh());
    app.enter("bench", 0, 20, 5);
    await vi.waitFor(() => expect(app.state().status).toBe("none"));
    expect(app.state().notice).toBe("ended_elsewhere");
  });

  it("ends a gone workout that another tab uploaded, before keeping or loading it", async () => {
    const own = session("x");
    const [exercise] = own.exercises;
    if (exercise === undefined) {
      throw new Error("fixture");
    }
    const inHistory = (id: string) =>
      makeBundle({
        exerciseHistory: [
          {
            actualExerciseRefId: "bench",
            entries: [
              {
                sessionId: id,
                mesocycleId: "meso",
                splitDayId: "day-a",
                phaseTag: "initial",
                startedAtEpochMs: T0,
                exercise,
                notes: [],
              },
            ],
          },
        ],
      });
    for (const action of ["keepWorkout", "load"] as const) {
      const app = await started();
      const id = app.state().draft?.id ?? "";
      await app.db.workouts.clear();
      app.enter("bench", 0, 20, 5);
      await vi.waitFor(() => expect(app.state().save.status).toBe("failed"));
      // The store of this tab has not seen this bundle.
      await storeBundle(app.db, inHistory(id));
      const res = await app.state()[action]();
      expect(code(res)).toBe(action === "load" ? "ok" : "NO_WORKOUT");
      expect(app.state()).toMatchObject({ status: "none", notice: "ended_elsewhere" });
      expect(value(await loadDraft(app.db))).toBeNull();
    }
  });

  it("does not take its own save during a load for one of another tab", async () => {
    const app = await started();
    const { workouts } = app.db;
    const where = vi.spyOn(workouts, "where");
    const first = async () => {
      app.enter("bench", 0, 20, 5);
      await vi.waitFor(() => expect(app.state().save.status).toBe("saved"));
      return workouts.toCollection().first();
    };
    where.mockImplementationOnce(() => ({ equals: () => ({ first }) }) as never);
    value(await app.state().load());
    expect(where).toHaveBeenCalled();
    expect(app.state().notice).toBeNull();
    expect(app.exercise("bench").sets[0]?.draftClusters[0]?.reps).toBe(5);
  });

  it("says when the storage cannot be read, instead of no workout", async () => {
    const one = await started();
    const db = openTab(one.name);
    const store = createWorkoutStore({ db });
    await db.open();
    vi.spyOn(db.workouts, "where").mockImplementationOnce(() => {
      throw new Error("read failed");
    });
    expect(code(await store.getState().load())).toBe("STORAGE_READ_FAILED");
    expect(store.getState().status).toBe("unreadable");
    value(await store.getState().load());
    expect(store.getState().status).toBe("running");
  });

  it("makes an unreadable timer and accordion new, without touching the entries", async () => {
    const app = await started();
    app.enter("bench", 0, 20, 5);
    const stored = await app.saved();
    if (stored === null) {
      throw new Error("no draft");
    }
    const broken = { ...stored.draft, timerState: { marks: [{}] }, accordionState: { cards: 3 } };
    const restored = restoreRunning(broken);
    expect(restored.draft.exercises).toEqual(stored.draft.exercises);
    expect(restored.accordion.cards.map((c) => c.slots.map((s) => s.doneSets))).toEqual([
      [1],
      [0, 0],
      [0],
    ]);
  });
});

describe("entering", () => {
  it("clears a field without making it 0, and refuses what is not a number", async () => {
    const app = await started();
    const id = app.setId("bench", 1);
    app.enter("bench", 1, 80, 8);
    value(app.state().changeCluster(id, 0, { weightKg: undefined }));
    // Clearing an empty field does not make a set done.
    value(app.state().changeCluster(app.setId("bench", 2), 0, { reps: undefined }));
    expect(app.card("bench")?.slots[0]?.doneSets).toBe(1);
    expect(app.exercise("bench").sets[1]?.draftClusters[0]?.weightKg).toBeUndefined();
    expect(app.exercise("bench").sets[1]?.draftClusters[0]?.reps).toBe(8);
    expect(code(app.state().changeCluster(id, 0, { reps: Number.NaN }))).toBe("INVALID_VALUE");
    expect(app.exercise("bench").sets[1]?.draftClusters[0]?.reps).toBe(8);
    expect(code(app.state().changeCluster("nope", 0, { reps: 1 }))).toBe("NOT_IN_WORKOUT");
  });

  it("alternates the superset after each logged set, and keeps a corrected set done", async () => {
    const app = await started();
    const pointer = () => {
      const id = app.card("row")?.activeSlotId;
      return app.state().draft?.exercises.find((e) => e.id === id)?.actualExerciseRefId;
    };
    const order = [pointer()];
    for (const [ref, index] of [
      ["row", 0],
      ["curl", 0],
      ["row", 1],
      ["curl", 1],
    ] as const) {
      app.enter(ref, index, 50, 10);
      order.push(pointer());
    }
    expect(order).toEqual(["row", "curl", "row", "curl", "row"]);
    value(app.state().changeCluster(app.setId("curl", 1), 0, { reps: undefined }));
    expect(app.card("curl")?.slots.map((s) => s.doneSets)).toEqual([2, 2]);
    value(app.state().unlogSet(app.setId("curl", 1)));
    expect(app.card("curl")?.slots.map((s) => s.doneSets)).toEqual([2, 1]);
    expect(pointer()).toBe("curl");
  });

  it("counts a set that the timer ended, and takes it back", async () => {
    const app = await started();
    expect(code(app.state().tapTimer())).toBe("NO_NEXT_SET");
    value(app.state().openCard(app.card("bench")?.cardId ?? ""));
    value(app.state().tapTimer());
    app.pass(20);
    // The running set can be ended with its card closed.
    value(app.state().completeCard(app.card("bench")?.cardId ?? ""));
    value(app.state().tapTimer());
    expect(app.card("bench")?.slots[0]?.doneSets).toBe(1);
    value(app.state().undoTap());
    expect(app.card("bench")?.slots[0]?.doneSets).toBe(0);
  });

  it("adds and removes sets and keeps the numbers and counts right", async () => {
    const app = await started();
    const id = app.exercise("bench").id;
    value(app.state().addSet(id, "warmup"));
    value(app.state().addSet(id));
    const kinds = () => app.exercise("bench").sets.map((s) => s.setKind);
    expect(kinds()).toEqual(["warmup", "warmup", "working", "working", "working"]);
    expect(app.card("bench")?.slots[0]).toMatchObject({ plannedSets: 5, doneSets: 0 });
    value(app.state().removeSet(app.setId("bench", 0)));
    expect(app.exercise("bench").sets.map((s) => s.setIndex)).toEqual([0, 1, 2, 3]);
    expect(app.card("bench")?.slots[0]).toMatchObject({ plannedSets: 4, doneSets: 0 });
  });

  it("stops the timer of a set that is removed", async () => {
    const app = await started();
    value(app.state().openCard(app.card("bench")?.cardId ?? ""));
    value(app.state().tapTimer());
    value(app.state().removeSet(app.setId("bench", 0)));
    expect(app.state().timer.phase.mode).toBe("idle");
  });

  it("numbers the parts of a set again when one is removed", async () => {
    const app = await started();
    const id = app.setId("bench", 1);
    value(app.state().addCluster(id, "dropset"));
    value(app.state().addCluster(id, "dropset"));
    value(app.state().changeCluster(id, 2, { reps: 4 }));
    value(app.state().removeCluster(id, 1));
    expect(app.exercise("bench").sets[1]?.draftClusters).toMatchObject([
      { clusterIndex: 0, clusterType: "primary" },
      { clusterIndex: 1, clusterType: "dropset", reps: 4 },
    ]);
    expect(code(app.state().removeCluster(id, 0))).toBe("NOT_IN_WORKOUT");
  });

  it("replaces an exercise before its first done set", async () => {
    const app = await started();
    const before = app.exercise("bench");
    value(app.state().changeCluster(app.setId("bench", 1), 0, { weightKg: 80 }));
    value(app.state().swapExercise(before.id, "press", "Rack taken"));
    const after = app.exercise("press");
    expect(after).toMatchObject({
      id: before.id,
      plannedExerciseRefId: "bench",
      swapReason: "Rack taken",
      equipmentProfileSnapshot: { id: "press-setup" },
    });
    expect(after.sets).toHaveLength(3);
    expect(after.sets.every((s) => s.draftClusters[0]?.weightKg === undefined)).toBe(true);
    expect(code(app.state().swapExercise(after.id, "unknown"))).toBe("INVALID_VALUE");
  });

  it("keeps the done sets with the old exercise in a later swap", async () => {
    const app = await started();
    app.enter("row", 0, 50, 10);
    const old = app.exercise("row");
    value(app.state().swapExercise(old.id, "press"));
    expect(app.exercise("row").sets.map((s) => s.draftClusters[0]?.reps)).toEqual([10]);
    expect(app.exercise("press").sets).toHaveLength(2);
    expect(app.exercise("press").supersetGroupId).toBe("g1");
    expect(app.state().draft?.exercises.map((e) => e.actualExerciseRefId)).toEqual([
      "bench",
      "row",
      "press",
      "curl",
      "raise",
    ]);
    // The new one has the place of the old one, which has nothing left to do.
    expect(app.card("press")?.slots).toEqual([
      { slotId: app.exercise("press").id, plannedSets: 2, doneSets: 0 },
      { slotId: app.exercise("curl").id, plannedSets: 2, doneSets: 0 },
      { slotId: old.id, plannedSets: 1, doneSets: 1 },
    ]);
    await app.saved();
    const again = await reload(app);
    expect(again.state().accordion).toEqual(app.state().accordion);
  });

  it.each([
    ["pain", (app: App, id: string) => app.state().setJointFlag(id, "pain")],
    ["low", (app: App, id: string) => app.state().setStimulusRating(id, "low")],
    ["It hurts", (app: App, id: string) => app.state().setSessionNote("It hurts", id)],
  ] as const)(
    "keeps an exercise marked with '%s' in a swap before its first set",
    async (said, mark) => {
      const app = await started();
      const old = app.exercise("row");
      const cardId = app.card("row")?.cardId ?? "";
      value(app.state().openCard(cardId));
      value(mark(app, old.id));
      value(app.state().tapTimer());
      value(app.state().swapExercise(old.id, "press", "Pain"));
      // The running set was one of the old exercise.
      expect(app.state().timer.phase.mode).toBe("idle");
      expect(app.exercise("row")).toMatchObject({ id: old.id, sets: [] });
      expect(app.exercise("press").swapReason).toBe("Pain");
      expect(app.exercise("press").jointFlag).toBeUndefined();
      expect(app.state().draft?.exercises.map((e) => e.executionOrder)).toEqual([0, 1, 2, 3, 4]);
      const turns: (string | undefined)[] = [];
      for (let i = 0; i < 5; i += 1) {
        value(app.state().tapTimer());
        const { phase } = app.state().timer;
        const running = phase.mode === "set_active" ? phase.setId : undefined;
        const own = app.state().draft?.exercises.find((e) => e.sets.some((s) => s.id === running));
        turns.push(own?.actualExerciseRefId);
        app.pass(10);
        value(app.state().tapTimer());
        app.pass(10);
      }
      expect(turns).toEqual(["press", "curl", "press", "curl", "press"]);
      expect(code(app.state().tapTimer())).toBe("NO_NEXT_SET");
      expect(app.card("row")?.slots.map((s) => [s.plannedSets, s.doneSets])).toEqual([
        [3, 3],
        [2, 2],
        [0, 0],
      ]);
      await app.saved();
      expect((await reload(app)).state().accordion).toEqual(app.state().accordion);

      app.enter("press", 0, 40, 12);
      const { session: done } = value(await app.state().finishWorkout());
      expect(done.exercises.map((e) => [e.actualExerciseRefId, e.executionOrder])).toEqual([
        ["row", 0],
        ["press", 1],
      ]);
      const kept = done.exercises[0];
      expect([kept?.jointFlag, kept?.stimulusRating, done.notes[0]?.content]).toContain(said);
      expect(validateWorkout(done)).toEqual([]);
      expect(fromProtoWorkoutSession(toProtoWorkoutSession(done))).toEqual(done);
    },
  );

  it("clears the reps of every part when a set is not done after all", async () => {
    const app = await started();
    const id = app.setId("bench", 1);
    app.enter("bench", 1, 80, 8);
    value(app.state().addCluster(id, "dropset"));
    value(app.state().changeCluster(id, 1, { weightKg: 60, reps: 5 }));
    value(app.state().unlogSet(id));
    expect(app.exercise("bench").sets[1]?.draftClusters).toMatchObject([
      { weightKg: 80, reps: undefined },
      { weightKg: 60, reps: undefined },
    ]);
  });

  it("swaps back to the planned exercise, and gives a finished one a new set", async () => {
    const app = await started();
    const id = app.exercise("bench").id;
    expect(code(app.state().swapExercise(id, "bench"))).toBe("INVALID_VALUE");
    value(app.state().swapExercise(id, "press", "Busy"));
    value(app.state().swapExercise(id, "bench", "Free again"));
    expect(app.exercise("bench")).toMatchObject({ id, plannedExerciseRefId: "bench" });
    expect(app.exercise("bench").swapReason).toBeUndefined();
    app.enter("curl", 0, 10, 10);
    app.enter("curl", 1, 10, 10);
    value(app.state().swapExercise(app.exercise("curl").id, "press"));
    expect(app.exercise("press").sets.map((s) => s.setKind)).toEqual(["working"]);
  });

  it("stops the timer of a set that a swap takes away", async () => {
    const app = await started();
    value(app.state().openCard(app.card("bench")?.cardId ?? ""));
    value(app.state().tapTimer());
    value(app.state().swapExercise(app.exercise("bench").id, "press"));
    expect(app.state().timer.phase.mode).toBe("idle");
  });

  it("keeps one note per exercise and removes it when it is blank", async () => {
    const app = await started();
    const id = app.exercise("bench").id;
    value(app.state().setSessionNote("a", id));
    value(app.state().setSessionNote("ab", id));
    value(app.state().setSessionNote("whole"));
    expect(app.state().draft?.notes.map((n) => [n.performedExerciseId, n.content])).toEqual([
      [id, "ab"],
      [undefined, "whole"],
    ]);
    value(app.state().setSessionNote(" ", id));
    expect(app.state().draft?.notes.map((n) => n.content)).toEqual(["whole"]);
  });
});

describe("finish", () => {
  it("drops sets without reps, numbers the rest, and waits for upload", async () => {
    const app = await started();
    app.enter("bench", 1, 80, 8);
    app.enter("bench", 2, 80, 0);
    value(app.state().changeCluster(app.setId("row", 0), 0, { weightKg: 50 }));
    app.pass(3600);
    const preview = app.state().previewFinish();
    expect(preview?.dropped.filter((set) => set.touched)).toEqual([
      { exerciseId: app.exercise("row").id, setId: app.setId("row", 0), touched: true },
    ]);
    const { session: done, dropped } = value(await app.state().finishWorkout());
    expect(dropped).toHaveLength(8);
    expect(done.completedAtEpochMs).toBe(T0 + 3_600_000);
    expect(
      finishedSets(done, "bench").map((s) => [s.setIndex, s.clusters[0]?.repsCompleted]),
    ).toEqual([
      [0, 8],
      [1, 0],
    ]);
    expect(app.state()).toMatchObject({ status: "none", draft: null });
    expect(value(await loadDraft(app.db))).toBeNull();
    expect(await pendingSessions(app.db)).toEqual([done]);
    expect(app.onLocalChange).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(app.sync.getState().nextSplitDayId).toBe("day-b"));
  });

  it("refuses an empty weight instead of storing 0, and names the field", async () => {
    const app = await started();
    const id = app.setId("bench", 1);
    value(app.state().changeCluster(id, 0, { reps: 8 }));
    expect(code(await app.state().finishWorkout())).toBe("INVALID_WORKOUT");
    expect(app.state().problems).toEqual([
      {
        path: "exercises[0].sets[0].clusters[0].weightKg",
        field: "weightKg",
        message: "Enter a weight from 0 to 2000 kg.",
        exerciseId: app.exercise("bench").id,
        setId: id,
        clusterIndex: 0,
      },
    ]);
    expect(app.state().status).toBe("running");
    value(app.state().changeCluster(id, 0, { weightKg: 0 }));
    const { session: done } = value(await app.state().finishWorkout());
    expect(finishedSets(done, "bench")[0]?.clusters[0]?.weightKg).toBe(0);
  });

  it("refuses a workout without any reps", async () => {
    const app = await started();
    expect(code(await app.state().finishWorkout())).toBe("INVALID_WORKOUT");
    expect(app.state().problems.map((p) => p.path)).toEqual(["exercises"]);
  });

  it("drops empty follow-ups at the end, but refuses a gap", async () => {
    const app = await started();
    const id = app.setId("bench", 1);
    app.enter("bench", 1, 80, 8);
    value(app.state().addCluster(id, "dropset"));
    value(app.state().addCluster(id, "dropset"));
    value(app.state().changeCluster(id, 2, { weightKg: 40, reps: 5 }));
    expect(code(await app.state().finishWorkout())).toBe("INVALID_WORKOUT");
    expect(app.state().problems.map((p) => p.path)).toContain(
      "exercises[0].sets[0].clusters[1].repsCompleted",
    );
    value(app.state().changeCluster(id, 2, { reps: undefined }));
    // The page can ask about the part that has a weight.
    const place = { exerciseId: app.exercise("bench").id, setId: id };
    const parts = app
      .state()
      .previewFinish()
      ?.dropped.filter((d) => d.clusterIndex !== undefined);
    expect(parts).toEqual([
      { ...place, clusterIndex: 1, touched: false },
      { ...place, clusterIndex: 2, touched: true },
    ]);
    const { session: done } = value(await app.state().finishWorkout());
    expect(finishedSets(done, "bench")[0]?.clusters).toHaveLength(1);
  });

  it("reads rest and set times from the timer at the finish", async () => {
    const app = await started();
    value(app.state().openCard(app.card("bench")?.cardId ?? ""));
    const timed = (sec: number): void => {
      value(app.state().tapTimer());
      app.pass(sec);
      value(app.state().tapTimer());
    };
    timed(20); // Warm-up
    app.enter("bench", 0, 20, 5);
    app.pass(90);
    timed(40);
    app.enter("bench", 1, 80, 8);
    app.pass(120);
    timed(30);
    app.enter("bench", 2, 80, 0);
    const { session: done } = value(await app.state().finishWorkout());
    expect(
      finishedSets(done, "bench").map((s) => [s.restBeforeSec, s.setDurationSec, s.avgRepTimeSec]),
    ).toEqual([
      [undefined, 20, undefined], // no average for a warm-up
      [90, 40, 5],
      [120, 30, undefined], // nor for a missed lift
    ]);
    expect(done.exercises.every((e) => e.timerEnabled)).toBe(true);
  });

  it("leaves times out that an undo took back", async () => {
    const app = await started();
    value(app.state().openCard(app.card("bench")?.cardId ?? ""));
    value(app.state().tapTimer());
    app.pass(20);
    value(app.state().tapTimer());
    app.enter("bench", 0, 20, 5);
    value(app.state().undoTap());
    value(app.state().setTimerOn(false));
    const { session: done } = value(await app.state().finishWorkout());
    expect(finishedSets(done, "bench")[0]?.setDurationSec).toBeUndefined();
    expect(done.exercises[0]?.timerEnabled).toBe(false);
  });

  it("names timed sets and sets with more parts as touched", async () => {
    const app = await started();
    app.enter("bench", 0, 20, 5);
    value(app.state().openCard(app.card("bench")?.cardId ?? ""));
    value(app.state().tapTimer());
    app.pass(20);
    value(app.state().tapTimer());
    value(app.state().addCluster(app.setId("bench", 2), "dropset"));
    const touched = app
      .state()
      .previewFinish()
      ?.dropped.filter((d) => d.touched);
    expect(touched?.map((d) => d.setId)).toEqual([app.setId("bench", 1), app.setId("bench", 2)]);
  });

  it("remembers that an exercise was timed after the timer is turned off", async () => {
    const app = await started();
    value(app.state().openCard(app.card("bench")?.cardId ?? ""));
    value(app.state().tapTimer());
    app.pass(20);
    value(app.state().tapTimer());
    app.enter("bench", 0, 20, 5);
    value(app.state().setTimerOn(false));
    app.enter("row", 0, 50, 10);
    const { session: done } = value(await app.state().finishWorkout());
    expect(done.exercises.map((e) => e.timerEnabled)).toEqual([true, false]);
  });

  it("does not take a warm-up for the target of a myorep match", async () => {
    const app = await started();
    value(app.state().addSet(app.exercise("raise").id, "warmup"));
    app.enter("raise", 0, 5, 20);
    app.enter("raise", 1, 10, 15);
    const { session: done } = value(await app.state().finishWorkout());
    expect(done.exercises[0]?.repTargetEstablished).toBe(15);
  });

  it("refuses an exercise that is not in the catalog", async () => {
    const all = makeBundle();
    const masterExercises = all.masterExercises.filter((e) => e.id !== "bench");
    const app = await started(undefined, { ...all, masterExercises });
    app.enter("bench", 1, 80, 8);
    expect(code(await app.state().finishWorkout())).toBe("INVALID_WORKOUT");
    expect(app.state().problems.map((p) => p.field)).toEqual([
      "plannedExerciseRefId",
      "actualExerciseRefId",
    ]);
  });

  it("can finish when the clock was set back", async () => {
    const app = await started();
    app.enter("bench", 1, 80, 8);
    app.pass(-3600);
    const { session: done } = value(await app.state().finishWorkout());
    expect(done.completedAtEpochMs).toBe(T0);
  });

  it("takes no change while it finishes, and finishes once", async () => {
    const app = await started();
    app.enter("bench", 1, 80, 8);
    const first = app.state().finishWorkout();
    expect(app.state().busy).toBe("finishing");
    expect(code(app.state().changeCluster(app.setId("bench", 1), 0, { reps: 9 }))).toBe("BUSY");
    expect(code(await app.state().finishWorkout())).toBe("BUSY");
    value(await first);
    expect(app.state().busy).toBeNull();
    expect(await pendingSessions(app.db)).toHaveLength(1);
  });

  it("keeps the workout when the finish cannot be stored", async () => {
    const app = await started();
    app.enter("bench", 1, 80, 8);
    await app.saved();
    vi.spyOn(app.db.workouts, "put").mockRejectedValueOnce(new Error("disk"));
    expect(code(await app.state().finishWorkout())).toBe("STORAGE_WRITE_FAILED");
    expect(app.state()).toMatchObject({ status: "running", save: { status: "failed" } });
    value(await app.state().finishWorkout());
  });

  it("does not finish over a newer version of another tab", async () => {
    const one = await started();
    const two = await reload(one);
    one.enter("bench", 1, 80, 8);
    await one.saved();
    two.enter("bench", 1, 70, 7);
    expect(code(await two.state().finishWorkout())).toBe("DRAFT_CONFLICT");
    expect(two.state()).toMatchObject({ status: "running", notice: "changed_elsewhere" });
    expect(two.exercise("bench").sets[1]?.draftClusters[0]?.reps).toBe(8);
    expect(await pendingSessions(one.db)).toEqual([]);
    // The same without a save in between, and for a discard after one.
    one.enter("bench", 1, 80, 9);
    await one.saved();
    expect(code(await two.state().finishWorkout())).toBe("DRAFT_CONFLICT");
    one.enter("bench", 1, 80, 10);
    await one.saved();
    two.enter("bench", 1, 70, 7);
    expect(code(await two.state().discardWorkout())).toBe("DRAFT_CONFLICT");
    expect(two.exercise("bench").sets[1]?.draftClusters[0]?.reps).toBe(10);
  });

  it("gives what the server accepts: validation, mapping, and upload", async () => {
    const app = await started();
    const bench = app.exercise("bench").id;
    value(app.state().setReadiness("high"));
    value(app.state().setSessionNote("Good", bench));
    value(app.state().setSessionNote("All fine"));
    value(app.state().setStimulusRating(bench, "high"));
    app.enter("bench", 0, 20, 5);
    app.enter("bench", 1, 80, 8);
    value(
      app.state().changeCluster(app.setId("bench", 1), 0, {
        rir: 0,
        failureRepMarker: 9,
        followupTarget: { nextClusterType: "dropset", targetWeightKg: 60, targetReps: 5 },
      }),
    );
    value(app.state().addCluster(app.setId("bench", 1), "dropset"));
    value(app.state().changeCluster(app.setId("bench", 1), 1, { weightKg: 60, reps: 5 }));
    app.enter("raise", 0, 10, 15);
    app.enter("raise", 1, 10, 9);
    value(app.state().addCluster(app.setId("raise", 1), "myorep_match_mini"));
    value(app.state().changeCluster(app.setId("raise", 1), 1, { weightKg: 10, reps: 6 }));
    app.enter("row", 0, 50, 10);
    value(app.state().swapExercise(app.exercise("row").id, "press", "Busy"));
    app.enter("press", 0, 40, 12);
    app.pass(60);
    value(await app.state().finishWorkout());

    const [stored] = await pendingSessions(app.db);
    if (stored === undefined) {
      throw new Error("nothing stored");
    }
    expect(validateWorkout(stored, new Set(["bench", "row", "curl", "raise", "press"]))).toEqual(
      [],
    );
    expect(stored.exercises.find((e) => e.actualExerciseRefId === "raise")).toMatchObject({
      repTargetEstablished: 15,
    });
    // Curl has no sets, and nothing was said about it.
    expect(stored.exercises.map((e) => [e.executionOrder, e.actualExerciseRefId])).toEqual([
      [0, "bench"],
      [1, "row"],
      [2, "press"],
      [3, "raise"],
    ]);
    expect(measureUpload({ deviceId: "d", sessions: [stored] }).ok).toBe(true);
    // Over the wire and back nothing is lost. Absent and undefined are the same there.
    expect(fromProtoWorkoutSession(toProtoWorkoutSession(stored))).toEqual(stored);
    const sent: number[] = [];
    const client = createSyncApiClient({
      fetchFn: async (_url, init) => {
        sent.push(init?.body instanceof Uint8Array ? init.body.byteLength : 0);
        return new Response(null, { status: 503 });
      },
    });
    expect(code(await client.upload({ deviceId: "d", sessions: [stored] }))).toBe("UNAVAILABLE");
    expect(sent[0]).toBeGreaterThan(500);
  });
});

describe("discard", () => {
  it("deletes the workout only when asked, and lets the download follow", async () => {
    const app = await started();
    app.enter("bench", 1, 80, 8);
    value(await app.state().discardWorkout());
    expect(app.state().status).toBe("none");
    expect(value(await loadDraft(app.db))).toBeNull();
    expect(app.onLocalChange).toHaveBeenCalledTimes(1);
  });

  it("discards a workout whose row is gone", async () => {
    const app = await started();
    await app.db.workouts.clear();
    value(await app.state().discardWorkout());
    expect(app.state()).toMatchObject({ status: "none", save: { status: "saved" } });
  });

  it("does not discard a version it has not shown", async () => {
    const one = await started();
    const two = await reload(one);
    one.enter("bench", 1, 80, 8);
    await one.saved();
    expect(code(await two.state().discardWorkout())).toBe("DRAFT_CONFLICT");
    expect(two.exercise("bench").sets[1]?.draftClusters[0]?.reps).toBe(8);
    expect(value(await loadDraft(one.db))).not.toBeNull();
  });
});

describe("skipped days, notes, and setups", () => {
  it("skips a day by the local date and moves the next day", async () => {
    const app = await openApp();
    value(await app.state().skipDay("day-a", "skip_and_continue", "Ill"));
    const [row] = value(await listPending(app.db)).adjustments;
    expect(row?.adjustment).toMatchObject({
      kind: "skipped_day",
      plannedSplitDayId: "day-a",
      occurredDate: localDate(T0),
      reason: "Ill",
    });
    await vi.waitFor(() => expect(app.sync.getState().nextSplitDayId).toBe("day-b"));
    expect(code(await app.state().skipDay("gone", "shift_schedule"))).toBe("NO_PLAN");
    value(await app.state().startWorkout("day-b"));
    expect(code(await app.state().skipDay("day-b", "shift_schedule"))).toBe("WORKOUT_RUNNING");
  });

  it("records a double tap once", async () => {
    const app = await openApp();
    const actions = [
      () => app.state().skipDay("day-a", "shift_schedule"),
      () => app.state().replaceMuscleGroup("day-a", "chest", "back"),
    ];
    for (const action of actions) {
      const first = action();
      expect(app.state().recording).toBe(true);
      expect(code(await action())).toBe("BUSY");
      value(await first);
      expect(app.state().recording).toBe(false);
      expect(code(await action())).toBe("ALREADY_RECORDED");
    }
    expect(value(await listPending(app.db)).adjustments).toHaveLength(2);

    const note = { exerciseRefId: "bench", content: "Slow down", status: "active" } as const;
    const first = app.state().savePinnedNote(note);
    expect(code(await app.state().savePinnedNote(note))).toBe("BUSY");
    const id = value(await first);
    expect(value(await app.state().savePinnedNote(note))).toBe(id);
    expect(value(await listPending(app.db)).metadata).toHaveLength(1);
    const other = value(await app.state().savePinnedNote({ ...note, exerciseRefId: "row" }));
    expect(other).not.toBe(id);

    const { id: _i, userId: _u, version: _v, updatedAtEpochMs: _t, ...setup } = profile("New");
    const saved = app.state().saveEquipmentProfile(setup);
    expect(code(await app.state().saveEquipmentProfile(setup))).toBe("BUSY");
    value(await saved);
  });

  it("does not hold up the workout while something is recorded", async () => {
    const app = await started();
    const saved = app.state().replaceMuscleGroup("day-a", "chest", "back");
    app.enter("bench", 0, 20, 5);
    value(await saved);
  });

  it("skips no day when another tab runs a workout, and shows that one", async () => {
    const one = await openApp();
    const two = await openApp(one.name);
    value(await one.state().startWorkout("day-a"));
    expect(code(await two.state().skipDay("day-a", "shift_schedule"))).toBe("WORKOUT_RUNNING");
    expect(value(await listPending(one.db)).adjustments).toEqual([]);
    await vi.waitFor(() => expect(two.state().status).toBe("running"));
  });

  it("replaces a muscle group, also during a workout", async () => {
    const app = await started();
    expect(code(await app.state().replaceMuscleGroup("day-a", "chest", "chest"))).toBe(
      "INVALID_VALUE",
    );
    value(await app.state().replaceMuscleGroup("day-a", "chest", "back"));
    expect(value(await listPending(app.db)).adjustments[0]?.adjustment).toMatchObject({
      kind: "muscle_group_override",
      resolutionMode: "replace_muscle_group",
      replacedMuscleGroupId: "chest",
      substituteMuscleGroupId: "back",
    });
  });

  it("gives a changed note the version above the highest one known", async () => {
    const app = await openApp();
    const change = { id: "note-1", exerciseRefId: "bench", status: "active" } as const;
    value(await app.state().savePinnedNote({ ...change, content: "One" }));
    const rows = async () => value(await listLocalRecords(app.db)).metadata.map((r) => r.value);
    expect(await rows()).toMatchObject([{ content: "One", version: 5, userId: "me" }]);
    value(await app.state().savePinnedNote({ ...change, content: "Two" }));
    expect(await rows()).toMatchObject([{ content: "Two", version: 6 }]);
    expect(code(await app.state().savePinnedNote({ ...change, content: " " }))).toBe(
      "INVALID_VALUE",
    );
    await vi.waitFor(() => expect(app.sync.getState().pinnedNotes[0]?.content).toBe("Two"));
  });

  it("saves a setup, and refuses what the server would", async () => {
    const app = await openApp();
    const { userId: _u, version: _v, updatedAtEpochMs: _t, ...rack } = profile("rack");
    const changed = { ...rack, attributes: { seatSlot: "4", customKv: {} } };
    expect(value(await app.state().saveEquipmentProfile(changed))).toBe("rack");
    const [row] = value(await listLocalRecords(app.db)).metadata;
    expect(row?.value).toMatchObject({ version: 2, attributes: { seatSlot: "4" } });
    for (const wrong of [
      { profileName: " " },
      { loadIncrementKg: 0 },
      { loadIncrementKg: Number.NaN },
      { attributes: { benchAngleDeg: 91, customKv: {} } },
    ]) {
      const res = await app.state().saveEquipmentProfile({ ...rack, ...wrong });
      expect(code(res)).toBe("INVALID_VALUE");
    }
  });
});

describe("validateWorkout", () => {
  const base = session("w");
  const [exercise] = base.exercises;
  const [set] = exercise?.sets ?? [];
  const [cluster] = set?.clusters ?? [];
  if (exercise === undefined || set === undefined || cluster === undefined) {
    throw new Error("fixture");
  }
  const withExercise = (fields: object): WorkoutSession => ({
    ...base,
    exercises: [{ ...exercise, ...fields }],
  });
  const withSet = (fields: object): WorkoutSession =>
    withExercise({ sets: [{ ...set, ...fields }] });
  const withCluster = (fields: object): WorkoutSession =>
    withSet({ clusters: [{ ...cluster, ...fields }] });
  const withParts = (
    parts: readonly Partial<SetClusterEntry>[],
    fields: object = {},
  ): WorkoutSession =>
    withSet({
      clusters: parts.map((part, clusterIndex) => ({ ...cluster, ...part, clusterIndex })),
      ...fields,
    });
  const note = { id: "n", userId: "", sessionId: "", content: "x", createdAtEpochMs: 1 };
  const E = "exercises[0]";
  const S = `${E}.sets[0]`;
  const C = `${S}.clusters[0]`;
  const followup = { nextClusterType: "dropset", targetWeightKg: 1, targetReps: 1 };
  const target = { targetWeightKg: 1, targetReps: 1, policyVersion: "" };

  it.each([
    ["a plain workout", base],
    ["a missed lift", withCluster({ repsCompleted: 0 })],
    ["bodyweight", withCluster({ weightKg: 0 })],
    ["the weight limit", withCluster({ weightKg: 2000 })],
    ["rest 0", withSet({ restBeforeSec: 0, setDurationSec: 0 })],
    ["drops of equal weight", withParts([{}, { clusterType: "dropset" }])],
    ["partials", withParts([{}, { clusterType: "long_length_partial" }])],
    ["no user id", { ...base, userId: "" }],
    ["a note on an exercise", { ...base, notes: [{ ...note, performedExerciseId: "w-e" }] }],
    ["an emoji", { ...base, notes: [{ ...note, content: "💪" }] }],
  ])("accepts %s", (_name, own) => {
    expect(validateWorkout(own, new Set(["bench"]))).toEqual([]);
  });

  const dropset = { clusterType: "dropset" } as const;
  const partial = { clusterType: "long_length_partial" } as const;
  const match = { clusterType: "myorep_match_mini" } as const;
  it.each<readonly [string, WorkoutSession]>([
    ["id", { ...base, id: " ", exercises: [{ ...exercise, sessionId: "" }] }],
    ["mesocycleId", { ...base, mesocycleId: "" }],
    ["splitDayId", { ...base, splitDayId: "" }],
    ["phaseTag", { ...base, phaseTag: "unspecified" }],
    ["readinessTag", { ...base, readinessTag: "unspecified" }],
    ["startedAtEpochMs", { ...base, startedAtEpochMs: 0 }],
    ["completedAtEpochMs", { ...base, completedAtEpochMs: undefined }],
    ["completedAtEpochMs", { ...base, completedAtEpochMs: T0 - 1 }],
    ["contextTags[0]", { ...base, contextTags: ["\ud800"] }],
    ["exercises", { ...base, exercises: [] }],
    ["exercises", withExercise({ sets: [] })],
    [`${E}.id`, withExercise({ id: "", sets: [{ ...set, performedExerciseId: "" }] })],
    [`${E}.sessionId`, withExercise({ sessionId: "other" })],
    [`${E}.plannedExerciseRefId`, withExercise({ plannedExerciseRefId: "gone" })],
    [`${E}.actualExerciseRefId`, withExercise({ actualExerciseRefId: "gone" })],
    [`${E}.executionOrder`, withExercise({ executionOrder: 0.5 })],
    [`${E}.structuralType`, withExercise({ structuralType: "unspecified" })],
    [`${E}.jointFlag`, withExercise({ jointFlag: "unspecified" })],
    [`${E}.stimulusRating`, withExercise({ stimulusRating: "unspecified" })],
    [
      `${E}.equipmentProfileSnapshot.userId`,
      withExercise({ equipmentProfileSnapshot: profile("p", { userId: "you" }) }),
    ],
    [
      `${E}.equipmentProfileSnapshot.loadIncrementKg`,
      withExercise({ equipmentProfileSnapshot: profile("p", { loadIncrementKg: Number.NaN }) }),
    ],
    [`${S}.id`, withSet({ id: "" })],
    [`${S}.performedExerciseId`, withSet({ performedExerciseId: "other" })],
    [`${S}.setIndex`, withSet({ setIndex: -1 })],
    [`${S}.setKind`, withSet({ setKind: "unspecified" })],
    [`${S}.restBeforeSec`, withSet({ restBeforeSec: -1 })],
    [`${S}.setDurationSec`, withSet({ setDurationSec: 1.5 })],
    [`${S}.avgRepTimeSec`, withSet({ avgRepTimeSec: 2 })],
    [`${S}.avgRepTimeSec`, withSet({ avgRepTimeSec: 0, setDurationSec: 5 })],
    [
      `${S}.prescribedTargetSnapshot.targetReps`,
      withSet({ prescribedTargetSnapshot: { ...target, targetReps: 0 } }),
    ],
    [
      `${S}.prescribedTargetSnapshot.targetWeightKg`,
      withSet({ prescribedTargetSnapshot: { ...target, targetWeightKg: 2001 } }),
    ],
    [
      `${E}.equipmentProfileSnapshot.attributes.benchAngleDeg`,
      withExercise({
        equipmentProfileSnapshot: profile("p", {
          attributes: { benchAngleDeg: Number.NaN, customKv: {} },
        }),
      }),
    ],
    ["notes[0].sessionId", { ...base, notes: [{ ...note, sessionId: "other" }] }],
    [`${S}.clusters`, withSet({ clusters: [] })],
    [`${C}.clusterIndex`, withCluster({ clusterIndex: 1 })],
    [`${C}.clusterType`, withCluster({ clusterType: "dropset" })],
    [`${C}.weightKg`, withCluster({ weightKg: 2000.5 })],
    [`${C}.weightKg`, withCluster({ weightKg: -1 })],
    [`${C}.weightKg`, withCluster({ weightKg: Number.NaN })],
    [`${C}.repsCompleted`, withCluster({ repsCompleted: undefined })],
    [`${C}.repsCompleted`, withCluster({ repsCompleted: -1 })],
    [`${C}.repsCompleted`, withCluster({ repsCompleted: 7.5 })],
    [`${C}.repsCompleted`, withCluster({ repsCompleted: 3_000_000_000 })],
    [`${C}.rir`, withCluster({ rir: 10.5 })],
    [`${C}.intraClusterRestSec`, withCluster({ intraClusterRestSec: -1 })],
    [`${C}.failureRepMarker`, withCluster({ failureRepMarker: 0 })],
    [`${C}.predictedFailureRep`, withCluster({ predictedFailureRep: 0 })],
    [
      `${C}.followupTarget.nextClusterType`,
      withCluster({ followupTarget: { ...followup, nextClusterType: "primary" } }),
    ],
    [
      `${C}.followupTarget.targetReps`,
      withCluster({ followupTarget: { ...followup, targetReps: 0 } }),
    ],
    [`${S}.clusters[1].clusterType`, withParts([{}, dropset], { setKind: "warmup" })],
    [`${S}.clusters[1].clusterType`, withParts([{}, {}])],
    [`${S}.clusters[1].clusterType`, withParts([{}, match])],
    [`${S}.clusters[2].clusterType`, withParts([{}, partial, partial])],
    [`${S}.clusters[2].clusterType`, withParts([{}, dropset, { clusterType: "myorep_mini" }])],
    [`${S}.clusters[1].weightKg`, withParts([{}, { ...dropset, weightKg: 81 }])],
    ["notes[0].id", { ...base, notes: [{ ...note, id: "" }] }],
    ["notes[0].content", { ...base, notes: [{ ...note, content: "\udc00" }] }],
    ["notes[0].createdAtEpochMs", { ...base, notes: [{ ...note, createdAtEpochMs: 0 }] }],
    ["notes[0].performedExerciseId", { ...base, notes: [{ ...note, performedExerciseId: "q" }] }],
    ["notes[0].userId", { ...base, notes: [{ ...note, userId: "you" }] }],
  ])("refuses a wrong %s", (path, own) => {
    expect(validateWorkout(own, new Set(["bench"])).map((p) => p.path)).toEqual([path]);
  });

  it("allows myorep match parts in a myorep match exercise", () => {
    const own = withParts([{}, match]);
    const exercises = own.exercises.map((e) => ({ ...e, structuralType: "myorep_match" as const }));
    expect(validateWorkout({ ...own, exercises })).toEqual([]);
  });

  it("finds ids that are used twice, and every problem at once", () => {
    const twice = { ...base, exercises: [exercise, { ...exercise, executionOrder: -1 }] };
    expect(validateWorkout(twice).map((p) => p.path)).toEqual([
      "exercises[1].id",
      "exercises[1].executionOrder",
      "exercises[1].sets[0].id",
    ]);
  });
});

it("keeps a draft that another store made", async () => {
  // A revision from outside: the store must not assume that it starts at 1.
  const db = openTab();
  const created = value(await createDraft(draft("w"), db));
  const second = value(await saveDraft(draft("w"), created.revision, db));
  const { getState } = createWorkoutStore({ db });
  value(await getState().load());
  value(getState().setReadiness("normal"));
  await getState().retrySave();
  const stored = value(await loadDraft(db));
  expect(stored).toMatchObject({
    revision: second.revision + 1,
    draft: { readinessTag: "normal" },
  });
  value(await discardDraft("w", second.revision + 1, db));
});
