// Turns the running workout into the one the server stores.
import type {
  DraftCluster,
  DraftExercise,
  DraftSet,
  PerformedExercise,
  PerformedSet,
  WorkoutSession,
} from "@/api/workoutTypes";
import { avgRepTimeSec, readTimer, type TimedSet } from "@/fsm/timerFsm";
import { hasMarks, hasReps, type RunningWorkout } from "@/workout/runningWorkout";
import { validateWorkout, type WorkoutProblem } from "@/workout/validateWorkout";

/** A set, or a follow-up at its end, without reps. The finished workout will not have it. */
export interface DroppedEntry {
  readonly exerciseId: string;
  readonly setId: string;
  /** Left out when the whole set is dropped. */
  readonly clusterIndex?: number;
  /** The lifter timed it or entered something, so the missing reps may be an oversight. */
  readonly touched: boolean;
}

export interface FinishPlan {
  /** Only to be stored when `problems` is empty. */
  readonly session: WorkoutSession;
  readonly dropped: readonly DroppedEntry[];
  readonly problems: readonly WorkoutProblem[];
}

const hasEntry = (cluster: DraftCluster): boolean =>
  [
    cluster.weightKg,
    cluster.rir,
    cluster.failureRepMarker,
    cluster.predictedFailureRep,
    cluster.followupTarget,
    cluster.intraClusterRestSec,
  ].some((value) => value !== undefined);

/** Follow-ups at the end without reps were not done. One in between is a gap to be filled. */
const countDoneClusters = (set: DraftSet): number =>
  set.draftClusters.findLastIndex((cluster) => cluster.reps !== undefined) + 1;

function listDropped(
  exercise: DraftExercise,
  timed: Readonly<Record<string, TimedSet>>,
): readonly DroppedEntry[] {
  return exercise.sets.flatMap((set): readonly DroppedEntry[] => {
    const place = { exerciseId: exercise.id, setId: set.id };
    if (!hasReps(set)) {
      const touched =
        timed[set.id] !== undefined ||
        set.draftClusters.length > 1 ||
        set.draftClusters.some(hasEntry);
      return [{ ...place, touched }];
    }
    const done = countDoneClusters(set);
    return set.draftClusters
      .slice(done)
      .map((cluster, i) => ({ ...place, clusterIndex: done + i, touched: hasEntry(cluster) }));
  });
}

function toPerformedSet(
  set: DraftSet,
  setIndex: number,
  timed: TimedSet | undefined,
): PerformedSet {
  const clusters = set.draftClusters
    .slice(0, countDoneClusters(set))
    .map(({ weightKg, reps, ...cluster }, clusterIndex) => ({
      ...cluster,
      clusterIndex,
      // Not a number, so that an empty weight is refused and never becomes 0.
      weightKg: weightKg ?? Number.NaN,
      repsCompleted: reps,
    }));
  const reps = clusters.reduce((sum, cluster) => sum + (cluster.repsCompleted ?? 0), 0);
  return {
    id: set.id,
    performedExerciseId: set.performedExerciseId,
    setIndex,
    setKind: set.setKind,
    restBeforeSec: timed?.restBeforeSec,
    setDurationSec: timed?.setDurationSec,
    avgRepTimeSec:
      set.setKind === "working" ? avgRepTimeSec(timed?.setDurationSec, reps) : undefined,
    prescribedTargetSnapshot: set.prescribedTargetSnapshot,
    clusters,
  };
}

const repsOf = (set: PerformedSet | undefined): number =>
  (set?.clusters ?? []).reduce((sum, cluster) => sum + (cluster.repsCompleted ?? 0), 0);

export function planFinish(
  { draft, timer }: RunningWorkout,
  nowEpochMs: number,
  knownExerciseIds?: ReadonlySet<string>,
): FinishPlan {
  const view = readTimer(timer);
  const timerIsOn = view.phase.mode !== "off";
  const dropped = draft.exercises.flatMap((exercise) => listDropped(exercise, view.sets));
  // One without sets is only kept for what the lifter said about it, such as a pain.
  const kept = draft.exercises.filter(
    (exercise) => exercise.sets.some(hasReps) || hasMarks(draft, exercise),
  );

  const exercises = kept.map((exercise, executionOrder): PerformedExercise => {
    const sets = exercise.sets
      .filter(hasReps)
      .map((set, setIndex) => toPerformedSet(set, setIndex, view.sets[set.id]));
    // The first working set of a myorep match sets the reps that the others must match.
    const matched = repsOf(sets.find((set) => set.setKind === "working"));
    return {
      ...exercise,
      executionOrder,
      repTargetEstablished:
        exercise.structuralType === "myorep_match" && matched > 0
          ? matched
          : exercise.repTargetEstablished,
      timerEnabled: timerIsOn || sets.some((set) => set.setDurationSec !== undefined),
      sets,
    };
  });

  const { splitDay: _plan, accordionState: _accordion, timerState: _timer, ...header } = draft;
  const session: WorkoutSession = {
    ...header,
    // A clock that was set back must not keep the lifter from finishing.
    completedAtEpochMs: Math.max(nowEpochMs, draft.startedAtEpochMs),
    syncStatus: "pending_sync",
    exercises,
  };
  return { session, dropped, problems: validateWorkout(session, knownExerciseIds) };
}
