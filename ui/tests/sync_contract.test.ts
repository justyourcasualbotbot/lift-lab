import {
  create,
  type DescMessage,
  fromBinary,
  isFieldSet,
  type Message,
  type MessageShape,
  toBinary,
} from "@bufbuild/protobuf";
import { type ReflectMessage, reflect } from "@bufbuild/protobuf/reflect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isErr, isOk } from "ws-error-typescript";
import * as mapping from "@/api/protoMapping";
import {
  fromProtoHydrationBundle,
  fromProtoScheduleAdjustment,
  fromProtoWorkoutSession,
  toProtoHydrationBundle,
  toProtoScheduleAdjustment,
  toProtoWorkoutSession,
} from "@/api/protoMapping";
import type { FetchFn } from "@/api/protoRequest";
import {
  createSyncApiClient,
  decodeHydrationBundle,
  measureUpload,
  SYNC_MAX_ADJUSTMENTS,
  SYNC_MAX_BODY_BYTES,
  SYNC_MAX_METADATA,
  SYNC_MAX_SESSIONS,
  type UploadRequest,
} from "@/api/syncClient";
import type { EquipmentSetupProfile, PinnedNote, Program } from "@/api/types";
import type { HydrationBundle, ScheduleAdjustment, WorkoutSession } from "@/api/workoutTypes";
import { CatalogApiErrorResponseSchema } from "@/generated/proto/catalog_api_pb";
import { ErrorCode, ErrorPayloadSchema, TimestampMsSchema } from "@/generated/proto/common_pb";
import * as pbEnums from "@/generated/proto/domain_pb";
import {
  type JointFlag as PbJointFlag,
  type SetKind as PbSetKind,
  PerformedSetSchema,
  ScheduleAdjustmentSchema,
  WorkoutSessionSchema,
} from "@/generated/proto/domain_pb";
import {
  HydrationBundleSchema,
  HydrationRequestSchema,
  IngestItemStatus,
  IngestSessionBundleRequestSchema,
  IngestSessionBundleResponseSchema,
} from "@/generated/proto/sync_api_pb";

const note: PinnedNote = {
  id: "note-1",
  userId: "local_primary",
  exerciseRefId: "ex-1",
  programId: "prog-1",
  content: "Elbows in",
  status: "active",
  updatedAtEpochMs: 1_700_000_000_001,
  version: 2,
};

const profile: EquipmentSetupProfile = {
  id: "prof-1",
  userId: "local_primary",
  exerciseRefId: "ex-1",
  profileName: "Rack 2",
  isDefault: true,
  attributes: {
    benchAngleDeg: 30,
    jHookHeight: "7",
    safetyPinSlot: "3",
    cablePulleyHeight: "12",
    seatSlot: "4",
    attachment: "rope",
    gripWidth: "narrow",
    customKv: { pad: "2" },
  },
  loadIncrementKg: 2.5,
  updatedAtEpochMs: 1_700_000_000_002,
  version: 3,
};

