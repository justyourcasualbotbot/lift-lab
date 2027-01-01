// A small program, its bundle, and a server that only remembers, for the sync and workout tests.
import { toBinary } from "@bufbuild/protobuf";
import { isOk, ok, type Result, type WsError } from "ws-error-typescript";
import { makeCatalogApiError } from "@/api/errorMap";
import { toProtoHydrationBundle } from "@/api/protoMapping";
import type {
  SyncApiClient,
  SyncApiError,
  UploadItemResult,
  UploadRequest,
  UploadStatus,
} from "@/api/syncClient";
import type {
  EquipmentSetupProfile,
  MasterExercise,
  PinnedNote,
  Program,
  ProgramExerciseSlot,
  WorkoutSplitDay,
} from "@/api/types";
import type {
  HydrationBundle,
  RecentSession,
  ScheduleAdjustment,
  WorkoutDraft,
  WorkoutSession,
} from "@/api/workoutTypes";
import { HydrationBundleSchema } from "@/generated/proto/sync_api_pb";
import { LiftLabDb } from "@/storage/db";
import { createDraft, finishDraft, replaceBundle, startDownload } from "@/storage/workoutDb";

export const T0 = Date.UTC(2027, 0, 4, 12);
export const MINUTE = 60_000;

const opened: LiftLabDb[] = [];
let dbCount = 0;

export function freshName(): string {
  dbCount += 1;
  return `workout-test-${dbCount}`;
}

/** Another call with the same name is another tab. */
export function openTab(name = freshName()): LiftLabDb {
  const db = new LiftLabDb(name);
  opened.push(db);
  return db;
}

export function closeTabs(): void {
  for (const db of opened.splice(0)) {
    db.close();
  }
}

