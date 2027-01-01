import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { beforeEach, describe, expect, it } from "vitest";
import { err, isErr, isOk, makeError, ok } from "ws-error-typescript";
import { createCatalogApiClient, type FetchFn } from "@/api/client";
import { catalogErrorDisplayMap, formatCatalogError, makeCatalogApiError } from "@/api/errorMap";
import type {
  CatalogSnapshot,
  EquipmentSetupProfile,
  MasterExercise,
  PinnedNote,
  Program,
  UserExerciseOverlay,
} from "@/api/types";
import {
  AdvanceMesocyclePhaseRequestSchema,
  AdvanceMesocyclePhaseResponseSchema,
  AppendMasterExerciseRequestSchema,
  AppendMasterExerciseResponseSchema,
  CatalogApiErrorResponseSchema,
  CreateOrUpdateProgramRequestSchema,
  CreateOrUpdateProgramResponseSchema,
  DismissPinnedNoteRequestSchema,
  DismissPinnedNoteResponseSchema,
  FieldValidationErrorSchema,
  GetProgramResponseSchema,
  ListExercisesResponseSchema,
  ListMuscleGroupsResponseSchema,
  ListProgramsResponseSchema,
  PreviewProgramBalanceRequestSchema,
  PreviewProgramBalanceResponseSchema,
  SaveEquipmentSetupProfileRequestSchema,
  SaveEquipmentSetupProfileResponseSchema,
  UpsertPinnedNoteRequestSchema,
  UpsertPinnedNoteResponseSchema,
  UpsertUserExerciseOverlayRequestSchema,
  UpsertUserExerciseOverlayResponseSchema,
} from "@/generated/proto/catalog_api_pb";
import {
  ErrorPayloadSchema,
  ErrorCode as PbErrorCode,
  WeightUnit as PbWeightUnit,
  TimestampMsSchema,
} from "@/generated/proto/common_pb";
import {
  EquipmentSetupAttributesSchema,
  EquipmentSetupProfileSchema,
  MasterExerciseSchema,
  MesocycleSchema,
  MuscleGroupBalanceStateSchema,
  MuscleGroupSchema,
  EquipmentCategory as PbEquipmentCategory,
  ExerciseStructuralType as PbExerciseStructuralType,
  IntensifierType as PbIntensifierType,
  MesocyclePhase as PbMesocyclePhase,
  MovementPattern as PbMovementPattern,
  MuscleGuardrailStatus as PbMuscleGuardrailStatus,
  MuscleRegion as PbMuscleRegion,
  PinnedNoteStatus as PbPinnedNoteStatus,
  ProgramStatus as PbProgramStatus,
  PhaseWeekPlanSchema,
  PinnedNoteSchema,
  PlannedWarmupSetSchema,
  ProgramExerciseSlotSchema,
  ProgramSchema,
  RepRangeSchema,
  SecondaryMuscleWeightSchema,
  TargetRepSpecSchema,
  UserExerciseOverlaySchema,
  WorkoutSplitDaySchema,
} from "@/generated/proto/domain_pb";
import {
  LIFT_LAB_DB_SCHEMA_VERSION,
  loadCachedCatalogSnapshot,
  loadCachedProgramsSnapshot,
  parseCachedCatalogSnapshot,
  parseCachedProgramsSnapshot,
} from "@/storage/db";
import {
  type CatalogCacheAdapter,
  selectDefaultEquipmentProfile,
  selectMuscleGroupById,
  selectResolvedExercises,
  useCatalogStore,
} from "@/stores/catalogStore";

interface CapturedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: Uint8Array;
}