const fullSession: WorkoutSession = {
  id: "s-1",
  userId: "local_primary",
  mesocycleId: "meso-1",
  splitDayId: "day-1",
  phaseTag: "intense",
  startedAtEpochMs: 1_700_000_000_000,
  completedAtEpochMs: 1_700_000_360_000,
  deviceId: "dev-1",
  syncStatus: "pending_sync",
  readinessTag: "high",
  contextTags: ["travel"],
  exercises: [
    {
      id: "pe-1",
      sessionId: "s-1",
      programSlotId: "slot-1",
      plannedExerciseRefId: "ex-1",
      actualExerciseRefId: "ex-2",
      swapReason: "rack taken",
      supersetGroupId: "ss-1",
      executionOrder: 1,
      structuralType: "superset",
      equipmentProfileSnapshot: profile,
      repTargetEstablished: 12,
      totalRepPoolTarget: 40,
      timerEnabled: true,
      jointFlag: "tight",
      stimulusRating: "med",
      sets: [
        {
          id: "set-1",
          performedExerciseId: "pe-1",
          setIndex: 1,
          setKind: "working",
          restBeforeSec: 90,
          setDurationSec: 40,
          avgRepTimeSec: 3.5,
          prescribedTargetSnapshot: {
            targetWeightKg: 80,
            targetReps: 8,
            targetRir: 2,
            policyVersion: "v1",
          },
          clusters: [
            {
              clusterIndex: 1,
              clusterType: "dropset",
              weightKg: 80,
              weightUnit: "lb",
              repsCompleted: 8,
              rir: 1.5,
              failureRepMarker: 9,
              predictedFailureRep: 10,
              followupTarget: {
                nextClusterType: "myorep_mini",
                targetWeightKg: 60,
                targetReps: 5,
              },
              intraClusterRestSec: 15,
            },
          ],
        },
      ],
    },
  ],
  notes: [
    {
      id: "ln-1",
      userId: "local_primary",
      sessionId: "s-1",
      performedExerciseId: "pe-1",
      content: "Felt good",
      createdAtEpochMs: 1_700_000_100_000,
    },
  ],
};

const bareSession: WorkoutSession = {
  id: "s-2",
  userId: "",
  mesocycleId: "meso-1",
  splitDayId: "day-1",
  phaseTag: "initial",
  startedAtEpochMs: 1,
  deviceId: "",
  syncStatus: "unspecified",
  contextTags: [],
  exercises: [
    {
      id: "pe-1",
      sessionId: "",
      plannedExerciseRefId: "ex-1",
      actualExerciseRefId: "ex-1",
      executionOrder: 0,
      structuralType: "standard",
      timerEnabled: false,
      sets: [
        {
          id: "set-1",
          performedExerciseId: "",
          setIndex: 0,
          setKind: "warmup",
          clusters: [
            {
              clusterIndex: 0,
              clusterType: "primary",
              weightKg: 0,
              weightUnit: "kg",
            },
          ],
        },
      ],
    },
  ],
  notes: [{ id: "ln-1", userId: "", sessionId: "", content: "x", createdAtEpochMs: 2 }],
};

const fullAdjustment: ScheduleAdjustment = {
  id: "a-1",
  userId: "local_primary",
  mesocycleId: "meso-1",
  plannedSplitDayId: "day-2",
  occurredDate: "2027-01-01",
  kind: "muscle_group_override",
  resolutionMode: "replace_muscle_group",
  replacedMuscleGroupId: "chest",
  substituteMuscleGroupId: "back",
  reason: "sore",
  applyToFutureProposalFlag: true,
  createdAtEpochMs: 1_700_000_000_003,
};

const bareAdjustment: ScheduleAdjustment = {
  id: "a-2",
  userId: "",
  mesocycleId: "meso-1",
  plannedSplitDayId: "day-2",
  occurredDate: "2027-01-01",
  kind: "skipped_day",
  resolutionMode: "shift_schedule",
  applyToFutureProposalFlag: false,
  createdAtEpochMs: 1,
};

const program: Program = {
  id: "prog-1",
  userId: "local_primary",
  name: "PPL",
  goal: "size",
  status: "active",
  historyWindowX: 6,
  createdAtEpochMs: 1,
  updatedAtEpochMs: 2,
  version: 4,
  activeMesocycle: {
    id: "meso-1",
    programId: "prog-1",
    userId: "local_primary",
    cycleNumber: 1,
    currentPhase: "deload",
    phaseWeekPlan: { initialWeeks: 1, intenseWeeks: 2, deloadWeeks: 1, benchmarkWeeks: 1 },
    startDateEpochMs: 3,
    endDateEpochMs: 4,
    benchmarkDiscontinuous: true,
  },
  splitDays: [
    {
      id: "day-1",
      programId: "prog-1",
      dayIndex: 1,
      name: "Push",
      targetMuscleGroupIds: ["chest"],
      slots: [
        {
          id: "slot-1",
          splitDayId: "day-1",
          orderIndex: 1,
          exerciseRefId: "ex-1",
          equipmentProfileId: "prof-1",
          structuralType: "superset",
          supersetGroupId: "ss-1",
          isBenchmark: true,
          plannedWarmups: [{ sets: 1, reps: 5, weightKg: 20, weightUnit: "lb" }],
          targetSets: 3,
          targetRepSpec: { kind: "rep_range", minReps: 6, maxReps: 8 },
          startingWeightKg: 60,
          weightUnit: "lb",
          defaultIntensifier: "myorep",
          programComments: "slow",
        },
      ],
    },
  ],
};

