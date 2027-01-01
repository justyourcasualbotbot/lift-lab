// The server's rules for a finished workout (`validate_workout_session` in lift_core, and the
// catalog check at storing). The server refuses for good, so nothing that breaks one of them
// may leave the phone.
import type { EquipmentSetupProfile } from "@/api/types";
import type {
  FollowupClusterTarget,
  PerformedExercise,
  PerformedSet,
  PrescribedSetTarget,
  SessionLogNote,
  SetClusterEntry,
  WorkoutSession,
} from "@/api/workoutTypes";

export const MAX_WEIGHT_KG = 2000;
export const MAX_RIR = 10;
/** Counts and seconds are int32 on the wire. */
const MAX_INT32 = 2_147_483_647;

/** Where a problem is, by id: positions change when empty sets are dropped. */
export interface ProblemPlace {
  readonly exerciseId?: string | undefined;
  readonly setId?: string | undefined;
  readonly clusterIndex?: number | undefined;
  readonly noteId?: string | undefined;
}

export interface WorkoutProblem extends ProblemPlace {
  /** Path in the finished workout, such as `exercises[0].sets[1].clusters[0].weightKg`. */
  readonly path: string;
  /** Last part of the path, such as `weightKg`. */
  readonly field: string;
  readonly message: string;
}

type Report = (field: string, message: string) => void;

const isBlank = (text: string): boolean => /^[ \t\r\n]*$/.test(text);

/** Half of a surrogate pair cannot be sent as UTF-8. */
const hasBrokenText = (text: string): boolean => /\p{Surrogate}/u.test(text);

const isWithin = (value: number, min: number, max: number): boolean =>
  Number.isFinite(value) && value >= min && value <= max;

const isWhole = (value: number, min: number): boolean =>
  Number.isInteger(value) && isWithin(value, min, MAX_INT32);

const isTime = (value: number): boolean => Number.isSafeInteger(value) && value > 0;

function checkId(report: Report, field: string, id: string): void {
  if (isBlank(id) || hasBrokenText(id)) {
    report(field, "This id is missing or unreadable.");
  }
}

function checkUniqueId(report: Report, id: string, seen: Set<string>): void {
  checkId(report, "id", id);
  if (seen.has(id)) {
    report("id", "This id is used twice in the workout.");
  }
  seen.add(id);
}

/** A child names its parent, or nobody. */
function checkParent(report: Report, field: string, value: string, expected: string): void {
  if (value !== "" && value !== expected) {
    report(field, "This belongs to another workout or user.");
  }
}

function checkText(report: Report, field: string, text: string | undefined): void {
  if (text !== undefined && hasBrokenText(text)) {
    report(field, "This text holds a character that cannot be saved.");
  }
}

function checkWhole(
  report: Report,
  field: string,
  value: number | undefined,
  min: number,
  message: string,
): void {
  if (value !== undefined && !isWhole(value, min)) {
    report(field, message);
  }
}

function checkNamed(report: Report, field: string, value: string | undefined): void {
  if (value === "unspecified") {
    report(field, "Choose a value.");
  }
}

const RIR_TEXT = `Enter reps in reserve from 0 to ${MAX_RIR}.`;
const SECONDS_TEXT = "Enter whole seconds, 0 or more.";
const WEIGHT_TEXT = `Enter a weight from 0 to ${MAX_WEIGHT_KG} kg.`;
const TARGET_REPS_TEXT = "Target reps must be a whole number from 1.";

function checkWeight(report: Report, field: string, weightKg: number): void {
  if (!isWithin(weightKg, 0, MAX_WEIGHT_KG)) {
    report(field, WEIGHT_TEXT);
  }
}

function checkRir(report: Report, field: string, rir: number | undefined): void {
  if (rir !== undefined && !isWithin(rir, 0, MAX_RIR)) {
    report(field, RIR_TEXT);
  }
}

function checkPrescribedTarget(report: Report, target: PrescribedSetTarget): void {
  const field = (name: string): string => `prescribedTargetSnapshot.${name}`;
  checkWeight(report, field("targetWeightKg"), target.targetWeightKg);
  checkWhole(report, field("targetReps"), target.targetReps, 1, TARGET_REPS_TEXT);
  checkRir(report, field("targetRir"), target.targetRir);
  checkText(report, field("policyVersion"), target.policyVersion);
}

function checkFollowupTarget(report: Report, target: FollowupClusterTarget): void {
  const field = (name: string): string => `followupTarget.${name}`;
  if (target.nextClusterType === "unspecified" || target.nextClusterType === "primary") {
    report(field("nextClusterType"), "Choose what follows, such as a dropset.");
  }
  checkWeight(report, field("targetWeightKg"), target.targetWeightKg);
  checkWhole(report, field("targetReps"), target.targetReps, 1, TARGET_REPS_TEXT);
}

