// The program builder's rules, free of React: field keys, validation, server
// error placement, "has anything changed", and the payload that is saved.
import type {
  FieldValidationIssue,
  PhaseWeekPlan,
  PlannedWarmupSet,
  Program,
  ProgramExerciseSlot,
  WeightUnit,
  WorkoutSplitDay,
} from "@/api/types";
import {
  BOUNDS,
  formatWeightLimit,
  parseDecimal,
  parseWholeNumber,
  type Range,
} from "@/components/forms/numbers";
import { createClientId } from "@/components/registry/formatters";

/** What the user typed into a number field; `unit` is set for weight fields. */
export interface FieldText {
  readonly text: string;
  readonly unit?: WeightUnit | undefined;
}

export type FieldTexts = Readonly<Record<string, FieldText>>;

export interface FormIssue {
  /** null: no control on the page matches. */
  readonly key: string | null;
  /** Shown under the control. */
  readonly message: string;
  /** Shown in the summary. */
  readonly summary: string;
  /** The typed text is not a number, so the draft does not hold it. */
  readonly unreadable?: boolean | undefined;
}

export const fieldKeys = {
  name: "name",
  historyWindow: "history_window_x",
  splitDays: "split_days",
  week: (week: keyof PhaseWeekPlan) => `meso:${week}`,
  dayName: (dayId: string) => `day:${dayId}:name`,
  daySlots: (dayId: string) => `day:${dayId}:slots`,
  slot: (slotId: string, field: string) => `slot:${slotId}:${field}`,
  warmup: (slotId: string, warmupKey: string, field: string) =>
    `warmup:${slotId}:${warmupKey}:${field}`,
} as const;