const fullBundle: HydrationBundle = {
  hydrationEpochMs: 1_700_000_500_000,
  activePrograms: [{ programId: "prog-1", name: "PPL" }],
  program,
  nextSplitDayId: "day-1",
  masterExercises: [
    {
      id: "ex-1",
      canonicalName: "Bench",
      movementPattern: "horizontal_push",
      equipmentCategory: "barbell",
      primaryMuscleGroupId: "chest",
      secondaryMuscles: [{ muscleGroupId: "arms", volumeWeight: 0.5 }],
      isBenchmarkEligible: true,
      biomechanicalProfile: "mid",
      createdAtEpochMs: 5,
    },
  ],
  overlays: [
    {
      exerciseRefId: "ex-2",
      userId: "local_primary",
      masterExerciseId: "ex-1",
      isCustom: true,
      customName: "My bench",
      customPrimaryMuscleId: "chest",
      customSecondaryMuscles: [{ muscleGroupId: "arms", volumeWeight: 0.25 }],
      isBenchmarkEligibleOverride: true,
      isArchived: true,
      updatedAtEpochMs: 6,
      version: 2,
    },
  ],
  equipmentProfiles: [profile],
  pinnedNotes: [note],
  muscleGroups: [
    {
      id: "chest",
      name: "Chest",
      region: "upper_push",
      defaultRecoveryHours: 48,
      defaultMinFreqPerWeek: 1,
      defaultMaxFreqPerWeek: 3,
    },
  ],
  exerciseHistory: [
    {
      actualExerciseRefId: "ex-2",
      entries: [
        {
          sessionId: "s-0",
          mesocycleId: "meso-1",
          splitDayId: "day-1",
          phaseTag: "benchmark",
          startedAtEpochMs: 7,
          exercise: fullSession
            .exercises[0] as HydrationBundle["exerciseHistory"][number]["entries"][number]["exercise"],
          notes: fullSession.notes,
        },
      ],
    },
  ],
  historyTruncated: true,
  muscleGroupBalance: [
    {
      userId: "local_primary",
      muscleGroupId: "chest",
      rolling7dSessions: 2,
      daysSinceLastHit: 1,
      rolling7dEffectiveSets: 8.5,
      rolling7dEffectiveLoad: 1000,
      guardrailStatus: "optimal",
      guardrailReason: "fine",
    },
  ],
  microPolicy: { policyVersion: "v1", compiledAtEpochMs: 8, payload: new Uint8Array([1, 2]) },
  recentSessions: [
    {
      sessionId: "s-0",
      mesocycleId: "meso-1",
      splitDayId: "day-1",
      splitDayName: "Push",
      programName: "PPL",
      startedAtEpochMs: 9,
      completedAtEpochMs: 10,
      exerciseCount: 3,
      workingSetCount: 12,
    },
  ],
};

const bareBundle: HydrationBundle = {
  hydrationEpochMs: 1,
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
};