function checkCluster(report: Report, cluster: SetClusterEntry, index: number): void {
  if (cluster.clusterIndex !== index) {
    report("clusterIndex", "The parts of a set must be numbered 0, 1, 2.");
  }
  checkWeight(report, "weightKg", cluster.weightKg);
  if (cluster.repsCompleted === undefined || !isWhole(cluster.repsCompleted, 0)) {
    report("repsCompleted", "Enter the reps as a whole number. 0 is a missed lift.");
  }
  checkRir(report, "rir", cluster.rir);
  checkWhole(report, "intraClusterRestSec", cluster.intraClusterRestSec, 0, SECONDS_TEXT);
  const repText = "Enter the number of the rep, counted from 1.";
  checkWhole(report, "failureRepMarker", cluster.failureRepMarker, 1, repText);
  checkWhole(report, "predictedFailureRep", cluster.predictedFailureRep, 1, repText);
  if (cluster.followupTarget !== undefined) {
    checkFollowupTarget(report, cluster.followupTarget);
  }
}

/** What the type of a cluster must be, given the ones before it. */
function checkClusterType(
  report: Report,
  clusters: readonly SetClusterEntry[],
  index: number,
  set: PerformedSet,
  structuralType: PerformedExercise["structuralType"],
): void {
  const cluster = clusters[index];
  if (cluster === undefined) {
    return;
  }
  const type = cluster.clusterType;
  const wrong = (message: string): void => report("clusterType", message);
  if (type === "unspecified") {
    wrong("Choose the kind of this part of the set.");
    return;
  }
  if (index === 0) {
    if (type !== "primary") {
      wrong("A set starts with its main part.");
    }
    return;
  }
  const followup = clusters[1]?.clusterType;
  if (set.setKind === "warmup") {
    wrong("A warm-up set has only one part.");
  } else if (type === "primary") {
    wrong("A set has only one main part.");
  } else if (type !== followup) {
    wrong("A set can have only one kind of follow-up.");
  } else if (type === "myorep_match_mini" && structuralType !== "myorep_match") {
    wrong("Myorep match parts belong to a myorep match exercise.");
  } else if (type === "long_length_partial" && index > 1) {
    wrong("A set has only one part with long-length partials.");
  }
  const previous = clusters[index - 1];
  if (type === "dropset" && previous !== undefined && cluster.weightKg > previous.weightKg) {
    report("weightKg", "A drop cannot be heavier than the part before it.");
  }
}

function checkSet(report: Report, set: PerformedSet, exercise: PerformedExercise): void {
  checkParent(report, "performedExerciseId", set.performedExerciseId, exercise.id);
  checkWhole(report, "setIndex", set.setIndex, 0, "The number of the set is wrong.");
  checkNamed(report, "setKind", set.setKind);
  checkWhole(report, "restBeforeSec", set.restBeforeSec, 0, SECONDS_TEXT);
  checkWhole(report, "setDurationSec", set.setDurationSec, 0, SECONDS_TEXT);
  if (
    set.avgRepTimeSec !== undefined &&
    (!Number.isFinite(set.avgRepTimeSec) || set.avgRepTimeSec <= 0 || !set.setDurationSec)
  ) {
    report("avgRepTimeSec", "The time per rep needs the duration of the set.");
  }
  if (set.prescribedTargetSnapshot !== undefined) {
    checkPrescribedTarget(report, set.prescribedTargetSnapshot);
  }
  if (set.clusters.length === 0) {
    report("clusters", "The set is empty.");
  }
}

function checkEquipment(report: Report, profile: EquipmentSetupProfile, userId: string): void {
  const own: Report = (field, message) => report(`equipmentProfileSnapshot.${field}`, message);
  const { attributes } = profile;
  checkParent(own, "userId", profile.userId, userId);
  checkText(own, "id", profile.id);
  checkText(own, "exerciseRefId", profile.exerciseRefId);
  checkText(own, "profileName", profile.profileName);
  checkWhole(own, "version", profile.version, 0, "The version of the setup is wrong.");
  if (!Number.isFinite(profile.loadIncrementKg)) {
    own("loadIncrementKg", "Enter a number.");
  }
  if (attributes.benchAngleDeg !== undefined && !Number.isFinite(attributes.benchAngleDeg)) {
    own("attributes.benchAngleDeg", "Enter a number.");
  }
  const texts = {
    jHookHeight: attributes.jHookHeight,
    safetyPinSlot: attributes.safetyPinSlot,
    cablePulleyHeight: attributes.cablePulleyHeight,
    seatSlot: attributes.seatSlot,
    attachment: attributes.attachment,
    gripWidth: attributes.gripWidth,
  };
  for (const [name, text] of Object.entries(texts)) {
    checkText(own, `attributes.${name}`, text);
  }
  for (const entry of Object.entries(attributes.customKv)) {
    checkText(own, "attributes.customKv", entry.join(" "));
  }
}

