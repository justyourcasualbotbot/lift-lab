import { create } from "@bufbuild/protobuf";
import type {
  EquipmentCategory,
  EquipmentSetupAttributes,
  EquipmentSetupProfile,
  ExerciseStructuralType,
  IntensifierType,
  MasterExercise,
  Mesocycle,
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
  SecondaryMuscleWeight,
  TargetRepSpec,
  UserExerciseOverlay,
  WeightUnit,
  WorkoutSplitDay,
} from "@/api/types";
import type {
  ActiveProgramSummary,
  ExerciseHistory,
  ExerciseHistoryEntry,
  FollowupClusterTarget,
  HydrationBundle,
  JointFlag,
  MicroPolicyArtifact,
  PerformedExercise,
  PerformedSet,
  PrescribedSetTarget,
  ReadinessTag,
  RecentSession,
  ScheduleAdjustment,
  ScheduleAdjustmentKind,
  ScheduleResolutionMode,
  SessionLogNote,
  SessionSyncStatus,
  SetClusterEntry,
  SetClusterType,
  SetKind,
  StimulusRating,
  WorkoutSession,
} from "@/api/workoutTypes";
import {
  type TimestampMs as PbTimestampMs,
  WeightUnit as PbWeightUnit,
  TimestampMsSchema,
} from "@/generated/proto/common_pb";
import {
  EquipmentSetupAttributesSchema,
  EquipmentSetupProfileSchema,
  FollowupClusterTargetSchema,
  MasterExerciseSchema,
  MesocycleSchema,
  MuscleGroupBalanceStateSchema,
  MuscleGroupSchema,
  EquipmentCategory as PbEquipmentCategory,
  type EquipmentSetupAttributes as PbEquipmentSetupAttributes,
  type EquipmentSetupProfile as PbEquipmentSetupProfile,
  ExerciseStructuralType as PbExerciseStructuralType,
  type FollowupClusterTarget as PbFollowupClusterTarget,
  IntensifierType as PbIntensifierType,
  JointFlag as PbJointFlag,
  type MasterExercise as PbMasterExercise,
  type Mesocycle as PbMesocycle,
  MesocyclePhase as PbMesocyclePhase,
  MovementPattern as PbMovementPattern,
  type MuscleGroup as PbMuscleGroup,
  type MuscleGroupBalanceState as PbMuscleGroupBalanceState,
  MuscleGuardrailStatus as PbMuscleGuardrailStatus,
  MuscleRegion as PbMuscleRegion,
  type PerformedExercise as PbPerformedExercise,
  type PerformedSet as PbPerformedSet,
  type PhaseWeekPlan as PbPhaseWeekPlan,
  type PinnedNote as PbPinnedNote,
  PinnedNoteStatus as PbPinnedNoteStatus,
  type PlannedWarmupSet as PbPlannedWarmupSet,
  type PrescribedSetTarget as PbPrescribedSetTarget,
  type Program as PbProgram,
  type ProgramExerciseSlot as PbProgramExerciseSlot,
  ProgramStatus as PbProgramStatus,
  ReadinessTag as PbReadinessTag,
  type ScheduleAdjustment as PbScheduleAdjustment,
  ScheduleAdjustmentKind as PbScheduleAdjustmentKind,
  ScheduleResolutionMode as PbScheduleResolutionMode,
  type SecondaryMuscleWeight as PbSecondaryMuscleWeight,
  type SessionLogNote as PbSessionLogNote,
  SessionSyncStatus as PbSessionSyncStatus,
  type SetClusterEntry as PbSetClusterEntry,
  SetClusterType as PbSetClusterType,
  SetKind as PbSetKind,
  StimulusRating as PbStimulusRating,
  type TargetRepSpec as PbTargetRepSpec,
  type UserExerciseOverlay as PbUserExerciseOverlay,
  type WorkoutSession as PbWorkoutSession,
  type WorkoutSplitDay as PbWorkoutSplitDay,
  PerformedExerciseSchema,
  PerformedSetSchema,
  PhaseWeekPlanSchema,
  PinnedNoteSchema,
  PlannedWarmupSetSchema,
  PrescribedSetTargetSchema,
  ProgramExerciseSlotSchema,
  ProgramSchema,
  RepRangeSchema,
  ScheduleAdjustmentSchema,
  SecondaryMuscleWeightSchema,
  SessionLogNoteSchema,
  SetClusterEntrySchema,
  TargetRepSpecSchema,
  UserExerciseOverlaySchema,
  WorkoutSessionSchema,
  WorkoutSplitDaySchema,
} from "@/generated/proto/domain_pb";
import {
  ActiveProgramSummarySchema,
  ExerciseHistoryEntrySchema,
  ExerciseHistorySchema,
  HydrationBundleSchema,
  MicroPolicyArtifactSchema,
  type ActiveProgramSummary as PbActiveProgramSummary,
  type ExerciseHistory as PbExerciseHistory,
  type ExerciseHistoryEntry as PbExerciseHistoryEntry,
  type HydrationBundle as PbHydrationBundle,
  type MicroPolicyArtifact as PbMicroPolicyArtifact,
  type RecentSession as PbRecentSession,
  RecentSessionSchema,
} from "@/generated/proto/sync_api_pb";