/** Names of the fields that are not set anywhere below `message`. */
function unsetFields(root: ReflectMessage): string[] {
  const seen = new Map<string, boolean>();
  const visit = (message: ReflectMessage): void => {
    for (const field of message.fields) {
      const set = isFieldSet(message.message, field);
      const name = `${message.desc.name}.${field.name}`;
      // Each rep spec uses one side of the oneof.
      if (field.oneof === undefined) {
        seen.set(name, set || seen.get(name) === true);
      }
      if (!set) {
        continue;
      }
      if (field.fieldKind === "message") {
        visit(message.get(field));
      } else if (field.fieldKind === "list" && field.listKind === "message") {
        for (const item of message.get(field)) {
          visit(item as ReflectMessage);
        }
      }
    }
  };
  visit(root);
  return [...seen].filter(([, set]) => !set).map(([name]) => name);
}

function wire<Desc extends DescMessage>(
  schema: Desc,
  message: MessageShape<Desc>,
): MessageShape<Desc> {
  return fromBinary(schema, toBinary(schema, message));
}

describe("workout, adjustment, and bundle mapping", () => {
  it("round-trips a session with every field set, and the fixture misses none", () => {
    const pb = wire(WorkoutSessionSchema, toProtoWorkoutSession(fullSession));
    expect(unsetFields(reflect(WorkoutSessionSchema, pb))).toEqual([]);
    expect(fromProtoWorkoutSession(pb)).toStrictEqual(fullSession);
  });

  it("keeps absent optional session fields absent", () => {
    const pb = wire(WorkoutSessionSchema, toProtoWorkoutSession(bareSession));
    expect(fromProtoWorkoutSession(pb)).toStrictEqual(bareSession);
  });

  it("keeps every optional number that is 0 as 0", () => {
    const zeros: WorkoutSession = {
      ...fullSession,
      exercises: fullSession.exercises.map((exercise) => ({
        ...exercise,
        repTargetEstablished: 0,
        totalRepPoolTarget: 0,
        sets: exercise.sets.map((set) => ({
          ...set,
          restBeforeSec: 0,
          setDurationSec: 0,
          avgRepTimeSec: 0,
          prescribedTargetSnapshot: {
            targetWeightKg: 0,
            targetReps: 0,
            targetRir: 0,
            policyVersion: "v1",
          },
          clusters: set.clusters.map((c) => ({
            ...c,
            repsCompleted: 0,
            rir: 0,
            failureRepMarker: 0,
            predictedFailureRep: 0,
            intraClusterRestSec: 0,
          })),
        })),
      })),
    };
    const pb = wire(WorkoutSessionSchema, toProtoWorkoutSession(zeros));
    expect(fromProtoWorkoutSession(pb)).toStrictEqual(zeros);
  });

  it("maps every enum value to the one with its name, and back", () => {
    const check = <T extends string>(
      names: Readonly<Record<number, string>>,
      from: (value: never) => T,
      to: (name: T) => number,
    ) => {
      const values = Object.values(names).filter((v) => typeof v === "number");
      expect(values.length).toBeGreaterThan(2);
      for (const value of values) {
        const name = from(value as never);
        expect(name).toBe(names[value]?.toLowerCase());
        expect(to(name)).toBe(value);
      }
    };
    check(pbEnums.SetKind, mapping.fromProtoSetKind, mapping.toProtoSetKind);
    check(pbEnums.SetClusterType, mapping.fromProtoSetClusterType, mapping.toProtoSetClusterType);
    check(pbEnums.ReadinessTag, mapping.fromProtoReadinessTag, mapping.toProtoReadinessTag);
    check(pbEnums.JointFlag, mapping.fromProtoJointFlag, mapping.toProtoJointFlag);
    check(pbEnums.StimulusRating, mapping.fromProtoStimulusRating, mapping.toProtoStimulusRating);
    check(pbEnums.MesocyclePhase, mapping.fromProtoMesocyclePhase, mapping.toProtoMesocyclePhase);
    check(
      pbEnums.SessionSyncStatus,
      mapping.fromProtoSessionSyncStatus,
      mapping.toProtoSessionSyncStatus,
    );
    check(
      pbEnums.ExerciseStructuralType,
      mapping.fromProtoStructuralType,
      mapping.toProtoStructuralType,
    );
    check(
      pbEnums.PinnedNoteStatus,
      mapping.fromProtoPinnedNoteStatus,
      mapping.toProtoPinnedNoteStatus,
    );
    check(
      pbEnums.ScheduleAdjustmentKind,
      mapping.fromProtoScheduleAdjustmentKind,
      mapping.toProtoScheduleAdjustmentKind,
    );
    check(
      pbEnums.ScheduleResolutionMode,
      mapping.fromProtoScheduleResolutionMode,
      mapping.toProtoScheduleResolutionMode,
    );
    check(
      pbEnums.MuscleGuardrailStatus,
      mapping.fromProtoGuardrailStatus,
      mapping.toProtoGuardrailStatus,
    );
  });

  it("round-trips skipped days with and without optional fields", () => {
    const full = wire(ScheduleAdjustmentSchema, toProtoScheduleAdjustment(fullAdjustment));
    expect(unsetFields(reflect(ScheduleAdjustmentSchema, full))).toEqual([]);
    expect(fromProtoScheduleAdjustment(full)).toStrictEqual(fullAdjustment);
    const bare = wire(ScheduleAdjustmentSchema, toProtoScheduleAdjustment(bareAdjustment));
    expect(fromProtoScheduleAdjustment(bare)).toStrictEqual(bareAdjustment);
  });

  it("round-trips a bundle with every field set and with every optional one absent", () => {
    const full = wire(HydrationBundleSchema, toProtoHydrationBundle(fullBundle));
    expect(unsetFields(reflect(HydrationBundleSchema, full))).toEqual([]);
    expect(fromProtoHydrationBundle(full)).toEqual(fullBundle);
    const bare = wire(HydrationBundleSchema, toProtoHydrationBundle(bareBundle));
    expect(fromProtoHydrationBundle(bare)).toStrictEqual(bareBundle);
  });

  it("reads unknown enum values as unspecified", () => {
    const set = create(PerformedSetSchema, { setKind: 99 as PbSetKind });
    const pb = toProtoWorkoutSession(bareSession);
    const exercise = pb.exercises[0] as Exclude<(typeof pb.exercises)[number], Message<never>>;
    exercise.sets = [set];
    exercise.jointFlag = 99 as PbJointFlag;
    const back = fromProtoWorkoutSession(wire(WorkoutSessionSchema, pb));
    expect(back.exercises[0]?.jointFlag).toBe("unspecified");
    expect(back.exercises[0]?.sets[0]?.setKind).toBe("unspecified");
  });
});

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

