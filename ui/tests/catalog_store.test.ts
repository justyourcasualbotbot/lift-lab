// @vitest-environment jsdom
// Store, client and Dexie together, against a scripted binary server.
import { create, fromBinary, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCatalogApiClient, type FetchFn } from "@/api/client";
import type { EquipmentSetupProfile, PinnedNote, Program, UserExerciseOverlay } from "@/api/types";
import {
  AdvanceMesocyclePhaseResponseSchema,
  CatalogApiErrorResponseSchema,
  CreateOrUpdateProgramRequestSchema,
  CreateOrUpdateProgramResponseSchema,
  DeleteProgramRequestSchema,
  DeleteProgramResponseSchema,
  GetProgramResponseSchema,
  ListExercisesResponseSchema,
  ListMuscleGroupsResponseSchema,
  ListProgramsResponseSchema,
  PreviewProgramBalanceResponseSchema,
  SaveEquipmentSetupProfileResponseSchema,
  UpsertPinnedNoteResponseSchema,
  UpsertUserExerciseOverlayResponseSchema,
} from "@/generated/proto/catalog_api_pb";
import { ErrorCode } from "@/generated/proto/common_pb";
import { MesocyclePhase, ProgramStatus } from "@/generated/proto/domain_pb";
import {
  getLiftLabDb,
  loadCachedCatalogSnapshot,
  loadCachedProgramDetail,
  loadCachedProgramsSnapshot,
  PROGRAMS_SNAPSHOT_META_KEY,
  saveCachedProgramDetail,
} from "@/storage/db";
import { resetCatalogStore, selectIsProgramViewOnly, useCatalogStore } from "@/stores/catalogStore";
import { useShellStore } from "@/stores/shellStore";
import { clearLocalDb } from "./setup_db";

const store = () => useCatalogStore.getState();

interface Call {
  readonly method: string;
  readonly url: string;
  readonly body: Uint8Array;
}

type Reply = Response | Promise<Response>;
type Route = (call: Call) => Reply;

function proto(bytes: Uint8Array, status = 200): Response {
  return new Response(bytes.slice(), {
    status,
    headers: { "Content-Type": "application/x-protobuf" },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function meso(id: string, cycleNumber: number, currentPhase: MesocyclePhase, programId = "p1") {
  return {
    id,
    programId,
    userId: "u",
    cycleNumber,
    currentPhase,
    phaseWeekPlan: { initialWeeks: 2, intenseWeeks: 4, deloadWeeks: 1, benchmarkWeeks: 1 },
    startDate: { epochMs: BigInt(1000 * cycleNumber) },
  };
}

function wireProgram(id: string, version: bigint, name = id) {
  return {
    id,
    userId: "u",
    name,
    status: ProgramStatus.ACTIVE,
    historyWindowX: 6,
    version,
    activeMesocycle: meso(`${id}-m1`, 1, MesocyclePhase.BENCHMARK, id),
  };
}

const listReply = (...programs: ReturnType<typeof wireProgram>[]) =>
  proto(toBinary(ListProgramsResponseSchema, create(ListProgramsResponseSchema, { programs })));

const getReply = (program: ReturnType<typeof wireProgram>) =>
  proto(
    toBinary(
      GetProgramResponseSchema,
      create(GetProgramResponseSchema, { program, mesocycles: [program.activeMesocycle] }),
    ),
  );

const saveReply = (program: ReturnType<typeof wireProgram>) =>
  proto(
    toBinary(
      CreateOrUpdateProgramResponseSchema,
      create(CreateOrUpdateProgramResponseSchema, {
        program,
        mesocycles: [program.activeMesocycle],
      }),
    ),
  );

const advanceReply = (programVersion: bigint) =>
  proto(
    toBinary(
      AdvanceMesocyclePhaseResponseSchema,
      create(AdvanceMesocyclePhaseResponseSchema, {
        mesocycle: meso("p1-m2", 2, MesocyclePhase.INITIAL),
        programVersion,
      }),
    ),
  );

const muscleReply = () =>
  proto(toBinary(ListMuscleGroupsResponseSchema, create(ListMuscleGroupsResponseSchema)));

const exercisesReply = (init: MessageInitShape<typeof ListExercisesResponseSchema> = {}) =>
  proto(toBinary(ListExercisesResponseSchema, create(ListExercisesResponseSchema, init)));

function wireProfile(id: string, version: bigint, isDefault: boolean, updatedAt = version) {
  return {
    id,
    userId: "u",
    exerciseRefId: "ex",
    profileName: id,
    isDefault,
    loadIncrementKg: 2.5,
    version,
    updatedAt: { epochMs: updatedAt },
  };
}

function errorReply(status: number, code: ErrorCode, detail: string, message: string): Response {
  return proto(
    toBinary(
      CatalogApiErrorResponseSchema,
      create(CatalogApiErrorResponseSchema, {
        error: {
          code,
          message,
          details: { catalog_error_code: detail },
        },
      }),
    ),
    status,
  );
}

const conflictReply = () =>
  errorReply(
    409,
    ErrorCode.CONFLICT,
    "version_conflict",
    "program 'p1' was changed since it was loaded",
  );
const goneReply = () => errorReply(404, ErrorCode.NOT_FOUND, "not_found", "program not found");

let calls: Call[] = [];
let routes: Record<string, Route> = {};
let down: "no" | "network" | "timeout" | number = "no";

const fetchFn: FetchFn = async (input, init) => {
  const call: Call = {
    method: init?.method ?? "GET",
    url: String(input),
    body: init?.body instanceof Uint8Array ? init.body : new Uint8Array(),
  };
  calls.push(call);
  if (down === "network") {
    throw new TypeError("fetch failed");
  }
  if (down === "timeout") {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("x", "AbortError")));
    });
  }
  if (down !== "no") {
    // Caddy with the server down: a plain body, not Protobuf.
    return new Response("Bad Gateway", { status: down });
  }
  const key = `${call.method} ${call.url.replace(/\?.*$/, "")}`;
  const route = routes[key];
  if (route === undefined) {
    throw new Error(`no route: ${key}`);
  }
  return route(call);
};

