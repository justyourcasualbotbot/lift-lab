export type WeightUnit = "kg" | "lb";

export type MuscleRegion =
  | "unspecified"
  | "upper_push"
  | "upper_pull"
  | "lower_quad"
  | "lower_hinge"
  | "core"
  | "arms"
  | "calves_forearms"
  | "full_body";

export type MovementPattern =
  | "unspecified"
  | "horizontal_push"
  | "vertical_push"
  | "horizontal_pull"
  | "vertical_pull"
  | "squat"
  | "hinge"
  | "lunge"
  | "isolation"
  | "carry"
  | "core";

export type EquipmentCategory =
  | "unspecified"
  | "barbell"
  | "dumbbell"
  | "cable"
  | "machine"
  | "bodyweight"
  | "smith_machine"
  | "kettlebell"
  | "band"
  | "specialty";

export type ProgramStatus = "unspecified" | "draft" | "active" | "completed" | "archived";

export type MesocyclePhase = "unspecified" | "initial" | "intense" | "deload" | "benchmark";

export type ExerciseStructuralType =
  | "unspecified"
  | "standard"
  | "giant_set"
  | "myorep_match"
  | "superset";

export type IntensifierType =
  | "unspecified"
  | "none"
  | "dropset"
  | "myorep"
  | "long_length_partials";

export type PinnedNoteStatus = "unspecified" | "active" | "dismissed";

export type MuscleGuardrailStatus =
  | "unspecified"
  | "under_trained"
  | "optimal"
  | "approaching_limit"
  | "over_trained";

export interface MuscleGroup {
  readonly id: string;
  readonly name: string;
  readonly region: MuscleRegion;
  readonly defaultRecoveryHours: number;
  readonly defaultMinFreqPerWeek: number;
  readonly defaultMaxFreqPerWeek: number;
}

export interface SecondaryMuscleWeight {
  readonly muscleGroupId: string;
  readonly volumeWeight: number;
}

export interface MasterExercise {
  readonly id: string;
  readonly canonicalName: string;
  readonly movementPattern: MovementPattern;
  readonly equipmentCategory: EquipmentCategory;
  readonly primaryMuscleGroupId: string;
  readonly secondaryMuscles: readonly SecondaryMuscleWeight[];
  readonly isBenchmarkEligible: boolean;
  readonly biomechanicalProfile: string;
  readonly createdAtEpochMs: number;
}

export interface UserExerciseOverlay {
  readonly exerciseRefId: string;
  readonly userId: string;
  readonly masterExerciseId?: string | undefined;
  readonly isCustom: boolean;
  readonly customName?: string | undefined;
  readonly customPrimaryMuscleId?: string | undefined;
  readonly customSecondaryMuscles: readonly SecondaryMuscleWeight[];
  readonly isBenchmarkEligibleOverride?: boolean | undefined;
  readonly isArchived: boolean;
  readonly updatedAtEpochMs: number;
  readonly version: number;
}

export interface EquipmentSetupAttributes {
  readonly benchAngleDeg?: number | undefined;
  readonly jHookHeight?: string | undefined;
  readonly safetyPinSlot?: string | undefined;
  readonly cablePulleyHeight?: string | undefined;
  readonly seatSlot?: string | undefined;
  readonly attachment?: string | undefined;
  readonly gripWidth?: string | undefined;
  readonly customKv: Readonly<Record<string, string>>;
}

export interface EquipmentSetupProfile {
  readonly id: string;
  readonly userId: string;
  readonly exerciseRefId: string;
  readonly profileName: string;
  readonly isDefault: boolean;
  readonly attributes: EquipmentSetupAttributes;
  readonly loadIncrementKg: number;
  readonly updatedAtEpochMs: number;
  readonly version: number;
}

export interface PinnedNote {
  readonly id: string;
  readonly userId: string;
  readonly exerciseRefId: string;
  readonly programId?: string | undefined;
  readonly content: string;
  readonly status: PinnedNoteStatus;
  readonly updatedAtEpochMs: number;
  readonly version: number;
}

export interface PhaseWeekPlan {
  readonly initialWeeks: number;
  readonly intenseWeeks: number;
  readonly deloadWeeks: number;
  readonly benchmarkWeeks: number;
}

export interface PlannedWarmupSet {
  readonly sets: number;
  readonly reps: number;
  readonly weightKg?: number | undefined;
  readonly weightUnit: WeightUnit;
}

export type TargetRepSpec =
  | {
      readonly kind: "rep_range";
      readonly minReps: number;
      readonly maxReps: number;
    }
  | {
      readonly kind: "total_rep_pool";
      readonly totalRepPool: number;
    };

