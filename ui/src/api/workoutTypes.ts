import type {
  EquipmentSetupProfile,
  ExerciseStructuralType,
  MasterExercise,
  MesocyclePhase,
  MuscleGroup,
  MuscleGroupBalanceState,
  PinnedNote,
  Program,
  UserExerciseOverlay,
  WeightUnit,
  WorkoutSplitDay,
} from "@/api/types";

export type SetKind = "unspecified" | "warmup" | "working";

export type SetClusterType =
  | "unspecified"
  | "primary"
  | "dropset"
  | "myorep_mini"
  | "myorep_match_mini"
  | "long_length_partial";

export type SessionSyncStatus = "unspecified" | "local_draft" | "pending_sync" | "synced";

export type ReadinessTag = "unspecified" | "low" | "normal" | "high";

export type JointFlag = "unspecified" | "ok" | "tight" | "pain";

export type StimulusRating = "unspecified" | "low" | "med" | "high";

export type ScheduleAdjustmentKind = "unspecified" | "skipped_day" | "muscle_group_override";

export type ScheduleResolutionMode =
  | "unspecified"
  | "shift_schedule"
  | "skip_and_continue"
  | "redistribute_undertrained"
  | "replace_muscle_group";

export interface FollowupClusterTarget {
  readonly nextClusterType: SetClusterType;
  readonly targetWeightKg: number;
  readonly targetReps: number;
}

export interface SetClusterEntry {
  readonly clusterIndex: number;
  readonly clusterType: SetClusterType;
  readonly weightKg: number;
  readonly weightUnit: WeightUnit;
  /** 0 is a missed lift. The server refuses a set without it. */
  readonly repsCompleted?: number | undefined;
  readonly rir?: number | undefined;
  readonly failureRepMarker?: number | undefined;
  readonly predictedFailureRep?: number | undefined;
  readonly followupTarget?: FollowupClusterTarget | undefined;
  readonly intraClusterRestSec?: number | undefined;
}

export interface PrescribedSetTarget {
  readonly targetWeightKg: number;
  readonly targetReps: number;
  readonly targetRir?: number | undefined;
  readonly policyVersion: string;
}

export interface PerformedSet {
  readonly id: string;
  readonly performedExerciseId: string;
  readonly setIndex: number;
  readonly setKind: SetKind;
  readonly restBeforeSec?: number | undefined;
  readonly setDurationSec?: number | undefined;
  readonly avgRepTimeSec?: number | undefined;
  readonly prescribedTargetSnapshot?: PrescribedSetTarget | undefined;
  readonly clusters: readonly SetClusterEntry[];
}

export interface PerformedExercise {
  readonly id: string;
  readonly sessionId: string;
  readonly programSlotId?: string | undefined;
  readonly plannedExerciseRefId: string;
  readonly actualExerciseRefId: string;
  readonly swapReason?: string | undefined;
  readonly supersetGroupId?: string | undefined;
  readonly executionOrder: number;
  readonly structuralType: ExerciseStructuralType;
  readonly equipmentProfileSnapshot?: EquipmentSetupProfile | undefined;
  readonly repTargetEstablished?: number | undefined;
  readonly totalRepPoolTarget?: number | undefined;
  readonly timerEnabled: boolean;
  readonly jointFlag?: JointFlag | undefined;
  readonly stimulusRating?: StimulusRating | undefined;
  readonly sets: readonly PerformedSet[];
}

export interface SessionLogNote {
  readonly id: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly performedExerciseId?: string | undefined;
  readonly content: string;
  readonly createdAtEpochMs: number;
}

/** A finished workout, as the server stores it. */
export interface WorkoutSession {
  readonly id: string;
  readonly userId: string;
  readonly mesocycleId: string;
  readonly splitDayId: string;
  readonly phaseTag: MesocyclePhase;
  readonly startedAtEpochMs: number;
  readonly completedAtEpochMs?: number | undefined;
  readonly deviceId: string;
  readonly syncStatus: SessionSyncStatus;
  readonly readinessTag?: ReadinessTag | undefined;
  readonly contextTags: readonly string[];
  readonly exercises: readonly PerformedExercise[];
  readonly notes: readonly SessionLogNote[];
}

// A running workout has its own types. Its sets have no `clusters` and its
// clusters no `repsCompleted`, so none of it passes for a finished one.