const MUSCLES = "GET /api/v1/registry/muscle-groups";
const EXERCISES = "GET /api/v1/registry/exercises";
const LIST = "GET /api/v1/programs";
const GET_P1 = "GET /api/v1/programs/p1";
const SAVE = "POST /api/v1/programs";
const ADVANCE = "POST /api/v1/programs/p1/mesocycles/p1-m1/advance";
const PREVIEW = "POST /api/v1/programs/preview-balance";
const PROFILE = "POST /api/v1/profiles/equipment";
const OVERLAY = "PUT /api/v1/registry/exercises/overlay";
const NOTE = "PUT /api/v1/notes/pinned";

function draft(overrides: Partial<Program> = {}): Program {
  return {
    id: "p1",
    userId: "u",
    name: "P1",
    goal: "",
    status: "active",
    historyWindowX: 6,
    createdAtEpochMs: 1,
    updatedAtEpochMs: 1,
    splitDays: [],
    version: 1,
    ...overrides,
  };
}

const OVERLAY_ROW: UserExerciseOverlay = {
  exerciseRefId: "ex",
  userId: "u",
  isCustom: true,
  customName: "Mine",
  customSecondaryMuscles: [],
  isArchived: false,
  updatedAtEpochMs: 1,
  version: 1,
};

const PROFILE_ROW: EquipmentSetupProfile = {
  id: "a",
  userId: "u",
  exerciseRefId: "ex",
  profileName: "a",
  isDefault: true,
  attributes: { customKv: {} },
  loadIncrementKg: 2.5,
  updatedAtEpochMs: 5,
  version: 2,
};

const NOTE_ROW: PinnedNote = {
  id: "n",
  userId: "u",
  exerciseRefId: "ex",
  content: "mine",
  status: "active",
  updatedAtEpochMs: 1,
  version: 1,
};

async function cachedProgramList() {
  const res = await loadCachedProgramsSnapshot();
  return res.ok ? res.value : null;
}