function checkExercise(
  report: Report,
  exercise: PerformedExercise,
  session: WorkoutSession,
  knownExerciseIds: ReadonlySet<string> | undefined,
): void {
  checkParent(report, "sessionId", exercise.sessionId, session.id);
  for (const field of ["plannedExerciseRefId", "actualExerciseRefId"] as const) {
    checkId(report, field, exercise[field]);
    if (knownExerciseIds?.has(exercise[field]) === false) {
      report(field, "This exercise is not in your catalog.");
    }
  }
  checkWhole(report, "executionOrder", exercise.executionOrder, 0, "The order is wrong.");
  checkNamed(report, "structuralType", exercise.structuralType);
  checkNamed(report, "jointFlag", exercise.jointFlag);
  checkNamed(report, "stimulusRating", exercise.stimulusRating);
  checkText(report, "programSlotId", exercise.programSlotId);
  checkText(report, "swapReason", exercise.swapReason);
  checkText(report, "supersetGroupId", exercise.supersetGroupId);
  const targetText = "The target must be a whole number, 0 or more.";
  checkWhole(report, "repTargetEstablished", exercise.repTargetEstablished, 0, targetText);
  checkWhole(report, "totalRepPoolTarget", exercise.totalRepPoolTarget, 0, targetText);
  if (exercise.equipmentProfileSnapshot !== undefined) {
    checkEquipment(report, exercise.equipmentProfileSnapshot, session.userId);
  }
}

function checkHeader(report: Report, session: WorkoutSession): void {
  checkId(report, "id", session.id);
  checkId(report, "mesocycleId", session.mesocycleId);
  checkId(report, "splitDayId", session.splitDayId);
  checkText(report, "userId", session.userId);
  checkText(report, "deviceId", session.deviceId);
  checkNamed(report, "phaseTag", session.phaseTag);
  checkNamed(report, "readinessTag", session.readinessTag);
  if (!isTime(session.startedAtEpochMs)) {
    report("startedAtEpochMs", "The start time is wrong.");
  }
  const completed = session.completedAtEpochMs;
  if (completed === undefined || !isTime(completed) || completed < session.startedAtEpochMs) {
    report("completedAtEpochMs", "The finish time is missing or before the start.");
  }
  session.contextTags.forEach((tag, i) => {
    checkText(report, `contextTags[${i}]`, tag);
  });
}

function checkNote(report: Report, note: SessionLogNote, session: WorkoutSession): void {
  checkParent(report, "userId", note.userId, session.userId);
  checkParent(report, "sessionId", note.sessionId, session.id);
  checkText(report, "content", note.content);
  if (!isTime(note.createdAtEpochMs)) {
    report("createdAtEpochMs", "The time of the note is wrong.");
  }
  const exerciseId = note.performedExerciseId ?? "";
  if (exerciseId !== "" && !session.exercises.some(({ id }) => id === exerciseId)) {
    report("performedExerciseId", "The note names an exercise that is not in this workout.");
  }
}

/**
 * Every problem, not only the first. An empty `userId` is fine: the server fills it in.
 * @param knownExerciseIds the lifter's catalog; left out, exercises are not looked up
 */
export function validateWorkout(
  session: WorkoutSession,
  knownExerciseIds?: ReadonlySet<string>,
): readonly WorkoutProblem[] {
  const problems: WorkoutProblem[] = [];
  const at =
    (prefix: string, place: ProblemPlace = {}): Report =>
    (name, message) => {
      const path = prefix === "" ? name : `${prefix}.${name}`;
      problems.push({ path, field: name.split(".").at(-1) ?? name, message, ...place });
    };
  const seen = {
    exercises: new Set<string>(),
    sets: new Set<string>(),
    notes: new Set<string>(),
  };

  checkHeader(at(""), session);
  session.exercises.forEach((exercise, e) => {
    const exercisePath = `exercises[${e}]`;
    const exerciseReport = at(exercisePath, { exerciseId: exercise.id });
    checkUniqueId(exerciseReport, exercise.id, seen.exercises);
    checkExercise(exerciseReport, exercise, session, knownExerciseIds);
    exercise.sets.forEach((set, s) => {
      const setPath = `${exercisePath}.sets[${s}]`;
      const place = { exerciseId: exercise.id, setId: set.id };
      const setReport = at(setPath, place);
      checkUniqueId(setReport, set.id, seen.sets);
      checkSet(setReport, set, exercise);
      set.clusters.forEach((cluster, c) => {
        const clusterReport = at(`${setPath}.clusters[${c}]`, { ...place, clusterIndex: c });
        checkCluster(clusterReport, cluster, c);
        checkClusterType(clusterReport, set.clusters, c, set, exercise.structuralType);
      });
    });
  });
  if (session.exercises.every((exercise) => exercise.sets.length === 0)) {
    at("")("exercises", "Enter the reps of at least one set before you finish.");
  }
  session.notes.forEach((note, n) => {
    const report = at(`notes[${n}]`, { noteId: note.id, exerciseId: note.performedExerciseId });
    checkUniqueId(report, note.id, seen.notes);
    checkNote(report, note, session);
  });
  return problems;
}
