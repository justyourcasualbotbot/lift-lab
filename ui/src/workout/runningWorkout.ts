// A running workout and every change of it, as pure functions. The draft holds what the lifter
// entered, the timer knows which sets are done, and the accordion follows both.
import { err, makeError, ok, type Result, type WsError } from "ws-error-typescript";
import type { EquipmentSetupProfile, Program, WorkoutSplitDay } from "@/api/types";
import type {
  DraftCluster,
  DraftExercise,
  DraftSet,
  JointFlag,
  SetClusterType,
  SetKind,
  StimulusRating,
  WorkoutDraft,
} from "@/api/workoutTypes";
import {
  type AccordionState,
  createAccordion,
  type NewCard,
  reduceAccordion,
  type SlotState,
} from "@/fsm/accordionFsm";
import {
  createTimer,
  readTimer,
  reduceTimer,
  selectNextSetId,
  type TimerEvent,
  type TimerState,
} from "@/fsm/timerFsm";
import { newUuidV7 } from "@/storage/ids";

export interface RunningWorkout {
  /** Without the two states below; `toDraft` puts them in for saving. */
  readonly draft: WorkoutDraft;
  /** A slot has the id of its exercise. */
  readonly accordion: AccordionState;
  readonly timer: TimerState;
}

export type EditErrorCode =
  /** The exercise, set, or part is not in the workout (any more). */
  | "NOT_IN_WORKOUT"
  | "INVALID_VALUE"
  /** The timer has no set to start: open a card, or add a set. */
  | "NO_NEXT_SET";

export type Edit = Result<RunningWorkout, WsError<EditErrorCode>>;

const EDIT_SOURCE = "workout.running";

const refuse = (code: EditErrorCode, message: string): Edit =>
  err(makeError(code, message, EDIT_SOURCE));

const missing = (): Edit => refuse("NOT_IN_WORKOUT", "This is not part of the workout any more.");

export const hasReps = (set: DraftSet): boolean =>
  set.draftClusters.some((cluster) => cluster.reps !== undefined);

/** The lifter said something about the exercise itself, apart from its sets. */
export const hasMarks = (draft: WorkoutDraft, exercise: DraftExercise): boolean =>
  exercise.jointFlag !== undefined ||
  exercise.stimulusRating !== undefined ||
  draft.notes.some((note) => note.performedExerciseId === exercise.id);

// ---------------------------------------------------------------------------
// Start and restore
// ---------------------------------------------------------------------------

function newSet(exerciseId: string, setKind: SetKind, cluster: Partial<DraftCluster>): DraftSet {
  return {
    id: newUuidV7(),
    performedExerciseId: exerciseId,
    setIndex: 0,
    setKind,
    draftClusters: [{ clusterIndex: 0, clusterType: "primary", weightUnit: "kg", ...cluster }],
  };
}

const numberSets = (sets: readonly DraftSet[]): readonly DraftSet[] =>
  sets.map((set, setIndex) => (set.setIndex === setIndex ? set : { ...set, setIndex }));

/** Exercises of a superset share a card, and so does an exercise with the one it replaced. */
function toCards(exercises: readonly DraftExercise[], timer: TimerState): readonly NewCard[] {
  const { sets } = readTimer(timer);
  const cards = new Map<string, { cardId: string; slots: SlotState[] }>();
  for (const exercise of exercises) {
    const key = exercise.supersetGroupId ?? exercise.programSlotId ?? exercise.id;
    const card = cards.get(key) ?? { cardId: exercise.id, slots: [] };
    card.slots.push({
      slotId: exercise.id,
      plannedSets: exercise.sets.length,
      doneSets: exercise.sets.filter((set) => sets[set.id]?.done === true).length,
    });
    cards.set(key, card);
  }
  return [...cards.values()];
}

/** The profile of the slot, else the default one of the exercise. */
function pickProfile(
  profiles: readonly EquipmentSetupProfile[],
  exerciseRefId: string,
  profileId?: string,
): EquipmentSetupProfile | undefined {
  return (
    profiles.find((profile) => profile.id === profileId) ??
    profiles.find((profile) => profile.exerciseRefId === exerciseRefId && profile.isDefault)
  );
}

export interface StartInput {
  readonly program: Program;
  readonly mesocycle: NonNullable<Program["activeMesocycle"]>;
  readonly day: WorkoutSplitDay;
  readonly profiles: readonly EquipmentSetupProfile[];
  readonly deviceId: string;
  readonly nowEpochMs: number;
  readonly timerOn: boolean;
}