beforeEach(async () => {
  resetCatalogStore();
  useShellStore.getState().reset();
  await clearLocalDb();
  calls = [];
  down = "no";
  routes = {
    [MUSCLES]: () => muscleReply(),
    [EXERCISES]: () => exercisesReply(),
    [LIST]: () => listReply(wireProgram("p1", 1n), wireProgram("p2", 4n)),
    [GET_P1]: () => getReply(wireProgram("p1", 1n)),
    [SAVE]: () => saveReply(wireProgram("p1", 2n, "Saved")),
    [ADVANCE]: () => advanceReply(2n),
  };
  store().setApiClient(createCatalogApiClient({ fetchFn, timeoutMs: 40 }));
});

describe("shared contract", () => {
  it("round-trips the version and always sends equipment_profile_id", async () => {
    await store().loadProgram("p1");
    const program = store().activeProgramDetail?.program;
    expect(program?.version).toBe(1);
    expect(store().activeProgramDetail?.mesocycles.map((cycle) => cycle.id)).toEqual(["p1-m1"]);

    const slot = {
      id: "s",
      splitDayId: "d",
      orderIndex: 0,
      exerciseRefId: "ex",
      structuralType: "standard" as const,
      isBenchmark: false,
      plannedWarmups: [],
      targetSets: 3,
      targetRepSpec: { kind: "total_rep_pool" as const, totalRepPool: 30 },
      weightUnit: "kg" as const,
      defaultIntensifier: "none" as const,
      programComments: "",
    };
    await store().createOrUpdateProgram(
      draft({
        splitDays: [
          {
            id: "d",
            programId: "p1",
            dayIndex: 0,
            name: "D",
            targetMuscleGroupIds: [],
            slots: [slot],
          },
        ],
      }),
    );

    const sent = calls.find((call) => call.method === "POST");
    const request = fromBinary(CreateOrUpdateProgramRequestSchema, sent?.body ?? new Uint8Array());
    expect(request.program?.version).toBe(1n);
    expect(request.program?.splitDays[0]?.slots[0]?.equipmentProfileId).toBe("");
    expect(store().activeProgramDetail?.program.version).toBe(2);
  });

  it("reports version_conflict as its own code", async () => {
    routes[SAVE] = () => conflictReply();
    const res = await store().createOrUpdateProgram(draft());
    expect(res.ok).toBe(false);
    expect(store().mutationError?.code).toBe("VERSION_CONFLICT");
    expect(store().mutationError?.catalogErrorCode).toBe("version_conflict");
    expect(store().mutating).toBe(false);
  });

  it("stores the server row and reports keptNewer for all three newest-wins writes", async () => {
    await store().loadCatalog();
    routes[OVERLAY] = () =>
      proto(
        toBinary(
          UpsertUserExerciseOverlayResponseSchema,
          create(UpsertUserExerciseOverlayResponseSchema, {
            overlay: { exerciseRefId: "ex", userId: "u", customName: "Theirs", version: 9n },
            keptNewer: true,
          }),
        ),
      );
    routes[PROFILE] = () =>
      proto(
        toBinary(
          SaveEquipmentSetupProfileResponseSchema,
          create(SaveEquipmentSetupProfileResponseSchema, {
            profile: wireProfile("a", 9n, false),
            keptNewer: true,
          }),
        ),
      );
    routes[NOTE] = () =>
      proto(
        toBinary(
          UpsertPinnedNoteResponseSchema,
          create(UpsertPinnedNoteResponseSchema, {
            note: { id: "n", userId: "u", exerciseRefId: "ex", content: "theirs", version: 9n },
            keptNewer: true,
          }),
        ),
      );
    routes[EXERCISES] = () => exercisesReply({ equipmentProfiles: [wireProfile("a", 9n, false)] });

    expect((await store().upsertUserExerciseOverlay(OVERLAY_ROW)).keptNewer).toBe(true);
    expect((await store().saveEquipmentSetupProfile(PROFILE_ROW)).keptNewer).toBe(true);
    expect((await store().upsertPinnedNote(NOTE_ROW)).keptNewer).toBe(true);

    expect(store().overlays[0]?.customName).toBe("Theirs");
    expect(store().equipmentProfiles[0]?.version).toBe(9);
    expect(store().pinnedNotes[0]?.content).toBe("theirs");
    const cached = await loadCachedCatalogSnapshot();
    expect(cached.ok && cached.value?.overlays[0]?.customName).toBe("Theirs");
  });

  it("reloads the profiles after a default save, so the sibling has its new version", async () => {
    routes[EXERCISES] = () =>
      exercisesReply({
        equipmentProfiles: [wireProfile("a", 1n, false), wireProfile("b", 1n, true)],
      });
    await store().loadCatalog();

    routes[PROFILE] = () =>
      proto(
        toBinary(
          SaveEquipmentSetupProfileResponseSchema,
          create(SaveEquipmentSetupProfileResponseSchema, {
            profile: wireProfile("a", 2n, true, 5n),
          }),
        ),
      );
    routes[EXERCISES] = () =>
      exercisesReply({
        equipmentProfiles: [wireProfile("a", 2n, true, 5n), wireProfile("b", 7n, false, 9n)],
      });
    await store().saveEquipmentSetupProfile(PROFILE_ROW);

    expect(store().equipmentProfiles.map((p) => [p.id, p.version, p.isDefault])).toEqual([
      ["a", 2, true],
      ["b", 7, false],
    ]);
  });

  it("mirrors the sibling version bump when the reload fails", async () => {
    routes[EXERCISES] = () =>
      exercisesReply({ equipmentProfiles: [wireProfile("b", 1n, true, 3n)] });
    await store().loadCatalog();
    routes[PROFILE] = () =>
      proto(
        toBinary(
          SaveEquipmentSetupProfileResponseSchema,
          create(SaveEquipmentSetupProfileResponseSchema, {
            profile: wireProfile("a", 2n, true, 5n),
          }),
        ),
      );
    routes[EXERCISES] = () => new Response("boom", { status: 500 });

    const res = await store().saveEquipmentSetupProfile(PROFILE_ROW);

    expect(res.ok).toBe(true);
    const sibling = store().equipmentProfiles.find((p) => p.id === "b");
    expect([sibling?.version, sibling?.isDefault, sibling?.updatedAtEpochMs]).toEqual([
      2,
      false,
      5,
    ]);
  });

  it("adopts the new cycle after Advance in the detail, the list and the cache", async () => {
    await store().loadPrograms();
    await store().loadProgram("p1");

    const res = await store().advanceMesocyclePhase("p1", "p1-m1", "initial");

    expect(res.ok && res.value.programVersion).toBe(2);
    const detail = store().activeProgramDetail;
    expect(detail?.program.version).toBe(2);
    expect(detail?.program.activeMesocycle?.id).toBe("p1-m2");
    expect(detail?.mesocycles.map((c) => [c.id, c.endDateEpochMs])).toEqual([
      ["p1-m1", 2000],
      ["p1-m2", undefined],
    ]);
    expect(store().programs[0]?.version).toBe(2);
    expect(store().programs[0]?.activeMesocycle?.id).toBe("p1-m2");

    expect((await cachedProgramList())?.[0]?.version).toBe(2);
    const record = await loadCachedProgramDetail("p1");
    expect(record.ok && record.value?.program.version).toBe(2);
    expect(record.ok && record.value?.mesocycles.map((c) => c.id)).toEqual(["p1-m1", "p1-m2"]);
  });

  it("does not adopt a version that skips changes made elsewhere", async () => {
    await store().loadProgram("p1");
    routes[ADVANCE] = () => advanceReply(5n);
    routes[GET_P1] = () => new Response("boom", { status: 500 });

    const res = await store().advanceMesocyclePhase("p1", "p1-m1", "initial");

    expect(res.ok && res.value.programVersion).toBeUndefined();
    const program = store().activeProgramDetail?.program;
    expect(program?.version).toBeUndefined();
    const save = await store().createOrUpdateProgram({ ...draft(), ...program });
    expect(!save.ok && save.error.code).toBe("VERSION_UNKNOWN");
  });

  it("refetches the program after a skipped version", async () => {
    await store().loadProgram("p1");
    routes[ADVANCE] = () => advanceReply(5n);
    routes[GET_P1] = () => getReply(wireProgram("p1", 5n, "Theirs"));

    await store().advanceMesocyclePhase("p1", "p1-m1", "initial");

    expect(store().activeProgramDetail?.program.version).toBe(5);
    expect(store().activeProgramDetail?.program.name).toBe("Theirs");
  });
});