function normalizeHeaders(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (headers === undefined) {
    return out;
  }
  const h = new Headers(headers);
  h.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function toBytes(body?: BodyInit | null): Uint8Array {
  if (body instanceof Uint8Array) {
    return body;
  }
  if (body instanceof ArrayBuffer) {
    return new Uint8Array(body);
  }
  if (typeof body === "string") {
    return new TextEncoder().encode(body);
  }
  return new Uint8Array();
}

function protoResponse(bytes: Uint8Array, status = 200, correlationId = "corr-1"): Response {
  return new Response(bytes.slice(), {
    status,
    headers: {
      "Content-Type": "application/x-protobuf",
      "X-Correlation-Id": correlationId,
    },
  });
}

function createSampleProgram(): Program {
  return {
    version: 1,
    id: "prog-1",
    userId: "local_primary",
    name: "Upper / Lower Hypertrophy",
    goal: "Hypertrophy",
    status: "active",
    historyWindowX: 6,
    createdAtEpochMs: 1_730_000_000_000,
    updatedAtEpochMs: 1_730_000_123_456,
    splitDays: [
      {
        id: "day-1",
        programId: "prog-1",
        dayIndex: 0,
        name: "Upper A",
        targetMuscleGroupIds: ["chest", "back_lats"],
        slots: [
          {
            id: "slot-1",
            splitDayId: "day-1",
            orderIndex: 0,
            exerciseRefId: "ex-bench",
            equipmentProfileId: "prof-bench-1",
            structuralType: "standard",
            isBenchmark: true,
            plannedWarmups: [{ sets: 2, reps: 8, weightKg: 40, weightUnit: "kg" }],
            targetSets: 3,
            targetRepSpec: { kind: "rep_range", minReps: 6, maxReps: 8 },
            startingWeightKg: 80.5,
            weightUnit: "kg",
            defaultIntensifier: "none",
            programComments: "Pause on chest",
          },
          {
            id: "slot-2",
            splitDayId: "day-1",
            orderIndex: 1,
            exerciseRefId: "ex-pullup",
            structuralType: "myorep_match",
            isBenchmark: false,
            plannedWarmups: [],
            targetSets: 3,
            targetRepSpec: { kind: "total_rep_pool", totalRepPool: 36 },
            startingWeightKg: 0,
            weightUnit: "kg",
            defaultIntensifier: "myorep",
            programComments: "Bodyweight zero load",
          },
          {
            id: "slot-3",
            splitDayId: "day-1",
            orderIndex: 2,
            exerciseRefId: "ex-curl",
            structuralType: "superset",
            supersetGroupId: "ss-1",
            isBenchmark: false,
            plannedWarmups: [],
            targetSets: 2,
            targetRepSpec: { kind: "rep_range", minReps: 10, maxReps: 15 },
            weightUnit: "lb",
            defaultIntensifier: "dropset",
            programComments: "Omitted starting weight",
          },
        ],
      },
    ],
    activeMesocycle: {
      id: "meso-1",
      programId: "prog-1",
      userId: "local_primary",
      cycleNumber: 1,
      currentPhase: "initial",
      phaseWeekPlan: {
        initialWeeks: 2,
        intenseWeeks: 4,
        deloadWeeks: 1,
        benchmarkWeeks: 1,
      },
      startDateEpochMs: 1_730_000_000_000,
      endDateEpochMs: 1_734_838_400_000,
      benchmarkDiscontinuous: false,
    },
  };
}

describe("CatalogApiClient binary Protobuf wire contract (all 12 /api/v1/* endpoints)", () => {
  it("exercises all 12 endpoints with exact methods, paths, query strings, headers, optional fields, and bigint conversions", async () => {
    const captured: CapturedRequest[] = [];
    let reqCounter = 0;

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const headers = normalizeHeaders(init?.headers);
      const body = toBytes(init?.body);
      captured.push({ url, method, headers, body });

      const corrId = headers["x-correlation-id"] ?? "corr-fallback";

      if (method === "GET" && url === "/api/v1/registry/muscle-groups") {
        const msg = create(ListMuscleGroupsResponseSchema, {
          muscleGroups: [
            create(MuscleGroupSchema, {
              id: "chest",
              name: "Chest",
              region: PbMuscleRegion.UPPER_PUSH,
              defaultRecoveryHours: 48,
              defaultMinFreqPerWeek: 2,
              defaultMaxFreqPerWeek: 4,
            }),
          ],
        });
        return protoResponse(toBinary(ListMuscleGroupsResponseSchema, msg), 200, corrId);
      }

      if (method === "GET" && url.startsWith("/api/v1/registry/exercises")) {
        const msg = create(ListExercisesResponseSchema, {
          masterExercises: [
            create(MasterExerciseSchema, {
              id: "ex-bench",
              canonicalName: "Barbell Bench Press",
              movementPattern: PbMovementPattern.HORIZONTAL_PUSH,
              equipmentCategory: PbEquipmentCategory.BARBELL,
              primaryMuscleGroupId: "chest",
              secondaryMuscles: [
                create(SecondaryMuscleWeightSchema, {
                  muscleGroupId: "triceps",
                  volumeWeight: 0.5,
                }),
              ],
              isBenchmarkEligible: true,
              biomechanicalProfile: "mid-range horizontal press",
              createdAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_111n }),
            }),
          ],
          overlays: [
            create(UserExerciseOverlaySchema, {
              exerciseRefId: "ex-bench",
              userId: "local_primary",
              masterExerciseId: "ex-bench",
              isCustom: false,
              customName: "Comp Bench",
              customSecondaryMuscles: [],
              isArchived: false,
              updatedAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_222n }),
              version: 3n,
            }),
          ],
          equipmentProfiles: [
            create(EquipmentSetupProfileSchema, {
              id: "prof-bench-1",
              userId: "local_primary",
              exerciseRefId: "ex-bench",
              profileName: "Rogue Rack #2",
              isDefault: true,
              attributes: create(EquipmentSetupAttributesSchema, {
                benchAngleDeg: 0,
                jHookHeight: "11",
                safetyPinSlot: "6",
                customKv: { bar: "Ohio Power Bar" },
              }),
              loadIncrementKg: 2.5,
              updatedAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_333n }),
              version: 2n,
            }),
          ],
          pinnedNotes: [
            create(PinnedNoteSchema, {
              id: "note-1",
              userId: "local_primary",
              exerciseRefId: "ex-bench",
              content: "Retract scapula before unrack",
              status: PbPinnedNoteStatus.ACTIVE,
              updatedAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_444n }),
              version: 1n,
            }),
          ],
        });
        return protoResponse(toBinary(ListExercisesResponseSchema, msg), 200, corrId);
      }

      if (method === "POST" && url === "/api/v1/registry/exercises/master") {
        const decodedReq = fromBinary(AppendMasterExerciseRequestSchema, body);
        expect(decodedReq.exercise?.canonicalName).toBe("Incline Dumbbell Press");
        expect(decodedReq.exercise?.createdAt?.epochMs).toBe(1_730_000_000_555n);
        const msg = create(AppendMasterExerciseResponseSchema, {
          ...(decodedReq.exercise !== undefined ? { exercise: decodedReq.exercise } : {}),
        });
        return protoResponse(toBinary(AppendMasterExerciseResponseSchema, msg), 201, corrId);
      }

      if (method === "PUT" && url === "/api/v1/registry/exercises/overlay") {
        const decodedReq = fromBinary(UpsertUserExerciseOverlayRequestSchema, body);
        expect(decodedReq.overlay?.exerciseRefId).toBe("ex-custom-1");
        expect(decodedReq.overlay?.version).toBe(4n);
        const msg = create(UpsertUserExerciseOverlayResponseSchema, {
          ...(decodedReq.overlay !== undefined ? { overlay: decodedReq.overlay } : {}),
        });
        return protoResponse(toBinary(UpsertUserExerciseOverlayResponseSchema, msg), 200, corrId);
      }

      if (method === "POST" && url === "/api/v1/profiles/equipment") {
        const decodedReq = fromBinary(SaveEquipmentSetupProfileRequestSchema, body);
        expect(decodedReq.profile?.attributes?.benchAngleDeg).toBe(30);
        expect(decodedReq.profile?.attributes?.customKv["rack"]).toBe("A");
        const msg = create(SaveEquipmentSetupProfileResponseSchema, {
          ...(decodedReq.profile !== undefined ? { profile: decodedReq.profile } : {}),
        });
        return protoResponse(toBinary(SaveEquipmentSetupProfileResponseSchema, msg), 200, corrId);
      }

      if (method === "PUT" && url === "/api/v1/notes/pinned") {
        const decodedReq = fromBinary(UpsertPinnedNoteRequestSchema, body);
        expect(decodedReq.note?.content).toBe("Tuck elbows 45 deg");
        const msg = create(UpsertPinnedNoteResponseSchema, {
          ...(decodedReq.note !== undefined ? { note: decodedReq.note } : {}),
        });
        return protoResponse(toBinary(UpsertPinnedNoteResponseSchema, msg), 200, corrId);
      }

      if (method === "POST" && url === "/api/v1/notes/pinned/note%2F1/dismiss") {
        const decodedReq = fromBinary(DismissPinnedNoteRequestSchema, body);
        expect(decodedReq.noteId).toBe("note/1");
        const msg = create(DismissPinnedNoteResponseSchema, {
          note: create(PinnedNoteSchema, {
            id: "note/1",
            userId: "local_primary",
            exerciseRefId: "ex-bench",
            content: "Tuck elbows 45 deg",
            status: PbPinnedNoteStatus.DISMISSED,
            updatedAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_999n }),
            version: 2n,
          }),
        });
        return protoResponse(toBinary(DismissPinnedNoteResponseSchema, msg), 200, corrId);
      }

      if (method === "GET" && url.startsWith("/api/v1/programs?")) {
        const msg = create(ListProgramsResponseSchema, {
          programs: [
            create(ProgramSchema, {
              id: "prog-1",
              userId: "local_primary",
              name: "Upper / Lower Hypertrophy",
              goal: "Hypertrophy",
              status: PbProgramStatus.ACTIVE,
              historyWindowX: 6,
              createdAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_000n }),
              updatedAt: create(TimestampMsSchema, { epochMs: 1_730_000_123_456n }),
              splitDays: [],
            }),
          ],
        });
        return protoResponse(toBinary(ListProgramsResponseSchema, msg), 200, corrId);
      }

      if (method === "GET" && url === "/api/v1/programs/prog%2F1") {
        const msg = create(GetProgramResponseSchema, {
          program: create(ProgramSchema, {
            id: "prog/1",
            userId: "local_primary",
            name: "Fetched Program",
            goal: "Strength",
            status: PbProgramStatus.ACTIVE,
            historyWindowX: 6,
            createdAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_000n }),
            updatedAt: create(TimestampMsSchema, { epochMs: 1_730_000_123_456n }),
            splitDays: [
              create(WorkoutSplitDaySchema, {
                id: "day-1",
                programId: "prog/1",
                dayIndex: 0,
                name: "Day 1",
                targetMuscleGroupIds: ["chest"],
                slots: [
                  create(ProgramExerciseSlotSchema, {
                    id: "slot-1",
                    splitDayId: "day-1",
                    orderIndex: 0,
                    exerciseRefId: "ex-bench",
                    structuralType: PbExerciseStructuralType.STANDARD,
                    isBenchmark: true,
                    plannedWarmups: [
                      create(PlannedWarmupSetSchema, {
                        sets: 1,
                        reps: 5,
                        weightKg: 60,
                        weightUnit: PbWeightUnit.KG,
                      }),
                    ],
                    targetSets: 3,
                    targetRepSpec: create(TargetRepSpecSchema, {
                      spec: {
                        case: "repRange",
                        value: create(RepRangeSchema, { minReps: 5, maxReps: 8 }),
                      },
                    }),
                    startingWeightKg: 100,
                    weightUnit: PbWeightUnit.KG,
                    defaultIntensifier: PbIntensifierType.NONE,
                    programComments: "",
                  }),
                ],
              }),
            ],
          }),
          plannedBalance: [
            create(MuscleGroupBalanceStateSchema, {
              userId: "local_primary",
              muscleGroupId: "chest",
              rolling7dSessions: 2,
              daysSinceLastHit: 0,
              rolling7dEffectiveSets: 10,
              rolling7dEffectiveLoad: 5400,
              guardrailStatus: PbMuscleGuardrailStatus.OPTIMAL,
              guardrailReason: "Within optimal weekly volume range",
            }),
          ],
        });
        return protoResponse(toBinary(GetProgramResponseSchema, msg), 200, corrId);
      }

      if (method === "POST" && url === "/api/v1/programs") {
        const decodedReq = fromBinary(CreateOrUpdateProgramRequestSchema, body);
        const slots = decodedReq.program?.splitDays[0]?.slots ?? [];
        expect(slots).toHaveLength(3);
        expect(slots[0]?.startingWeightKg).toBe(80.5);
        expect(slots[0]?.targetRepSpec?.spec.case).toBe("repRange");
        expect(slots[1]?.startingWeightKg).toBe(0);
        expect(slots[1]?.targetRepSpec?.spec.case).toBe("totalRepPool");
        expect(slots[2]?.startingWeightKg).toBeUndefined();
        expect(decodedReq.program?.activeMesocycle?.endDateEpochMs).toBe(1_734_838_400_000n);

        const msg = create(CreateOrUpdateProgramResponseSchema, {
          ...(decodedReq.program !== undefined ? { program: decodedReq.program } : {}),
          plannedBalance: [
            create(MuscleGroupBalanceStateSchema, {
              userId: "local_primary",
              muscleGroupId: "chest",
              rolling7dSessions: 2,
              daysSinceLastHit: 0,
              rolling7dEffectiveSets: 12,
              guardrailStatus: PbMuscleGuardrailStatus.OPTIMAL,
              guardrailReason: "Balanced",
            }),
          ],
        });
        return protoResponse(toBinary(CreateOrUpdateProgramResponseSchema, msg), 200, corrId);
      }

      if (method === "POST" && url === "/api/v1/programs/prog-1/mesocycles/meso-1/advance") {
        const decodedReq = fromBinary(AdvanceMesocyclePhaseRequestSchema, body);
        expect(decodedReq.programId).toBe("prog-1");
        expect(decodedReq.mesocycleId).toBe("meso-1");
        expect(decodedReq.nextPhase).toBe(PbMesocyclePhase.INTENSE);
        const msg = create(AdvanceMesocyclePhaseResponseSchema, {
          mesocycle: create(MesocycleSchema, {
            id: "meso-1",
            programId: "prog-1",
            userId: "local_primary",
            cycleNumber: 1,
            currentPhase: PbMesocyclePhase.INTENSE,
            phaseWeekPlan: create(PhaseWeekPlanSchema, {
              initialWeeks: 2,
              intenseWeeks: 4,
              deloadWeeks: 1,
              benchmarkWeeks: 1,
            }),
            startDate: create(TimestampMsSchema, { epochMs: 1_730_000_000_000n }),
            benchmarkDiscontinuous: false,
          }),
          programVersion: 2n,
        });
        return protoResponse(toBinary(AdvanceMesocyclePhaseResponseSchema, msg), 200, corrId);
      }

      if (method === "POST" && url === "/api/v1/programs/preview-balance") {
        const decodedReq = fromBinary(PreviewProgramBalanceRequestSchema, body);
        expect(decodedReq.program?.id).toBe("prog-1");
        const msg = create(PreviewProgramBalanceResponseSchema, {
          plannedBalance: [
            create(MuscleGroupBalanceStateSchema, {
              userId: "local_primary",
              muscleGroupId: "chest",
              rolling7dSessions: 2,
              daysSinceLastHit: 0,
              rolling7dEffectiveSets: 14.5,
              guardrailStatus: PbMuscleGuardrailStatus.APPROACHING_LIMIT,
              guardrailReason: "Approaching weekly ceiling",
            }),
          ],
        });
        return protoResponse(toBinary(PreviewProgramBalanceResponseSchema, msg), 200, corrId);
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    };

    const client = createCatalogApiClient({
      fetchFn: mockFetch,
      correlationIdFactory: () => {
        reqCounter += 1;
        return `corr-${reqCounter}`;
      },
    });

    // 1. listMuscleGroups
    const mgRes = await client.listMuscleGroups();
    expect(isOk(mgRes)).toBe(true);
    if (isOk(mgRes)) {
      expect(mgRes.value[0]?.region).toBe("upper_push");
    }

    // 2. listExercises with query params
    const exRes = await client.listExercises({
      muscleGroupId: "chest",
      includeArchived: true,
      searchQuery: "bench",
    });
    expect(isOk(exRes)).toBe(true);
    if (isOk(exRes)) {
      expect(exRes.value.masterExercises[0]?.createdAtEpochMs).toBe(1_730_000_000_111);
      expect(exRes.value.overlays[0]?.version).toBe(3);
      expect(exRes.value.equipmentProfiles[0]?.attributes.customKv["bar"]).toBe("Ohio Power Bar");
      expect(exRes.value.pinnedNotes[0]?.status).toBe("active");
    }

    // 3. appendMasterExercise
    const newMaster: MasterExercise = {
      id: "ex-incline-db",
      canonicalName: "Incline Dumbbell Press",
      movementPattern: "horizontal_push",
      equipmentCategory: "dumbbell",
      primaryMuscleGroupId: "chest",
      secondaryMuscles: [{ muscleGroupId: "front_delts", volumeWeight: 0.5 }],
      isBenchmarkEligible: true,
      biomechanicalProfile: "stretched incline press",
      createdAtEpochMs: 1_730_000_000_555,
    };
    const appendRes = await client.appendMasterExercise(newMaster);
    expect(isOk(appendRes)).toBe(true);
    if (isOk(appendRes)) {
      expect(appendRes.value).toEqual(newMaster);
    }

    // 4. upsertUserExerciseOverlay
    const customOverlay: UserExerciseOverlay = {
      exerciseRefId: "ex-custom-1",
      userId: "local_primary",
      isCustom: true,
      customName: "My Cable Fly",
      customPrimaryMuscleId: "chest",
      customSecondaryMuscles: [],
      isBenchmarkEligibleOverride: false,
      isArchived: false,
      updatedAtEpochMs: 1_730_000_000_666,
      version: 4,
    };
    const overlayRes = await client.upsertUserExerciseOverlay(customOverlay);
    expect(isOk(overlayRes)).toBe(true);
    if (isOk(overlayRes)) {
      expect(overlayRes.value).toEqual(customOverlay);
    }

    // 5. saveEquipmentSetupProfile
    const profile: EquipmentSetupProfile = {
      id: "prof-incline-1",
      userId: "local_primary",
      exerciseRefId: "ex-incline-db",
      profileName: "30deg Bench",
      isDefault: true,
      attributes: {
        benchAngleDeg: 30,
        seatSlot: "3",
        customKv: { rack: "A" },
      },
      loadIncrementKg: 2,
      updatedAtEpochMs: 1_730_000_000_777,
      version: 1,
    };
    const profileRes = await client.saveEquipmentSetupProfile(profile);
    expect(isOk(profileRes)).toBe(true);
    if (isOk(profileRes)) {
      expect(profileRes.value).toEqual(profile);
    }

    // 6. upsertPinnedNote
    const note: PinnedNote = {
      id: "note/1",
      userId: "local_primary",
      exerciseRefId: "ex-bench",
      content: "Tuck elbows 45 deg",
      status: "active",
      updatedAtEpochMs: 1_730_000_000_888,
      version: 1,
    };
    const noteRes = await client.upsertPinnedNote(note);
    expect(isOk(noteRes)).toBe(true);

    // 7. dismissPinnedNote
    const dismissRes = await client.dismissPinnedNote("note/1");
    expect(isOk(dismissRes)).toBe(true);
    if (isOk(dismissRes)) {
      expect(dismissRes.value.status).toBe("dismissed");
      expect(dismissRes.value.version).toBe(2);
    }

    // 8. listPrograms
    const listProgRes = await client.listPrograms({ includeArchived: true });
    expect(isOk(listProgRes)).toBe(true);
    if (isOk(listProgRes)) {
      expect(listProgRes.value).toHaveLength(1);
    }

    // 9. getProgram
    const getProgRes = await client.getProgram("prog/1");
    expect(isOk(getProgRes)).toBe(true);
    if (isOk(getProgRes)) {
      expect(getProgRes.value.program.id).toBe("prog/1");
      expect(getProgRes.value.plannedBalance[0]?.rolling7dEffectiveLoad).toBe(5400);
    }

    // 10. createOrUpdateProgram (verifies startingWeightKg positive / 0 / undefined & TargetRepSpec both arms)
    const sampleProgram = createSampleProgram();
    const saveProgRes = await client.createOrUpdateProgram(sampleProgram);
    expect(isOk(saveProgRes)).toBe(true);
    if (isOk(saveProgRes)) {
      const savedSlots = saveProgRes.value.program.splitDays[0]?.slots ?? [];
      expect(savedSlots[0]?.startingWeightKg).toBe(80.5);
      expect(savedSlots[0]?.targetRepSpec).toEqual({
        kind: "rep_range",
        minReps: 6,
        maxReps: 8,
      });
      expect(savedSlots[1]?.startingWeightKg).toBe(0);
      expect(savedSlots[1]?.targetRepSpec).toEqual({
        kind: "total_rep_pool",
        totalRepPool: 36,
      });
      expect(savedSlots[2]?.startingWeightKg).toBeUndefined();
      expect(saveProgRes.value.program.activeMesocycle?.endDateEpochMs).toBe(1_734_838_400_000);
    }

    // 11. advanceMesocyclePhase
    const advanceRes = await client.advanceMesocyclePhase("prog-1", "meso-1", "intense");
    expect(isOk(advanceRes)).toBe(true);
    if (isOk(advanceRes)) {
      expect(advanceRes.value.mesocycle.currentPhase).toBe("intense");
      expect(advanceRes.value.mesocycle.endDateEpochMs).toBeUndefined();
      expect(advanceRes.value.programVersion).toBe(2);
    }

    // 12. previewProgramBalance
    const previewRes = await client.previewProgramBalance(sampleProgram);
    expect(isOk(previewRes)).toBe(true);
    if (isOk(previewRes)) {
      expect(previewRes.value[0]?.guardrailStatus).toBe("approaching_limit");
    }

    // Assert exact captured HTTP metadata across all 12 calls
    expect(captured).toHaveLength(12);
    expect(captured[0]?.method).toBe("GET");
    expect(captured[0]?.url).toBe("/api/v1/registry/muscle-groups");
    expect(captured[1]?.url).toBe(
      "/api/v1/registry/exercises?muscle_group_id=chest&include_archived=true&search_query=bench",
    );
    expect(captured[2]?.method).toBe("POST");
    expect(captured[2]?.headers["content-type"]).toBe("application/x-protobuf");
    expect(captured[3]?.method).toBe("PUT");
    expect(captured[4]?.method).toBe("POST");
    expect(captured[5]?.method).toBe("PUT");
    expect(captured[6]?.url).toBe("/api/v1/notes/pinned/note%2F1/dismiss");
    expect(captured[7]?.url).toBe("/api/v1/programs?include_archived=true");
    expect(captured[8]?.url).toBe("/api/v1/programs/prog%2F1");
    expect(captured[9]?.method).toBe("POST");
    expect(captured[10]?.url).toBe("/api/v1/programs/prog-1/mesocycles/meso-1/advance");
    expect(captured[11]?.url).toBe("/api/v1/programs/preview-balance");

    captured.forEach((req, idx) => {
      expect(req.headers["accept"]).toBe("application/x-protobuf");
      expect(req.headers["x-correlation-id"]).toBe(`corr-${idx + 1}`);
      if (req.method !== "GET") {
        expect(req.headers["content-type"]).toBe("application/x-protobuf");
      }
    });
  });
});