/** Weights and reps start empty; the plan is in `draft.splitDay`. */
export function startRunning(input: StartInput): RunningWorkout {
  const { program, mesocycle, day, nowEpochMs } = input;
  const sessionId = newUuidV7(nowEpochMs);
  const slots = [...day.slots].sort((a, b) => a.orderIndex - b.orderIndex);
  const exercises = slots.map((slot, executionOrder): DraftExercise => {
    const id = newUuidV7(nowEpochMs);
    const warmups = slot.plannedWarmups.flatMap((planned) =>
      Array.from({ length: planned.sets }, () =>
        newSet(id, "warmup", { weightUnit: planned.weightUnit }),
      ),
    );
    const working = Array.from({ length: slot.targetSets }, () =>
      newSet(id, "working", { weightUnit: slot.weightUnit }),
    );
    const { targetRepSpec } = slot;
    return {
      id,
      sessionId,
      programSlotId: slot.id,
      plannedExerciseRefId: slot.exerciseRefId,
      actualExerciseRefId: slot.exerciseRefId,
      supersetGroupId: slot.supersetGroupId,
      executionOrder,
      structuralType: slot.structuralType,
      equipmentProfileSnapshot: pickProfile(
        input.profiles,
        slot.exerciseRefId,
        slot.equipmentProfileId,
      ),
      totalRepPoolTarget:
        targetRepSpec.kind === "total_rep_pool" ? targetRepSpec.totalRepPool : undefined,
      timerEnabled: input.timerOn,
      sets: numberSets([...warmups, ...working]),
    };
  });
  const timer = createTimer(input.timerOn);
  return {
    draft: {
      id: sessionId,
      userId: program.userId,
      mesocycleId: mesocycle.id,
      splitDayId: day.id,
      phaseTag: mesocycle.currentPhase,
      startedAtEpochMs: nowEpochMs,
      deviceId: input.deviceId,
      contextTags: [],
      exercises,
      notes: [],
      splitDay: day,
    },
    accordion: createAccordion(toCards(exercises, timer)),
    timer,
  };
}

export const toDraft = ({ draft, accordion, timer }: RunningWorkout): WorkoutDraft => ({
  ...draft,
  accordionState: accordion,
  timerState: timer,
});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isTimerState(value: unknown): value is TimerState {
  return (
    isRecord(value) &&
    Array.isArray(value["marks"]) &&
    value["marks"].every((mark: unknown) => {
      if (!isRecord(mark)) {
        return false;
      }
      const timed = Number.isFinite(mark["atEpochMs"]);
      switch (mark["type"]) {
        case "start":
        case "log":
          return timed && typeof mark["setId"] === "string";
        case "end":
        case "pause":
        case "resume":
          return timed;
        case "off":
        case "on":
          return true;
        default:
          return false;
      }
    })
  );
}

/** Also checks that the slots are the exercises of the workout. */
function isAccordionOf(
  value: unknown,
  exercises: readonly DraftExercise[],
): value is AccordionState {
  if (!isRecord(value) || !Array.isArray(value["cards"])) {
    return false;
  }
  const slotIds: unknown[] = [];
  const cardsAreValid = value["cards"].every((card: unknown) => {
    if (!isRecord(card) || !Array.isArray(card["slots"])) {
      return false;
    }
    const ids = card["slots"].map((slot: unknown) =>
      isRecord(slot) &&
      Number.isInteger(slot["plannedSets"]) &&
      Number.isInteger(slot["doneSets"]) &&
      typeof slot["slotId"] === "string"
        ? slot["slotId"]
        : undefined,
    );
    slotIds.push(...ids);
    return (
      typeof card["cardId"] === "string" &&
      typeof card["completedBefore"] === "boolean" &&
      ["pending", "active", "completed"].some((status) => status === card["status"]) &&
      ids.some((id) => id !== undefined && id === card["activeSlotId"])
    );
  });
  return (
    cardsAreValid &&
    slotIds.length === exercises.length &&
    exercises.every((exercise) => slotIds.includes(exercise.id))
  );
}