export function toBigInt(value: number): bigint {
  if (!Number.isFinite(value)) {
    return 0n;
  }
  return BigInt(Math.trunc(value));
}

/** Stored programs start at version 1; anything else means "unknown". */
export function fromProtoProgramVersion(value: bigint): number | undefined {
  return value > 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined;
}

export function fromTimestamp(ts?: PbTimestampMs): number {
  return ts !== undefined ? Number(ts.epochMs) : 0;
}

export function toTimestamp(epochMs: number): PbTimestampMs {
  return create(TimestampMsSchema, { epochMs: toBigInt(epochMs) });
}

// =============================================================================
// Enum Mappers (Protobuf <-> Clean Domain Union Literals)
// =============================================================================

export function fromProtoWeightUnit(val: PbWeightUnit): WeightUnit {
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

export function toProtoWeightUnit(val: WeightUnit): PbWeightUnit {
  switch (val) {
    case "lb":
      return PbWeightUnit.LB;
    case "kg":
      return PbWeightUnit.KG;
  }
}

export function fromProtoMuscleRegion(val: PbMuscleRegion): MuscleRegion {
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

export function fromProtoMovementPattern(val: PbMovementPattern): MovementPattern {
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

export function toProtoMovementPattern(val: MovementPattern): PbMovementPattern {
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

export function fromProtoEquipmentCategory(val: PbEquipmentCategory): EquipmentCategory {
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

export function toProtoEquipmentCategory(val: EquipmentCategory): PbEquipmentCategory {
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

export function fromProtoProgramStatus(val: PbProgramStatus): ProgramStatus {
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

export function toProtoProgramStatus(val: ProgramStatus): PbProgramStatus {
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

export function fromProtoMesocyclePhase(val: PbMesocyclePhase): MesocyclePhase {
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

export function toProtoMesocyclePhase(val: MesocyclePhase): PbMesocyclePhase {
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

export function fromProtoStructuralType(val: PbExerciseStructuralType): ExerciseStructuralType {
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

export function toProtoStructuralType(val: ExerciseStructuralType): PbExerciseStructuralType {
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

export function fromProtoIntensifierType(val: PbIntensifierType): IntensifierType {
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

export function toProtoIntensifierType(val: IntensifierType): PbIntensifierType {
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

export function fromProtoPinnedNoteStatus(val: PbPinnedNoteStatus): PinnedNoteStatus {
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

export function toProtoPinnedNoteStatus(val: PinnedNoteStatus): PbPinnedNoteStatus {
  switch (val) {
    case "active":
      return PbPinnedNoteStatus.ACTIVE;
    case "dismissed":
      return PbPinnedNoteStatus.DISMISSED;
    case "unspecified":
      return PbPinnedNoteStatus.UNSPECIFIED;
  }
}

export function fromProtoGuardrailStatus(val: PbMuscleGuardrailStatus): MuscleGuardrailStatus {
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

export function fromProtoMuscleGroup(src: PbMuscleGroup): MuscleGroup {
  return {
    id: src.id,
    name: src.name,
    region: fromProtoMuscleRegion(src.region),
    defaultRecoveryHours: src.defaultRecoveryHours,
    defaultMinFreqPerWeek: src.defaultMinFreqPerWeek,
    defaultMaxFreqPerWeek: src.defaultMaxFreqPerWeek,
  };
}

export function fromProtoSecondaryMuscle(src: PbSecondaryMuscleWeight): SecondaryMuscleWeight {
  return {
    muscleGroupId: src.muscleGroupId,
    volumeWeight: src.volumeWeight,
  };
}

export function toProtoSecondaryMuscle(src: SecondaryMuscleWeight): PbSecondaryMuscleWeight {
  return create(SecondaryMuscleWeightSchema, {
    muscleGroupId: src.muscleGroupId,
    volumeWeight: src.volumeWeight,
  });
}

export function fromProtoMasterExercise(src: PbMasterExercise): MasterExercise {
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

export function toProtoMasterExercise(src: MasterExercise): PbMasterExercise {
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

export function fromProtoUserExerciseOverlay(src: PbUserExerciseOverlay): UserExerciseOverlay {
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

export function toProtoUserExerciseOverlay(src: UserExerciseOverlay): PbUserExerciseOverlay {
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

export function fromProtoEquipmentAttributes(
  src?: PbEquipmentSetupAttributes,
): EquipmentSetupAttributes {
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

export function toProtoEquipmentAttributes(
  src: EquipmentSetupAttributes,
): PbEquipmentSetupAttributes {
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

export function fromProtoEquipmentProfile(src: PbEquipmentSetupProfile): EquipmentSetupProfile {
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

export function toProtoEquipmentProfile(src: EquipmentSetupProfile): PbEquipmentSetupProfile {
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

export function fromProtoPinnedNote(src: PbPinnedNote): PinnedNote {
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

export function toProtoPinnedNote(src: PinnedNote): PbPinnedNote {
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

export function fromProtoPhaseWeekPlan(src?: PbPhaseWeekPlan): PhaseWeekPlan {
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

export function toProtoPhaseWeekPlan(src: PhaseWeekPlan): PbPhaseWeekPlan {
  return create(PhaseWeekPlanSchema, {
    initialWeeks: src.initialWeeks,
    intenseWeeks: src.intenseWeeks,
    deloadWeeks: src.deloadWeeks,
    benchmarkWeeks: src.benchmarkWeeks,
  });
}

export function fromProtoWarmupSet(src: PbPlannedWarmupSet): PlannedWarmupSet {
  return {
    sets: src.sets,
    reps: src.reps,
    ...(src.weightKg !== undefined ? { weightKg: src.weightKg } : {}),
    weightUnit: fromProtoWeightUnit(src.weightUnit),
  };
}

export function toProtoWarmupSet(src: PlannedWarmupSet): PbPlannedWarmupSet {
  return create(PlannedWarmupSetSchema, {
    sets: src.sets,
    reps: src.reps,
    ...(src.weightKg !== undefined ? { weightKg: src.weightKg } : {}),
    weightUnit: toProtoWeightUnit(src.weightUnit),
  });
}

export function fromProtoTargetRepSpec(src?: PbTargetRepSpec): TargetRepSpec {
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

export function toProtoTargetRepSpec(src: TargetRepSpec): PbTargetRepSpec {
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

export function fromProtoProgramSlot(src: PbProgramExerciseSlot): ProgramExerciseSlot {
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

export function toProtoProgramSlot(src: ProgramExerciseSlot): PbProgramExerciseSlot {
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

export function fromProtoSplitDay(src: PbWorkoutSplitDay): WorkoutSplitDay {
  return {
    id: src.id,
    programId: src.programId,
    dayIndex: src.dayIndex,
    name: src.name,
    targetMuscleGroupIds: [...src.targetMuscleGroupIds],
    slots: src.slots.map(fromProtoProgramSlot),
  };
}

export function toProtoSplitDay(src: WorkoutSplitDay): PbWorkoutSplitDay {
  return create(WorkoutSplitDaySchema, {
    id: src.id,
    programId: src.programId,
    dayIndex: src.dayIndex,
    name: src.name,
    targetMuscleGroupIds: [...src.targetMuscleGroupIds],
    slots: src.slots.map(toProtoProgramSlot),
  });
}

export function fromProtoMesocycle(src: PbMesocycle): Mesocycle {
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

export function toProtoMesocycle(src: Mesocycle): PbMesocycle {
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

export function fromProtoProgram(src: PbProgram): Program {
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

export function toProtoProgram(src: Program): PbProgram {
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

export function fromProtoMuscleBalance(src: PbMuscleGroupBalanceState): MuscleGroupBalanceState {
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
// Workout Ledger & Hydration Bundle
// =============================================================================

export function fromProtoSetKind(val: PbSetKind): SetKind {
  switch (val) {
    case PbSetKind.WARMUP:
      return "warmup";
    case PbSetKind.WORKING:
      return "working";
    case PbSetKind.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoSetKind(val: SetKind): PbSetKind {
  switch (val) {
    case "warmup":
      return PbSetKind.WARMUP;
    case "working":
      return PbSetKind.WORKING;
    case "unspecified":
      return PbSetKind.UNSPECIFIED;
  }
}

export function fromProtoSetClusterType(val: PbSetClusterType): SetClusterType {
  switch (val) {
    case PbSetClusterType.PRIMARY:
      return "primary";
    case PbSetClusterType.DROPSET:
      return "dropset";
    case PbSetClusterType.MYOREP_MINI:
      return "myorep_mini";
    case PbSetClusterType.MYOREP_MATCH_MINI:
      return "myorep_match_mini";
    case PbSetClusterType.LONG_LENGTH_PARTIAL:
      return "long_length_partial";
    case PbSetClusterType.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoSetClusterType(val: SetClusterType): PbSetClusterType {
  switch (val) {
    case "primary":
      return PbSetClusterType.PRIMARY;
    case "dropset":
      return PbSetClusterType.DROPSET;
    case "myorep_mini":
      return PbSetClusterType.MYOREP_MINI;
    case "myorep_match_mini":
      return PbSetClusterType.MYOREP_MATCH_MINI;
    case "long_length_partial":
      return PbSetClusterType.LONG_LENGTH_PARTIAL;
    case "unspecified":
      return PbSetClusterType.UNSPECIFIED;
  }
}

export function fromProtoSessionSyncStatus(val: PbSessionSyncStatus): SessionSyncStatus {
  switch (val) {
    case PbSessionSyncStatus.LOCAL_DRAFT:
      return "local_draft";
    case PbSessionSyncStatus.PENDING_SYNC:
      return "pending_sync";
    case PbSessionSyncStatus.SYNCED:
      return "synced";
    case PbSessionSyncStatus.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoSessionSyncStatus(val: SessionSyncStatus): PbSessionSyncStatus {
  switch (val) {
    case "local_draft":
      return PbSessionSyncStatus.LOCAL_DRAFT;
    case "pending_sync":
      return PbSessionSyncStatus.PENDING_SYNC;
    case "synced":
      return PbSessionSyncStatus.SYNCED;
    case "unspecified":
      return PbSessionSyncStatus.UNSPECIFIED;
  }
}

export function fromProtoReadinessTag(val: PbReadinessTag): ReadinessTag {
  switch (val) {
    case PbReadinessTag.LOW:
      return "low";
    case PbReadinessTag.NORMAL:
      return "normal";
    case PbReadinessTag.HIGH:
      return "high";
    case PbReadinessTag.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoReadinessTag(val: ReadinessTag): PbReadinessTag {
  switch (val) {
    case "low":
      return PbReadinessTag.LOW;
    case "normal":
      return PbReadinessTag.NORMAL;
    case "high":
      return PbReadinessTag.HIGH;
    case "unspecified":
      return PbReadinessTag.UNSPECIFIED;
  }
}

export function fromProtoJointFlag(val: PbJointFlag): JointFlag {
  switch (val) {
    case PbJointFlag.OK:
      return "ok";
    case PbJointFlag.TIGHT:
      return "tight";
    case PbJointFlag.PAIN:
      return "pain";
    case PbJointFlag.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoJointFlag(val: JointFlag): PbJointFlag {
  switch (val) {
    case "ok":
      return PbJointFlag.OK;
    case "tight":
      return PbJointFlag.TIGHT;
    case "pain":
      return PbJointFlag.PAIN;
    case "unspecified":
      return PbJointFlag.UNSPECIFIED;
  }
}

export function fromProtoStimulusRating(val: PbStimulusRating): StimulusRating {
  switch (val) {
    case PbStimulusRating.LOW:
      return "low";
    case PbStimulusRating.MED:
      return "med";
    case PbStimulusRating.HIGH:
      return "high";
    case PbStimulusRating.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoStimulusRating(val: StimulusRating): PbStimulusRating {
  switch (val) {
    case "low":
      return PbStimulusRating.LOW;
    case "med":
      return PbStimulusRating.MED;
    case "high":
      return PbStimulusRating.HIGH;
    case "unspecified":
      return PbStimulusRating.UNSPECIFIED;
  }
}

export function fromProtoScheduleAdjustmentKind(
  val: PbScheduleAdjustmentKind,
): ScheduleAdjustmentKind {
  switch (val) {
    case PbScheduleAdjustmentKind.SKIPPED_DAY:
      return "skipped_day";
    case PbScheduleAdjustmentKind.MUSCLE_GROUP_OVERRIDE:
      return "muscle_group_override";
    case PbScheduleAdjustmentKind.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoScheduleAdjustmentKind(
  val: ScheduleAdjustmentKind,
): PbScheduleAdjustmentKind {
  switch (val) {
    case "skipped_day":
      return PbScheduleAdjustmentKind.SKIPPED_DAY;
    case "muscle_group_override":
      return PbScheduleAdjustmentKind.MUSCLE_GROUP_OVERRIDE;
    case "unspecified":
      return PbScheduleAdjustmentKind.UNSPECIFIED;
  }
}

export function fromProtoScheduleResolutionMode(
  val: PbScheduleResolutionMode,
): ScheduleResolutionMode {
  switch (val) {
    case PbScheduleResolutionMode.SHIFT_SCHEDULE:
      return "shift_schedule";
    case PbScheduleResolutionMode.SKIP_AND_CONTINUE:
      return "skip_and_continue";
    case PbScheduleResolutionMode.REDISTRIBUTE_UNDERTRAINED:
      return "redistribute_undertrained";
    case PbScheduleResolutionMode.REPLACE_MUSCLE_GROUP:
      return "replace_muscle_group";
    case PbScheduleResolutionMode.UNSPECIFIED:
      return "unspecified";
    default:
      return "unspecified";
  }
}

export function toProtoScheduleResolutionMode(
  val: ScheduleResolutionMode,
): PbScheduleResolutionMode {
  switch (val) {
    case "shift_schedule":
      return PbScheduleResolutionMode.SHIFT_SCHEDULE;
    case "skip_and_continue":
      return PbScheduleResolutionMode.SKIP_AND_CONTINUE;
    case "redistribute_undertrained":
      return PbScheduleResolutionMode.REDISTRIBUTE_UNDERTRAINED;
    case "replace_muscle_group":
      return PbScheduleResolutionMode.REPLACE_MUSCLE_GROUP;
    case "unspecified":
      return PbScheduleResolutionMode.UNSPECIFIED;
  }
}

export function fromProtoFollowupClusterTarget(
  src: PbFollowupClusterTarget,
): FollowupClusterTarget {
  return {
    nextClusterType: fromProtoSetClusterType(src.nextClusterType),
    targetWeightKg: src.targetWeightKg,
    targetReps: src.targetReps,
  };
}

export function toProtoFollowupClusterTarget(src: FollowupClusterTarget): PbFollowupClusterTarget {
  return create(FollowupClusterTargetSchema, {
    nextClusterType: toProtoSetClusterType(src.nextClusterType),
    targetWeightKg: src.targetWeightKg,
    targetReps: src.targetReps,
  });
}

export function fromProtoSetClusterEntry(src: PbSetClusterEntry): SetClusterEntry {
  return {
    clusterIndex: src.clusterIndex,
    clusterType: fromProtoSetClusterType(src.clusterType),
    weightKg: src.weightKg,
    weightUnit: fromProtoWeightUnit(src.weightUnit),
    ...(src.repsCompleted !== undefined ? { repsCompleted: src.repsCompleted } : {}),
    ...(src.rir !== undefined ? { rir: src.rir } : {}),
    ...(src.failureRepMarker !== undefined ? { failureRepMarker: src.failureRepMarker } : {}),
    ...(src.predictedFailureRep !== undefined
      ? { predictedFailureRep: src.predictedFailureRep }
      : {}),
    ...(src.followupTarget !== undefined
      ? { followupTarget: fromProtoFollowupClusterTarget(src.followupTarget) }
      : {}),
    ...(src.intraClusterRestSec !== undefined
      ? { intraClusterRestSec: src.intraClusterRestSec }
      : {}),
  };
}

export function toProtoSetClusterEntry(src: SetClusterEntry): PbSetClusterEntry {
  return create(SetClusterEntrySchema, {
    clusterIndex: src.clusterIndex,
    clusterType: toProtoSetClusterType(src.clusterType),
    weightKg: src.weightKg,
    weightUnit: toProtoWeightUnit(src.weightUnit),
    ...(src.repsCompleted !== undefined ? { repsCompleted: src.repsCompleted } : {}),
    ...(src.rir !== undefined ? { rir: src.rir } : {}),
    ...(src.failureRepMarker !== undefined ? { failureRepMarker: src.failureRepMarker } : {}),
    ...(src.predictedFailureRep !== undefined
      ? { predictedFailureRep: src.predictedFailureRep }
      : {}),
    ...(src.followupTarget !== undefined
      ? { followupTarget: toProtoFollowupClusterTarget(src.followupTarget) }
      : {}),
    ...(src.intraClusterRestSec !== undefined
      ? { intraClusterRestSec: src.intraClusterRestSec }
      : {}),
  });
}

export function fromProtoPrescribedSetTarget(src: PbPrescribedSetTarget): PrescribedSetTarget {
  return {
    targetWeightKg: src.targetWeightKg,
    targetReps: src.targetReps,
    ...(src.targetRir !== undefined ? { targetRir: src.targetRir } : {}),
    policyVersion: src.policyVersion,
  };
}

export function toProtoPrescribedSetTarget(src: PrescribedSetTarget): PbPrescribedSetTarget {
  return create(PrescribedSetTargetSchema, {
    targetWeightKg: src.targetWeightKg,
    targetReps: src.targetReps,
    ...(src.targetRir !== undefined ? { targetRir: src.targetRir } : {}),
    policyVersion: src.policyVersion,
  });
}

export function fromProtoPerformedSet(src: PbPerformedSet): PerformedSet {
  return {
    id: src.id,
    performedExerciseId: src.performedExerciseId,
    setIndex: src.setIndex,
    setKind: fromProtoSetKind(src.setKind),
    ...(src.restBeforeSec !== undefined ? { restBeforeSec: src.restBeforeSec } : {}),
    ...(src.setDurationSec !== undefined ? { setDurationSec: src.setDurationSec } : {}),
    ...(src.avgRepTimeSec !== undefined ? { avgRepTimeSec: src.avgRepTimeSec } : {}),
    ...(src.prescribedTargetSnapshot !== undefined
      ? { prescribedTargetSnapshot: fromProtoPrescribedSetTarget(src.prescribedTargetSnapshot) }
      : {}),
    clusters: src.clusters.map(fromProtoSetClusterEntry),
  };
}

export function toProtoPerformedSet(src: PerformedSet): PbPerformedSet {
  return create(PerformedSetSchema, {
    id: src.id,
    performedExerciseId: src.performedExerciseId,
    setIndex: src.setIndex,
    setKind: toProtoSetKind(src.setKind),
    ...(src.restBeforeSec !== undefined ? { restBeforeSec: src.restBeforeSec } : {}),
    ...(src.setDurationSec !== undefined ? { setDurationSec: src.setDurationSec } : {}),
    ...(src.avgRepTimeSec !== undefined ? { avgRepTimeSec: src.avgRepTimeSec } : {}),
    ...(src.prescribedTargetSnapshot !== undefined
      ? { prescribedTargetSnapshot: toProtoPrescribedSetTarget(src.prescribedTargetSnapshot) }
      : {}),
    clusters: src.clusters.map(toProtoSetClusterEntry),
  });
}

export function fromProtoPerformedExercise(src: PbPerformedExercise): PerformedExercise {
  return {
    id: src.id,
    sessionId: src.sessionId,
    ...(src.programSlotId !== undefined ? { programSlotId: src.programSlotId } : {}),
    plannedExerciseRefId: src.plannedExerciseRefId,
    actualExerciseRefId: src.actualExerciseRefId,
    ...(src.swapReason !== undefined ? { swapReason: src.swapReason } : {}),
    ...(src.supersetGroupId !== undefined ? { supersetGroupId: src.supersetGroupId } : {}),
    executionOrder: src.executionOrder,
    structuralType: fromProtoStructuralType(src.structuralType),
    ...(src.equipmentProfileSnapshot !== undefined
      ? { equipmentProfileSnapshot: fromProtoEquipmentProfile(src.equipmentProfileSnapshot) }
      : {}),
    ...(src.repTargetEstablished !== undefined
      ? { repTargetEstablished: src.repTargetEstablished }
      : {}),
    ...(src.totalRepPoolTarget !== undefined ? { totalRepPoolTarget: src.totalRepPoolTarget } : {}),
    timerEnabled: src.timerEnabled,
    ...(src.jointFlag !== undefined ? { jointFlag: fromProtoJointFlag(src.jointFlag) } : {}),
    ...(src.stimulusRating !== undefined
      ? { stimulusRating: fromProtoStimulusRating(src.stimulusRating) }
      : {}),
    sets: src.sets.map(fromProtoPerformedSet),
  };
}

export function toProtoPerformedExercise(src: PerformedExercise): PbPerformedExercise {
  return create(PerformedExerciseSchema, {
    id: src.id,
    sessionId: src.sessionId,
    ...(src.programSlotId !== undefined ? { programSlotId: src.programSlotId } : {}),
    plannedExerciseRefId: src.plannedExerciseRefId,
    actualExerciseRefId: src.actualExerciseRefId,
    ...(src.swapReason !== undefined ? { swapReason: src.swapReason } : {}),
    ...(src.supersetGroupId !== undefined ? { supersetGroupId: src.supersetGroupId } : {}),
    executionOrder: src.executionOrder,
    structuralType: toProtoStructuralType(src.structuralType),
    ...(src.equipmentProfileSnapshot !== undefined
      ? { equipmentProfileSnapshot: toProtoEquipmentProfile(src.equipmentProfileSnapshot) }
      : {}),
    ...(src.repTargetEstablished !== undefined
      ? { repTargetEstablished: src.repTargetEstablished }
      : {}),
    ...(src.totalRepPoolTarget !== undefined ? { totalRepPoolTarget: src.totalRepPoolTarget } : {}),
    timerEnabled: src.timerEnabled,
    ...(src.jointFlag !== undefined ? { jointFlag: toProtoJointFlag(src.jointFlag) } : {}),
    ...(src.stimulusRating !== undefined
      ? { stimulusRating: toProtoStimulusRating(src.stimulusRating) }
      : {}),
    sets: src.sets.map(toProtoPerformedSet),
  });
}

export function fromProtoSessionLogNote(src: PbSessionLogNote): SessionLogNote {
  return {
    id: src.id,
    userId: src.userId,
    sessionId: src.sessionId,
    ...(src.performedExerciseId !== undefined
      ? { performedExerciseId: src.performedExerciseId }
      : {}),
    content: src.content,
    createdAtEpochMs: fromTimestamp(src.createdAt),
  };
}

export function toProtoSessionLogNote(src: SessionLogNote): PbSessionLogNote {
  return create(SessionLogNoteSchema, {
    id: src.id,
    userId: src.userId,
    sessionId: src.sessionId,
    ...(src.performedExerciseId !== undefined
      ? { performedExerciseId: src.performedExerciseId }
      : {}),
    content: src.content,
    createdAt: toTimestamp(src.createdAtEpochMs),
  });
}

export function fromProtoWorkoutSession(src: PbWorkoutSession): WorkoutSession {
  return {
    id: src.id,
    userId: src.userId,
    mesocycleId: src.mesocycleId,
    splitDayId: src.splitDayId,
    phaseTag: fromProtoMesocyclePhase(src.phaseTag),
    startedAtEpochMs: fromTimestamp(src.startedAt),
    ...(src.completedAtEpochMs !== undefined
      ? { completedAtEpochMs: Number(src.completedAtEpochMs) }
      : {}),
    deviceId: src.deviceId,
    syncStatus: fromProtoSessionSyncStatus(src.syncStatus),
    ...(src.readinessTag !== undefined
      ? { readinessTag: fromProtoReadinessTag(src.readinessTag) }
      : {}),
    contextTags: [...src.contextTags],
    exercises: src.exercises.map(fromProtoPerformedExercise),
    notes: src.notes.map(fromProtoSessionLogNote),
  };
}

export function toProtoWorkoutSession(src: WorkoutSession): PbWorkoutSession {
  return create(WorkoutSessionSchema, {
    id: src.id,
    userId: src.userId,
    mesocycleId: src.mesocycleId,
    splitDayId: src.splitDayId,
    phaseTag: toProtoMesocyclePhase(src.phaseTag),
    startedAt: toTimestamp(src.startedAtEpochMs),
    ...(src.completedAtEpochMs !== undefined
      ? { completedAtEpochMs: toBigInt(src.completedAtEpochMs) }
      : {}),
    deviceId: src.deviceId,
    syncStatus: toProtoSessionSyncStatus(src.syncStatus),
    ...(src.readinessTag !== undefined
      ? { readinessTag: toProtoReadinessTag(src.readinessTag) }
      : {}),
    contextTags: [...src.contextTags],
    exercises: src.exercises.map(toProtoPerformedExercise),
    notes: src.notes.map(toProtoSessionLogNote),
  });
}

export function fromProtoScheduleAdjustment(src: PbScheduleAdjustment): ScheduleAdjustment {
  return {
    id: src.id,
    userId: src.userId,
    mesocycleId: src.mesocycleId,
    plannedSplitDayId: src.plannedSplitDayId,
    occurredDate: src.occurredDate,
    kind: fromProtoScheduleAdjustmentKind(src.kind),
    resolutionMode: fromProtoScheduleResolutionMode(src.resolutionMode),
    ...(src.replacedMuscleGroupId !== undefined
      ? { replacedMuscleGroupId: src.replacedMuscleGroupId }
      : {}),
    ...(src.substituteMuscleGroupId !== undefined
      ? { substituteMuscleGroupId: src.substituteMuscleGroupId }
      : {}),
    ...(src.reason !== undefined ? { reason: src.reason } : {}),
    applyToFutureProposalFlag: src.applyToFutureProposalFlag,
    createdAtEpochMs: fromTimestamp(src.createdAt),
  };
}

export function toProtoScheduleAdjustment(src: ScheduleAdjustment): PbScheduleAdjustment {
  return create(ScheduleAdjustmentSchema, {
    id: src.id,
    userId: src.userId,
    mesocycleId: src.mesocycleId,
    plannedSplitDayId: src.plannedSplitDayId,
    occurredDate: src.occurredDate,
    kind: toProtoScheduleAdjustmentKind(src.kind),
    resolutionMode: toProtoScheduleResolutionMode(src.resolutionMode),
    ...(src.replacedMuscleGroupId !== undefined
      ? { replacedMuscleGroupId: src.replacedMuscleGroupId }
      : {}),
    ...(src.substituteMuscleGroupId !== undefined
      ? { substituteMuscleGroupId: src.substituteMuscleGroupId }
      : {}),
    ...(src.reason !== undefined ? { reason: src.reason } : {}),
    applyToFutureProposalFlag: src.applyToFutureProposalFlag,
    createdAt: toTimestamp(src.createdAtEpochMs),
  });
}

export function fromProtoActiveProgramSummary(src: PbActiveProgramSummary): ActiveProgramSummary {
  return {
    programId: src.programId,
    name: src.name,
  };
}

export function toProtoActiveProgramSummary(src: ActiveProgramSummary): PbActiveProgramSummary {
  return create(ActiveProgramSummarySchema, {
    programId: src.programId,
    name: src.name,
  });
}

export function fromProtoExerciseHistoryEntry(src: PbExerciseHistoryEntry): ExerciseHistoryEntry {
  return {
    sessionId: src.sessionId,
    mesocycleId: src.mesocycleId,
    splitDayId: src.splitDayId,
    phaseTag: fromProtoMesocyclePhase(src.phaseTag),
    startedAtEpochMs: fromTimestamp(src.startedAt),
    exercise: fromProtoPerformedExercise(src.exercise ?? create(PerformedExerciseSchema)),
    notes: src.notes.map(fromProtoSessionLogNote),
  };
}

export function toProtoExerciseHistoryEntry(src: ExerciseHistoryEntry): PbExerciseHistoryEntry {
  return create(ExerciseHistoryEntrySchema, {
    sessionId: src.sessionId,
    mesocycleId: src.mesocycleId,
    splitDayId: src.splitDayId,
    phaseTag: toProtoMesocyclePhase(src.phaseTag),
    startedAt: toTimestamp(src.startedAtEpochMs),
    exercise: toProtoPerformedExercise(src.exercise),
    notes: src.notes.map(toProtoSessionLogNote),
  });
}

export function fromProtoExerciseHistory(src: PbExerciseHistory): ExerciseHistory {
  return {
    actualExerciseRefId: src.actualExerciseRefId,
    entries: src.entries.map(fromProtoExerciseHistoryEntry),
  };
}

export function toProtoExerciseHistory(src: ExerciseHistory): PbExerciseHistory {
  return create(ExerciseHistorySchema, {
    actualExerciseRefId: src.actualExerciseRefId,
    entries: src.entries.map(toProtoExerciseHistoryEntry),
  });
}

export function fromProtoRecentSession(src: PbRecentSession): RecentSession {
  return {
    sessionId: src.sessionId,
    mesocycleId: src.mesocycleId,
    splitDayId: src.splitDayId,
    splitDayName: src.splitDayName,
    programName: src.programName,
    startedAtEpochMs: fromTimestamp(src.startedAt),
    completedAtEpochMs: fromTimestamp(src.completedAt),
    exerciseCount: src.exerciseCount,
    workingSetCount: src.workingSetCount,
  };
}

export function toProtoRecentSession(src: RecentSession): PbRecentSession {
  return create(RecentSessionSchema, {
    sessionId: src.sessionId,
    mesocycleId: src.mesocycleId,
    splitDayId: src.splitDayId,
    splitDayName: src.splitDayName,
    programName: src.programName,
    startedAt: toTimestamp(src.startedAtEpochMs),
    completedAt: toTimestamp(src.completedAtEpochMs),
    exerciseCount: src.exerciseCount,
    workingSetCount: src.workingSetCount,
  });
}

export function fromProtoMicroPolicyArtifact(src: PbMicroPolicyArtifact): MicroPolicyArtifact {
  return {
    policyVersion: src.policyVersion,
    compiledAtEpochMs: fromTimestamp(src.compiledAt),
    payload: src.payload,
  };
}

export function toProtoMicroPolicyArtifact(src: MicroPolicyArtifact): PbMicroPolicyArtifact {
  return create(MicroPolicyArtifactSchema, {
    policyVersion: src.policyVersion,
    compiledAt: toTimestamp(src.compiledAtEpochMs),
    payload: src.payload,
  });
}

export function fromProtoHydrationBundle(src: PbHydrationBundle): HydrationBundle {
  return {
    hydrationEpochMs: fromTimestamp(src.hydrationEpoch),
    activePrograms: src.activePrograms.map(fromProtoActiveProgramSummary),
    ...(src.program !== undefined ? { program: fromProtoProgram(src.program) } : {}),
    ...(src.nextSplitDayId !== undefined ? { nextSplitDayId: src.nextSplitDayId } : {}),
    masterExercises: src.masterExercises.map(fromProtoMasterExercise),
    overlays: src.overlays.map(fromProtoUserExerciseOverlay),
    equipmentProfiles: src.equipmentProfiles.map(fromProtoEquipmentProfile),
    pinnedNotes: src.pinnedNotes.map(fromProtoPinnedNote),
    muscleGroups: src.muscleGroups.map(fromProtoMuscleGroup),
    exerciseHistory: src.exerciseHistory.map(fromProtoExerciseHistory),
    historyTruncated: src.historyTruncated,
    muscleGroupBalance: src.muscleGroupBalance.map(fromProtoMuscleBalance),
    ...(src.microPolicy !== undefined
      ? { microPolicy: fromProtoMicroPolicyArtifact(src.microPolicy) }
      : {}),
    recentSessions: src.recentSessions.map(fromProtoRecentSession),
  };
}

export function toProtoHydrationBundle(src: HydrationBundle): PbHydrationBundle {
  return create(HydrationBundleSchema, {
    hydrationEpoch: toTimestamp(src.hydrationEpochMs),
    activePrograms: src.activePrograms.map(toProtoActiveProgramSummary),
    ...(src.program !== undefined ? { program: toProtoProgram(src.program) } : {}),
    ...(src.nextSplitDayId !== undefined ? { nextSplitDayId: src.nextSplitDayId } : {}),
    masterExercises: src.masterExercises.map(toProtoMasterExercise),
    overlays: src.overlays.map(toProtoUserExerciseOverlay),
    equipmentProfiles: src.equipmentProfiles.map(toProtoEquipmentProfile),
    pinnedNotes: src.pinnedNotes.map(toProtoPinnedNote),
    muscleGroups: src.muscleGroups.map(toProtoMuscleGroup),
    exerciseHistory: src.exerciseHistory.map(toProtoExerciseHistory),
    historyTruncated: src.historyTruncated,
    muscleGroupBalance: src.muscleGroupBalance.map(toProtoMuscleBalance),
    ...(src.microPolicy !== undefined
      ? { microPolicy: toProtoMicroPolicyArtifact(src.microPolicy) }
      : {}),
    recentSessions: src.recentSessions.map(toProtoRecentSession),
  });
}

export function toProtoMuscleGroup(src: MuscleGroup): PbMuscleGroup {
  return create(MuscleGroupSchema, {
    id: src.id,
    name: src.name,
    region: toProtoMuscleRegion(src.region),
    defaultRecoveryHours: src.defaultRecoveryHours,
    defaultMinFreqPerWeek: src.defaultMinFreqPerWeek,
    defaultMaxFreqPerWeek: src.defaultMaxFreqPerWeek,
  });
}

export function toProtoMuscleBalance(src: MuscleGroupBalanceState): PbMuscleGroupBalanceState {
  return create(MuscleGroupBalanceStateSchema, {
    userId: src.userId,
    muscleGroupId: src.muscleGroupId,
    rolling7dSessions: src.rolling7dSessions,
    daysSinceLastHit: src.daysSinceLastHit,
    rolling7dEffectiveSets: src.rolling7dEffectiveSets,
    ...(src.rolling7dEffectiveLoad !== undefined
      ? { rolling7dEffectiveLoad: src.rolling7dEffectiveLoad }
      : {}),
    guardrailStatus: toProtoGuardrailStatus(src.guardrailStatus),
    guardrailReason: src.guardrailReason,
  });
}

export function toProtoMuscleRegion(val: MuscleRegion): PbMuscleRegion {
  switch (val) {
    case "upper_push":
      return PbMuscleRegion.UPPER_PUSH;
    case "upper_pull":
      return PbMuscleRegion.UPPER_PULL;
    case "lower_quad":
      return PbMuscleRegion.LOWER_QUAD;
    case "lower_hinge":
      return PbMuscleRegion.LOWER_HINGE;
    case "core":
      return PbMuscleRegion.CORE;
    case "arms":
      return PbMuscleRegion.ARMS;
    case "calves_forearms":
      return PbMuscleRegion.CALVES_FOREARMS;
    case "full_body":
      return PbMuscleRegion.FULL_BODY;
    case "unspecified":
      return PbMuscleRegion.UNSPECIFIED;
  }
}

export function toProtoGuardrailStatus(val: MuscleGuardrailStatus): PbMuscleGuardrailStatus {
  switch (val) {
    case "under_trained":
      return PbMuscleGuardrailStatus.UNDER_TRAINED;
    case "optimal":
      return PbMuscleGuardrailStatus.OPTIMAL;
    case "approaching_limit":
      return PbMuscleGuardrailStatus.APPROACHING_LIMIT;
    case "over_trained":
      return PbMuscleGuardrailStatus.OVER_TRAINED;
    case "unspecified":
      return PbMuscleGuardrailStatus.UNSPECIFIED;
  }
}