export function value<T>(result: Result<T, WsError>): T {
  if (!isOk(result)) {
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

export const code = (result: Result<unknown, WsError>): string =>
  result.ok ? "ok" : result.error.code;

const exercise = (id: string): MasterExercise => ({
  id,
  canonicalName: id,
  movementPattern: "horizontal_push",
  equipmentCategory: "barbell",
  primaryMuscleGroupId: "chest",
  secondaryMuscles: [],
  isBenchmarkEligible: false,
  biomechanicalProfile: "",
  createdAtEpochMs: 1,
});

export const slot = (
  id: string,
  orderIndex: number,
  fields: Partial<ProgramExerciseSlot> = {},
): ProgramExerciseSlot => ({
  id,
  splitDayId: "day-a",
  orderIndex,
  exerciseRefId: "bench",
  structuralType: "standard",
  isBenchmark: false,
  plannedWarmups: [],
  targetSets: 2,
  targetRepSpec: { kind: "rep_range", minReps: 6, maxReps: 8 },
  weightUnit: "kg",
  defaultIntensifier: "none",
  programComments: "",
  ...fields,
});

export const day = (
  id: string,
  dayIndex: number,
  slots: readonly ProgramExerciseSlot[] = [],
): WorkoutSplitDay => ({
  id,
  programId: "prog",
  dayIndex,
  name: id,
  targetMuscleGroupIds: [],
  slots,
});

export const profile = (
  id: string,
  fields: Partial<EquipmentSetupProfile> = {},
): EquipmentSetupProfile => ({
  id,
  userId: "me",
  exerciseRefId: "bench",
  profileName: id,
  isDefault: true,
  attributes: { customKv: {} },
  loadIncrementKg: 2.5,
  updatedAtEpochMs: 1,
  version: 1,
  ...fields,
});

export const pinned = (id: string, fields: Partial<PinnedNote> = {}): PinnedNote => ({
  id,
  userId: "me",
  exerciseRefId: "bench",
  content: "Elbows in",
  status: "active",
  updatedAtEpochMs: 1,
  version: 1,
  ...fields,
});

/** Day B: a giant set in lb. Day A: bench with a warm-up, a superset of row (3 sets) and curl (2 sets), a myorep match. */
export const program: Program = {
  id: "prog",
  userId: "me",
  name: "Program",
  goal: "",
  status: "active",
  historyWindowX: 6,
  createdAtEpochMs: 1,
  updatedAtEpochMs: 1,
  version: 1,
  splitDays: [
    day("day-c", 7),
    day("day-a", 1, [
      slot("s-curl", 3, {
        exerciseRefId: "curl",
        structuralType: "superset",
        supersetGroupId: "g1",
      }),
      slot("s-bench", 1, {
        equipmentProfileId: "rack",
        plannedWarmups: [{ sets: 1, reps: 5, weightUnit: "kg", weightKg: 20 }],
      }),
      slot("s-row", 2, {
        exerciseRefId: "row",
        structuralType: "superset",
        supersetGroupId: "g1",
        targetSets: 3,
      }),
      slot("s-match", 4, { exerciseRefId: "raise", structuralType: "myorep_match" }),
    ]),
    day("day-b", 3, [
      slot("s-b", 1, {
        splitDayId: "day-b",
        weightUnit: "lb",
        structuralType: "giant_set",
        targetRepSpec: { kind: "total_rep_pool", totalRepPool: 40 },
      }),
    ]),
  ],
  activeMesocycle: {
    id: "meso",
    programId: "prog",
    userId: "me",
    cycleNumber: 1,
    currentPhase: "initial",
    phaseWeekPlan: { initialWeeks: 1, intenseWeeks: 1, deloadWeeks: 1, benchmarkWeeks: 1 },
    startDateEpochMs: 1,
    benchmarkDiscontinuous: false,
  },
};

export const makeBundle = (fields: Partial<HydrationBundle> = {}): HydrationBundle => ({
  hydrationEpochMs: T0,
  activePrograms: [{ programId: "prog", name: "Program" }],
  program,
  nextSplitDayId: "day-a",
  masterExercises: ["bench", "row", "curl", "raise", "press"].map(exercise),
  overlays: [],
  equipmentProfiles: [
    profile("old-rack", { isDefault: false }),
    profile("rack"),
    profile("press-setup", { exerciseRefId: "press" }),
  ],
  pinnedNotes: [pinned("note-1", { version: 4 })],
  muscleGroups: [],
  exerciseHistory: [],
  historyTruncated: false,
  muscleGroupBalance: [],
  recentSessions: [],
  ...fields,
});

export const bundleBytes = (bundle: HydrationBundle): Uint8Array =>
  toBinary(HydrationBundleSchema, toProtoHydrationBundle(bundle));

export async function storeBundle(db: LiftLabDb, bundle = makeBundle()): Promise<void> {
  const start = value(await startDownload(db));
  value(await replaceBundle(bundleBytes(bundle), { ...start }, db));
}

export const draft = (id: string, startedAtEpochMs = T0): WorkoutDraft => ({
  id,
  userId: "me",
  mesocycleId: "meso",
  splitDayId: "day-a",
  phaseTag: "initial",
  startedAtEpochMs,
  deviceId: "dev",
  contextTags: [],
  exercises: [],
  notes: [],
});

export const session = (
  id: string,
  startedAtEpochMs = T0,
  fields: Partial<WorkoutSession> = {},
): WorkoutSession => ({
  id,
  userId: "me",
  mesocycleId: "meso",
  splitDayId: "day-a",
  phaseTag: "initial",
  startedAtEpochMs,
  completedAtEpochMs: startedAtEpochMs + MINUTE,
  deviceId: "dev",
  syncStatus: "pending_sync",
  contextTags: [],
  exercises: [
    {
      id: `${id}-e`,
      sessionId: id,
      plannedExerciseRefId: "bench",
      actualExerciseRefId: "bench",
      executionOrder: 0,
      structuralType: "standard",
      timerEnabled: false,
      sets: [
        {
          id: `${id}-s`,
          performedExerciseId: `${id}-e`,
          setIndex: 0,
          setKind: "working",
          clusters: [
            {
              clusterIndex: 0,
              clusterType: "primary",
              weightKg: 80,
              weightUnit: "kg",
              repsCompleted: 8,
            },
          ],
        },
      ],
    },
  ],
  notes: [],
  ...fields,
});

export const skip = (
  id: string,
  createdAtEpochMs = T0,
  fields: Partial<ScheduleAdjustment> = {},
): ScheduleAdjustment => ({
  id,
  userId: "me",
  mesocycleId: "meso",
  plannedSplitDayId: "day-a",
  occurredDate: "2027-01-04",
  kind: "skipped_day",
  resolutionMode: "shift_schedule",
  applyToFutureProposalFlag: false,
  createdAtEpochMs,
  ...fields,
});

export const recent = (sessionId: string, startedAtEpochMs: number): RecentSession => ({
  sessionId,
  mesocycleId: "meso",
  splitDayId: "day-a",
  splitDayName: "A",
  programName: "Program",
  startedAtEpochMs,
  completedAtEpochMs: startedAtEpochMs + 1,
  exerciseCount: 1,
  workingSetCount: 1,
});

export async function addFinished(db: LiftLabDb, own: WorkoutSession): Promise<void> {
  const created = value(await createDraft(draft(own.id, own.startedAtEpochMs), db));
  value(await finishDraft(own, created.revision, db));
}

export const apiError = (
  errorCode: SyncApiError["code"],
  httpStatus?: number,
): Result<never, SyncApiError> => ({
  ok: false,
  error: makeCatalogApiError({ code: errorCode, message: `test ${errorCode}`, httpStatus }),
});

type Answer<T> = Result<T, SyncApiError>;

/** Accepts everything unless told otherwise. */
export class FakeServer implements SyncApiClient {
  readonly uploads: UploadRequest[] = [];
  readonly hydrates: (string | undefined)[] = [];
  /** All ids in the order they arrived. */
  readonly received: string[] = [];
  /** Runs for each request; its error is the answer, and nothing is stored. */
  onUpload: (request: UploadRequest) => Promise<Answer<unknown> | undefined> = async () =>
    undefined;
  onHydrate: () => Promise<Answer<unknown> | undefined> = async () => undefined;
  statusOf: (id: string) => UploadStatus = () => "stored";
  bundle: HydrationBundle = makeBundle();

  async upload(request: UploadRequest) {
    this.uploads.push(request);
    const refused = await this.onUpload(request);
    if (refused !== undefined && !refused.ok) {
      return refused;
    }
    const answer = (rows: readonly { readonly id: string }[] = []): UploadItemResult[] =>
      rows.map(({ id }) => {
        this.received.push(id);
        const status = this.statusOf(id);
        const refusal = { code: "validation_failed", message: "Bad value" };
        return { id, status, ...(status === "rejected" ? refusal : { code: "", message: "" }) };
      });
    return ok({
      sessions: answer(request.sessions),
      adjustments: answer(request.adjustments),
      notes: answer(request.notes),
      profiles: answer(request.profiles),
    });
  }

  async hydrate(programId?: string) {
    this.hydrates.push(programId);
    const refused = await this.onHydrate();
    return refused !== undefined && !refused.ok
      ? refused
      : ok({ bytes: bundleBytes(this.bundle), bundle: this.bundle });
  }
}