/** An unreadable timer or accordion is made new; what the lifter entered is never touched. */
export function restoreRunning(stored: WorkoutDraft): RunningWorkout {
  const { accordionState, timerState, ...draft } = stored;
  const timer = isTimerState(timerState)
    ? timerState
    : draft.exercises
        .flatMap((exercise) => exercise.sets)
        .filter(hasReps)
        .reduce(
          (state, set) =>
            reduceTimer(state, {
              type: "set_logged",
              setId: set.id,
              atEpochMs: draft.startedAtEpochMs,
            }),
          createTimer(false),
        );
  const accordion = isAccordionOf(accordionState, draft.exercises)
    ? accordionState
    : createAccordion(toCards(draft.exercises, timer));
  return withCounts({ draft, accordion, timer });
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

/** Tells the accordion how many sets there are and how many of them the timer knows as done. */
function withCounts(workout: RunningWorkout): RunningWorkout {
  const { sets } = readTimer(workout.timer);
  let { accordion } = workout;
  for (const exercise of workout.draft.exercises) {
    const card = cardOf(accordion, exercise.id);
    if (card !== undefined) {
      accordion = reduceAccordion(accordion, {
        type: "set_counts",
        cardId: card.cardId,
        slotId: exercise.id,
        plannedSets: exercise.sets.length,
        doneSets: exercise.sets.filter((set) => sets[set.id]?.done === true).length,
      });
    }
  }
  return accordion === workout.accordion ? workout : { ...workout, accordion };
}

const cardOf = (accordion: AccordionState, exerciseId: string) =>
  accordion.cards.find((card) => card.slots.some((slot) => slot.slotId === exerciseId));

const findExercise = (workout: RunningWorkout, id: string): DraftExercise | undefined =>
  workout.draft.exercises.find((exercise) => exercise.id === id);

const exerciseOfSet = (workout: RunningWorkout, setId: string): DraftExercise | undefined =>
  workout.draft.exercises.find((exercise) => exercise.sets.some((set) => set.id === setId));

function withExercises(
  workout: RunningWorkout,
  exercises: readonly DraftExercise[],
): RunningWorkout {
  return { ...workout, draft: { ...workout.draft, exercises } };
}

function putExercise(workout: RunningWorkout, next: DraftExercise): RunningWorkout {
  return withExercises(
    workout,
    workout.draft.exercises.map((exercise) => (exercise.id === next.id ? next : exercise)),
  );
}

function editSet(
  workout: RunningWorkout,
  setId: string,
  edit: (set: DraftSet) => DraftSet,
): RunningWorkout | undefined {
  const exercise = exerciseOfSet(workout, setId);
  return exercise === undefined
    ? undefined
    : putExercise(workout, {
        ...exercise,
        sets: exercise.sets.map((set) => (set.id === setId ? edit(set) : set)),
      });
}

/** A field that is present but `undefined` is cleared; one that is absent stays as it is. */
export type ClusterPatch = Partial<Omit<DraftCluster, "clusterIndex" | "clusterType">>;

const isFinitePatch = (patch: object): boolean =>
  Object.values(patch).every((value: unknown) =>
    typeof value === "number"
      ? Number.isFinite(value)
      : typeof value !== "object" || value === null || isFinitePatch(value),
  );

/** Finite numbers are kept even if they are out of range: the finish names them. */
export function changeCluster(
  workout: RunningWorkout,
  setId: string,
  clusterIndex: number,
  patch: ClusterPatch,
  atEpochMs: number,
): Edit {
  if (!isFinitePatch(patch)) {
    return refuse("INVALID_VALUE", "Enter a number, or leave the field empty.");
  }
  const set = exerciseOfSet(workout, setId)?.sets.find(({ id }) => id === setId);
  if (set?.draftClusters[clusterIndex] === undefined) {
    return missing();
  }
  const edited = editSet(workout, setId, (current) => ({
    ...current,
    draftClusters: current.draftClusters.map((cluster, i) =>
      i === clusterIndex ? { ...cluster, ...patch } : cluster,
    ),
  }));
  if (edited === undefined) {
    return missing();
  }
  if (patch.reps === undefined) {
    return ok(edited);
  }
  const timer = reduceTimer(edited.timer, { type: "set_logged", setId, atEpochMs });
  return ok(withCounts({ ...edited, timer }));
}

/** Takes back that the set was done: clears its reps. A set that was timed stays done. */
export function unlogSet(workout: RunningWorkout, setId: string): Edit {
  const edited = editSet(workout, setId, (set) => ({
    ...set,
    draftClusters: set.draftClusters.map((cluster) => ({ ...cluster, reps: undefined })),
  }));
  return edited === undefined
    ? missing()
    : ok(
        withCounts({
          ...edited,
          timer: reduceTimer(edited.timer, { type: "set_unlogged", setId }),
        }),
      );
}

export function addCluster(
  workout: RunningWorkout,
  setId: string,
  clusterType: Exclude<SetClusterType, "unspecified" | "primary">,
): Edit {
  const edited = editSet(workout, setId, (set) => ({
    ...set,
    draftClusters: [
      ...set.draftClusters,
      {
        clusterIndex: set.draftClusters.length,
        clusterType,
        weightUnit: set.draftClusters.at(-1)?.weightUnit ?? "kg",
      },
    ],
  }));
  return edited === undefined ? missing() : ok(edited);
}

/** The first part is the set itself: remove the set instead. */
export function removeCluster(workout: RunningWorkout, setId: string, clusterIndex: number): Edit {
  const set = exerciseOfSet(workout, setId)?.sets.find(({ id }) => id === setId);
  if (clusterIndex < 1 || set?.draftClusters[clusterIndex] === undefined) {
    return missing();
  }
  const edited = editSet(workout, setId, (current) => ({
    ...current,
    draftClusters: current.draftClusters
      .filter((_, i) => i !== clusterIndex)
      .map((cluster, i) => ({ ...cluster, clusterIndex: i })),
  }));
  return edited === undefined ? missing() : ok(edited);
}

/** A warm-up goes after the other warm-ups, a working set to the end. */
export function addSet(
  workout: RunningWorkout,
  exerciseId: string,
  setKind: Exclude<SetKind, "unspecified">,
): Edit {
  const exercise = findExercise(workout, exerciseId);
  if (exercise === undefined) {
    return missing();
  }
  const weightUnit = exercise.sets.at(-1)?.draftClusters[0]?.weightUnit ?? "kg";
  const set = newSet(exerciseId, setKind, { weightUnit });
  const index =
    setKind === "warmup"
      ? exercise.sets.findLastIndex((other) => other.setKind === "warmup") + 1
      : exercise.sets.length;
  const sets = numberSets(exercise.sets.toSpliced(index, 0, set));
  return ok(withCounts(putExercise(workout, { ...exercise, sets })));
}

export function removeSet(workout: RunningWorkout, setId: string): Edit {
  const exercise = exerciseOfSet(workout, setId);
  if (exercise === undefined) {
    return missing();
  }
  const sets = numberSets(exercise.sets.filter((set) => set.id !== setId));
  const timer = reduceTimer(workout.timer, { type: "set_removed", setId });
  return ok(withCounts({ ...putExercise(workout, { ...exercise, sets }), timer }));
}

export interface SwapInput {
  readonly exerciseId: string;
  readonly newExerciseRefId: string;
  readonly reason?: string | undefined;
  readonly profiles: readonly EquipmentSetupProfile[];
}

/**
 * Sets that are done stay with the old exercise; the open ones go to the new one, which gets a
 * slot in the same card. The old one also stays, without sets, if it has a flag or a note: pain is
 * the reason for many swaps. Otherwise it is just replaced before its first done set.
 */
export function swapExercise(workout: RunningWorkout, input: SwapInput): Edit {
  const old = findExercise(workout, input.exerciseId);
  const card = cardOf(workout.accordion, input.exerciseId);
  if (old === undefined || card === undefined) {
    return missing();
  }
  if (old.actualExerciseRefId === input.newExerciseRefId) {
    return refuse("INVALID_VALUE", "This is the same exercise.");
  }
  const view = readTimer(workout.timer);
  const isDone = (set: DraftSet): boolean => view.sets[set.id]?.done === true || hasReps(set);
  const done = old.sets.filter(isDone);
  const open = old.sets.filter((set) => !isDone(set));
  const replaced = done.length === 0 && !hasMarks(workout.draft, old);
  const id = replaced ? old.id : newUuidV7();
  // New ids: what was entered or timed for the open sets belongs to the old exercise.
  const openSets = open.map((set) =>
    newSet(id, set.setKind, { weightUnit: set.draftClusters[0]?.weightUnit ?? "kg" }),
  );
  const weightUnit = old.sets.at(-1)?.draftClusters[0]?.weightUnit ?? "kg";
  const sets = openSets.length > 0 ? openSets : [newSet(id, "working", { weightUnit })];
  const next: DraftExercise = {
    id,
    sessionId: old.sessionId,
    programSlotId: old.programSlotId,
    plannedExerciseRefId: old.plannedExerciseRefId,
    actualExerciseRefId: input.newExerciseRefId,
    swapReason: input.newExerciseRefId === old.plannedExerciseRefId ? undefined : input.reason,
    supersetGroupId: old.supersetGroupId,
    executionOrder: old.executionOrder,
    structuralType: old.structuralType,
    equipmentProfileSnapshot: pickProfile(input.profiles, input.newExerciseRefId),
    totalRepPoolTarget: old.totalRepPoolTarget,
    timerEnabled: old.timerEnabled,
    sets: numberSets(sets),
  };
  const timer = open.reduce(
    (state, set) => reduceTimer(state, { type: "set_removed", setId: set.id }),
    workout.timer,
  );
  if (replaced) {
    return ok(withCounts({ ...putExercise(workout, next), timer }));
  }
  const exercises = workout.draft.exercises
    .flatMap((exercise) =>
      exercise.id === old.id ? [{ ...old, sets: numberSets(done) }, next] : [exercise],
    )
    .map((exercise, executionOrder) => ({ ...exercise, executionOrder }));
  // The new one takes the place and the turn of the old one, so that a superset goes on in order.
  const swapped = reduceAccordion(workout.accordion, {
    type: "swap_slot",
    cardId: card.cardId,
    slotId: old.id,
    slot: { slotId: id, plannedSets: next.sets.length, doneSets: 0 },
  });
  const accordion = reduceAccordion(swapped, {
    type: "add_slot",
    cardId: card.cardId,
    slot: { slotId: old.id, plannedSets: done.length, doneSets: done.length },
  });
  return ok(withCounts({ ...withExercises(workout, exercises), accordion, timer }));
}

export interface ExerciseFlags {
  readonly jointFlag?: JointFlag | undefined;
  readonly stimulusRating?: StimulusRating | undefined;
  readonly equipmentProfileSnapshot?: EquipmentSetupProfile | undefined;
}

/** As in `ClusterPatch`, `undefined` clears a field. */
export function changeExercise(
  workout: RunningWorkout,
  exerciseId: string,
  flags: ExerciseFlags,
): Edit {
  const exercise = findExercise(workout, exerciseId);
  return exercise === undefined ? missing() : ok(putExercise(workout, { ...exercise, ...flags }));
}

/** One note per exercise, and one for the whole workout. Blank text removes it. */
export function changeSessionNote(
  workout: RunningWorkout,
  content: string,
  exerciseId: string | undefined,
  nowEpochMs: number,
): Edit {
  const { draft } = workout;
  if (exerciseId !== undefined && findExercise(workout, exerciseId) === undefined) {
    return missing();
  }
  const current = draft.notes.find((note) => note.performedExerciseId === exerciseId);
  const others = draft.notes.filter((note) => note !== current);
  if (content.trim() === "") {
    return ok({ ...workout, draft: { ...draft, notes: others } });
  }
  const note = {
    id: current?.id ?? newUuidV7(nowEpochMs),
    userId: draft.userId,
    sessionId: draft.id,
    performedExerciseId: exerciseId,
    content,
    createdAtEpochMs: current?.createdAtEpochMs ?? nowEpochMs,
  };
  return ok({ ...workout, draft: { ...draft, notes: [...others, note] } });
}

/** Any timer event. The accordion follows, because the timer may have finished a set. */
export function applyTimer(workout: RunningWorkout, event: TimerEvent): RunningWorkout {
  const timer = reduceTimer(workout.timer, event);
  return timer === workout.timer ? workout : withCounts({ ...workout, timer });
}

/** The one button: ends the running set, or starts the next one of the open card. */
export function tapTimer(workout: RunningWorkout, atEpochMs: number): Edit {
  const view = readTimer(workout.timer);
  const card = workout.accordion.cards.find(({ status }) => status === "active");
  const exercise = findExercise(workout, card?.activeSlotId ?? "");
  const setId = selectNextSetId(view, exercise?.sets.map((set) => set.id) ?? []);
  const canStart = view.phase.mode === "idle" || view.phase.mode === "resting";
  return canStart && setId === undefined
    ? refuse("NO_NEXT_SET", "There is no set to start. Open an exercise, or add a set.")
    : ok(applyTimer(workout, { type: "tap", setId, atEpochMs }));
}