describe("partial data never replaces complete caches", () => {
  it("does not mark a single program as the list, or cache it as one", async () => {
    await store().loadProgram("p1");
    await store().createOrUpdateProgram(draft());
    await store().advanceMesocyclePhase("p1", "p1-m1", "initial");

    expect(store().programsStatus).toBe("idle");
    expect(await cachedProgramList()).toBeNull();
  });

  it("merges single programs into the cached list", async () => {
    await store().loadPrograms();
    resetCatalogStore();
    store().setApiClient(createCatalogApiClient({ fetchFn }));

    await store().loadProgram("p1");
    await store().createOrUpdateProgram(draft());

    expect((await cachedProgramList())?.map((p) => [p.id, p.name])).toEqual([
      ["p1", "Saved"],
      ["p2", "p2"],
    ]);
  });

  it("removes a deleted program from the store and from this device", async () => {
    await store().loadPrograms();
    await store().loadProgram("p1");
    const program = store().programs.find((item) => item.id === "p1") as Program;
    let sent: Call | undefined;
    routes["POST /api/v1/programs/p1/delete"] = (call) => {
      sent = call;
      return proto(
        toBinary(
          DeleteProgramResponseSchema,
          create(DeleteProgramResponseSchema, { programId: "p1" }),
        ),
      );
    };

    expect((await store().deleteProgram({ ...program, version: undefined })).ok).toBe(false);
    expect(sent).toBeUndefined();

    expect((await store().deleteProgram(program)).ok).toBe(true);
    const request = fromBinary(DeleteProgramRequestSchema, sent?.body ?? new Uint8Array());
    expect(request.version).toBe(BigInt(program.version ?? 0));
    expect(store().programs.map((item) => item.id)).toEqual(["p2"]);
    expect(store().activeProgramDetail).toBeNull();
    expect((await cachedProgramList())?.map((item) => item.id)).toEqual(["p2"]);
    const cached = await loadCachedProgramDetail("p1");
    expect(cached.ok && cached.value).toBeNull();
  });

  it("never brings a deleted program back from responses already under way", async () => {
    await store().loadPrograms();
    const program = store().programs.find((item) => item.id === "p1") as Program;
    const slowDetail = deferred<Response>();
    const slowList = deferred<Response>();
    routes[GET_P1] = () => slowDetail.promise;
    routes[LIST] = () => slowList.promise;
    routes["POST /api/v1/programs/p1/delete"] = () =>
      proto(toBinary(DeleteProgramResponseSchema, create(DeleteProgramResponseSchema)));

    const detail = store().loadProgram("p1");
    const list = store().loadPrograms();
    expect((await store().deleteProgram(program)).ok).toBe(true);
    slowDetail.resolve(getReply(wireProgram("p1", 3n)));
    slowList.resolve(listReply(wireProgram("p1", 3n), wireProgram("p2", 1n)));
    expect((await detail).ok).toBe(false);
    await list;

    expect(store().programs.map((item) => item.id)).toEqual(["p2"]);
    expect(store().activeProgramDetail).toBeNull();
    expect(store().programDetailError?.code).toBe("NOT_FOUND");
    expect((await cachedProgramList())?.map((item) => item.id)).toEqual(["p2"]);
    const cached = await loadCachedProgramDetail("p1");
    expect(cached.ok && cached.value).toBeNull();
  });

  it.each(["load", "delete", "save"])(
    "forgets the offline copy when a %s finds the program gone",
    async (action) => {
      await store().loadPrograms();
      await store().loadProgram("p1");
      const program = store().programs.find((item) => item.id === "p1") as Program;
      routes[GET_P1] = goneReply;
      routes[SAVE] = goneReply;
      routes["POST /api/v1/programs/p1/delete"] = goneReply;
      const res =
        action === "load"
          ? await store().loadProgram("p1")
          : action === "delete"
            ? await store().deleteProgram(program)
            : await store().createOrUpdateProgram(program);
      expect(!res.ok && res.error.code).toBe("NOT_FOUND");
      const cached = await loadCachedProgramDetail("p1");
      expect(cached.ok && cached.value).toBeNull();
      expect((await cachedProgramList())?.map((item) => item.id)).toEqual(["p2"]);
    },
  );

  it("names the reason when a program with workouts cannot be deleted", async () => {
    await store().loadPrograms();
    const program = store().programs.find((item) => item.id === "p1") as Program;
    routes["POST /api/v1/programs/p1/delete"] = () =>
      errorReply(409, ErrorCode.CONFLICT, "program_has_history", "has logged workouts");
    const res = await store().deleteProgram(program);
    expect(!res.ok && res.error.code).toBe("PROGRAM_HAS_HISTORY");
    expect(store().programs).toHaveLength(2);
  });

  it("keeps the cached catalog on a mutation before the first load", async () => {
    routes[EXERCISES] = () => exercisesReply({ equipmentProfiles: [wireProfile("b", 1n, false)] });
    await store().loadCatalog();
    resetCatalogStore();
    store().setApiClient(createCatalogApiClient({ fetchFn }));
    routes[OVERLAY] = () =>
      proto(
        toBinary(
          UpsertUserExerciseOverlayResponseSchema,
          create(UpsertUserExerciseOverlayResponseSchema, {
            overlay: { exerciseRefId: "ex", userId: "u", version: 1n },
          }),
        ),
      );

    await store().upsertUserExerciseOverlay(OVERLAY_ROW);

    const cached = await loadCachedCatalogSnapshot();
    expect(cached.ok && cached.value?.equipmentProfiles.map((p) => p.id)).toEqual(["b"]);
    expect(cached.ok && cached.value?.overlays).toHaveLength(1);
  });

  it("persists only complete, archived-inclusive catalog loads", async () => {
    await store().loadCatalog({ includeArchived: false });
    await store().loadCatalog({ searchQuery: "x" });
    await store().loadCatalog({ muscleGroupId: "chest" });
    const before = await loadCachedCatalogSnapshot();
    expect(before.ok && before.value).toBeNull();

    await store().loadCatalog();
    expect(calls.at(-1)?.url).toBe("/api/v1/registry/exercises?include_archived=true");
    const after = await loadCachedCatalogSnapshot();
    expect(after.ok && after.value).not.toBeNull();
  });

  it("hands back an archived-exclusive program list without storing it", async () => {
    const res = await store().loadPrograms({ includeArchived: false });
    expect(res.ok).toBe(true);
    expect(store().programsStatus).toBe("idle");
    expect(await cachedProgramList()).toBeNull();
  });
});