describe("CatalogApiClient error decoding & catalogErrorDisplayMap", () => {
  it("decodes 422 BENCHMARK_ELIGIBILITY_VIOLATION, 409 IMMUTABLE_VIOLATION, 403 PERMISSION_DENIED, and 404 NOT_FOUND from Protobuf error envelopes", async () => {
    const scenarios = [
      {
        status: 422,
        protoCode: PbErrorCode.PRECONDITION_FAILED,
        catalogCode: "benchmark_eligibility_violation",
        expectedCode: "BENCHMARK_ELIGIBILITY_VIOLATION" as const,
        message: "Slot references a non-benchmark-eligible exercise",
        fieldErrors: [
          {
            fieldPath: "program.split_days[0].slots[0].is_benchmark",
            code: "benchmark_eligibility_violation",
            message: "Exercise is not benchmark eligible",
          },
        ],
      },
      {
        status: 409,
        protoCode: PbErrorCode.CONFLICT,
        catalogCode: "immutable_violation",
        expectedCode: "IMMUTABLE_VIOLATION" as const,
        message: "Master exercise already exists with different fields",
        fieldErrors: [],
      },
      {
        status: 403,
        protoCode: PbErrorCode.PERMISSION_DENIED,
        catalogCode: undefined,
        expectedCode: "PERMISSION_DENIED" as const,
        message: "cross-tenant user_id mismatch",
        fieldErrors: [],
      },
      {
        status: 404,
        protoCode: PbErrorCode.NOT_FOUND,
        catalogCode: "not_found",
        expectedCode: "NOT_FOUND" as const,
        message: "Program not found",
        fieldErrors: [],
      },
    ];

    for (const scenario of scenarios) {
      const env = create(CatalogApiErrorResponseSchema, {
        error: create(ErrorPayloadSchema, {
          code: scenario.protoCode,
          message: scenario.message,
          requestId: `req-${scenario.status}`,
          details:
            scenario.catalogCode !== undefined ? { catalog_error_code: scenario.catalogCode } : {},
        }),
        fieldErrors: scenario.fieldErrors.map((fe) => create(FieldValidationErrorSchema, fe)),
      });

      const client = createCatalogApiClient({
        fetchFn: async () =>
          protoResponse(
            toBinary(CatalogApiErrorResponseSchema, env),
            scenario.status,
            `req-${scenario.status}`,
          ),
      });

      const res = await client.getProgram("prog-x");
      expect(isErr(res)).toBe(true);
      if (isErr(res)) {
        expect(res.error.code).toBe(scenario.expectedCode);
        expect(res.error.httpStatus).toBe(scenario.status);
        expect(res.error.requestId).toBe(`req-${scenario.status}`);
        expect(res.error.fieldErrors).toEqual(scenario.fieldErrors);

        const formatted = formatCatalogError(res.error);
        expect(formatted.detail).toBe(scenario.message);
        expect(formatted.requestId).toBe(`req-${scenario.status}`);
        expect(formatted.retryable).toBe(false);
        expect(formatted.fieldErrors).toEqual(scenario.fieldErrors);
      }
    }
  });

  it("handles 413 JSON transport fallback, TIMEOUT via AbortController, and NETWORK_ERROR", async () => {
    const client413 = createCatalogApiClient({
      fetchFn: async () =>
        new Response(JSON.stringify({ error: "Payload exceeds 1 MiB limit" }), {
          status: 413,
          headers: {
            "Content-Type": "application/json",
            "X-Correlation-Id": "corr-413",
          },
        }),
    });
    const res413 = await client413.listMuscleGroups();
    expect(isErr(res413)).toBe(true);
    if (isErr(res413)) {
      expect(res413.error.code).toBe("PAYLOAD_TOO_LARGE");
      expect(res413.error.httpStatus).toBe(413);
      expect(res413.error.requestId).toBe("corr-413");
      expect(res413.error.message).toContain("1 MiB");
    }

    const clientTimeout = createCatalogApiClient({
      timeoutMs: 20,
      fetchFn: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
        }),
    });
    const resTimeout = await clientTimeout.listMuscleGroups();
    expect(isErr(resTimeout)).toBe(true);
    if (isErr(resTimeout)) {
      expect(resTimeout.error.code).toBe("TIMEOUT");
      expect(formatCatalogError(resTimeout.error).retryable).toBe(true);
    }

    const clientNetwork = createCatalogApiClient({
      fetchFn: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const resNetwork = await clientNetwork.listMuscleGroups();
    expect(isErr(resNetwork)).toBe(true);
    if (isErr(resNetwork)) {
      expect(resNetwork.error.code).toBe("NETWORK_ERROR");
      expect(formatCatalogError(resNetwork.error).retryable).toBe(true);
    }
  });

  it("maps unknown backend error codes safely to UNKNOWN_ERROR and exercises catalogErrorDisplayMap fallback arm", async () => {
    const unknownEnv = create(CatalogApiErrorResponseSchema, {
      error: create(ErrorPayloadSchema, {
        code: PbErrorCode.UNSPECIFIED,
        message: "Experimental guardrail triggered",
        requestId: "req-future",
        details: { catalog_error_code: "FUTURE_GUARDRAIL_ERROR" },
      }),
      fieldErrors: [],
    });

    const client = createCatalogApiClient({
      fetchFn: async () =>
        protoResponse(toBinary(CatalogApiErrorResponseSchema, unknownEnv), 422, "req-future"),
    });

    const res = await client.listPrograms();
    expect(isErr(res)).toBe(true);
    if (isErr(res)) {
      expect(res.error.code).toBe("UNKNOWN_ERROR");
      expect(res.error.catalogErrorCode).toBe("FUTURE_GUARDRAIL_ERROR");

      const formatted = formatCatalogError(res.error);
      expect(formatted.title).toContain("FUTURE_GUARDRAIL_ERROR");
      expect(formatted.detail).toBe("Experimental guardrail triggered");
    }

    expect(catalogErrorDisplayMap.has("BENCHMARK_ELIGIBILITY_VIOLATION")).toBe(true);
    expect(catalogErrorDisplayMap.has("UNMAPPED_FUTURE_CODE")).toBe(false);
    const directFallback = catalogErrorDisplayMap.resolve(
      makeError("UNMAPPED_FUTURE_CODE", "future server error"),
    );
    expect(directFallback.title).toContain("UNMAPPED_FUTURE_CODE");
    expect(directFallback.message).toBe("future server error");
  });
});