function proto(bytes: Uint8Array, status = 200): Response {
  return new Response(bytes.slice(), {
    status,
    headers: { "Content-Type": "application/x-protobuf" },
  });
}

interface Sent {
  url: string;
  body: Uint8Array;
}

function clientFor(response: () => Response, sent: Sent[] = []) {
  const fetchFn: FetchFn = async (input, init) => {
    sent.push({ url: String(input), body: init?.body as Uint8Array });
    return response();
  };
  return createSyncApiClient({ fetchFn });
}

const request: UploadRequest = {
  deviceId: "dev-1",
  sessions: [fullSession, { ...bareSession }],
  adjustments: [fullAdjustment],
  notes: [note],
  profiles: [profile],
};

function answer(
  sessionIds: readonly string[] = ["s-1", "s-2"],
  status: IngestItemStatus = IngestItemStatus.STORED,
): Uint8Array {
  return toBinary(
    IngestSessionBundleResponseSchema,
    create(IngestSessionBundleResponseSchema, {
      sessionResults: sessionIds.map((id) => ({ id, status })),
      scheduleAdjustmentResults: [{ id: "a-1", status: IngestItemStatus.ALREADY_STORED }],
      pinnedNoteResults: [{ id: "note-1", status: IngestItemStatus.KEPT_NEWER }],
      equipmentProfileResults: [
        {
          id: "prof-1",
          status: IngestItemStatus.REJECTED,
          code: "validation_failed",
          message: "no",
        },
      ],
    }),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SyncApiClient.upload", () => {
  it("sends every list and returns one result per item", async () => {
    const sent: Sent[] = [];
    const result = await clientFor(() => proto(answer()), sent).upload(request);

    expect(isOk(result)).toBe(true);
    if (!isOk(result)) {
      return;
    }
    expect(result.value.sessions.map((r) => [r.id, r.status])).toEqual([
      ["s-1", "stored"],
      ["s-2", "stored"],
    ]);
    expect(result.value.adjustments[0]?.status).toBe("already_stored");
    expect(result.value.notes[0]?.status).toBe("kept_newer");
    expect(result.value.profiles[0]).toEqual({
      id: "prof-1",
      status: "rejected",
      code: "validation_failed",
      message: "no",
    });

    expect(sent[0]?.url).toBe("/api/v1/sync/upload");
    const body = fromBinary(IngestSessionBundleRequestSchema, sent[0]?.body as Uint8Array);
    expect(body.deviceId).toBe("dev-1");
    expect(body.sessions.map((s) => s.id)).toEqual(["s-1", "s-2"]);
    expect(body.scheduleAdjustments.map((a) => a.id)).toEqual(["a-1"]);
    expect(body.metadataDeltas?.pinnedNotes.map((n) => n.id)).toEqual(["note-1"]);
    expect(body.metadataDeltas?.equipmentProfiles.map((p) => p.id)).toEqual(["prof-1"]);
  });

  it("reports a status it does not know as unknown", async () => {
    for (const status of [IngestItemStatus.UNSPECIFIED, 77 as IngestItemStatus]) {
      const result = await clientFor(() => proto(answer(["s-1", "s-2"], status))).upload(request);
      expect(isOk(result) && result.value.sessions[0]?.status).toBe("unknown");
    }
  });

  it.each([
    ["swapped", ["s-2", "s-1"]],
    ["missing", ["s-1"]],
    ["extra", ["s-1", "s-2", "s-3"]],
    ["foreign", ["s-1", "s-9"]],
  ])("refuses %s results", async (_name, ids) => {
    const result = await clientFor(() => proto(answer(ids))).upload(request);
    expect(isErr(result) && result.error.code).toBe("DECODE_ERROR");
  });

  it("refuses results of another skipped day, note, or profile", async () => {
    const other = (change: Partial<UploadRequest>) =>
      clientFor(() => proto(answer())).upload({ ...request, ...change });
    for (const change of [
      { adjustments: [{ ...fullAdjustment, id: "x" }] },
      { notes: [{ ...note, id: "x" }] },
      { profiles: [{ ...profile, id: "x" }] },
    ]) {
      const result = await other(change);
      expect(isErr(result) && result.error.code).toBe("DECODE_ERROR");
    }
  });

  it("knows the limits of the server", () => {
    expect([SYNC_MAX_SESSIONS, SYNC_MAX_ADJUSTMENTS, SYNC_MAX_METADATA]).toEqual([20, 100, 100]);
    expect(SYNC_MAX_BODY_BYTES).toBe(1024 * 1024);
  });

  it("decides a 413 by the status, whatever the body says or does", async () => {
    const envelope = toBinary(
      CatalogApiErrorResponseSchema,
      create(CatalogApiErrorResponseSchema, {
        error: create(ErrorPayloadSchema, {
          code: ErrorCode.INTERNAL,
          message: "x",
          details: { catalog_error_code: "persistence_error" },
        }),
      }),
    );
    const broken = () => {
      const stream = new ReadableStream({
        start(controller) {
          controller.error(new TypeError("connection reset"));
        },
      });
      return new Response(stream, { status: 413 });
    };
    for (const response of [() => proto(envelope, 413), broken]) {
      const client = clientFor(response);
      const upload = await client.upload(request);
      const hydrate = await client.hydrate();
      const errors = [isErr(upload) && upload.error, isErr(hydrate) && hydrate.error];
      for (const error of errors) {
        expect(error && [error.code, error.httpStatus]).toEqual(["PAYLOAD_TOO_LARGE", 413]);
      }
    }
  });

  it("keeps the HTTP status of other errors", async () => {
    const result = await clientFor(() => new Response("bad", { status: 400 })).upload(request);
    expect(isErr(result) && result.error.httpStatus).toBe(400);
    expect(isErr(result) && result.error.code).toBe("INVALID_ARGUMENT");
  });

  it("times out after 30 seconds, not before", async () => {
    vi.useFakeTimers();
    const fetchFn: FetchFn = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    let done = false;
    const pending = createSyncApiClient({ fetchFn })
      .upload(request)
      .then((result) => {
        done = true;
        return result;
      });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(isErr(result) && result.error.code).toBe("TIMEOUT");
  });

  it("measures one item and reports one that cannot be encoded", () => {
    const size = measureUpload({ deviceId: "d", sessions: [fullSession] });
    expect(isOk(size) && size.value).toBeGreaterThan(100);

    const broken = measureUpload({
      deviceId: "d",
      sessions: [{ ...fullSession, exercises: [], notes: [], contextTags: [] }].map((s) => ({
        ...s,
        exercises: fullSession.exercises.map((e) => ({ ...e, executionOrder: 1.5 })),
      })),
    });
    expect(isErr(broken) && broken.error.code).toBe("ENCODE_ERROR");
  });

  it("refuses times and versions that the encoder would turn into 0", () => {
    const nan = Number.NaN;
    const bad: readonly Partial<UploadRequest>[] = [
      { sessions: [{ ...fullSession, startedAtEpochMs: nan }] },
      { sessions: [{ ...fullSession, completedAtEpochMs: nan }] },
      {
        sessions: [
          {
            ...fullSession,
            notes: bareSession.notes.map((n) => ({ ...n, createdAtEpochMs: nan })),
          },
        ],
      },
      { adjustments: [{ ...fullAdjustment, createdAtEpochMs: nan }] },
      { notes: [{ ...note, version: nan }] },
      { notes: [{ ...note, updatedAtEpochMs: nan }] },
      { profiles: [{ ...profile, version: nan }] },
      { profiles: [{ ...profile, updatedAtEpochMs: nan }] },
    ];
    for (const change of bad) {
      const size = measureUpload({ deviceId: "d", ...change });
      expect(isErr(size) && size.error.code).toBe("ENCODE_ERROR");
    }
  });
});