describe("request ordering", () => {
  it("drops a slow response for a program the user has left", async () => {
    const slow = deferred<Response>();
    routes[GET_P1] = () => slow.promise;
    routes["GET /api/v1/programs/p2"] = () => getReply(wireProgram("p2", 4n));

    const first = store().loadProgram("p1");
    await store().loadProgram("p2");
    slow.resolve(getReply(wireProgram("p1", 1n)));
    await first;

    expect(store().activeProgramDetail?.program.id).toBe("p2");
    expect(store().programDetailStatus).toBe("ready");
  });

  it("does not show a late save over another program's detail", async () => {
    routes["GET /api/v1/programs/p2"] = () => getReply(wireProgram("p2", 4n));
    const slow = deferred<Response>();
    routes[SAVE] = () => slow.promise;
    await store().loadProgram("p1");

    const save = store().createOrUpdateProgram(draft());
    await store().loadProgram("p2");
    slow.resolve(saveReply(wireProgram("p1", 2n)));
    await save;

    expect(store().activeProgramDetail?.program.id).toBe("p2");
  });

  it("keeps a save that commits while the list is loading", async () => {
    const slow = deferred<Response>();
    routes[LIST] = () => slow.promise;

    const load = store().loadPrograms();
    await store().createOrUpdateProgram(draft());
    slow.resolve(listReply(wireProgram("p1", 1n), wireProgram("p2", 4n)));
    await load;

    expect(store().programs.map((p) => [p.id, p.version])).toEqual([
      ["p1", 2],
      ["p2", 4],
    ]);
    expect((await cachedProgramList())?.[0]?.name).toBe("Saved");
  });

  it("keeps a newer program that loads while the list is loading", async () => {
    await store().loadPrograms();
    const slow = deferred<Response>();
    routes[LIST] = () => slow.promise;
    routes[GET_P1] = () => getReply(wireProgram("p1", 3n, "Newer"));

    const load = store().loadPrograms();
    await store().loadProgram("p1");
    slow.resolve(listReply(wireProgram("p1", 2n), wireProgram("p2", 4n)));
    await load;

    expect(store().programs[0]?.version).toBe(3);
    expect((await cachedProgramList())?.[0]?.name).toBe("Newer");
  });

  it("keeps a save that commits while that program is loading", async () => {
    const slow = deferred<Response>();
    routes[GET_P1] = () => slow.promise;

    const load = store().loadProgram("p1");
    await store().createOrUpdateProgram(draft());
    slow.resolve(getReply(wireProgram("p1", 1n)));
    await load;

    expect(store().activeProgramDetail?.program.version).toBe(2);
  });

  it("keeps a mutation that commits while the catalog is loading", async () => {
    const slow = deferred<Response>();
    routes[EXERCISES] = () => slow.promise;
    routes[NOTE] = () =>
      proto(
        toBinary(
          UpsertPinnedNoteResponseSchema,
          create(UpsertPinnedNoteResponseSchema, {
            note: { id: "n", userId: "u", exerciseRefId: "ex", content: "new", version: 1n },
          }),
        ),
      );

    const load = store().loadCatalog();
    await store().upsertPinnedNote(NOTE_ROW);
    slow.resolve(exercisesReply());
    await load;

    expect(store().pinnedNotes.map((n) => n.content)).toEqual(["new"]);
    const cached = await loadCachedCatalogSnapshot();
    expect(cached.ok && cached.value?.pinnedNotes).toHaveLength(1);
  });

  it("stays mutating until every concurrent mutation has finished", async () => {
    const slow = deferred<Response>();
    routes[SAVE] = () => slow.promise;
    routes[NOTE] = () => new Response("nope", { status: 500 });

    const save = store().createOrUpdateProgram(draft());
    await store().upsertPinnedNote(NOTE_ROW);
    expect(store().mutating).toBe(true);
    expect(store().mutationError?.code).toBe("INTERNAL");

    slow.resolve(saveReply(wireProgram("p1", 2n)));
    await save;
    expect(store().mutating).toBe(false);
    expect(store().mutationError?.code).toBe("INTERNAL");
  });

  it("drops an out-of-date preview", async () => {
    const slow = deferred<Response>();
    let count = 0;
    const preview = (sets: number) =>
      proto(
        toBinary(
          PreviewProgramBalanceResponseSchema,
          create(PreviewProgramBalanceResponseSchema, {
            plannedBalance: [{ muscleGroupId: "chest", rolling7dEffectiveSets: sets }],
          }),
        ),
      );
    routes[PREVIEW] = () => {
      count += 1;
      return count === 1 ? slow.promise : preview(2);
    };

    const first = store().previewProgramBalance(draft());
    await store().previewProgramBalance(draft());
    slow.resolve(preview(1));
    await first;

    expect(store().previewBalance[0]?.rolling7dEffectiveSets).toBe(2);
    expect(store().previewLoading).toBe(false);
  });
});