export interface DraftCluster {
  readonly clusterIndex: number;
  readonly clusterType: SetClusterType;
  /** undefined: the field is empty. Never read that as 0. */
  readonly weightKg?: number | undefined;
  readonly weightUnit: WeightUnit;
  readonly reps?: number | undefined;
  readonly rir?: number | undefined;
  readonly failureRepMarker?: number | undefined;
  readonly predictedFailureRep?: number | undefined;
  readonly followupTarget?: FollowupClusterTarget | undefined;
  readonly intraClusterRestSec?: number | undefined;
}

export interface DraftSet extends Omit<PerformedSet, "clusters"> {
  readonly clusters?: never;
  readonly draftClusters: readonly DraftCluster[];
}

export interface DraftExercise extends Omit<PerformedExercise, "sets"> {
  readonly sets: readonly DraftSet[];
}

export interface WorkoutDraft {
  readonly id: string;
  readonly userId: string;
  readonly mesocycleId: string;
  readonly splitDayId: string;
  readonly phaseTag: MesocyclePhase;
  readonly startedAtEpochMs: number;
  readonly deviceId: string;
  readonly readinessTag?: ReadinessTag | undefined;
  readonly contextTags: readonly string[];
  readonly exercises: readonly DraftExercise[];
  readonly notes: readonly SessionLogNote[];
  /** Copy of the planned day, so that later program changes do not touch the workout. */
  readonly splitDay?: WorkoutSplitDay | undefined;
  /** Plain JSON, owned by the workout store. */
  readonly accordionState?: unknown;
  /** Plain JSON, owned by the workout store. */
  readonly timerState?: unknown;
}

export interface ScheduleAdjustment {
  readonly id: string;
  readonly userId: string;
  readonly mesocycleId: string;
  readonly plannedSplitDayId: string;
  /** Local date, YYYY-MM-DD. */
  readonly occurredDate: string;
  readonly kind: ScheduleAdjustmentKind;
  readonly resolutionMode: ScheduleResolutionMode;
  readonly replacedMuscleGroupId?: string | undefined;
  readonly substituteMuscleGroupId?: string | undefined;
  readonly reason?: string | undefined;
  readonly applyToFutureProposalFlag: boolean;
  readonly createdAtEpochMs: number;
}

export interface ActiveProgramSummary {
  readonly programId: string;
  readonly name: string;
}

export interface ExerciseHistoryEntry {
  readonly sessionId: string;
  readonly mesocycleId: string;
  readonly splitDayId: string;
  readonly phaseTag: MesocyclePhase;
  readonly startedAtEpochMs: number;
  readonly exercise: PerformedExercise;
  readonly notes: readonly SessionLogNote[];
}

export interface ExerciseHistory {
  readonly actualExerciseRefId: string;
  /** Newest first. */
  readonly entries: readonly ExerciseHistoryEntry[];
}

export interface RecentSession {
  readonly sessionId: string;
  readonly mesocycleId: string;
  readonly splitDayId: string;
  readonly splitDayName: string;
  readonly programName: string;
  readonly startedAtEpochMs: number;
  readonly completedAtEpochMs: number;
  readonly exerciseCount: number;
  readonly workingSetCount: number;
}

export interface MicroPolicyArtifact {
  readonly policyVersion: string;
  readonly compiledAtEpochMs: number;
  readonly payload: Uint8Array;
}

export interface HydrationBundle {
  readonly hydrationEpochMs: number;
  readonly activePrograms: readonly ActiveProgramSummary[];
  readonly program?: Program | undefined;
  readonly nextSplitDayId?: string | undefined;
  readonly masterExercises: readonly MasterExercise[];
  readonly overlays: readonly UserExerciseOverlay[];
  readonly equipmentProfiles: readonly EquipmentSetupProfile[];
  readonly pinnedNotes: readonly PinnedNote[];
  readonly muscleGroups: readonly MuscleGroup[];
  /** A missing exercise was not downloaded; one without entries has no history. */
  readonly exerciseHistory: readonly ExerciseHistory[];
  readonly historyTruncated: boolean;
  readonly muscleGroupBalance: readonly MuscleGroupBalanceState[];
  readonly microPolicy?: MicroPolicyArtifact | undefined;
  readonly recentSessions: readonly RecentSession[];
}
