import {
  create,
  type DescMessage,
  fromBinary,
  type MessageShape,
  toBinary,
} from "@bufbuild/protobuf";
import { err, ok, type Result } from "ws-error-typescript";
import {
  type CatalogApiError,
  type CatalogApiErrorCode,
  makeCatalogApiError,
  makeVersionUnknownError,
} from "@/api/errorMap";
import type {
  EquipmentCategory,
  EquipmentSetupAttributes,
  EquipmentSetupProfile,
  ExerciseCatalogPayload,
  ExerciseStructuralType,
  FieldValidationIssue,
  IntensifierType,
  ListExercisesParams,
  ListProgramsParams,
  MasterExercise,
  Mesocycle,
  MesocycleAdvance,
  MesocyclePhase,
  MovementPattern,
  MuscleGroup,
  MuscleGroupBalanceState,
  MuscleGuardrailStatus,
  MuscleRegion,
  PhaseWeekPlan,
  PinnedNote,
  PinnedNoteStatus,
  PlannedWarmupSet,
  Program,
  ProgramExerciseSlot,
  ProgramStatus,
  ProgramWithBalance,
  SecondaryMuscleWeight,
  TargetRepSpec,
  UserExerciseOverlay,
  WeightUnit,
  WorkoutSplitDay,
} from "@/api/types";
import { DEFAULT_UI_CONFIG } from "@/config/uiConfig";
import {
  AdvanceMesocyclePhaseRequestSchema,
  AdvanceMesocyclePhaseResponseSchema,
  AppendMasterExerciseRequestSchema,
  AppendMasterExerciseResponseSchema,
  CatalogApiErrorResponseSchema,
  CreateOrUpdateProgramRequestSchema,
  CreateOrUpdateProgramResponseSchema,
  DeleteProgramRequestSchema,
  DeleteProgramResponseSchema,
  DismissPinnedNoteRequestSchema,
  DismissPinnedNoteResponseSchema,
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
  ErrorCode as PbErrorCode,
  type TimestampMs as PbTimestampMs,
  WeightUnit as PbWeightUnit,
  TimestampMsSchema,
} from "@/generated/proto/common_pb";
import {
  EquipmentSetupAttributesSchema,
  EquipmentSetupProfileSchema,
  MasterExerciseSchema,
  MesocycleSchema,
  EquipmentCategory as PbEquipmentCategory,
  type EquipmentSetupAttributes as PbEquipmentSetupAttributes,
  type EquipmentSetupProfile as PbEquipmentSetupProfile,
  ExerciseStructuralType as PbExerciseStructuralType,
  IntensifierType as PbIntensifierType,
  type MasterExercise as PbMasterExercise,
  type Mesocycle as PbMesocycle,
  MesocyclePhase as PbMesocyclePhase,
  MovementPattern as PbMovementPattern,
  type MuscleGroup as PbMuscleGroup,
  type MuscleGroupBalanceState as PbMuscleGroupBalanceState,
  MuscleGuardrailStatus as PbMuscleGuardrailStatus,
  MuscleRegion as PbMuscleRegion,
  type PhaseWeekPlan as PbPhaseWeekPlan,
  type PinnedNote as PbPinnedNote,
  PinnedNoteStatus as PbPinnedNoteStatus,
  type PlannedWarmupSet as PbPlannedWarmupSet,
  type Program as PbProgram,
  type ProgramExerciseSlot as PbProgramExerciseSlot,
  ProgramStatus as PbProgramStatus,
  type SecondaryMuscleWeight as PbSecondaryMuscleWeight,
  type TargetRepSpec as PbTargetRepSpec,
  type UserExerciseOverlay as PbUserExerciseOverlay,
  type WorkoutSplitDay as PbWorkoutSplitDay,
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

const PROTOBUF_MIME = "application/x-protobuf";
const DEFAULT_TIMEOUT_MS = 10_000;
const CLIENT_SOURCE = "api.catalogClient";

let fallbackCorrelationSeq = 0;

export type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Result of a newest-wins write. keptNewer: the server held a newer row, so
 * value is that stored row and not what was sent.
 */
export type NewestWinsResult<T> = Result<T, CatalogApiError> & {
  readonly keptNewer?: boolean | undefined;
};

export interface CatalogApiClientOptions {
  /** Origin (and optional prefix) placed before the API base path. */
  readonly baseUrl?: string | undefined;
  /** api_base_path of the UI config; a function is read on every request. */
  readonly apiBasePath?: string | (() => string) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetchFn?: FetchFn | undefined;
  readonly correlationIdFactory?: (() => string) | undefined;
}

export interface CatalogApiClient {
  listMuscleGroups(): Promise<Result<readonly MuscleGroup[], CatalogApiError>>;
  listExercises(
    params?: ListExercisesParams,
  ): Promise<Result<ExerciseCatalogPayload, CatalogApiError>>;
  appendMasterExercise(exercise: MasterExercise): Promise<Result<MasterExercise, CatalogApiError>>;
  upsertUserExerciseOverlay(
    overlay: UserExerciseOverlay,
  ): Promise<NewestWinsResult<UserExerciseOverlay>>;
  saveEquipmentSetupProfile(
    profile: EquipmentSetupProfile,
  ): Promise<NewestWinsResult<EquipmentSetupProfile>>;
  upsertPinnedNote(note: PinnedNote): Promise<NewestWinsResult<PinnedNote>>;
  dismissPinnedNote(noteId: string): Promise<Result<PinnedNote, CatalogApiError>>;
  listPrograms(params?: ListProgramsParams): Promise<Result<readonly Program[], CatalogApiError>>;
  getProgram(programId: string): Promise<Result<ProgramWithBalance, CatalogApiError>>;
  createOrUpdateProgram(program: Program): Promise<Result<ProgramWithBalance, CatalogApiError>>;
  advanceMesocyclePhase(
    programId: string,
    mesocycleId: string,
    nextPhase: MesocyclePhase,
  ): Promise<Result<MesocycleAdvance, CatalogApiError>>;
  /** Permanent. `version` is the one the user saw; the server refuses any other. */
  deleteProgram(programId: string, version: number): Promise<Result<string, CatalogApiError>>;
  previewProgramBalance(
    program: Program,
  ): Promise<Result<readonly MuscleGroupBalanceState[], CatalogApiError>>;
}

function defaultCorrelationId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  fallbackCorrelationSeq += 1;
  return `ll-${Date.now().toString(36)}-${fallbackCorrelationSeq.toString(36)}`;
}

function toBigInt(value: number): bigint {
  if (!Number.isFinite(value)) {
    return 0n;
  }
  return BigInt(Math.trunc(value));
}

/** Stored programs start at version 1; anything else means "unknown". */
function fromProtoProgramVersion(value: bigint): number | undefined {
  return value > 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined;
}