export function fieldDomId(key: string): string {
  return `program-field-${key.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

// -----------------------------------------------------------------------------
// Warm-up rows have no id of their own; give each a key that survives removals.
// -----------------------------------------------------------------------------

export type DraftWarmup = PlannedWarmupSet & { readonly key?: string | undefined };

export function warmupKey(warmup: DraftWarmup, index: number): string {
  return warmup.key ?? `w${index}`;
}

export function createWarmup(unit: WeightUnit): DraftWarmup {
  return { sets: 1, reps: 8, weightUnit: unit, key: createClientId("wu") };
}

export function withWarmupKeys(program: Program): Program {
  return {
    ...program,
    splitDays: program.splitDays.map((day) => ({
      ...day,
      slots: day.slots.map((slot) => ({
        ...slot,
        plannedWarmups: slot.plannedWarmups.map(
          (warmup): DraftWarmup => ({ ...warmup, key: createClientId("wu") }),
        ),
      })),
    })),
  };
}

export function findSlot(program: Program, slotId: string): ProgramExerciseSlot | undefined {
  for (const day of program.splitDays) {
    const slot = day.slots.find((item) => item.id === slotId);
    if (slot !== undefined) {
      return slot;
    }
  }
  return undefined;
}

// -----------------------------------------------------------------------------
// Supersets: 2 or more superset slots with one group, next to each other.
// -----------------------------------------------------------------------------

export type SupersetProblem = "no_group" | "alone" | "apart";

export function supersetGroup(slot: ProgramExerciseSlot): string {
  return slot.structuralType === "superset" ? (slot.supersetGroupId?.trim() ?? "") : "";
}

export function supersetProblems(day: WorkoutSplitDay): ReadonlyMap<string, SupersetProblem> {
  const problems = new Map<string, SupersetProblem>();
  const positions = new Map<string, number[]>();
  day.slots.forEach((slot, index) => {
    if (slot.structuralType !== "superset") {
      return;
    }
    const group = supersetGroup(slot);
    if (group.length === 0) {
      problems.set(slot.id, "no_group");
      return;
    }
    positions.set(group, [...(positions.get(group) ?? []), index]);
  });
  for (const indices of positions.values()) {
    const first = indices[0] ?? 0;
    const problem: SupersetProblem | null =
      indices.length < 2
        ? "alone"
        : indices.some((value, offset) => value !== first + offset)
          ? "apart"
          : null;
    if (problem === null) {
      continue;
    }
    for (const index of indices) {
      const slot = day.slots[index];
      if (slot !== undefined) {
        problems.set(slot.id, problem);
      }
    }
  }
  return problems;
}

export function supersetMessage(problem: SupersetProblem): string {
  switch (problem) {
    case "no_group":
      return "Enter a group, for example A.";
    case "alone":
      return "A superset needs 2 or more exercises. Give the exercise above or below the same group.";
    case "apart":
      return "Exercises in one superset group must be next to each other.";
  }
}

/** First and last position of what moves together: a whole superset, or one exercise. */
export function moveBlock(
  slots: readonly ProgramExerciseSlot[],
  index: number,
): readonly [number, number] {
  const slot = slots[index];
  const group = slot === undefined ? "" : supersetGroup(slot);
  let first = index;
  let last = index;
  if (group.length > 0) {
    const inGroup = (position: number): boolean => {
      const other = slots[position];
      return other !== undefined && supersetGroup(other) === group;
    };
    while (inGroup(first - 1)) {
      first -= 1;
    }
    while (inGroup(last + 1)) {
      last += 1;
    }
  }
  return [first, last];
}

/**
 * Moves an exercise one step past its neighbour. A superset moves as a whole and is
 * passed as a whole, so a move never splits one. Null when there is nothing to pass.
 */
export function moveSlot(
  slots: readonly ProgramExerciseSlot[],
  index: number,
  direction: -1 | 1,
): readonly ProgramExerciseSlot[] | null {
  const [first, last] = moveBlock(slots, index);
  const neighbour = direction === -1 ? first - 1 : last + 1;
  if (slots[index] === undefined || slots[neighbour] === undefined) {
    return null;
  }
  const [otherFirst, otherLast] = moveBlock(slots, neighbour);
  const moved = slots.slice(first, last + 1);
  const passed = slots.slice(otherFirst, otherLast + 1);
  return [
    ...slots.slice(0, Math.min(first, otherFirst)),
    ...(direction === -1 ? [...moved, ...passed] : [...passed, ...moved]),
    ...slots.slice(Math.max(last, otherLast) + 1),
  ].map((slot, orderIndex) => ({ ...slot, orderIndex }));
}

/** Puts an exercise at another place (0 = first) of its own superset. Nothing else moves. */
export function moveWithinSuperset(
  slots: readonly ProgramExerciseSlot[],
  index: number,
  place: number,
): readonly ProgramExerciseSlot[] {
  const [first, last] = moveBlock(slots, index);
  const block = slots.slice(first, last + 1);
  const [moved] = block.splice(index - first, 1);
  if (moved === undefined || place < 0 || place > block.length) {
    return slots;
  }
  block.splice(place, 0, moved);
  return [...slots.slice(0, first), ...block, ...slots.slice(last + 1)].map((slot, orderIndex) => ({
    ...slot,
    orderIndex,
  }));
}

/** What each slot is called: "1", then "2.1" and "2.2" for a superset, then "3". */
export function slotNumbers(slots: readonly ProgramExerciseSlot[]): readonly string[] {
  const numbers: string[] = [];
  for (let step = 1; numbers.length < slots.length; step += 1) {
    const [first, last] = moveBlock(slots, numbers.length);
    for (let index = first; index <= last; index += 1) {
      numbers.push(first === last ? `${step}` : `${step}.${index - first + 1}`);
    }
  }
  return numbers;
}

/** The group a slot gets when it becomes a superset: a neighbour's, else a free letter. */
export function suggestSupersetGroup(day: WorkoutSplitDay, slotIndex: number): string {
  for (const neighbour of [day.slots[slotIndex - 1], day.slots[slotIndex + 1]]) {
    const group = neighbour === undefined ? "" : supersetGroup(neighbour);
    if (group.length > 0) {
      return group;
    }
  }
  const used = new Set(day.slots.map(supersetGroup));
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  return letters.find((letter) => !used.has(letter)) ?? "A";
}

// -----------------------------------------------------------------------------
// Validation
// -----------------------------------------------------------------------------

const WEEK_LABELS: Readonly<Record<keyof PhaseWeekPlan, string>> = {
  initialWeeks: "Initial weeks",
  intenseWeeks: "Intense weeks",
  deloadWeeks: "Deload weeks",
  benchmarkWeeks: "Benchmark weeks",
};

export const WEEK_FIELDS = Object.keys(WEEK_LABELS) as readonly (keyof PhaseWeekPlan)[];

export function weekLabel(week: keyof PhaseWeekPlan): string {
  return WEEK_LABELS[week];
}

/** The typed text to show and check, or undefined to show the draft's value. */
export function activeText(
  texts: FieldTexts,
  key: string,
  unit: WeightUnit,
): FieldText | undefined {
  const entry = texts[key];
  if (entry === undefined) {
    return undefined;
  }
  // A readable weight typed in the other unit is shown converted instead.
  const otherUnit = entry.unit !== undefined && entry.unit !== unit;
  return otherUnit && parseDecimal(entry.text) !== null ? undefined : entry;
}

export function validateProgram(
  program: Program,
  texts: FieldTexts,
  unit: WeightUnit,
): readonly FormIssue[] {
  const issues: FormIssue[] = [];
  const add = (key: string, where: string, message: string, unreadable = false): void => {
    issues.push({
      key,
      message,
      summary: where.length > 0 ? `${where}: ${message}` : message,
      ...(unreadable ? { unreadable } : {}),
    });
  };

  const checkWhole = (key: string, where: string, value: number, [min, max]: Range): boolean => {
    const message = `Enter a whole number from ${min} to ${max}.`;
    const entry = activeText(texts, key, unit);
    if (entry !== undefined && parseWholeNumber(entry.text) === null) {
      add(key, where, message, true);
      return false;
    }
    if (!Number.isInteger(value) || value < min || value > max) {
      add(key, where, message);
      return false;
    }
    return true;
  };

  const checkWeight = (key: string, where: string, kg: number | undefined): void => {
    const [min, max] = BOUNDS.weightKg;
    const message = `Enter a weight from ${min} to ${formatWeightLimit(max, unit)} ${unit}, or leave it empty.`;
    const entry = activeText(texts, key, unit);
    if (entry !== undefined && entry.text.trim().length > 0 && parseDecimal(entry.text) === null) {
      add(key, where, message, true);
      return;
    }
    if (kg !== undefined && (!Number.isFinite(kg) || kg < min || kg > max)) {
      add(key, where, message);
    }
  };

  if (program.name.trim().length === 0) {
    add(fieldKeys.name, "Program name", "Enter a program name.");
  }
  checkWhole(
    fieldKeys.historyWindow,
    "History window",
    program.historyWindowX,
    BOUNDS.historyWindow,
  );

  const plan = program.activeMesocycle?.phaseWeekPlan;
  if (plan !== undefined) {
    let readable = true;
    for (const week of WEEK_FIELDS) {
      readable =
        checkWhole(fieldKeys.week(week), WEEK_LABELS[week], plan[week], BOUNDS.weeks) && readable;
    }
    if (readable && WEEK_FIELDS.every((week) => plan[week] === 0)) {
      add(fieldKeys.week("initialWeeks"), "Phase plan", "Plan at least 1 week in total.");
    }
  }

  if (plan === undefined) {
    // A readable number creates the mesocycle; other text would be lost silently.
    for (const week of WEEK_FIELDS) {
      const key = fieldKeys.week(week);
      const entry = activeText(texts, key, unit);
      if (entry !== undefined && parseWholeNumber(entry.text) === null) {
        const [min, max] = BOUNDS.weeks;
        add(key, WEEK_LABELS[week], `Enter a whole number from ${min} to ${max}.`, true);
      }
    }
  }

  if (program.splitDays.length === 0) {
    add(fieldKeys.splitDays, "", "Add at least one split day.");
  }

  program.splitDays.forEach((day, dayIndex) => {
    const dayWhere = `Day ${dayIndex + 1}`;
    if (day.slots.length === 0) {
      add(fieldKeys.daySlots(day.id), dayWhere, "Add at least one exercise.");
    }
    const supersets = supersetProblems(day);
    const numbers = slotNumbers(day.slots);
    day.slots.forEach((slot, slotIndex) => {
      const where = `${dayWhere}, exercise ${numbers[slotIndex]}`;
      const key = (field: string): string => fieldKeys.slot(slot.id, field);
      if (slot.exerciseRefId.trim().length === 0) {
        add(key("exercise_ref_id"), where, "Pick a muscle group and an exercise.");
      }
      const superset = supersets.get(slot.id);
      if (superset !== undefined) {
        add(key("superset_group_id"), where, supersetMessage(superset));
      }
      checkWhole(key("target_sets"), `${where}, working sets`, slot.targetSets, BOUNDS.targetSets);
      const reps = slot.targetRepSpec;
      if (reps.kind === "rep_range") {
        const minOk = checkWhole(key("min_reps"), `${where}, min reps`, reps.minReps, BOUNDS.reps);
        const maxOk = checkWhole(key("max_reps"), `${where}, max reps`, reps.maxReps, BOUNDS.reps);
        if (minOk && maxOk && reps.maxReps < reps.minReps) {
          add(key("max_reps"), `${where}, max reps`, "Max reps must be at least min reps.");
        }
      } else {
        checkWhole(
          key("total_rep_pool"),
          `${where}, total rep pool`,
          reps.totalRepPool,
          BOUNDS.repPool,
        );
      }
      checkWeight(key("starting_weight_kg"), `${where}, starting weight`, slot.startingWeightKg);
      slot.plannedWarmups.forEach((warmup, warmupIndex) => {
        const warmupWhere = `${where}, warm-up ${warmupIndex + 1}`;
        const itemKey = (field: string): string =>
          fieldKeys.warmup(slot.id, warmupKey(warmup, warmupIndex), field);
        checkWhole(itemKey("sets"), `${warmupWhere} sets`, warmup.sets, BOUNDS.warmupSets);
        checkWhole(itemKey("reps"), `${warmupWhere} reps`, warmup.reps, BOUNDS.warmupReps);
        checkWeight(itemKey("weight_kg"), `${warmupWhere} weight`, warmup.weightKg);
      });
    });
  });

  return issues;
}

// -----------------------------------------------------------------------------
// Server field errors
// -----------------------------------------------------------------------------

const WEEK_PATHS: Readonly<Record<string, keyof PhaseWeekPlan>> = {
  initial_weeks: "initialWeeks",
  intense_weeks: "intenseWeeks",
  deload_weeks: "deloadWeeks",
  benchmark_weeks: "benchmarkWeeks",
};

const SLOT_PATHS: Readonly<Record<string, string>> = {
  exercise_ref_id: "exercise_ref_id",
  equipment_profile_id: "equipment_profile_id",
  structural_type: "structural_type",
  superset_group_id: "superset_group_id",
  default_intensifier: "default_intensifier",
  is_benchmark: "is_benchmark",
  target_sets: "target_sets",
  "target_rep_spec.rep_range.min_reps": "min_reps",
  "target_rep_spec.rep_range.max_reps": "max_reps",
  "target_rep_spec.total_rep_pool": "total_rep_pool",
  target_rep_spec: "rep_mode",
  starting_weight_kg: "starting_weight_kg",
  program_comments: "program_comments",
};

/** The key of the control a server field path points at, in the program that was sent. */
export function keyForPath(program: Program, path: string): string | null {
  if (path === "program.name") {
    return fieldKeys.name;
  }
  if (path === "program.history_window_x") {
    return fieldKeys.historyWindow;
  }
  if (path === "program.split_days") {
    return fieldKeys.splitDays;
  }
  const weeks = /^program\.active_mesocycle\.phase_week_plan(?:\.(\w+))?$/.exec(path);
  if (weeks !== null) {
    const week = weeks[1] === undefined ? "initialWeeks" : WEEK_PATHS[weeks[1]];
    return week === undefined ? null : fieldKeys.week(week);
  }
  const dayMatch = /^program\.split_days\[(\d+)\]\.(.+)$/.exec(path);
  const day = program.splitDays[Number(dayMatch?.[1])];
  const rest = dayMatch?.[2];
  if (day === undefined || rest === undefined) {
    return null;
  }
  if (rest === "name") {
    return fieldKeys.dayName(day.id);
  }
  if (rest === "slots") {
    return fieldKeys.daySlots(day.id);
  }
  const slotMatch = /^slots\[(\d+)\]\.(.+)$/.exec(rest);
  const slot = day.slots[Number(slotMatch?.[1])];
  const field = slotMatch?.[2];
  if (slot === undefined || field === undefined) {
    return null;
  }
  const warmupMatch = /^planned_warmups\[(\d+)\]\.(sets|reps|weight_kg)$/.exec(field);
  if (warmupMatch !== null) {
    const index = Number(warmupMatch[1]);
    const warmup = slot.plannedWarmups[index];
    return warmup === undefined
      ? null
      : fieldKeys.warmup(slot.id, warmupKey(warmup, index), warmupMatch[2] ?? "");
  }
  const name = SLOT_PATHS[field];
  return name === undefined ? null : fieldKeys.slot(slot.id, name);
}

/** The draft value behind a key; a server error is shown until this changes. */
export function readField(program: Program, key: string): string {
  const [kind, id, third, fourth] = key.split(":");
  let value: unknown = null;
  if (key === fieldKeys.name) {
    value = program.name;
  } else if (key === fieldKeys.historyWindow) {
    value = program.historyWindowX;
  } else if (key === fieldKeys.splitDays) {
    value = program.splitDays.length;
  } else if (kind === "meso") {
    value = program.activeMesocycle?.phaseWeekPlan[id as keyof PhaseWeekPlan];
  } else if (kind === "day") {
    const day = program.splitDays.find((item) => item.id === id);
    value = third === "name" ? day?.name : day?.slots.length;
  } else {
    const slot = findSlot(program, id ?? "");
    if (kind === "warmup") {
      const warmup = slot?.plannedWarmups.find((item, index) => warmupKey(item, index) === third);
      value =
        fourth === "sets" ? warmup?.sets : fourth === "reps" ? warmup?.reps : warmup?.weightKg;
    } else if (third === "superset_group_id") {
      // Depends on the neighbours too.
      value = program.splitDays
        .find((day) => day.slots.some((item) => item.id === id))
        ?.slots.map((item) => [item.id, supersetGroup(item)]);
    } else if (slot !== undefined) {
      const reps = slot.targetRepSpec;
      const values: Readonly<Record<string, unknown>> = {
        exercise_ref_id: slot.exerciseRefId,
        equipment_profile_id: slot.equipmentProfileId,
        structural_type: slot.structuralType,
        default_intensifier: slot.defaultIntensifier,
        is_benchmark: [slot.isBenchmark, slot.exerciseRefId],
        target_sets: slot.targetSets,
        min_reps: reps.kind === "rep_range" ? reps.minReps : null,
        max_reps: reps.kind === "rep_range" ? reps.maxReps : null,
        total_rep_pool: reps.kind === "total_rep_pool" ? reps.totalRepPool : null,
        rep_mode: reps,
        starting_weight_kg: slot.startingWeightKg,
        program_comments: slot.programComments,
      };
      value = values[third ?? ""];
    }
  }
  return JSON.stringify(value) ?? "";
}

export interface ServerFormIssue extends FormIssue {
  readonly valueWhenReported: string;
}

export function serverFormIssues(
  program: Program,
  errors: readonly FieldValidationIssue[],
): readonly ServerFormIssue[] {
  return errors.map((error) => {
    const key = keyForPath(program, error.fieldPath);
    // lift_core may append context in parentheses.
    const message = error.message.replace(/\s*\([^()]*=[^()]*\)$/, "");
    const dayMatch = /split_days\[(\d+)\](?:\.slots\[(\d+)\])?/.exec(error.fieldPath);
    const dayIndex = Number(dayMatch?.[1]);
    const slotIndex = Number(dayMatch?.[2]);
    const slotNumber =
      slotNumbers(program.splitDays[dayIndex]?.slots ?? [])[slotIndex] ?? slotIndex + 1;
    const where =
      dayMatch === null
        ? ""
        : `Day ${dayIndex + 1}${dayMatch[2] === undefined ? "" : `, exercise ${slotNumber}`}: `;
    return {
      key,
      message,
      summary: `${where}${message}`,
      valueWhenReported: key === null ? "" : readField(program, key),
    };
  });
}

// -----------------------------------------------------------------------------
// Change detection, preview and save payload
// -----------------------------------------------------------------------------

/** What a save would change. Ids and timestamps the server fills are left out. */
export function contentKey(program: Program): string {
  return JSON.stringify([
    program.name.trim(),
    program.goal.trim(),
    program.status,
    program.historyWindowX,
    program.activeMesocycle === undefined
      ? null
      : WEEK_FIELDS.map((week) => program.activeMesocycle?.phaseWeekPlan[week]),
    program.splitDays.map((day) => [
      day.id,
      day.name.trim(),
      [...day.targetMuscleGroupIds].sort(),
      day.slots.map((slot) => [
        slot.id,
        slot.exerciseRefId,
        slot.equipmentProfileId ?? "",
        slot.structuralType,
        supersetGroup(slot),
        slot.isBenchmark,
        slot.targetSets,
        slot.targetRepSpec.kind === "rep_range"
          ? [slot.targetRepSpec.minReps, slot.targetRepSpec.maxReps]
          : slot.targetRepSpec.totalRepPool,
        slot.startingWeightKg === undefined ? null : [slot.startingWeightKg, slot.weightUnit],
        slot.plannedWarmups.map((warmup) => [
          warmup.sets,
          warmup.reps,
          warmup.weightKg === undefined ? null : [warmup.weightKg, warmup.weightUnit],
        ]),
        slot.defaultIntensifier,
        slot.programComments,
      ]),
    ]),
  ]);
}

/** Changes only when the planned muscle-group balance can change. */
export function balanceKey(program: Program): string {
  return JSON.stringify(
    program.splitDays
      .map((day) =>
        day.slots
          .map((slot) => `${slot.exerciseRefId} x${slot.targetSets}`)
          .sort()
          .join(","),
      )
      .sort(),
  );
}

export function toPayload(
  draft: Program,
  baseline: Program,
  unit: WeightUnit,
  fallbackName = "",
): Program {
  const now = Date.now();
  const name = draft.name.trim();
  return {
    ...draft,
    name: name.length > 0 ? name : fallbackName,
    goal: draft.goal.trim(),
    createdAtEpochMs: draft.createdAtEpochMs > 0 ? draft.createdAtEpochMs : now,
    updatedAtEpochMs: now,
    splitDays: draft.splitDays.map((day, dayIndex) => ({
      ...day,
      programId: draft.id,
      dayIndex,
      name: day.name.trim().length > 0 ? day.name.trim() : `Day ${dayIndex + 1}`,
      slots: day.slots.map((slot, orderIndex) => {
        const group = supersetGroup(slot);
        const isNewWithoutWeight =
          slot.startingWeightKg === undefined && findSlot(baseline, slot.id) === undefined;
        return {
          ...slot,
          splitDayId: day.id,
          orderIndex,
          supersetGroupId: group.length > 0 ? group : undefined,
          weightUnit: isNewWithoutWeight ? unit : slot.weightUnit,
        };
      }),
    })),
    ...(draft.activeMesocycle !== undefined
      ? {
          activeMesocycle: {
            ...draft.activeMesocycle,
            programId: draft.id,
            userId: draft.userId,
          },
        }
      : {}),
  };
}