describe("Dexie v1 cache validators & Node-safe helpers", () => {
  it("preserves Dexie schema version 2 and defensively rejects corrupt snapshot JSON", async () => {
    expect(LIFT_LAB_DB_SCHEMA_VERSION).toBe(2);

    const catalogLoad = await loadCachedCatalogSnapshot();
    expect(isErr(catalogLoad)).toBe(true);
    if (isErr(catalogLoad)) {
      expect(catalogLoad.error.code).toBe("STORAGE_UNAVAILABLE");
    }

    const programsLoad = await loadCachedProgramsSnapshot();
    expect(isErr(programsLoad)).toBe(true);
    if (isErr(programsLoad)) {
      expect(programsLoad.error.code).toBe("STORAGE_UNAVAILABLE");
    }

    expect(parseCachedCatalogSnapshot("{bad-json", 123)).toBeNull();
    expect(
      parseCachedCatalogSnapshot(JSON.stringify({ muscleGroups: "not-array" }), 123),
    ).toBeNull();
    expect(
      parseCachedCatalogSnapshot(
        JSON.stringify({
          muscleGroups: [{ id: "chest" }],
          masterExercises: [],
          overlays: [],
          equipmentProfiles: [],
          pinnedNotes: [],
        }),
        123,
      ),
    ).toBeNull();

    const validSnapshotJson = JSON.stringify({
      muscleGroups: [
        {
          id: "chest",
          name: "Chest",
          region: "upper_push",
          defaultRecoveryHours: 48,
          defaultMinFreqPerWeek: 2,
          defaultMaxFreqPerWeek: 4,
        },
      ],
      masterExercises: [],
      overlays: [],
      equipmentProfiles: [],
      pinnedNotes: [],
      cachedAtEpochMs: 1_730_000_000_000,
    });
    const parsedCatalog = parseCachedCatalogSnapshot(validSnapshotJson, 0);
    expect(parsedCatalog?.muscleGroups).toHaveLength(1);
    expect(parsedCatalog?.cachedAtEpochMs).toBe(1_730_000_000_000);

    expect(parseCachedProgramsSnapshot("{bad-json")).toBeNull();
    expect(parseCachedProgramsSnapshot(JSON.stringify({ programs: [{ id: 123 }] }))).toBeNull();
    const parsedPrograms = parseCachedProgramsSnapshot(
      JSON.stringify({ programs: [createSampleProgram()], cachedAtEpochMs: 1_730_000_000_000 }),
    );
    expect(parsedPrograms).toHaveLength(1);
  });
});