describe("failures release the busy flags", () => {
  it("returns ENCODE_ERROR for an unencodable value without sending it", async () => {
    const bad = draft({ historyWindowX: 3_000_000_000 });

    const save = await store().createOrUpdateProgram(bad);
    const preview = await store().previewProgramBalance(bad);

    expect(!save.ok && save.error.code).toBe("ENCODE_ERROR");
    expect(!preview.ok && preview.error.code).toBe("ENCODE_ERROR");
    expect(store().mutating).toBe(false);
    expect(store().previewLoading).toBe(false);
    expect(store().mutationError?.code).toBe("ENCODE_ERROR");
    expect(calls).toHaveLength(0);
  });

  it("releases them when the client throws", async () => {
    const thrower = () => Promise.reject(new Error("boom"));
    store().setApiClient({
      ...createCatalogApiClient({ fetchFn }),
      createOrUpdateProgram: thrower,
      previewProgramBalance: thrower,
    });

    await store().createOrUpdateProgram(draft());
    await store().previewProgramBalance(draft());

    expect(store().mutating).toBe(false);
    expect(store().previewLoading).toBe(false);
    expect(store().previewError?.code).toBe("UNKNOWN_ERROR");
  });

  it("clears a preview error after a successful save", async () => {
    routes[PREVIEW] = () => new Response("nope", { status: 500 });
    await store().previewProgramBalance(draft());
    expect(store().previewError).not.toBeNull();

    await store().createOrUpdateProgram(draft());

    expect(store().previewError).toBeNull();
  });
});