describe("SyncApiClient.hydrate", () => {
  const bytes = toBinary(HydrationBundleSchema, toProtoHydrationBundle(fullBundle));

  it("sends the program choice and returns the raw bytes with the decoded bundle", async () => {
    const sent: Sent[] = [];
    const client = clientFor(() => proto(bytes), sent);
    const result = await client.hydrate("prog-1");
    await client.hydrate();

    expect(isOk(result) && result.value.bytes).toEqual(bytes);
    expect(isOk(result) && result.value.bundle.program?.id).toBe("prog-1");
    expect(sent[0]?.url).toBe("/api/v1/sync/hydrate");
    const requests = sent.map((s) => fromBinary(HydrationRequestSchema, s.body));
    expect(requests.map((r) => r.programId)).toEqual(["prog-1", undefined]);
  });

  it("refuses bodies that are not a bundle", async () => {
    const zeroTime = toBinary(
      HydrationBundleSchema,
      create(HydrationBundleSchema, { hydrationEpoch: create(TimestampMsSchema) }),
    );
    for (const body of [new Uint8Array(), zeroTime, new TextEncoder().encode("<html></html>")]) {
      expect(isErr(decodeHydrationBundle(body))).toBe(true);
      const result = await clientFor(() => proto(body)).hydrate();
      expect(isErr(result) && result.error.code).toBe("DECODE_ERROR");
    }
  });
});