function fromTimestamp(ts?: PbTimestampMs): number {
  return ts !== undefined ? Number(ts.epochMs) : 0;
}

function toTimestamp(epochMs: number): PbTimestampMs {
  return create(TimestampMsSchema, { epochMs: toBigInt(epochMs) });
}

// =============================================================================
// Enum Mappers (Protobuf <-> Clean Domain Union Literals)
// =============================================================================

function fromProtoWeightUnit(val: PbWeightUnit): WeightUnit {
  switch (val) {
    case PbWeightUnit.LB:
      return "lb";
    case PbWeightUnit.KG:
    case PbWeightUnit.UNSPECIFIED:
      return "kg";
    default:
      return "kg";
  }
}

function toProtoWeightUnit(val: WeightUnit): PbWeightUnit {
  switch (val) {
    case "lb":
      return PbWeightUnit.LB;
    case "kg":
      return PbWeightUnit.KG;
  }
}

function fromProtoMuscleRegion(val: PbMuscleRegion): MuscleRegion {
  switch (val) {
    case PbMuscleRegion.UPPER_PUSH:
      return "upper_push";
    case PbMuscleRegion.UPPER_PULL:
      return "upper_pull";
    case PbMuscleRegion.LOWER_QUAD:
      return "lower_quad";
    case PbMuscleRegion.LOWER_HINGE:
      return "lower_hinge";
    case PbMuscleRegion.CORE:
      return "core";
    case PbMuscleRegion.ARMS:
      return "arms";
    case PbMuscleRegion.CALVES_FOREARMS:
      return "calves_forearms";
    case PbMuscleRegion.FULL_BODY:
      return "full_body";
    case PbMuscleRegion.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function fromProtoMovementPattern(val: PbMovementPattern): MovementPattern {
  switch (val) {
    case PbMovementPattern.HORIZONTAL_PUSH:
      return "horizontal_push";
    case PbMovementPattern.VERTICAL_PUSH:
      return "vertical_push";
    case PbMovementPattern.HORIZONTAL_PULL:
      return "horizontal_pull";
    case PbMovementPattern.VERTICAL_PULL:
      return "vertical_pull";
    case PbMovementPattern.SQUAT:
      return "squat";
    case PbMovementPattern.HINGE:
      return "hinge";
    case PbMovementPattern.LUNGE:
      return "lunge";
    case PbMovementPattern.ISOLATION:
      return "isolation";
    case PbMovementPattern.CARRY:
      return "carry";
    case PbMovementPattern.CORE:
      return "core";
    case PbMovementPattern.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function toProtoMovementPattern(val: MovementPattern): PbMovementPattern {
  switch (val) {
    case "horizontal_push":
      return PbMovementPattern.HORIZONTAL_PUSH;
    case "vertical_push":
      return PbMovementPattern.VERTICAL_PUSH;
    case "horizontal_pull":
      return PbMovementPattern.HORIZONTAL_PULL;
    case "vertical_pull":
      return PbMovementPattern.VERTICAL_PULL;
    case "squat":
      return PbMovementPattern.SQUAT;
    case "hinge":
      return PbMovementPattern.HINGE;
    case "lunge":
      return PbMovementPattern.LUNGE;
    case "isolation":
      return PbMovementPattern.ISOLATION;
    case "carry":
      return PbMovementPattern.CARRY;
    case "core":
      return PbMovementPattern.CORE;
    case "unspecified":
      return PbMovementPattern.UNSPECIFIED;
  }
}

function fromProtoEquipmentCategory(val: PbEquipmentCategory): EquipmentCategory {
  switch (val) {
    case PbEquipmentCategory.BARBELL:
      return "barbell";
    case PbEquipmentCategory.DUMBBELL:
      return "dumbbell";
    case PbEquipmentCategory.CABLE:
      return "cable";
    case PbEquipmentCategory.MACHINE:
      return "machine";
    case PbEquipmentCategory.BODYWEIGHT:
      return "bodyweight";
    case PbEquipmentCategory.SMITH_MACHINE:
      return "smith_machine";
    case PbEquipmentCategory.KETTLEBELL:
      return "kettlebell";
    case PbEquipmentCategory.BAND:
      return "band";
    case PbEquipmentCategory.SPECIALTY:
      return "specialty";
    case PbEquipmentCategory.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function toProtoEquipmentCategory(val: EquipmentCategory): PbEquipmentCategory {
  switch (val) {
    case "barbell":
      return PbEquipmentCategory.BARBELL;
    case "dumbbell":
      return PbEquipmentCategory.DUMBBELL;
    case "cable":
      return PbEquipmentCategory.CABLE;
    case "machine":
      return PbEquipmentCategory.MACHINE;
    case "bodyweight":
      return PbEquipmentCategory.BODYWEIGHT;
    case "smith_machine":
      return PbEquipmentCategory.SMITH_MACHINE;
    case "kettlebell":
      return PbEquipmentCategory.KETTLEBELL;
    case "band":
      return PbEquipmentCategory.BAND;
    case "specialty":
      return PbEquipmentCategory.SPECIALTY;
    case "unspecified":
      return PbEquipmentCategory.UNSPECIFIED;
  }
}

function fromProtoProgramStatus(val: PbProgramStatus): ProgramStatus {
  switch (val) {
    case PbProgramStatus.DRAFT:
      return "draft";
    case PbProgramStatus.ACTIVE:
      return "active";
    case PbProgramStatus.COMPLETED:
      return "completed";
    case PbProgramStatus.ARCHIVED:
      return "archived";
    case PbProgramStatus.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function toProtoProgramStatus(val: ProgramStatus): PbProgramStatus {
  switch (val) {
    case "draft":
      return PbProgramStatus.DRAFT;
    case "active":
      return PbProgramStatus.ACTIVE;
    case "completed":
      return PbProgramStatus.COMPLETED;
    case "archived":
      return PbProgramStatus.ARCHIVED;
    case "unspecified":
      return PbProgramStatus.UNSPECIFIED;
  }
}

function fromProtoMesocyclePhase(val: PbMesocyclePhase): MesocyclePhase {
  switch (val) {
    case PbMesocyclePhase.INITIAL:
      return "initial";
    case PbMesocyclePhase.INTENSE:
      return "intense";
    case PbMesocyclePhase.DELOAD:
      return "deload";
    case PbMesocyclePhase.BENCHMARK:
      return "benchmark";
    case PbMesocyclePhase.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function toProtoMesocyclePhase(val: MesocyclePhase): PbMesocyclePhase {
  switch (val) {
    case "initial":
      return PbMesocyclePhase.INITIAL;
    case "intense":
      return PbMesocyclePhase.INTENSE;
    case "deload":
      return PbMesocyclePhase.DELOAD;
    case "benchmark":
      return PbMesocyclePhase.BENCHMARK;
    case "unspecified":
      return PbMesocyclePhase.UNSPECIFIED;
  }
}

function fromProtoStructuralType(val: PbExerciseStructuralType): ExerciseStructuralType {
  switch (val) {
    case PbExerciseStructuralType.STANDARD:
      return "standard";
    case PbExerciseStructuralType.GIANT_SET:
      return "giant_set";
    case PbExerciseStructuralType.MYOREP_MATCH:
      return "myorep_match";
    case PbExerciseStructuralType.SUPERSET:
      return "superset";
    case PbExerciseStructuralType.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function toProtoStructuralType(val: ExerciseStructuralType): PbExerciseStructuralType {
  switch (val) {
    case "standard":
      return PbExerciseStructuralType.STANDARD;
    case "giant_set":
      return PbExerciseStructuralType.GIANT_SET;
    case "myorep_match":
      return PbExerciseStructuralType.MYOREP_MATCH;
    case "superset":
      return PbExerciseStructuralType.SUPERSET;
    case "unspecified":
      return PbExerciseStructuralType.UNSPECIFIED;
  }
}

function fromProtoIntensifierType(val: PbIntensifierType): IntensifierType {
  switch (val) {
    case PbIntensifierType.NONE:
      return "none";
    case PbIntensifierType.DROPSET:
      return "dropset";
    case PbIntensifierType.MYOREP:
      return "myorep";
    case PbIntensifierType.LONG_LENGTH_PARTIALS:
      return "long_length_partials";
    case PbIntensifierType.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function toProtoIntensifierType(val: IntensifierType): PbIntensifierType {
  switch (val) {
    case "none":
      return PbIntensifierType.NONE;
    case "dropset":
      return PbIntensifierType.DROPSET;
    case "myorep":
      return PbIntensifierType.MYOREP;
    case "long_length_partials":
      return PbIntensifierType.LONG_LENGTH_PARTIALS;
    case "unspecified":
      return PbIntensifierType.UNSPECIFIED;
  }
}

function fromProtoPinnedNoteStatus(val: PbPinnedNoteStatus): PinnedNoteStatus {
  switch (val) {
    case PbPinnedNoteStatus.ACTIVE:
      return "active";
    case PbPinnedNoteStatus.DISMISSED:
      return "dismissed";
    case PbPinnedNoteStatus.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

function toProtoPinnedNoteStatus(val: PinnedNoteStatus): PbPinnedNoteStatus {
  switch (val) {
    case "active":
      return PbPinnedNoteStatus.ACTIVE;
    case "dismissed":
      return PbPinnedNoteStatus.DISMISSED;
    case "unspecified":
      return PbPinnedNoteStatus.UNSPECIFIED;
  }
}

function fromProtoGuardrailStatus(val: PbMuscleGuardrailStatus): MuscleGuardrailStatus {
  switch (val) {
    case PbMuscleGuardrailStatus.UNDER_TRAINED:
      return "under_trained";
    case PbMuscleGuardrailStatus.OPTIMAL:
      return "optimal";
    case PbMuscleGuardrailStatus.APPROACHING_LIMIT:
      return "approaching_limit";
    case PbMuscleGuardrailStatus.OVER_TRAINED:
      return "over_trained";
    case PbMuscleGuardrailStatus.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

// =============================================================================
// Domain Entity Mappers (Protobuf <-> Clean Domain Interfaces)
// =============================================================================

function fromProtoMuscleGroup(src: PbMuscleGroup): MuscleGroup {
  return {
    id: src.id,
    name: src.name,
    region: fromProtoMuscleRegion(src.region),
    defaultRecoveryHours: src.defaultRecoveryHours,
    defaultMinFreqPerWeek: src.defaultMinFreqPerWeek,
    defaultMaxFreqPerWeek: src.defaultMaxFreqPerWeek,
  };
}

function fromProtoSecondaryMuscle(src: PbSecondaryMuscleWeight): SecondaryMuscleWeight {
  return {
    muscleGroupId: src.muscleGroupId,
    volumeWeight: src.volumeWeight,
  };
}

function toProtoSecondaryMuscle(src: SecondaryMuscleWeight): PbSecondaryMuscleWeight {
  return create(SecondaryMuscleWeightSchema, {
    muscleGroupId: src.muscleGroupId,
    volumeWeight: src.volumeWeight,
  });
}

function fromProtoMasterExercise(src: PbMasterExercise): MasterExercise {
  return {
    id: src.id,
    canonicalName: src.canonicalName,
    movementPattern: fromProtoMovementPattern(src.movementPattern),
    equipmentCategory: fromProtoEquipmentCategory(src.equipmentCategory),
    primaryMuscleGroupId: src.primaryMuscleGroupId,
    secondaryMuscles: src.secondaryMuscles.map(fromProtoSecondaryMuscle),
    isBenchmarkEligible: src.isBenchmarkEligible,
    biomechanicalProfile: src.biomechanicalProfile,
    createdAtEpochMs: fromTimestamp(src.createdAt),
  };
}

function toProtoMasterExercise(src: MasterExercise): PbMasterExercise {
  return create(MasterExerciseSchema, {
    id: src.id,
    canonicalName: src.canonicalName,
    movementPattern: toProtoMovementPattern(src.movementPattern),
    equipmentCategory: toProtoEquipmentCategory(src.equipmentCategory),
    primaryMuscleGroupId: src.primaryMuscleGroupId,
    secondaryMuscles: src.secondaryMuscles.map(toProtoSecondaryMuscle),
    isBenchmarkEligible: src.isBenchmarkEligible,
    biomechanicalProfile: src.biomechanicalProfile,
    createdAt: toTimestamp(src.createdAtEpochMs),
  });
}

function fromProtoUserExerciseOverlay(src: PbUserExerciseOverlay): UserExerciseOverlay {
  return {
    exerciseRefId: src.exerciseRefId,
    userId: src.userId,
    ...(src.masterExerciseId !== undefined ? { masterExerciseId: src.masterExerciseId } : {}),
    isCustom: src.isCustom,
    ...(src.customName !== undefined ? { customName: src.customName } : {}),
    ...(src.customPrimaryMuscleId !== undefined
      ? { customPrimaryMuscleId: src.customPrimaryMuscleId }
      : {}),
    customSecondaryMuscles: src.customSecondaryMuscles.map(fromProtoSecondaryMuscle),
    ...(src.isBenchmarkEligibleOverride !== undefined
      ? { isBenchmarkEligibleOverride: src.isBenchmarkEligibleOverride }
      : {}),
    isArchived: src.isArchived,
    updatedAtEpochMs: fromTimestamp(src.updatedAt),
    version: Number(src.version),
  };
}

function toProtoUserExerciseOverlay(src: UserExerciseOverlay): PbUserExerciseOverlay {
  return create(UserExerciseOverlaySchema, {
    exerciseRefId: src.exerciseRefId,
    userId: src.userId,
    ...(src.masterExerciseId !== undefined ? { masterExerciseId: src.masterExerciseId } : {}),
    isCustom: src.isCustom,
    ...(src.customName !== undefined ? { customName: src.customName } : {}),
    ...(src.customPrimaryMuscleId !== undefined
      ? { customPrimaryMuscleId: src.customPrimaryMuscleId }
      : {}),
    customSecondaryMuscles: src.customSecondaryMuscles.map(toProtoSecondaryMuscle),
    ...(src.isBenchmarkEligibleOverride !== undefined
      ? { isBenchmarkEligibleOverride: src.isBenchmarkEligibleOverride }
      : {}),
    isArchived: src.isArchived,
    updatedAt: toTimestamp(src.updatedAtEpochMs),
    version: toBigInt(src.version),
  });
}

function fromProtoEquipmentAttributes(src?: PbEquipmentSetupAttributes): EquipmentSetupAttributes {
  if (src === undefined) {
    return { customKv: {} };
  }
  return {
    ...(src.benchAngleDeg !== undefined ? { benchAngleDeg: src.benchAngleDeg } : {}),
    ...(src.jHookHeight !== undefined ? { jHookHeight: src.jHookHeight } : {}),
    ...(src.safetyPinSlot !== undefined ? { safetyPinSlot: src.safetyPinSlot } : {}),
    ...(src.cablePulleyHeight !== undefined ? { cablePulleyHeight: src.cablePulleyHeight } : {}),
    ...(src.seatSlot !== undefined ? { seatSlot: src.seatSlot } : {}),
    ...(src.attachment !== undefined ? { attachment: src.attachment } : {}),
    ...(src.gripWidth !== undefined ? { gripWidth: src.gripWidth } : {}),
    customKv: { ...src.customKv },
  };
}

function toProtoEquipmentAttributes(src: EquipmentSetupAttributes): PbEquipmentSetupAttributes {
  return create(EquipmentSetupAttributesSchema, {
    ...(src.benchAngleDeg !== undefined ? { benchAngleDeg: src.benchAngleDeg } : {}),
    ...(src.jHookHeight !== undefined ? { jHookHeight: src.jHookHeight } : {}),
    ...(src.safetyPinSlot !== undefined ? { safetyPinSlot: src.safetyPinSlot } : {}),
    ...(src.cablePulleyHeight !== undefined ? { cablePulleyHeight: src.cablePulleyHeight } : {}),
    ...(src.seatSlot !== undefined ? { seatSlot: src.seatSlot } : {}),
    ...(src.attachment !== undefined ? { attachment: src.attachment } : {}),
    ...(src.gripWidth !== undefined ? { gripWidth: src.gripWidth } : {}),
    customKv: { ...src.customKv },
  });
}

function fromProtoEquipmentProfile(src: PbEquipmentSetupProfile): EquipmentSetupProfile {
  return {
    id: src.id,
    userId: src.userId,
    exerciseRefId: src.exerciseRefId,
    profileName: src.profileName,
    isDefault: src.isDefault,
    attributes: fromProtoEquipmentAttributes(src.attributes),
    loadIncrementKg: src.loadIncrementKg,
    updatedAtEpochMs: fromTimestamp(src.updatedAt),
    version: Number(src.version),
  };
}

function toProtoEquipmentProfile(src: EquipmentSetupProfile): PbEquipmentSetupProfile {
  return create(EquipmentSetupProfileSchema, {
    id: src.id,
    userId: src.userId,
    exerciseRefId: src.exerciseRefId,
    profileName: src.profileName,
    isDefault: src.isDefault,
    attributes: toProtoEquipmentAttributes(src.attributes),
    loadIncrementKg: src.loadIncrementKg,
    updatedAt: toTimestamp(src.updatedAtEpochMs),
    version: toBigInt(src.version),
  });
}

function fromProtoPinnedNote(src: PbPinnedNote): PinnedNote {
  return {
    id: src.id,
    userId: src.userId,
    exerciseRefId: src.exerciseRefId,
    ...(src.programId !== undefined ? { programId: src.programId } : {}),
    content: src.content,
    status: fromProtoPinnedNoteStatus(src.status),
    updatedAtEpochMs: fromTimestamp(src.updatedAt),
    version: Number(src.version),
  };
}

function toProtoPinnedNote(src: PinnedNote): PbPinnedNote {
  return create(PinnedNoteSchema, {
    id: src.id,
    userId: src.userId,
    exerciseRefId: src.exerciseRefId,
    ...(src.programId !== undefined ? { programId: src.programId } : {}),
    content: src.content,
    status: toProtoPinnedNoteStatus(src.status),
    updatedAt: toTimestamp(src.updatedAtEpochMs),
    version: toBigInt(src.version),
  });
}

function fromProtoPhaseWeekPlan(src?: PbPhaseWeekPlan): PhaseWeekPlan {
  if (src === undefined) {
    return { initialWeeks: 0, intenseWeeks: 0, deloadWeeks: 0, benchmarkWeeks: 0 };
  }
  return {
    initialWeeks: src.initialWeeks,
    intenseWeeks: src.intenseWeeks,
    deloadWeeks: src.deloadWeeks,
    benchmarkWeeks: src.benchmarkWeeks,
  };
}

function toProtoPhaseWeekPlan(src: PhaseWeekPlan): PbPhaseWeekPlan {
  return create(PhaseWeekPlanSchema, {
    initialWeeks: src.initialWeeks,
    intenseWeeks: src.intenseWeeks,
    deloadWeeks: src.deloadWeeks,
    benchmarkWeeks: src.benchmarkWeeks,
  });
}

function fromProtoWarmupSet(src: PbPlannedWarmupSet): PlannedWarmupSet {
  return {
    sets: src.sets,
    reps: src.reps,
    ...(src.weightKg !== undefined ? { weightKg: src.weightKg } : {}),
    weightUnit: fromProtoWeightUnit(src.weightUnit),
  };
}

function toProtoWarmupSet(src: PlannedWarmupSet): PbPlannedWarmupSet {
  return create(PlannedWarmupSetSchema, {
    sets: src.sets,
    reps: src.reps,
    ...(src.weightKg !== undefined ? { weightKg: src.weightKg } : {}),
    weightUnit: toProtoWeightUnit(src.weightUnit),
  });
}

function fromProtoTargetRepSpec(src?: PbTargetRepSpec): TargetRepSpec {
  if (src?.spec.case === "totalRepPool") {
    return {
      kind: "total_rep_pool",
      totalRepPool: src.spec.value,
    };
  }
  if (src?.spec.case === "repRange") {
    return {
      kind: "rep_range",
      minReps: src.spec.value.minReps,
      maxReps: src.spec.value.maxReps,
    };
  }
  return {
    kind: "rep_range",
    minReps: 0,
    maxReps: 0,
  };
}

function toProtoTargetRepSpec(src: TargetRepSpec): PbTargetRepSpec {
  if (src.kind === "total_rep_pool") {
    return create(TargetRepSpecSchema, {
      spec: {
        case: "totalRepPool",
        value: src.totalRepPool,
      },
    });
  }
  return create(TargetRepSpecSchema, {
    spec: {
      case: "repRange",
      value: create(RepRangeSchema, {
        minReps: src.minReps,
        maxReps: src.maxReps,
      }),
    },
  });
}

function fromProtoProgramSlot(src: PbProgramExerciseSlot): ProgramExerciseSlot {
  return {
    id: src.id,
    splitDayId: src.splitDayId,
    orderIndex: src.orderIndex,
    exerciseRefId: src.exerciseRefId,
    ...(src.equipmentProfileId !== undefined && src.equipmentProfileId.length > 0
      ? { equipmentProfileId: src.equipmentProfileId }
      : {}),
    structuralType: fromProtoStructuralType(src.structuralType),
    ...(src.supersetGroupId !== undefined ? { supersetGroupId: src.supersetGroupId } : {}),
    isBenchmark: src.isBenchmark,
    plannedWarmups: src.plannedWarmups.map(fromProtoWarmupSet),
    targetSets: src.targetSets,
    targetRepSpec: fromProtoTargetRepSpec(src.targetRepSpec),
    ...(src.startingWeightKg !== undefined ? { startingWeightKg: src.startingWeightKg } : {}),
    weightUnit: fromProtoWeightUnit(src.weightUnit),
    defaultIntensifier: fromProtoIntensifierType(src.defaultIntensifier),
    programComments: src.programComments,
  };
}

function toProtoProgramSlot(src: ProgramExerciseSlot): PbProgramExerciseSlot {
  return create(ProgramExerciseSlotSchema, {
    id: src.id,
    splitDayId: src.splitDayId,
    orderIndex: src.orderIndex,
    exerciseRefId: src.exerciseRefId,
    equipmentProfileId: src.equipmentProfileId ?? "",
    structuralType: toProtoStructuralType(src.structuralType),
    ...(src.supersetGroupId !== undefined ? { supersetGroupId: src.supersetGroupId } : {}),
    isBenchmark: src.isBenchmark,
    plannedWarmups: src.plannedWarmups.map(toProtoWarmupSet),
    targetSets: src.targetSets,
    targetRepSpec: toProtoTargetRepSpec(src.targetRepSpec),
    ...(src.startingWeightKg !== undefined ? { startingWeightKg: src.startingWeightKg } : {}),
    weightUnit: toProtoWeightUnit(src.weightUnit),
    defaultIntensifier: toProtoIntensifierType(src.defaultIntensifier),
    programComments: src.programComments,
  });
}

function fromProtoSplitDay(src: PbWorkoutSplitDay): WorkoutSplitDay {
  return {
    id: src.id,
    programId: src.programId,
    dayIndex: src.dayIndex,
    name: src.name,
    targetMuscleGroupIds: [...src.targetMuscleGroupIds],
    slots: src.slots.map(fromProtoProgramSlot),
  };
}

function toProtoSplitDay(src: WorkoutSplitDay): PbWorkoutSplitDay {
  return create(WorkoutSplitDaySchema, {
    id: src.id,
    programId: src.programId,
    dayIndex: src.dayIndex,
    name: src.name,
    targetMuscleGroupIds: [...src.targetMuscleGroupIds],
    slots: src.slots.map(toProtoProgramSlot),
  });
}

function fromProtoMesocycle(src: PbMesocycle): Mesocycle {
  return {
    id: src.id,
    programId: src.programId,
    userId: src.userId,
    cycleNumber: src.cycleNumber,
    currentPhase: fromProtoMesocyclePhase(src.currentPhase),
    phaseWeekPlan: fromProtoPhaseWeekPlan(src.phaseWeekPlan),
    startDateEpochMs: fromTimestamp(src.startDate),
    ...(src.endDateEpochMs !== undefined ? { endDateEpochMs: Number(src.endDateEpochMs) } : {}),
    benchmarkDiscontinuous: src.benchmarkDiscontinuous,
  };
}

function toProtoMesocycle(src: Mesocycle): PbMesocycle {
  return create(MesocycleSchema, {
    id: src.id,
    programId: src.programId,
    userId: src.userId,
    cycleNumber: src.cycleNumber,
    currentPhase: toProtoMesocyclePhase(src.currentPhase),
    phaseWeekPlan: toProtoPhaseWeekPlan(src.phaseWeekPlan),
    startDate: toTimestamp(src.startDateEpochMs),
    ...(src.endDateEpochMs !== undefined ? { endDateEpochMs: toBigInt(src.endDateEpochMs) } : {}),
    benchmarkDiscontinuous: src.benchmarkDiscontinuous,
  });
}

function fromProtoProgram(src: PbProgram): Program {
  return {
    id: src.id,
    userId: src.userId,
    name: src.name,
    goal: src.goal,
    status: fromProtoProgramStatus(src.status),
    historyWindowX: src.historyWindowX,
    createdAtEpochMs: fromTimestamp(src.createdAt),
    updatedAtEpochMs: fromTimestamp(src.updatedAt),
    splitDays: src.splitDays.map(fromProtoSplitDay),
    ...(src.activeMesocycle !== undefined
      ? { activeMesocycle: fromProtoMesocycle(src.activeMesocycle) }
      : {}),
    version: fromProtoProgramVersion(src.version),
  };
}

function toProtoProgram(src: Program): PbProgram {
  return create(ProgramSchema, {
    id: src.id,
    userId: src.userId,
    name: src.name,
    goal: src.goal,
    status: toProtoProgramStatus(src.status),
    historyWindowX: src.historyWindowX,
    createdAt: toTimestamp(src.createdAtEpochMs),
    updatedAt: toTimestamp(src.updatedAtEpochMs),
    splitDays: src.splitDays.map(toProtoSplitDay),
    ...(src.activeMesocycle !== undefined
      ? { activeMesocycle: toProtoMesocycle(src.activeMesocycle) }
      : {}),
    // An unknown version is only reachable through preview, which stores nothing.
    version: toBigInt(src.version ?? 0),
  });
}

function fromProtoMuscleBalance(src: PbMuscleGroupBalanceState): MuscleGroupBalanceState {
  return {
    userId: src.userId,
    muscleGroupId: src.muscleGroupId,
    rolling7dSessions: src.rolling7dSessions,
    daysSinceLastHit: src.daysSinceLastHit,
    rolling7dEffectiveSets: src.rolling7dEffectiveSets,
    ...(src.rolling7dEffectiveLoad !== undefined
      ? { rolling7dEffectiveLoad: src.rolling7dEffectiveLoad }
      : {}),
    guardrailStatus: fromProtoGuardrailStatus(src.guardrailStatus),
    guardrailReason: src.guardrailReason,
  };
}

// =============================================================================
// Error Classification & Decoding
// =============================================================================

function mapCatalogDetailCode(detailCode: string): CatalogApiErrorCode {
  switch (detailCode.trim().toLowerCase()) {
    case "benchmark_eligibility_violation":
      return "BENCHMARK_ELIGIBILITY_VIOLATION";
    case "version_conflict":
      return "VERSION_CONFLICT";
    case "program_has_history":
      return "PROGRAM_HAS_HISTORY";
    case "immutable_violation":
      return "IMMUTABLE_VIOLATION";
    case "already_exists":
      return "ALREADY_EXISTS";
    case "not_found":
      return "NOT_FOUND";
    case "validation_failed":
    case "invalid_argument":
      return "INVALID_ARGUMENT";
    case "not_running":
      return "UNAVAILABLE";
    case "persistence_error":
      return "INTERNAL";
    default:
      return "UNKNOWN_ERROR";
  }
}

function mapProtoErrorCode(code: PbErrorCode, httpStatus: number): CatalogApiErrorCode {
  if (httpStatus === 413) {
    return "PAYLOAD_TOO_LARGE";
  }
  if (httpStatus === 415) {
    return "UNSUPPORTED_MEDIA_TYPE";
  }
  switch (code) {
    case PbErrorCode.INVALID_ARGUMENT:
      return "INVALID_ARGUMENT";
    case PbErrorCode.NOT_FOUND:
      return "NOT_FOUND";
    case PbErrorCode.ALREADY_EXISTS:
      return "ALREADY_EXISTS";
    case PbErrorCode.CONFLICT:
      return "CONFLICT";
    case PbErrorCode.UNAUTHENTICATED:
    case PbErrorCode.PERMISSION_DENIED:
      return "PERMISSION_DENIED";
    case PbErrorCode.PRECONDITION_FAILED:
      return "INVALID_ARGUMENT";
    case PbErrorCode.INTERNAL:
      return "INTERNAL";
    case PbErrorCode.UNAVAILABLE:
      return "UNAVAILABLE";
    case PbErrorCode.RATE_LIMITED:
    case PbErrorCode.UNSPECIFIED:
      return "UNKNOWN_ERROR";
    default:
      return "UNKNOWN_ERROR";
  }
}

function mapHttpStatusErrorCode(httpStatus: number): CatalogApiErrorCode {
  switch (httpStatus) {
    case 400:
    case 405:
    case 422:
      return "INVALID_ARGUMENT";
    case 401:
    case 403:
      return "PERMISSION_DENIED";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    case 500:
      return "INTERNAL";
    case 502:
    case 503:
    case 504:
      return "UNAVAILABLE";
    default:
      return "UNKNOWN_ERROR";
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractJsonFieldErrors(raw: unknown): readonly FieldValidationIssue[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const issues: FieldValidationIssue[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) {
      continue;
    }
    const fieldPath =
      typeof item["fieldPath"] === "string"
        ? item["fieldPath"]
        : typeof item["field_path"] === "string"
          ? item["field_path"]
          : "";
    const code = typeof item["code"] === "string" ? item["code"] : "";
    const message = typeof item["message"] === "string" ? item["message"] : "";
    if (fieldPath.length > 0 || message.length > 0) {
      issues.push({ fieldPath, code, message });
    }
  }
  return issues;
}

function extractStringMap(raw: unknown): Record<string, string> {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === "string") {
      out[key] = val;
    }
  }
  return out;
}

function isProtobufContentType(contentType: string): boolean {
  const lowered = contentType.toLowerCase();
  return (
    lowered.includes("application/x-protobuf") ||
    lowered.includes("application/protobuf") ||
    lowered.includes("application/octet-stream")
  );
}

function decodeErrorResponse(
  httpStatus: number,
  statusText: string,
  contentType: string,
  bodyBytes: Uint8Array,
  headerRequestId: string,
): CatalogApiError {
  if (bodyBytes.byteLength > 0 && isProtobufContentType(contentType)) {
    try {
      const envelope = fromBinary(CatalogApiErrorResponseSchema, bodyBytes);
      const payload = envelope.error;
      const details: Readonly<Record<string, string>> =
        payload !== undefined ? { ...payload.details } : {};
      const catalogErrorCode = details["catalog_error_code"];
      const code =
        catalogErrorCode !== undefined && catalogErrorCode.length > 0
          ? mapCatalogDetailCode(catalogErrorCode)
          : payload !== undefined
            ? mapProtoErrorCode(payload.code, httpStatus)
            : mapHttpStatusErrorCode(httpStatus);
      const fieldErrors: readonly FieldValidationIssue[] = envelope.fieldErrors.map((issue) => ({
        fieldPath: issue.fieldPath,
        code: issue.code,
        message: issue.message,
      }));
      const requestId =
        payload !== undefined && payload.requestId.length > 0 ? payload.requestId : headerRequestId;
      const message =
        payload !== undefined && payload.message.length > 0
          ? payload.message
          : `HTTP ${httpStatus} ${statusText}`.trim();

      return makeCatalogApiError({
        code,
        message,
        source: CLIENT_SOURCE,
        httpStatus,
        requestId,
        ...(catalogErrorCode !== undefined ? { catalogErrorCode } : {}),
        fieldErrors,
        details,
      });
    } catch {
      // Fall through to text/JSON fallback when error envelope is non-Protobuf.
    }
  }

  const text = bodyBytes.byteLength > 0 ? new TextDecoder().decode(bodyBytes).trim() : "";

  if (text.length > 0) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (isPlainRecord(parsed)) {
        const nestedError = isPlainRecord(parsed["error"]) ? parsed["error"] : null;
        const details = extractStringMap(nestedError?.["details"] ?? parsed["details"]);
        const catalogErrorCode =
          details["catalog_error_code"] ??
          (typeof parsed["catalog_error_code"] === "string"
            ? parsed["catalog_error_code"]
            : typeof parsed["code"] === "string"
              ? parsed["code"]
              : undefined);
        const messageCandidate =
          typeof nestedError?.["message"] === "string"
            ? nestedError["message"]
            : typeof parsed["message"] === "string"
              ? parsed["message"]
              : typeof parsed["error"] === "string"
                ? parsed["error"]
                : `HTTP ${httpStatus} ${statusText}`.trim();
        const requestIdCandidate =
          typeof nestedError?.["requestId"] === "string" && nestedError["requestId"].length > 0
            ? nestedError["requestId"]
            : typeof nestedError?.["request_id"] === "string" &&
                nestedError["request_id"].length > 0
              ? nestedError["request_id"]
              : typeof parsed["request_id"] === "string" && parsed["request_id"].length > 0
                ? parsed["request_id"]
                : headerRequestId;
        const fieldErrors = extractJsonFieldErrors(parsed["fieldErrors"] ?? parsed["field_errors"]);
        const mappedFromDetail =
          catalogErrorCode !== undefined && catalogErrorCode.length > 0
            ? mapCatalogDetailCode(catalogErrorCode)
            : null;
        const code =
          httpStatus === 413
            ? "PAYLOAD_TOO_LARGE"
            : httpStatus === 415
              ? "UNSUPPORTED_MEDIA_TYPE"
              : mappedFromDetail !== null && mappedFromDetail !== "UNKNOWN_ERROR"
                ? mappedFromDetail
                : mapHttpStatusErrorCode(httpStatus);

        return makeCatalogApiError({
          code,
          message: messageCandidate,
          source: CLIENT_SOURCE,
          httpStatus,
          requestId: requestIdCandidate,
          ...(catalogErrorCode !== undefined ? { catalogErrorCode } : {}),
          fieldErrors,
          details,
        });
      }
    } catch {
      // Plain text body fallback below.
    }
  }

  return makeCatalogApiError({
    code: mapHttpStatusErrorCode(httpStatus),
    message: text.length > 0 ? text : `HTTP ${httpStatus} ${statusText}`.trim(),
    source: CLIENT_SOURCE,
    httpStatus,
    requestId: headerRequestId,
  });
}

// =============================================================================
// Client Factory
// =============================================================================

export function createCatalogApiClient(options: CatalogApiClientOptions = {}): CatalogApiClient {
  const normalizedBaseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl: FetchFn = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const nextCorrelationId = options.correlationIdFactory ?? defaultCorrelationId;
  const apiBasePath = options.apiBasePath ?? DEFAULT_UI_CONFIG.api_base_path;

  async function requestProto<TResSchema extends DescMessage>(params: {
    readonly method: "GET" | "POST" | "PUT";
    /** Path below the API base path. */
    readonly path: string;
    readonly encodeBody?: (() => Uint8Array) | undefined;
    readonly responseSchema: TResSchema;
  }): Promise<Result<MessageShape<TResSchema>, CatalogApiError>> {
    const correlationId = nextCorrelationId();
    const basePath = typeof apiBasePath === "function" ? apiBasePath() : apiBasePath;
    const path = `${basePath.replace(/\/+$/, "")}${params.path}`;
    const url = `${normalizedBaseUrl}${path}`;
    let bodyBytes: Uint8Array | undefined;
    try {
      bodyBytes = params.encodeBody?.();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "Unencodable value";
      return err(
        makeCatalogApiError({
          code: "ENCODE_ERROR",
          message: `Could not encode ${params.method} ${path}: ${detail}`,
          source: CLIENT_SOURCE,
          requestId: correlationId,
        }),
      );
    }
    const headers: Record<string, string> = {
      Accept: PROTOBUF_MIME,
      "X-Correlation-Id": correlationId,
    };
    if (bodyBytes !== undefined) {
      headers["Content-Type"] = PROTOBUF_MIME;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    let response: Response;
    let rawBytes: Uint8Array;
    try {
      const init: RequestInit = {
        method: params.method,
        headers,
        signal: controller.signal,
        ...(bodyBytes !== undefined ? { body: bodyBytes.slice() } : {}),
      };
      response = await fetchImpl(url, init);
      const buffer = await response.arrayBuffer();
      rawBytes = new Uint8Array(buffer);
    } catch (cause) {
      const isAbort =
        timedOut ||
        controller.signal.aborted ||
        (cause instanceof Error && cause.name === "AbortError");
      if (isAbort) {
        return err(
          makeCatalogApiError({
            code: "TIMEOUT",
            message: `${params.method} ${path} timed out after ${timeoutMs}ms.`,
            source: CLIENT_SOURCE,
            requestId: correlationId,
          }),
        );
      }
      const detail = cause instanceof Error ? cause.message : "Network request failed";
      return err(
        makeCatalogApiError({
          code: "NETWORK_ERROR",
          message: `${params.method} ${path} failed: ${detail}`,
          source: CLIENT_SOURCE,
          requestId: correlationId,
        }),
      );
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }

    const responseRequestId = response.headers.get("X-Correlation-Id") ?? correlationId;
    const contentType = response.headers.get("Content-Type") ?? "";

    if (!response.ok) {
      return err(
        decodeErrorResponse(
          response.status,
          response.statusText,
          contentType,
          rawBytes,
          responseRequestId,
        ),
      );
    }

    try {
      return ok(fromBinary(params.responseSchema, rawBytes));
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "Malformed Protobuf payload";
      return err(
        makeCatalogApiError({
          code: "DECODE_ERROR",
          message: `Failed to decode ${params.method} ${path} response: ${detail}`,
          source: CLIENT_SOURCE,
          httpStatus: response.status,
          requestId: responseRequestId,
        }),
      );
    }
  }

  function missingFieldError(endpoint: string, fieldName: string): CatalogApiError {
    return makeCatalogApiError({
      code: "DECODE_ERROR",
      message: `${endpoint} response is missing required field "${fieldName}".`,
      source: CLIENT_SOURCE,
    });
  }

  return {
    async listMuscleGroups() {
      const res = await requestProto({
        method: "GET",
        path: "/v1/registry/muscle-groups",
        responseSchema: ListMuscleGroupsResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok(res.value.muscleGroups.map(fromProtoMuscleGroup));
    },

    async listExercises(params) {
      const query = new URLSearchParams();
      if (params?.muscleGroupId !== undefined && params.muscleGroupId.length > 0) {
        query.set("muscle_group_id", params.muscleGroupId);
      }
      if (params?.includeArchived !== undefined) {
        query.set("include_archived", params.includeArchived ? "true" : "false");
      }
      if (params?.searchQuery !== undefined && params.searchQuery.length > 0) {
        query.set("search_query", params.searchQuery);
      }
      const queryString = query.toString();
      const path =
        queryString.length > 0 ? `/v1/registry/exercises?${queryString}` : "/v1/registry/exercises";

      const res = await requestProto({
        method: "GET",
        path,
        responseSchema: ListExercisesResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok({
        masterExercises: res.value.masterExercises.map(fromProtoMasterExercise),
        overlays: res.value.overlays.map(fromProtoUserExerciseOverlay),
        equipmentProfiles: res.value.equipmentProfiles.map(fromProtoEquipmentProfile),
        pinnedNotes: res.value.pinnedNotes.map(fromProtoPinnedNote),
      });
    },

    async appendMasterExercise(exercise) {
      const res = await requestProto({
        method: "POST",
        path: "/v1/registry/exercises/master",
        encodeBody: () =>
          toBinary(
            AppendMasterExerciseRequestSchema,
            create(AppendMasterExerciseRequestSchema, {
              exercise: toProtoMasterExercise(exercise),
            }),
          ),
        responseSchema: AppendMasterExerciseResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.exercise === undefined) {
        return err(missingFieldError("POST /v1/registry/exercises/master", "exercise"));
      }
      return ok(fromProtoMasterExercise(res.value.exercise));
    },

    async upsertUserExerciseOverlay(overlay) {
      const res = await requestProto({
        method: "PUT",
        path: "/v1/registry/exercises/overlay",
        encodeBody: () =>
          toBinary(
            UpsertUserExerciseOverlayRequestSchema,
            create(UpsertUserExerciseOverlayRequestSchema, {
              overlay: toProtoUserExerciseOverlay(overlay),
            }),
          ),
        responseSchema: UpsertUserExerciseOverlayResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.overlay === undefined) {
        return err(missingFieldError("PUT /v1/registry/exercises/overlay", "overlay"));
      }
      return {
        ...ok(fromProtoUserExerciseOverlay(res.value.overlay)),
        keptNewer: res.value.keptNewer,
      };
    },

    async saveEquipmentSetupProfile(profile) {
      const res = await requestProto({
        method: "POST",
        path: "/v1/profiles/equipment",
        encodeBody: () =>
          toBinary(
            SaveEquipmentSetupProfileRequestSchema,
            create(SaveEquipmentSetupProfileRequestSchema, {
              profile: toProtoEquipmentProfile(profile),
            }),
          ),
        responseSchema: SaveEquipmentSetupProfileResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.profile === undefined) {
        return err(missingFieldError("POST /v1/profiles/equipment", "profile"));
      }
      return {
        ...ok(fromProtoEquipmentProfile(res.value.profile)),
        keptNewer: res.value.keptNewer,
      };
    },

    async upsertPinnedNote(note) {
      const res = await requestProto({
        method: "PUT",
        path: "/v1/notes/pinned",
        encodeBody: () =>
          toBinary(
            UpsertPinnedNoteRequestSchema,
            create(UpsertPinnedNoteRequestSchema, {
              note: toProtoPinnedNote(note),
            }),
          ),
        responseSchema: UpsertPinnedNoteResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.note === undefined) {
        return err(missingFieldError("PUT /v1/notes/pinned", "note"));
      }
      return { ...ok(fromProtoPinnedNote(res.value.note)), keptNewer: res.value.keptNewer };
    },

    async dismissPinnedNote(noteId) {
      const encodedId = encodeURIComponent(noteId);
      const res = await requestProto({
        method: "POST",
        path: `/v1/notes/pinned/${encodedId}/dismiss`,
        encodeBody: () =>
          toBinary(
            DismissPinnedNoteRequestSchema,
            create(DismissPinnedNoteRequestSchema, {
              userId: "",
              noteId,
            }),
          ),
        responseSchema: DismissPinnedNoteResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.note === undefined) {
        return err(missingFieldError(`POST /v1/notes/pinned/${encodedId}/dismiss`, "note"));
      }
      return ok(fromProtoPinnedNote(res.value.note));
    },

    async listPrograms(params) {
      const query = new URLSearchParams();
      if (params?.includeArchived !== undefined) {
        query.set("include_archived", params.includeArchived ? "true" : "false");
      }
      const queryString = query.toString();
      const path = queryString.length > 0 ? `/v1/programs?${queryString}` : "/v1/programs";

      const res = await requestProto({
        method: "GET",
        path,
        responseSchema: ListProgramsResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok(res.value.programs.map(fromProtoProgram));
    },

    async getProgram(programId) {
      const encodedId = encodeURIComponent(programId);
      const res = await requestProto({
        method: "GET",
        path: `/v1/programs/${encodedId}`,
        responseSchema: GetProgramResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.program === undefined) {
        return err(missingFieldError(`GET /v1/programs/${encodedId}`, "program"));
      }
      return ok({
        program: fromProtoProgram(res.value.program),
        plannedBalance: res.value.plannedBalance.map(fromProtoMuscleBalance),
        mesocycles: res.value.mesocycles.map(fromProtoMesocycle),
      });
    },

    async createOrUpdateProgram(program) {
      // Sending 0 for an unknown version would ask the server to create it.
      if (program.version === undefined) {
        return err(makeVersionUnknownError());
      }
      const res = await requestProto({
        method: "POST",
        path: "/v1/programs",
        encodeBody: () =>
          toBinary(
            CreateOrUpdateProgramRequestSchema,
            create(CreateOrUpdateProgramRequestSchema, {
              program: toProtoProgram(program),
            }),
          ),
        responseSchema: CreateOrUpdateProgramResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.program === undefined) {
        return err(missingFieldError("POST /v1/programs", "program"));
      }
      return ok({
        program: fromProtoProgram(res.value.program),
        plannedBalance: res.value.plannedBalance.map(fromProtoMuscleBalance),
        mesocycles: res.value.mesocycles.map(fromProtoMesocycle),
      });
    },

    async deleteProgram(programId, version) {
      const res = await requestProto({
        method: "POST",
        path: `/v1/programs/${encodeURIComponent(programId)}/delete`,
        encodeBody: () =>
          toBinary(
            DeleteProgramRequestSchema,
            create(DeleteProgramRequestSchema, {
              userId: "",
              programId,
              version: toBigInt(version),
            }),
          ),
        responseSchema: DeleteProgramResponseSchema,
      });
      return res.ok ? ok(programId) : res;
    },

    async advanceMesocyclePhase(programId, mesocycleId, nextPhase) {
      const encodedProgramId = encodeURIComponent(programId);
      const encodedMesoId = encodeURIComponent(mesocycleId);
      const path = `/v1/programs/${encodedProgramId}/mesocycles/${encodedMesoId}/advance`;
      const res = await requestProto({
        method: "POST",
        path,
        encodeBody: () =>
          toBinary(
            AdvanceMesocyclePhaseRequestSchema,
            create(AdvanceMesocyclePhaseRequestSchema, {
              userId: "",
              programId,
              mesocycleId,
              nextPhase: toProtoMesocyclePhase(nextPhase),
            }),
          ),
        responseSchema: AdvanceMesocyclePhaseResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      if (res.value.mesocycle === undefined) {
        return err(missingFieldError(`POST ${path}`, "mesocycle"));
      }
      return ok({
        mesocycle: fromProtoMesocycle(res.value.mesocycle),
        programVersion: fromProtoProgramVersion(res.value.programVersion),
      });
    },

    async previewProgramBalance(program) {
      const res = await requestProto({
        method: "POST",
        path: "/v1/programs/preview-balance",
        encodeBody: () =>
          toBinary(
            PreviewProgramBalanceRequestSchema,
            create(PreviewProgramBalanceRequestSchema, {
              program: toProtoProgram(program),
            }),
          ),
        responseSchema: PreviewProgramBalanceResponseSchema,
      });
      if (!res.ok) {
        return res;
      }
      return ok(res.value.plannedBalance.map(fromProtoMuscleBalance));
    },
  };
}