describe("useCatalogStore pessimistic writes, selectors, and offline cache fallback", () => {
  beforeEach(() => {
    useCatalogStore.getState().resetCatalogStore();
  });

  it("enforces pessimistic mutations: server 422 leaves existing store state untouched and populates mutationError + fieldErrors", async () => {
    const initialProgram = createSampleProgram();
    const validationErr = makeCatalogApiError({
      code: "BENCHMARK_ELIGIBILITY_VIOLATION",
      message: "Slot 0 is not benchmark eligible",
      httpStatus: 422,
      requestId: "req-422-pess",
      catalogErrorCode: "benchmark_eligibility_violation",
      fieldErrors: [
        {
          fieldPath: "program.split_days[0].slots[0].is_benchmark",
          code: "benchmark_eligibility_violation",
          message: "Not benchmark eligible",
        },
      ],
    });

    let rejectNextSave = false;
    const mockClient = createCatalogApiClient({
      fetchFn: async () => {
        throw new Error("Unused fetchFn");
      },
    });

    const stubClient: typeof mockClient = {
      ...mockClient,
      createOrUpdateProgram: async (program) => {
        if (rejectNextSave) {
          return err(validationErr);
        }
        return ok({
          program,
          mesocycles: [],
          plannedBalance: [
            {
              userId: "local_primary",
              muscleGroupId: "chest",
              rolling7dSessions: 2,
              daysSinceLastHit: 0,
              rolling7dEffectiveSets: 12,
              guardrailStatus: "optimal",
              guardrailReason: "Optimal",
            },
          ],
        });
      },
      saveEquipmentSetupProfile: async (profile) => ok(profile),
      advanceMesocyclePhase: async (programId, mesocycleId, nextPhase) =>
        ok({
          programVersion: 2,
          mesocycle: {
            id: mesocycleId,
            programId,
            userId: "local_primary",
            cycleNumber: 1,
            currentPhase: nextPhase,
            phaseWeekPlan: {
              initialWeeks: 2,
              intenseWeeks: 4,
              deloadWeeks: 1,
              benchmarkWeeks: 1,
            },
            startDateEpochMs: 1_730_000_000_000,
            benchmarkDiscontinuous: false,
          },
        }),
    };

    useCatalogStore.getState().setApiClient(stubClient);

    // 1. Confirmed save updates store state
    const firstSave = await useCatalogStore.getState().createOrUpdateProgram(initialProgram);
    expect(isOk(firstSave)).toBe(true);
    expect(useCatalogStore.getState().programs).toHaveLength(1);
    expect(useCatalogStore.getState().programs[0]?.name).toBe("Upper / Lower Hypertrophy");
    expect(useCatalogStore.getState().mutating).toBe(false);
    expect(useCatalogStore.getState().mutationError).toBeNull();

    // 2. Rejected 422 save leaves prior program intact & records mutationError + fieldErrors
    rejectNextSave = true;
    const failedSave = await useCatalogStore.getState().createOrUpdateProgram({
      ...initialProgram,
      name: "Should Never Commit",
    });
    expect(isErr(failedSave)).toBe(true);
    expect(useCatalogStore.getState().programs[0]?.name).toBe("Upper / Lower Hypertrophy");
    expect(useCatalogStore.getState().activeProgramDetail?.program.name).toBe(
      "Upper / Lower Hypertrophy",
    );
    expect(useCatalogStore.getState().mutating).toBe(false);
    expect(useCatalogStore.getState().mutationError?.code).toBe("BENCHMARK_ELIGIBILITY_VIOLATION");
    expect(useCatalogStore.getState().mutationError?.fieldErrors).toHaveLength(1);

    useCatalogStore.getState().clearMutationError();
    expect(useCatalogStore.getState().mutationError).toBeNull();

    // 3. Advancing mesocycle phase updates both programs list and activeProgramDetail
    const advRes = await useCatalogStore
      .getState()
      .advanceMesocyclePhase("prog-1", "meso-1", "intense");
    expect(isOk(advRes)).toBe(true);
    expect(useCatalogStore.getState().programs[0]?.activeMesocycle?.currentPhase).toBe("intense");
    expect(
      useCatalogStore.getState().activeProgramDetail?.program.activeMesocycle?.currentPhase,
    ).toBe("intense");

    // 4. Saving a new default equipment profile clears previous default for same exercise
    await useCatalogStore.getState().saveEquipmentSetupProfile({
      id: "prof-a",
      userId: "local_primary",
      exerciseRefId: "ex-bench",
      profileName: "Rack A",
      isDefault: true,
      attributes: { customKv: {} },
      loadIncrementKg: 2.5,
      updatedAtEpochMs: 1,
      version: 1,
    });
    await useCatalogStore.getState().saveEquipmentSetupProfile({
      id: "prof-b",
      userId: "local_primary",
      exerciseRefId: "ex-bench",
      profileName: "Rack B",
      isDefault: true,
      attributes: { customKv: {} },
      loadIncrementKg: 2.5,
      updatedAtEpochMs: 2,
      version: 1,
    });
    expect(selectDefaultEquipmentProfile(useCatalogStore.getState(), "ex-bench")?.id).toBe(
      "prof-b",
    );
    const profA = useCatalogStore.getState().equipmentProfiles.find((p) => p.id === "prof-a");
    expect(profA?.isDefault).toBe(false);
  });

  it("computes selectResolvedExercises (overlay rename, archive hiding, custom exercise, default profile, active notes, filters) and selectMuscleGroupById", () => {
    const state = {
      muscleGroups: [
        {
          id: "chest",
          name: "Chest",
          region: "upper_push" as const,
          defaultRecoveryHours: 48,
          defaultMinFreqPerWeek: 2,
          defaultMaxFreqPerWeek: 4,
        },
        {
          id: "quads",
          name: "Quads",
          region: "lower_quad" as const,
          defaultRecoveryHours: 72,
          defaultMinFreqPerWeek: 1,
          defaultMaxFreqPerWeek: 3,
        },
      ],
      masterExercises: [
        {
          id: "ex-bench",
          canonicalName: "Barbell Bench Press",
          movementPattern: "horizontal_push" as const,
          equipmentCategory: "barbell" as const,
          primaryMuscleGroupId: "chest",
          secondaryMuscles: [{ muscleGroupId: "triceps", volumeWeight: 0.5 }],
          isBenchmarkEligible: true,
          biomechanicalProfile: "horizontal press",
          createdAtEpochMs: 1,
        },
        {
          id: "ex-squat",
          canonicalName: "Back Squat",
          movementPattern: "squat" as const,
          equipmentCategory: "barbell" as const,
          primaryMuscleGroupId: "quads",
          secondaryMuscles: [],
          isBenchmarkEligible: true,
          biomechanicalProfile: "knee dominant",
          createdAtEpochMs: 2,
        },
      ],
      overlays: [
        {
          exerciseRefId: "ex-bench",
          userId: "local_primary",
          masterExerciseId: "ex-bench",
          isCustom: false,
          customName: "Competition Bench",
          customSecondaryMuscles: [],
          isArchived: false,
          updatedAtEpochMs: 10,
          version: 1,
        },
        {
          exerciseRefId: "ex-squat",
          userId: "local_primary",
          masterExerciseId: "ex-squat",
          isCustom: false,
          customSecondaryMuscles: [],
          isArchived: true,
          updatedAtEpochMs: 11,
          version: 1,
        },
        {
          exerciseRefId: "ex-custom-fly",
          userId: "local_primary",
          isCustom: true,
          customName: "Seated Cable Fly",
          customPrimaryMuscleId: "chest",
          customSecondaryMuscles: [],
          isBenchmarkEligibleOverride: false,
          isArchived: false,
          updatedAtEpochMs: 12,
          version: 1,
        },
      ],
      equipmentProfiles: [
        {
          id: "prof-bench-default",
          userId: "local_primary",
          exerciseRefId: "ex-bench",
          profileName: "Combo Rack",
          isDefault: true,
          attributes: { jHookHeight: "10", customKv: {} },
          loadIncrementKg: 2.5,
          updatedAtEpochMs: 20,
          version: 1,
        },
      ],
      pinnedNotes: [
        {
          id: "note-active",
          userId: "local_primary",
          exerciseRefId: "ex-bench",
          content: "Feet flat",
          status: "active" as const,
          updatedAtEpochMs: 30,
          version: 1,
        },
        {
          id: "note-dismissed",
          userId: "local_primary",
          exerciseRefId: "ex-bench",
          content: "Old cue",
          status: "dismissed" as const,
          updatedAtEpochMs: 31,
          version: 2,
        },
      ],
    };

    expect(selectMuscleGroupById(state, "chest")?.name).toBe("Chest");
    expect(selectMuscleGroupById(state, "missing")).toBeUndefined();

    // Default hides archived Back Squat, shows renamed Competition Bench + custom Seated Cable Fly
    const visible = selectResolvedExercises(state);
    expect(visible.map((e) => e.displayName)).toEqual(["Competition Bench", "Seated Cable Fly"]);
    const bench = visible[0];
    expect(bench?.defaultEquipmentProfile?.id).toBe("prof-bench-default");
    expect(bench?.activePinnedNotes.map((n) => n.id)).toEqual(["note-active"]);
    const customFly = visible[1];
    expect(customFly?.isCustom).toBe(true);
    expect(customFly?.primaryMuscleGroupId).toBe("chest");

    // includeArchived: true brings Back Squat back
    const withArchived = selectResolvedExercises(state, { includeArchived: true });
    expect(withArchived.map((e) => e.exerciseRefId)).toEqual([
      "ex-squat",
      "ex-bench",
      "ex-custom-fly",
    ]);

    // Filter by muscleGroupId and searchQuery
    const quadsOnly = selectResolvedExercises(state, {
      muscleGroupId: "quads",
      includeArchived: true,
    });
    expect(quadsOnly.map((e) => e.exerciseRefId)).toEqual(["ex-squat"]);

    const searchCanonical = selectResolvedExercises(state, { searchQuery: "barbell" });
    expect(searchCanonical.map((e) => e.exerciseRefId)).toEqual(["ex-bench"]);
  });

  it("handles loadCatalog offline/network-error with no cache (error state) and with read-through cache fallback (ready/cache)", async () => {
    const networkClient = createCatalogApiClient({
      fetchFn: async () => {
        throw new TypeError("Offline");
      },
    });
    useCatalogStore.getState().setApiClient(networkClient);

    // 1. No cache available in Node (Dexie returns STORAGE_UNAVAILABLE) -> surfaces error
    const noCacheRes = await useCatalogStore.getState().loadCatalog();
    expect(isErr(noCacheRes)).toBe(true);
    expect(useCatalogStore.getState().catalogStatus).toBe("error");
    expect(useCatalogStore.getState().catalogError?.code).toBe("NETWORK_ERROR");
    expect(useCatalogStore.getState().catalogSource).toBeNull();

    // 2. With read-through cache populated -> live load caches, subsequent NETWORK_ERROR falls back cleanly
    const cacheBox: {
      catalog: CatalogSnapshot | null;
      programs: readonly Program[] | null;
    } = {
      catalog: null,
      programs: null,
    };
    const memoryCache: CatalogCacheAdapter = {
      loadCatalog: async () => ok(cacheBox.catalog),
      saveCatalog: async (snapshot) => {
        cacheBox.catalog = snapshot;
        return ok(snapshot);
      },
      loadPrograms: async () => ok(cacheBox.programs),
      savePrograms: async (programs) => {
        cacheBox.programs = programs;
        return ok(programs);
      },
      loadProgramDetail: async () => ok(null),
      saveProgramDetail: async (detail) => ok(detail),
      deleteProgramDetail: async (programId) => ok(programId),
    };
    useCatalogStore.getState().setCacheAdapter(memoryCache);

    const liveClient = createCatalogApiClient({
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "/api/v1/registry/muscle-groups") {
          return protoResponse(
            toBinary(
              ListMuscleGroupsResponseSchema,
              create(ListMuscleGroupsResponseSchema, {
                muscleGroups: [
                  create(MuscleGroupSchema, {
                    id: "chest",
                    name: "Chest",
                    region: PbMuscleRegion.UPPER_PUSH,
                    defaultRecoveryHours: 48,
                    defaultMinFreqPerWeek: 2,
                    defaultMaxFreqPerWeek: 4,
                  }),
                ],
              }),
            ),
          );
        }
        return protoResponse(
          toBinary(
            ListExercisesResponseSchema,
            create(ListExercisesResponseSchema, {
              masterExercises: [
                create(MasterExerciseSchema, {
                  id: "ex-bench",
                  canonicalName: "Barbell Bench Press",
                  movementPattern: PbMovementPattern.HORIZONTAL_PUSH,
                  equipmentCategory: PbEquipmentCategory.BARBELL,
                  primaryMuscleGroupId: "chest",
                  secondaryMuscles: [],
                  isBenchmarkEligible: true,
                  biomechanicalProfile: "",
                  createdAt: create(TimestampMsSchema, { epochMs: 1_730_000_000_000n }),
                }),
              ],
              overlays: [],
              equipmentProfiles: [],
              pinnedNotes: [],
            }),
          ),
        );
      },
    });
    useCatalogStore.getState().setApiClient(liveClient);

    const liveRes = await useCatalogStore.getState().loadCatalog();
    expect(isOk(liveRes)).toBe(true);
    expect(useCatalogStore.getState().catalogSource).toBe("live");
    expect(cacheBox.catalog?.masterExercises).toHaveLength(1);

    // Switch to offline network failure -> store falls back cleanly to cache
    useCatalogStore.getState().setApiClient(networkClient);
    const offlineRes = await useCatalogStore.getState().loadCatalog();
    expect(isOk(offlineRes)).toBe(true);
    expect(useCatalogStore.getState().catalogStatus).toBe("ready");
    expect(useCatalogStore.getState().catalogSource).toBe("cache");
    expect(useCatalogStore.getState().catalogError).toBeNull();
    expect(useCatalogStore.getState().masterExercises[0]?.id).toBe("ex-bench");
  });

  it("handles catalog item mutations, loadPrograms cache fallback, loadProgram, and previewProgramBalance", async () => {
    const sampleProgram = createSampleProgram();
    const cacheBox: {
      catalog: CatalogSnapshot | null;
      programs: readonly Program[] | null;
    } = {
      catalog: null,
      programs: null,
    };
    useCatalogStore.getState().setCacheAdapter({
      loadCatalog: async () => ok(cacheBox.catalog),
      saveCatalog: async (snapshot) => {
        cacheBox.catalog = snapshot;
        return ok(snapshot);
      },
      loadPrograms: async () => ok(cacheBox.programs),
      savePrograms: async (programs) => {
        cacheBox.programs = programs;
        return ok(programs);
      },
      loadProgramDetail: async () => ok(null),
      saveProgramDetail: async (detail) => ok(detail),
      deleteProgramDetail: async (programId) => ok(programId),
    });

    let offline = false;
    const baseClient = createCatalogApiClient({
      fetchFn: async () => {
        throw new Error("unused");
      },
    });
    useCatalogStore.getState().setApiClient({
      ...baseClient,
      appendMasterExercise: async (exercise) => ok(exercise),
      upsertUserExerciseOverlay: async (overlay) => ok(overlay),
      upsertPinnedNote: async (note) => ok(note),
      dismissPinnedNote: async (noteId) =>
        ok({
          id: noteId,
          userId: "local_primary",
          exerciseRefId: "ex-row",
          content: "Pull to sternum",
          status: "dismissed",
          updatedAtEpochMs: 200,
          version: 2,
        }),
      listPrograms: async () => {
        if (offline) {
          return err(
            makeCatalogApiError({
              code: "TIMEOUT",
              message: "Request timed out",
            }),
          );
        }
        return ok([sampleProgram]);
      },
      getProgram: async () =>
        ok({
          program: sampleProgram,
          mesocycles: [],
          plannedBalance: [
            {
              userId: "local_primary",
              muscleGroupId: "chest",
              rolling7dSessions: 2,
              daysSinceLastHit: 0,
              rolling7dEffectiveSets: 10,
              guardrailStatus: "optimal",
              guardrailReason: "Optimal",
            },
          ],
        }),
      previewProgramBalance: async () =>
        ok([
          {
            userId: "local_primary",
            muscleGroupId: "chest",
            rolling7dSessions: 2,
            daysSinceLastHit: 0,
            rolling7dEffectiveSets: 16,
            guardrailStatus: "over_trained",
            guardrailReason: "Above ceiling",
          },
        ]),
    });

    await useCatalogStore.getState().appendMasterExercise({
      id: "ex-row",
      canonicalName: "Chest-Supported Row",
      movementPattern: "horizontal_pull",
      equipmentCategory: "machine",
      primaryMuscleGroupId: "upper_back",
      secondaryMuscles: [],
      isBenchmarkEligible: true,
      biomechanicalProfile: "horizontal pull",
      createdAtEpochMs: 100,
    });
    expect(useCatalogStore.getState().masterExercises).toHaveLength(1);

    await useCatalogStore.getState().upsertUserExerciseOverlay({
      exerciseRefId: "ex-row",
      userId: "local_primary",
      masterExerciseId: "ex-row",
      isCustom: false,
      customName: "Prime Row",
      customSecondaryMuscles: [],
      isArchived: false,
      updatedAtEpochMs: 110,
      version: 1,
    });
    expect(useCatalogStore.getState().overlays[0]?.customName).toBe("Prime Row");

    await useCatalogStore.getState().upsertPinnedNote({
      id: "note-row",
      userId: "local_primary",
      exerciseRefId: "ex-row",
      content: "Pull to sternum",
      status: "active",
      updatedAtEpochMs: 120,
      version: 1,
    });
    expect(useCatalogStore.getState().pinnedNotes[0]?.status).toBe("active");

    await useCatalogStore.getState().dismissPinnedNote("note-row");
    expect(useCatalogStore.getState().pinnedNotes[0]?.status).toBe("dismissed");

    const livePrograms = await useCatalogStore.getState().loadPrograms();
    expect(isOk(livePrograms)).toBe(true);
    expect(useCatalogStore.getState().programsSource).toBe("live");
    expect(cacheBox.programs).toHaveLength(1);

    offline = true;
    const cachedPrograms = await useCatalogStore.getState().loadPrograms();
    expect(isOk(cachedPrograms)).toBe(true);
    expect(useCatalogStore.getState().programsSource).toBe("cache");
    expect(useCatalogStore.getState().programs[0]?.id).toBe("prog-1");

    const detailRes = await useCatalogStore.getState().loadProgram("prog-1");
    expect(isOk(detailRes)).toBe(true);
    expect(useCatalogStore.getState().activeProgramDetail?.plannedBalance).toHaveLength(1);

    const previewRes = await useCatalogStore.getState().previewProgramBalance(sampleProgram);
    expect(isOk(previewRes)).toBe(true);
    expect(useCatalogStore.getState().previewBalance[0]?.guardrailStatus).toBe("over_trained");
    expect(useCatalogStore.getState().previewLoading).toBe(false);
  });
});