export interface ProgramExerciseSlot {
  readonly id: string;
  readonly splitDayId: string;
  readonly orderIndex: number;
  readonly exerciseRefId: string;
  readonly equipmentProfileId?: string | undefined;
  readonly structuralType: ExerciseStructuralType;
  readonly supersetGroupId?: string | undefined;
  readonly isBenchmark: boolean;
  readonly plannedWarmups: readonly PlannedWarmupSet[];
  readonly targetSets: number;
  readonly targetRepSpec: TargetRepSpec;
  readonly startingWeightKg?: number | undefined;
  readonly weightUnit: WeightUnit;
  readonly defaultIntensifier: IntensifierType;
  readonly programComments: string;
}

export interface WorkoutSplitDay {
  readonly id: string;
  readonly programId: string;
  readonly dayIndex: number;
  readonly name: string;
  readonly targetMuscleGroupIds: readonly string[];
  readonly slots: readonly ProgramExerciseSlot[];
}

export interface Mesocycle {
  readonly id: string;
  readonly programId: string;
  readonly userId: string;
  readonly cycleNumber: number;
  readonly currentPhase: MesocyclePhase;
  readonly phaseWeekPlan: PhaseWeekPlan;
  readonly startDateEpochMs: number;
  readonly endDateEpochMs?: number | undefined;
  readonly benchmarkDiscontinuous: boolean;
}

export interface Program {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly goal: string;
  readonly status: ProgramStatus;
  readonly historyWindowX: number;
  readonly createdAtEpochMs: number;
  readonly updatedAtEpochMs: number;
  readonly splitDays: readonly WorkoutSplitDay[];
  readonly activeMesocycle?: Mesocycle | undefined;
  /**
   * Optimistic-locking version. 0 = not saved yet (create). undefined = unknown
   * (old cached copy, or missed changes): view-only until loaded from the server.
   */
  readonly version: number | undefined;
}

export interface MuscleGroupBalanceState {
  readonly userId: string;
  readonly muscleGroupId: string;
  readonly rolling7dSessions: number;
  readonly daysSinceLastHit: number;
  readonly rolling7dEffectiveSets: number;
  readonly rolling7dEffectiveLoad?: number | undefined;
  readonly guardrailStatus: MuscleGuardrailStatus;
  readonly guardrailReason: string;
}

export interface ResolvedExercise {
  readonly exerciseRefId: string;
  readonly displayName: string;
  readonly isCustom: boolean;
  readonly isArchived: boolean;
  readonly masterExercise?: MasterExercise | undefined;
  readonly overlay?: UserExerciseOverlay | undefined;
  readonly primaryMuscleGroupId: string;
  readonly secondaryMuscles: readonly SecondaryMuscleWeight[];
  readonly isBenchmarkEligible: boolean;
  readonly equipmentCategory: EquipmentCategory;
  readonly movementPattern: MovementPattern;
  readonly biomechanicalProfile: string;
  readonly equipmentProfiles: readonly EquipmentSetupProfile[];
  readonly defaultEquipmentProfile?: EquipmentSetupProfile | undefined;
  readonly activePinnedNotes: readonly PinnedNote[];
}

export interface ListExercisesParams {
  readonly muscleGroupId?: string | undefined;
  readonly includeArchived?: boolean | undefined;
  readonly searchQuery?: string | undefined;
}

export interface ListProgramsParams {
  readonly includeArchived?: boolean | undefined;
}

export interface ExerciseCatalogPayload {
  readonly masterExercises: readonly MasterExercise[];
  readonly overlays: readonly UserExerciseOverlay[];
  readonly equipmentProfiles: readonly EquipmentSetupProfile[];
  readonly pinnedNotes: readonly PinnedNote[];
}

export interface CatalogSnapshot extends ExerciseCatalogPayload {
  readonly muscleGroups: readonly MuscleGroup[];
  readonly cachedAtEpochMs: number;
}

export interface ProgramWithBalance {
  readonly program: Program;
  readonly plannedBalance: readonly MuscleGroupBalanceState[];
  /** All cycles of the program, ascending cycleNumber. */
  readonly mesocycles: readonly Mesocycle[];
}

export interface CachedProgramDetail {
  readonly program: Program;
  readonly mesocycles: readonly Mesocycle[];
}

export interface MesocycleAdvance {
  readonly mesocycle: Mesocycle;
  /** undefined: the local copy missed other changes and must be reloaded before saving. */
  readonly programVersion: number | undefined;
}

export interface FieldValidationIssue {
  readonly fieldPath: string;
  readonly code: string;
  readonly message: string;
}