describe("offline", () => {
  async function seedCaches(): Promise<void> {
    routes[EXERCISES] = () => exercisesReply({ equipmentProfiles: [wireProfile("b", 1n, true)] });
    await store().loadCatalog();
    await store().loadPrograms();
    await store().loadProgram("p1");
    resetCatalogStore();
    store().setApiClient(createCatalogApiClient({ fetchFn, timeoutMs: 40 }));
  }

  it.each(["network", "timeout", 502, 503, 504] as const)(
    "serves catalog, list and detail from Dexie, marked cache, on %s",
    async (failure) => {
      await seedCaches();
      down = failure;

      await store().loadCatalog();
      await store().loadPrograms();
      await store().loadProgram("p1");

      expect([store().catalogSource, store().programsSource, store().programDetailSource]).toEqual([
        "cache",
        "cache",
        "cache",
      ]);
      expect(store().equipmentProfiles).toHaveLength(1);
      expect(store().programs).toHaveLength(2);
      expect(store().activeProgramDetail?.program.version).toBe(1);
      expect(store().activeProgramDetail?.mesocycles).toHaveLength(1);
      expect(store().activeProgramDetail?.plannedBalance).toEqual([]);
    },
  );

  it("prefers the cached list over a detail whose version is unknown", async () => {
    await seedCaches();
    await saveCachedProgramDetail({
      program: draft({ version: undefined, name: "Out of step" }),
      mesocycles: [],
    });
    down = "network";
    await store().loadProgram("p1");
    expect(store().activeProgramDetail?.program.version).toBe(1);
    expect(store().activeProgramDetail?.program.name).not.toBe("Out of step");
  });

  it("does not fall back on a real server error", async () => {
    await seedCaches();
    down = 500;

    await store().loadPrograms();
    await store().loadProgram("p1");

    expect(store().programsStatus).toBe("error");
    expect(store().programDetailStatus).toBe("error");
  });

  it("treats a snapshot without versions as view-only, never as a create", async () => {
    const { version: _version, ...old } = draft();
    await getLiftLabDb()?.appMeta.put({
      key: PROGRAMS_SNAPSHOT_META_KEY,
      value: JSON.stringify({ programs: [old] }),
      updatedAt: 1,
    });
    down = "network";

    await store().loadPrograms();
    await store().loadProgram("p1");

    const program = store().activeProgramDetail?.program;
    expect(program?.version).toBeUndefined();
    expect(program !== undefined && selectIsProgramViewOnly(program)).toBe(true);

    down = "no";
    calls = [];
    const save = await store().createOrUpdateProgram(program ?? draft());
    const advance = await store().advanceMesocyclePhase("p1", "p1-m1", "initial");
    expect(!save.ok && save.error.code).toBe("VERSION_UNKNOWN");
    expect(!advance.ok && advance.error.code).toBe("VERSION_UNKNOWN");
    expect(calls).toHaveLength(0);
  });
});

describe("api_base_path", () => {
  it("follows the live UI config on the default client", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return listReply();
    });
    try {
      resetCatalogStore();
      await store().loadPrograms();
      const config = useShellStore.getState().uiConfig;
      useShellStore.getState().applyLiveConfig({ ...config, api_base_path: "/lab/api/" });
      await store().loadPrograms();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(seen).toEqual([
      "/api/v1/programs?include_archived=true",
      "/lab/api/v1/programs?include_archived=true",
    ]);
  });
});
