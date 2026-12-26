import { type ReactElement, useRef, useState } from "react";
import type {
  EquipmentSetupAttributes,
  EquipmentSetupProfile,
  ExerciseStructuralType,
  IntensifierType,
  MuscleGroup,
  ProgramExerciseSlot,
  ResolvedExercise,
  TargetRepSpec,
  WeightUnit,
  WorkoutSplitDay,
} from "@/api/types";
import { controlClass } from "@/components/forms/classes";
import { formatWeight, parseDecimal, parseWholeNumber, toKg } from "@/components/forms/numbers";
import { describedBy, FieldError, TextField } from "@/components/forms/TextField";
import { askToDiscard } from "@/components/guard/discardPrompt";
import type { ProgramFormBinding } from "@/components/programs/programBinding";
import {
  createWarmup,
  type DraftWarmup,
  fieldDomId,
  fieldKeys,
  moveBlock,
  moveSlot,
  moveWithinSuperset,
  slotNumbers,
  suggestSupersetGroup,
  supersetGroup,
  supersetMessage,
  supersetProblems,
  warmupKey,
} from "@/components/programs/programForm";
import {
  createClientId,
  formatEnumLabel,
  formatLoadIncrement,
} from "@/components/registry/formatters";
import {
  type CatalogState,
  selectDefaultEquipmentProfile,
  selectResolvedExercises,
} from "@/stores/catalogStore";

export type CatalogExerciseSlice = Pick<
  CatalogState,
  "masterExercises" | "overlays" | "equipmentProfiles" | "pinnedNotes"
>;

export interface BenchmarkEligibilityState {
  readonly allowed: boolean;
  readonly reason?: string | undefined;
}

const STRUCTURAL_TYPES: readonly ExerciseStructuralType[] = [
  "standard",
  "superset",
  "giant_set",
  "myorep_match",
];

const INTENSIFIER_TYPES: readonly IntensifierType[] = [
  "none",
  "dropset",
  "myorep",
  "long_length_partials",
];

export function getBenchmarkEligibilityState(
  slot: ProgramExerciseSlot,
  resolvedExercise?: ResolvedExercise,
): BenchmarkEligibilityState {
  if (resolvedExercise === undefined) {
    return {
      allowed: false,
      reason: "Select a benchmark-eligible exercise first.",
    };
  }
  if (
    !resolvedExercise.isBenchmarkEligible ||
    slot.structuralType !== "standard" ||
    slot.defaultIntensifier !== "none"
  ) {
    return {
      allowed: false,
      reason: "Requires Standard structure, no intensifier, and a benchmark-eligible exercise.",
    };
  }
  return { allowed: true };
}

export function createBlankExerciseSlot(
  splitDayId: string,
  orderIndex: number,
  weightUnit: WeightUnit,
): ProgramExerciseSlot {
  return {
    id: createClientId("slot"),
    splitDayId,
    orderIndex,
    exerciseRefId: "",
    structuralType: "standard",
    isBenchmark: false,
    plannedWarmups: [],
    targetSets: 3,
    targetRepSpec: { kind: "rep_range", minReps: 6, maxReps: 10 },
    weightUnit,
    defaultIntensifier: "none",
    programComments: "",
  };
}

function summarizeSetupAttributes(attributes: EquipmentSetupAttributes): readonly string[] {
  const parts: string[] = [];
  if (attributes.benchAngleDeg !== undefined) {
    parts.push(`Bench ${attributes.benchAngleDeg}°`);
  }
  if (attributes.jHookHeight !== undefined && attributes.jHookHeight.length > 0) {
    parts.push(`J-Hook ${attributes.jHookHeight}`);
  }
  if (attributes.safetyPinSlot !== undefined && attributes.safetyPinSlot.length > 0) {
    parts.push(`Safety ${attributes.safetyPinSlot}`);
  }
  if (attributes.cablePulleyHeight !== undefined && attributes.cablePulleyHeight.length > 0) {
    parts.push(`Pulley ${attributes.cablePulleyHeight}`);
  }
  if (attributes.seatSlot !== undefined && attributes.seatSlot.length > 0) {
    parts.push(`Seat ${attributes.seatSlot}`);
  }
  if (attributes.attachment !== undefined && attributes.attachment.length > 0) {
    parts.push(`Attachment ${attributes.attachment}`);
  }
  if (attributes.gripWidth !== undefined && attributes.gripWidth.length > 0) {
    parts.push(`Grip ${attributes.gripWidth}`);
  }
  return parts;
}

interface WeightValue {
  readonly kg: number | undefined;
  readonly unit: WeightUnit;
}

/**
 * The stored weight for typed text, or null while the text is not a number.
 * Retyping what was shown restores the stored value exactly.
 */
function readTypedWeight(
  text: string,
  unit: WeightUnit,
  saved: WeightValue | undefined,
): WeightValue | null {
  const trimmed = text.trim();
  if (saved !== undefined && trimmed === formatWeight(saved.kg, unit)) {
    return saved;
  }
  if (trimmed.length === 0) {
    return { kg: undefined, unit };
  }
  const value = parseDecimal(trimmed);
  return value === null ? null : { kg: toKg(value, unit), unit };
}

/** A slot stays a benchmark only while its exercise, structure and intensifier allow it. */
function withEligibleBenchmark(
  slot: ProgramExerciseSlot,
  resolvedExercise: ResolvedExercise | undefined,
): ProgramExerciseSlot {
  return slot.isBenchmark && !getBenchmarkEligibilityState(slot, resolvedExercise).allowed
    ? { ...slot, isBenchmark: false }
    : slot;
}

export interface SplitDayEditorProps {
  readonly day: WorkoutSplitDay;
  readonly dayIndex: number;
  readonly totalDays: number;
  readonly muscleGroups: readonly MuscleGroup[];
  readonly catalogSlice: CatalogExerciseSlice;
  readonly form: ProgramFormBinding;
  readonly disabled?: boolean | undefined;
  readonly initialExpandedSlotIds?: readonly string[] | undefined;
  readonly onChange: (nextDay: WorkoutSplitDay) => void;
  readonly onMoveUp?: (() => void) | undefined;
  readonly onMoveDown?: (() => void) | undefined;
  readonly onRemove?: (() => void) | undefined;
}

export function SplitDayEditor({
  day,
  dayIndex,
  totalDays,
  muscleGroups,
  catalogSlice,
  form,
  disabled = false,
  initialExpandedSlotIds = [],
  onChange,
  onMoveUp,
  onMoveDown,
  onRemove,
}: SplitDayEditorProps): ReactElement {
  const allResolvedExercises = selectResolvedExercises(catalogSlice, { includeArchived: true });
  const exerciseByRefId = new Map<string, ResolvedExercise>();
  for (const exercise of allResolvedExercises) {
    exerciseByRefId.set(exercise.exerciseRefId, exercise);
  }

  const [muscleFilterBySlotId, setMuscleFilterBySlotId] = useState<
    Readonly<Record<string, string>>
  >(() => {
    const initial: Record<string, string> = {};
    for (const slot of day.slots) {
      const resolved = exerciseByRefId.get(slot.exerciseRefId);
      if (resolved !== undefined) {
        initial[slot.id] = resolved.primaryMuscleGroupId;
      }
    }
    return initial;
  });

  const [expandedSlotIds, setExpandedSlotIds] = useState<readonly string[]>(initialExpandedSlotIds);
  const weightUnit = form.unit;

  const supersets = supersetProblems(day);
  const numbers = slotNumbers(day.slots);
  const dayRef = useRef<WorkoutSplitDay>(day);
  dayRef.current = day;
  const dayNameKey = fieldKeys.dayName(day.id);
  const addSlotKey = fieldKeys.daySlots(day.id);

  const updateSlotAt = (
    slotIdx: number,
    updater: (current: ProgramExerciseSlot) => ProgramExerciseSlot,
  ): void => {
    onChange({ ...day, slots: withSlotAt(slotIdx, updater) });
  };

  const withSlotAt = (
    slotIdx: number,
    updater: (current: ProgramExerciseSlot) => ProgramExerciseSlot,
  ): readonly ProgramExerciseSlot[] =>
    day.slots.map((slot, idx) =>
      idx === slotIdx ? { ...updater(slot), orderIndex: idx } : { ...slot, orderIndex: idx },
    );

  /** Asks first when the change would split a superset. Moves never do. */
  const applySlots = async (
    slots: readonly ProgramExerciseSlot[],
    onApplied?: () => void,
  ): Promise<void> => {
    const nextDay = { ...day, slots };
    const split = [...supersetProblems(nextDay)]
      .filter(([slotId, problem]) => problem === "apart" && supersets.get(slotId) !== "apart")
      .map(([slotId]) => slotId);
    if (split.length > 0) {
      const groups = new Set(
        slots.filter((slot) => split.includes(slot.id)).map((slot) => supersetGroup(slot)),
      );
      const confirmed = await askToDiscard({
        title: `Split superset ${[...groups].join(", ")}?`,
        body: "This exercise is in the middle of the superset, so the others are no longer together. They must be next to each other, so you cannot save until you fix it. The fields to fix are marked in red.",
        confirmLabel: "Split it",
        cancelLabel: "Keep together",
      });
      // The answer is about the day as it was shown.
      if (!confirmed || dayRef.current !== day) {
        return;
      }
      for (const slotId of split) {
        form.blur(fieldKeys.slot(slotId, "superset_group_id"));
      }
    }
    onChange(nextDay);
    onApplied?.();
  };

  const handleAddSlot = (): void => {
    const newSlot = createBlankExerciseSlot(day.id, day.slots.length, weightUnit);
    onChange({
      ...day,
      slots: [...day.slots, newSlot],
    });
  };

  const handleRemoveSlot = (slotIdx: number): void => {
    const nextSlots = day.slots
      .filter((_, idx) => idx !== slotIdx)
      .map((slot, idx) => ({ ...slot, orderIndex: idx }));
    onChange({
      ...day,
      slots: nextSlots,
    });
  };

  const handleMoveSlot = (slotIdx: number, direction: -1 | 1): void => {
    const slots = moveSlot(day.slots, slotIdx, direction);
    if (slots !== null) {
      onChange({ ...day, slots });
    }
  };

  const handleToggleTargetMuscle = (muscleId: string, checked: boolean): void => {
    const nextTargets = checked
      ? day.targetMuscleGroupIds.includes(muscleId)
        ? day.targetMuscleGroupIds
        : [...day.targetMuscleGroupIds, muscleId]
      : day.targetMuscleGroupIds.filter((id) => id !== muscleId);
    onChange({
      ...day,
      targetMuscleGroupIds: nextTargets,
    });
  };

  const toggleSetupExpanded = (slotId: string): void => {
    setExpandedSlotIds((prev) =>
      prev.includes(slotId) ? prev.filter((id) => id !== slotId) : [...prev, slotId],
    );
  };

  return (
    <article
      data-testid={`split-day-card-${dayIndex}`}
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 sm:p-5"
    >
      {/* Split Day Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="self-start rounded bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-accent tabular-nums-metric">
            Day {dayIndex + 1}
          </span>
          <TextField
            id={fieldDomId(dayNameKey)}
            testId={`split-day-name-${dayIndex}`}
            label="Split Day Name"
            disabled={disabled}
            value={day.name}
            error={form.error(dayNameKey)}
            onBlur={() => form.blur(dayNameKey)}
            onChange={(name) => onChange({ ...day, name })}
            placeholder="e.g. Lower A — Quad Focus"
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {onMoveUp !== undefined ? (
            <button
              type="button"
              data-testid={`move-day-up-${dayIndex}`}
              disabled={disabled || dayIndex === 0}
              onClick={onMoveUp}
              aria-label={`Move Day ${dayIndex + 1} up`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-2.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
            >
              ↑
            </button>
          ) : null}

          {onMoveDown !== undefined ? (
            <button
              type="button"
              data-testid={`move-day-down-${dayIndex}`}
              disabled={disabled || dayIndex >= totalDays - 1}
              onClick={onMoveDown}
              aria-label={`Move Day ${dayIndex + 1} down`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-2.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
            >
              ↓
            </button>
          ) : null}

          {onRemove !== undefined ? (
            <button
              type="button"
              data-testid={`remove-day-btn-${dayIndex}`}
              disabled={disabled}
              onClick={onRemove}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-danger bg-surface-elevated px-3 text-xs font-semibold text-danger transition-colors hover:bg-danger hover:text-text-inverse disabled:opacity-50"
            >
              Remove Day
            </button>
          ) : null}
        </div>
      </div>

      {/* Target Muscle Focus Pills (Optional Day Metadata) */}
      {muscleGroups.length > 0 ? (
        <fieldset className="rounded-md border border-border bg-bg p-3">
          <legend className="px-1 text-xs font-semibold text-text-muted">
            Day Focus Muscle Groups (optional)
          </legend>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {muscleGroups.map((mg) => {
              const checked = day.targetMuscleGroupIds.includes(mg.id);
              const inputId = `day-${day.id}-target-${mg.id}`;
              return (
                <label
                  key={mg.id}
                  htmlFor={inputId}
                  className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                    checked
                      ? "border-accent bg-surface text-accent"
                      : "border-border bg-surface text-text-muted hover:border-accent hover:text-text"
                  }`}
                >
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={(event) => handleToggleTargetMuscle(mg.id, event.target.checked)}
                    className="h-3.5 w-3.5 accent-accent"
                  />
                  <span>{mg.name}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      {/* Ordered Daily Exercise Slots */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-text">Exercise Slots ({day.slots.length})</h3>
          <button
            id={fieldDomId(addSlotKey)}
            type="button"
            data-testid={`add-slot-btn-${dayIndex}`}
            aria-describedby={describedBy(fieldDomId(addSlotKey), form.error(addSlotKey))}
            disabled={disabled}
            onClick={handleAddSlot}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-accent bg-surface-elevated px-3.5 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-text-inverse disabled:opacity-60"
          >
            + Add Exercise Slot
          </button>
          <div className="w-full">
            <FieldError id={`${fieldDomId(addSlotKey)}-error`} message={form.error(addSlotKey)} />
          </div>
        </div>

        {day.slots.length === 0 ? (
          <div className="rounded-md border border-border bg-bg p-4 text-center text-xs text-text-muted">
            No exercise slots on this day yet. Click &ldquo;+ Add Exercise Slot&rdquo; to begin.
          </div>
        ) : (
          <ol className="flex flex-col gap-3">
            {day.slots.map((slot, slotIdx) => {
              const resolvedExercise = exerciseByRefId.get(slot.exerciseRefId);
              // The filter counts only while no exercise is picked, so it cannot disagree
              // with a slot that was restored by "Discard changes".
              const selectedMuscleId =
                resolvedExercise?.primaryMuscleGroupId ?? muscleFilterBySlotId[slot.id] ?? "";

              const activeExercisesForMuscle =
                selectedMuscleId.length > 0
                  ? selectResolvedExercises(catalogSlice, {
                      muscleGroupId: selectedMuscleId,
                      includeArchived: false,
                    })
                  : [];

              const hasArchivedSelectedFallback =
                resolvedExercise?.isArchived === true &&
                resolvedExercise.primaryMuscleGroupId === selectedMuscleId &&
                !activeExercisesForMuscle.some(
                  (item) => item.exerciseRefId === resolvedExercise.exerciseRefId,
                );

              const slotProfiles: readonly EquipmentSetupProfile[] =
                resolvedExercise?.equipmentProfiles ?? [];
              const selectedProfile =
                slot.equipmentProfileId !== undefined
                  ? slotProfiles.find((profile) => profile.id === slot.equipmentProfileId)
                  : undefined;

              const benchmarkEligibility = getBenchmarkEligibilityState(slot, resolvedExercise);
              const savedSlot = form.savedSlot(slot.id);

              const slotKey = (field: string): string => fieldKeys.slot(slot.id, field);
              const exerciseKey = slotKey("exercise_ref_id");
              const exerciseError = form.error(exerciseKey);
              const profileKey = slotKey("equipment_profile_id");
              const profileError = form.error(profileKey);
              const structuralKey = slotKey("structural_type");
              const structuralError = form.error(structuralKey);
              const supersetKey = slotKey("superset_group_id");
              const supersetError = form.error(supersetKey);
              const supersetProblem = supersets.get(slot.id);
              const group = supersetGroup(slot);
              const supersetPairCount =
                group.length > 0
                  ? day.slots.filter((item) => supersetGroup(item) === group).length
                  : 0;
              // A superset moves as one: up from its first exercise, down from its last.
              const [blockFirst, blockLast] = moveBlock(day.slots, slotIdx);
              const inSuperset = blockFirst !== blockLast;
              const moveLabel = inSuperset ? `superset ${group}` : `slot ${numbers[slotIdx]}`;
              const supersetOrderId = `slot-superset-order-${day.id}-${slot.id}`;
              const intensifierKey = slotKey("default_intensifier");
              const intensifierError = form.error(intensifierKey);
              const repModeKey = slotKey("rep_mode");
              const repModeError = form.error(repModeKey);
              const setsKey = slotKey("target_sets");
              const minKey = slotKey("min_reps");
              const maxKey = slotKey("max_reps");
              const poolKey = slotKey("total_rep_pool");
              const weightKey = slotKey("starting_weight_kg");
              const defaultRepSpec = (kind: TargetRepSpec["kind"]): TargetRepSpec =>
                savedSlot?.targetRepSpec.kind === kind
                  ? savedSlot.targetRepSpec
                  : kind === "total_rep_pool"
                    ? { kind: "total_rep_pool", totalRepPool: 30 }
                    : { kind: "rep_range", minReps: 6, maxReps: 10 };
              // Text typed for the other mode no longer applies.
              const showRepSpec = (spec: TargetRepSpec): void => {
                if (spec.kind === "rep_range") {
                  form.setText(minKey, String(spec.minReps));
                  form.setText(maxKey, String(spec.maxReps));
                } else {
                  form.setText(poolKey, String(spec.totalRepPool));
                }
              };
              const benchmarkKey = slotKey("is_benchmark");
              const benchmarkError = form.error(benchmarkKey);
              const commentsKey = slotKey("program_comments");

              // An error inside the panel opens it.
              const isSetupExpanded =
                expandedSlotIds.includes(slot.id) || profileError !== undefined;

              const setupChipText =
                selectedProfile !== undefined
                  ? `Setup: ${selectedProfile.profileName} · ${formatLoadIncrement(selectedProfile.loadIncrementKg, weightUnit)}`
                  : resolvedExercise === undefined
                    ? "Setup: Pick exercise first"
                    : slotProfiles.length > 0
                      ? "Setup: No setup profile"
                      : "Setup: None saved";

              const setupAttributes =
                selectedProfile !== undefined
                  ? summarizeSetupAttributes(selectedProfile.attributes)
                  : [];

              const muscleSelectId = `slot-muscle-${day.id}-${slot.id}`;
              const exerciseSelectId = fieldDomId(exerciseKey);
              const profileSelectId = fieldDomId(profileKey);
              const structuralSelectId = fieldDomId(structuralKey);
              const intensifierSelectId = fieldDomId(intensifierKey);
              const repModeId = fieldDomId(repModeKey);
              const benchmarkCheckboxId = fieldDomId(benchmarkKey);

              return (
                <li
                  key={slot.id}
                  data-testid={`slot-card-${dayIndex}-${slotIdx}`}
                  className="flex flex-col gap-3 rounded-md border border-border bg-bg p-3.5"
                >
                  {/* Slot Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid={`slot-number-${dayIndex}-${slotIdx}`}
                        className="rounded bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-text tabular-nums-metric"
                      >
                        #{numbers[slotIdx]}
                      </span>
                      <span className="text-sm font-bold text-text">
                        {resolvedExercise?.displayName ?? "Unassigned Exercise Slot"}
                      </span>
                      {group.length > 0 ? (
                        <span
                          data-testid={`slot-superset-badge-${dayIndex}-${slotIdx}`}
                          className="rounded-full border border-accent bg-surface-elevated px-2.5 py-0.5 text-[11px] font-semibold text-accent"
                        >
                          Superset {group}
                          {supersetProblem === undefined ? ` · Paired (${supersetPairCount})` : ""}
                        </span>
                      ) : null}
                      {benchmarkEligibility.allowed && slot.isBenchmark ? (
                        <span className="rounded-full border border-success bg-surface-elevated px-2 py-0.5 text-[11px] font-semibold text-success">
                          Benchmark
                        </span>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {slotIdx === blockFirst ? (
                        <button
                          type="button"
                          data-testid={`move-slot-up-${dayIndex}-${slotIdx}`}
                          disabled={disabled || moveSlot(day.slots, slotIdx, -1) === null}
                          onClick={() => handleMoveSlot(slotIdx, -1)}
                          aria-label={`Move ${moveLabel} up`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-2 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                        >
                          ↑
                        </button>
                      ) : null}
                      {slotIdx === blockLast ? (
                        <button
                          type="button"
                          data-testid={`move-slot-down-${dayIndex}-${slotIdx}`}
                          disabled={disabled || moveSlot(day.slots, slotIdx, 1) === null}
                          onClick={() => handleMoveSlot(slotIdx, 1)}
                          aria-label={`Move ${moveLabel} down`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-2 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                        >
                          ↓
                        </button>
                      ) : null}
                      <button
                        type="button"
                        data-testid={`remove-slot-btn-${dayIndex}-${slotIdx}`}
                        disabled={disabled}
                        onClick={() => handleRemoveSlot(slotIdx)}
                        className="inline-flex min-h-11 items-center justify-center rounded-md border border-danger bg-surface-elevated px-2.5 text-xs font-semibold text-danger transition-colors hover:bg-danger hover:text-text-inverse disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  {/* Step 1: Muscle-Group-First Exercise Picker */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label htmlFor={muscleSelectId} className="text-xs font-semibold text-text">
                        1. Muscle Group
                      </label>
                      <select
                        id={muscleSelectId}
                        data-testid={`slot-muscle-select-${dayIndex}-${slotIdx}`}
                        value={selectedMuscleId}
                        disabled={disabled}
                        onChange={(event) => {
                          const nextMuscleId = event.target.value;
                          setMuscleFilterBySlotId((prev) => ({
                            ...prev,
                            [slot.id]: nextMuscleId,
                          }));
                          const currentPrimary = resolvedExercise?.primaryMuscleGroupId ?? "";
                          if (nextMuscleId !== currentPrimary) {
                            updateSlotAt(slotIdx, (current) => ({
                              ...current,
                              exerciseRefId: "",
                              equipmentProfileId: undefined,
                              isBenchmark: false,
                            }));
                          }
                        }}
                        className={controlClass(false, "bg-surface")}
                      >
                        <option value="">Select muscle group first…</option>
                        {muscleGroups.map((mg) => (
                          <option key={mg.id} value={mg.id}>
                            {mg.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor={exerciseSelectId} className="text-xs font-semibold text-text">
                        2. Exercise
                      </label>
                      <select
                        id={exerciseSelectId}
                        data-testid={`slot-exercise-select-${dayIndex}-${slotIdx}`}
                        value={slot.exerciseRefId}
                        disabled={disabled || selectedMuscleId.length === 0}
                        aria-invalid={exerciseError !== undefined}
                        aria-describedby={describedBy(exerciseSelectId, exerciseError)}
                        onChange={(event) => {
                          const nextExerciseRefId = event.target.value;
                          setMuscleFilterBySlotId((prev) => ({
                            ...prev,
                            [slot.id]: selectedMuscleId,
                          }));
                          const nextResolved = exerciseByRefId.get(nextExerciseRefId);
                          // Picking the saved exercise again restores its saved setup.
                          const saved =
                            savedSlot !== undefined && savedSlot.exerciseRefId === nextExerciseRefId
                              ? savedSlot
                              : undefined;
                          const profileId =
                            saved !== undefined
                              ? saved.equipmentProfileId
                              : nextExerciseRefId.length > 0
                                ? selectDefaultEquipmentProfile(catalogSlice, nextExerciseRefId)?.id
                                : undefined;
                          const nextTargets =
                            selectedMuscleId.length > 0 &&
                            !day.targetMuscleGroupIds.includes(selectedMuscleId)
                              ? [...day.targetMuscleGroupIds, selectedMuscleId]
                              : day.targetMuscleGroupIds;
                          const nextSlots = day.slots.map((item, idx) =>
                            idx === slotIdx
                              ? withEligibleBenchmark(
                                  {
                                    ...item,
                                    orderIndex: idx,
                                    exerciseRefId: nextExerciseRefId,
                                    equipmentProfileId: profileId,
                                    isBenchmark: saved?.isBenchmark ?? item.isBenchmark,
                                  },
                                  nextResolved,
                                )
                              : { ...item, orderIndex: idx },
                          );
                          onChange({
                            ...day,
                            targetMuscleGroupIds: nextTargets,
                            slots: nextSlots,
                          });
                        }}
                        className={controlClass(exerciseError !== undefined, "bg-surface")}
                      >
                        <option value="">
                          {selectedMuscleId.length === 0
                            ? "Choose a muscle group first…"
                            : "Select an active exercise…"}
                        </option>
                        {hasArchivedSelectedFallback && resolvedExercise !== undefined ? (
                          <option value={resolvedExercise.exerciseRefId}>
                            {resolvedExercise.displayName} (Archived)
                          </option>
                        ) : null}
                        {activeExercisesForMuscle.map((exercise) => (
                          <option key={exercise.exerciseRefId} value={exercise.exerciseRefId}>
                            {exercise.displayName}
                            {exercise.isBenchmarkEligible ? " ★" : ""}
                          </option>
                        ))}
                      </select>
                      <FieldError id={`${exerciseSelectId}-error`} message={exerciseError} />
                    </div>
                  </div>

                  {/* Step 2: Auto-Populated Collapsed Equipment Setup Profile */}
                  <div className="rounded-md border border-border bg-surface p-2.5">
                    <button
                      type="button"
                      data-testid={`slot-setup-toggle-${dayIndex}-${slotIdx}`}
                      aria-expanded={isSetupExpanded}
                      disabled={resolvedExercise === undefined}
                      onClick={() => toggleSetupExpanded(slot.id)}
                      className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-md px-2 text-left text-xs font-semibold text-text transition-colors hover:bg-surface-elevated disabled:opacity-60"
                    >
                      <span
                        data-testid={`slot-setup-chip-${dayIndex}-${slotIdx}`}
                        className="inline-flex flex-wrap items-center gap-1.5"
                      >
                        <span className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-xs font-medium text-text">
                          {setupChipText}
                        </span>
                        {selectedProfile?.isDefault ? (
                          <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-text-inverse">
                            Default
                          </span>
                        ) : null}
                      </span>
                      <span className="text-xs text-text-muted">
                        {isSetupExpanded ? "Hide setup ▴" : "Setup profile ▾"}
                      </span>
                    </button>

                    {isSetupExpanded && resolvedExercise !== undefined ? (
                      <div
                        data-testid={`slot-setup-panel-${dayIndex}-${slotIdx}`}
                        className="mt-2.5 flex flex-col gap-2.5 border-t border-border pt-2.5"
                      >
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={profileSelectId}
                            className="text-xs font-semibold text-text"
                          >
                            Saved Equipment Setup Profile
                          </label>
                          <select
                            id={profileSelectId}
                            data-testid={`slot-profile-select-${dayIndex}-${slotIdx}`}
                            value={slot.equipmentProfileId ?? ""}
                            disabled={disabled}
                            aria-invalid={profileError !== undefined}
                            aria-describedby={describedBy(profileSelectId, profileError)}
                            onChange={(event) => {
                              const nextProfileId = event.target.value;
                              // Stays open after the change clears an error that opened it.
                              setExpandedSlotIds((prev) =>
                                prev.includes(slot.id) ? prev : [...prev, slot.id],
                              );
                              updateSlotAt(slotIdx, (current) => ({
                                ...current,
                                equipmentProfileId:
                                  nextProfileId.length > 0 ? nextProfileId : undefined,
                              }));
                            }}
                            className={controlClass(profileError !== undefined)}
                          >
                            <option value="">No setup profile</option>
                            {slotProfiles.map((profile) => (
                              <option key={profile.id} value={profile.id}>
                                {profile.profileName} ·{" "}
                                {formatLoadIncrement(profile.loadIncrementKg, weightUnit)}
                                {profile.isDefault ? " (Default)" : ""}
                              </option>
                            ))}
                          </select>
                          <FieldError id={`${profileSelectId}-error`} message={profileError} />
                        </div>

                        {selectedProfile !== undefined ? (
                          setupAttributes.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5 text-[11px] text-text-muted">
                              {setupAttributes.map((attr) => (
                                <span
                                  key={attr}
                                  className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-text"
                                >
                                  {attr}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-text-muted">
                              Increment:{" "}
                              {formatLoadIncrement(selectedProfile.loadIncrementKg, weightUnit)} (no
                              extra rack/pin attributes set).
                            </p>
                          )
                        ) : (
                          <p className="text-xs text-text-muted">
                            No saved profile attached. You can create profiles under the Exercise
                            Registry.
                          </p>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {/* Step 3: Structure, Superset Grouping, Intensifier, Sets, Reps & Optional Starting Weight */}
                  <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex min-w-0 flex-col gap-1">
                      <label
                        htmlFor={structuralSelectId}
                        className="text-xs font-semibold text-text"
                      >
                        Structure
                      </label>
                      <select
                        id={structuralSelectId}
                        data-testid={`slot-structural-select-${dayIndex}-${slotIdx}`}
                        value={slot.structuralType}
                        disabled={disabled}
                        aria-invalid={structuralError !== undefined}
                        aria-describedby={describedBy(structuralSelectId, structuralError)}
                        onChange={(event) => {
                          const nextType = event.target.value as ExerciseStructuralType;
                          const saved =
                            savedSlot?.structuralType === nextType ? savedSlot : undefined;
                          // Giant sets count reps toward one total; other sets start as a range.
                          const nextSpec =
                            nextType === "giant_set"
                              ? slot.targetRepSpec.kind === "total_rep_pool"
                                ? slot.targetRepSpec
                                : defaultRepSpec("total_rep_pool")
                              : slot.structuralType === "giant_set"
                                ? (saved?.targetRepSpec ??
                                  (slot.targetRepSpec.kind === "rep_range"
                                    ? slot.targetRepSpec
                                    : defaultRepSpec("rep_range")))
                                : slot.targetRepSpec;
                          const nextSlots = withSlotAt(slotIdx, (current) =>
                            withEligibleBenchmark(
                              {
                                ...current,
                                structuralType: nextType,
                                targetRepSpec: nextSpec,
                                // Only superset slots may carry a group.
                                supersetGroupId:
                                  nextType === "superset"
                                    ? (saved?.supersetGroupId ?? suggestSupersetGroup(day, slotIdx))
                                    : undefined,
                                isBenchmark: saved?.isBenchmark ?? current.isBenchmark,
                              },
                              resolvedExercise,
                            ),
                          );
                          void applySlots(nextSlots, () => {
                            if (nextSpec !== slot.targetRepSpec) {
                              showRepSpec(nextSpec);
                            }
                          });
                        }}
                        className={controlClass(structuralError !== undefined, "bg-surface")}
                      >
                        {STRUCTURAL_TYPES.map((st) => (
                          <option key={st} value={st}>
                            {formatEnumLabel(st)}
                          </option>
                        ))}
                      </select>
                      <FieldError id={`${structuralSelectId}-error`} message={structuralError} />
                    </div>

                    {inSuperset ? (
                      <div className="flex min-w-0 flex-col gap-1">
                        <label
                          htmlFor={supersetOrderId}
                          className="text-xs font-semibold text-text"
                        >
                          Order in Superset
                        </label>
                        <select
                          id={supersetOrderId}
                          data-testid={`slot-superset-order-${dayIndex}-${slotIdx}`}
                          value={slotIdx - blockFirst}
                          disabled={disabled}
                          onChange={(event) =>
                            onChange({
                              ...day,
                              slots: moveWithinSuperset(
                                day.slots,
                                slotIdx,
                                Number(event.target.value),
                              ),
                            })
                          }
                          className={controlClass(false, "bg-surface")}
                        >
                          {numbers.slice(blockFirst, blockLast + 1).map((number, place) => (
                            <option key={number} value={place}>
                              {number}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}

                    {slot.structuralType === "superset" ? (
                      <TextField
                        id={fieldDomId(supersetKey)}
                        testId={`slot-superset-group-${dayIndex}-${slotIdx}`}
                        label="Superset Group ID"
                        background="bg-surface"
                        disabled={disabled}
                        value={slot.supersetGroupId ?? ""}
                        error={supersetError}
                        hint={
                          supersetError === undefined && supersetProblem !== undefined
                            ? supersetMessage(supersetProblem)
                            : undefined
                        }
                        placeholder="e.g. A"
                        onBlur={() => form.blur(supersetKey)}
                        onChange={(value) => {
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            supersetGroupId: value.trim().length > 0 ? value : undefined,
                          }));
                        }}
                      />
                    ) : null}

                    <div className="flex min-w-0 flex-col gap-1">
                      <label
                        htmlFor={intensifierSelectId}
                        className="text-xs font-semibold text-text"
                      >
                        Default Intensifier
                      </label>
                      <select
                        id={intensifierSelectId}
                        data-testid={`slot-intensifier-select-${dayIndex}-${slotIdx}`}
                        value={slot.defaultIntensifier}
                        disabled={disabled}
                        aria-invalid={intensifierError !== undefined}
                        aria-describedby={describedBy(intensifierSelectId, intensifierError)}
                        onChange={(event) => {
                          const nextIntensifier = event.target.value as IntensifierType;
                          updateSlotAt(slotIdx, (current) =>
                            withEligibleBenchmark(
                              {
                                ...current,
                                defaultIntensifier: nextIntensifier,
                                isBenchmark:
                                  savedSlot?.defaultIntensifier === nextIntensifier
                                    ? savedSlot.isBenchmark
                                    : current.isBenchmark,
                              },
                              resolvedExercise,
                            ),
                          );
                        }}
                        className={controlClass(intensifierError !== undefined, "bg-surface")}
                      >
                        {INTENSIFIER_TYPES.map((intensifier) => (
                          <option key={intensifier} value={intensifier}>
                            {formatEnumLabel(intensifier)}
                          </option>
                        ))}
                      </select>
                      <FieldError id={`${intensifierSelectId}-error`} message={intensifierError} />
                    </div>

                    <TextField
                      id={fieldDomId(setsKey)}
                      testId={`slot-target-sets-${dayIndex}-${slotIdx}`}
                      label="Working Sets"
                      background="bg-surface"
                      inputMode="numeric"
                      disabled={disabled}
                      value={form.text(setsKey, String(slot.targetSets))}
                      error={form.error(setsKey)}
                      onBlur={() => form.blur(setsKey)}
                      onChange={(text) => {
                        form.setText(setsKey, text);
                        const sets = parseWholeNumber(text);
                        if (sets !== null) {
                          updateSlotAt(slotIdx, (current) => ({ ...current, targetSets: sets }));
                        }
                      }}
                    />
                  </div>

                  {/* Rep Spec & Optional Starting Weight */}
                  <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex min-w-0 flex-col gap-1">
                      <label htmlFor={repModeId} className="text-xs font-semibold text-text">
                        Rep Target Mode
                      </label>
                      <select
                        id={repModeId}
                        data-testid={`slot-rep-mode-${dayIndex}-${slotIdx}`}
                        value={slot.targetRepSpec.kind}
                        disabled={disabled}
                        aria-invalid={repModeError !== undefined}
                        aria-describedby={describedBy(repModeId, repModeError)}
                        onChange={(event) => {
                          const nextKind = event.target.value as TargetRepSpec["kind"];
                          const nextSpec = defaultRepSpec(nextKind);
                          showRepSpec(nextSpec);
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            targetRepSpec: nextSpec,
                          }));
                        }}
                        className={controlClass(repModeError !== undefined, "bg-surface")}
                      >
                        <option value="rep_range">Rep Range</option>
                        <option value="total_rep_pool">Total Rep Pool</option>
                      </select>
                      <FieldError id={`${repModeId}-error`} message={repModeError} />
                    </div>

                    {slot.targetRepSpec.kind === "rep_range" ? (
                      <>
                        <TextField
                          id={fieldDomId(minKey)}
                          testId={`slot-min-reps-${dayIndex}-${slotIdx}`}
                          label="Min Reps"
                          background="bg-surface"
                          inputMode="numeric"
                          disabled={disabled}
                          value={form.text(minKey, String(slot.targetRepSpec.minReps))}
                          error={form.error(minKey)}
                          onBlur={() => form.blur(minKey)}
                          onChange={(text) => {
                            form.setText(minKey, text);
                            const reps = parseWholeNumber(text);
                            if (reps === null) {
                              return;
                            }
                            // Max reps is never rewritten; validation reports a clash.
                            updateSlotAt(slotIdx, (current) =>
                              current.targetRepSpec.kind === "rep_range"
                                ? {
                                    ...current,
                                    targetRepSpec: { ...current.targetRepSpec, minReps: reps },
                                  }
                                : current,
                            );
                          }}
                        />

                        <TextField
                          id={fieldDomId(maxKey)}
                          testId={`slot-max-reps-${dayIndex}-${slotIdx}`}
                          label="Max Reps"
                          background="bg-surface"
                          inputMode="numeric"
                          disabled={disabled}
                          value={form.text(maxKey, String(slot.targetRepSpec.maxReps))}
                          error={form.error(maxKey)}
                          onBlur={() => form.blur(maxKey)}
                          onChange={(text) => {
                            form.setText(maxKey, text);
                            const reps = parseWholeNumber(text);
                            if (reps === null) {
                              return;
                            }
                            updateSlotAt(slotIdx, (current) =>
                              current.targetRepSpec.kind === "rep_range"
                                ? {
                                    ...current,
                                    targetRepSpec: { ...current.targetRepSpec, maxReps: reps },
                                  }
                                : current,
                            );
                          }}
                        />
                      </>
                    ) : (
                      <TextField
                        id={fieldDomId(poolKey)}
                        testId={`slot-rep-pool-${dayIndex}-${slotIdx}`}
                        label="Total Rep Pool"
                        className="lg:col-span-2"
                        background="bg-surface"
                        inputMode="numeric"
                        disabled={disabled}
                        value={form.text(poolKey, String(slot.targetRepSpec.totalRepPool))}
                        error={form.error(poolKey)}
                        onBlur={() => form.blur(poolKey)}
                        onChange={(text) => {
                          form.setText(poolKey, text);
                          const pool = parseWholeNumber(text);
                          if (pool !== null) {
                            updateSlotAt(slotIdx, (current) => ({
                              ...current,
                              targetRepSpec: { kind: "total_rep_pool", totalRepPool: pool },
                            }));
                          }
                        }}
                      />
                    )}

                    <TextField
                      id={fieldDomId(weightKey)}
                      testId={`slot-starting-weight-${dayIndex}-${slotIdx}`}
                      label={`Starting Weight (${weightUnit})`}
                      background="bg-surface"
                      inputMode="decimal"
                      disabled={disabled}
                      value={form.text(weightKey, formatWeight(slot.startingWeightKg, weightUnit))}
                      error={form.error(weightKey)}
                      onBlur={() => form.blur(weightKey)}
                      placeholder="Optional"
                      hint="Optional — leave blank for Session 1 calibration"
                      onChange={(text) => {
                        form.setText(weightKey, text, weightUnit);
                        const typed = readTypedWeight(
                          text,
                          weightUnit,
                          savedSlot === undefined
                            ? undefined
                            : { kg: savedSlot.startingWeightKg, unit: savedSlot.weightUnit },
                        );
                        if (typed !== null) {
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            startingWeightKg: typed.kg,
                            weightUnit: typed.unit,
                          }));
                        }
                      }}
                    />
                  </div>

                  {/* Planned Warm-up Sets */}
                  <div className="rounded-md border border-border bg-surface p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-text">
                        Planned Warm-up Sets ({slot.plannedWarmups.length})
                      </span>
                      <button
                        type="button"
                        data-testid={`slot-add-warmup-${dayIndex}-${slotIdx}`}
                        disabled={disabled}
                        onClick={() => {
                          const nextWarmup = createWarmup(weightUnit);
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            plannedWarmups: [...current.plannedWarmups, nextWarmup],
                          }));
                        }}
                        className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
                      >
                        + Add Warm-up
                      </button>
                    </div>

                    {slot.plannedWarmups.length > 0 ? (
                      <div className="mt-2.5 flex flex-col gap-2">
                        {slot.plannedWarmups.map((warmup: DraftWarmup, warmupIdx) => {
                          const rowKey = warmupKey(warmup, warmupIdx);
                          const warmupField = (field: string): string =>
                            fieldKeys.warmup(slot.id, rowKey, field);
                          const wSetsKey = warmupField("sets");
                          const wRepsKey = warmupField("reps");
                          const wWeightKey = warmupField("weight_kg");
                          const savedWarmup = savedSlot?.plannedWarmups.find(
                            (item: DraftWarmup) => item.key === warmup.key,
                          );
                          const patchWarmup = (patch: Partial<DraftWarmup>): void => {
                            updateSlotAt(slotIdx, (current) => ({
                              ...current,
                              plannedWarmups: current.plannedWarmups.map((item, idx) =>
                                idx === warmupIdx ? { ...item, ...patch } : item,
                              ),
                            }));
                          };
                          return (
                            <div
                              key={rowKey}
                              data-testid={`slot-warmup-row-${dayIndex}-${slotIdx}-${warmupIdx}`}
                              className="grid items-start gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]"
                            >
                              <TextField
                                id={fieldDomId(wSetsKey)}
                                testId={`warmup-sets-${dayIndex}-${slotIdx}-${warmupIdx}`}
                                label="Sets"
                                inputMode="numeric"
                                disabled={disabled}
                                value={form.text(wSetsKey, String(warmup.sets))}
                                error={form.error(wSetsKey)}
                                onBlur={() => form.blur(wSetsKey)}
                                onChange={(text) => {
                                  form.setText(wSetsKey, text);
                                  const sets = parseWholeNumber(text);
                                  if (sets !== null) {
                                    patchWarmup({ sets });
                                  }
                                }}
                              />
                              <TextField
                                id={fieldDomId(wRepsKey)}
                                testId={`warmup-reps-${dayIndex}-${slotIdx}-${warmupIdx}`}
                                label="Reps"
                                inputMode="numeric"
                                disabled={disabled}
                                value={form.text(wRepsKey, String(warmup.reps))}
                                error={form.error(wRepsKey)}
                                onBlur={() => form.blur(wRepsKey)}
                                onChange={(text) => {
                                  form.setText(wRepsKey, text);
                                  const reps = parseWholeNumber(text);
                                  if (reps !== null) {
                                    patchWarmup({ reps });
                                  }
                                }}
                              />
                              <TextField
                                id={fieldDomId(wWeightKey)}
                                testId={`warmup-weight-${dayIndex}-${slotIdx}-${warmupIdx}`}
                                label={`Weight (${weightUnit}, optional)`}
                                inputMode="decimal"
                                disabled={disabled}
                                value={form.text(
                                  wWeightKey,
                                  formatWeight(warmup.weightKg, weightUnit),
                                )}
                                error={form.error(wWeightKey)}
                                onBlur={() => form.blur(wWeightKey)}
                                placeholder="Optional"
                                onChange={(text) => {
                                  form.setText(wWeightKey, text, weightUnit);
                                  const typed = readTypedWeight(
                                    text,
                                    weightUnit,
                                    savedWarmup === undefined
                                      ? undefined
                                      : {
                                          kg: savedWarmup.weightKg,
                                          unit: savedWarmup.weightUnit,
                                        },
                                  );
                                  if (typed !== null) {
                                    patchWarmup({ weightKg: typed.kg, weightUnit: typed.unit });
                                  }
                                }}
                              />
                              <button
                                type="button"
                                data-testid={`remove-warmup-${dayIndex}-${slotIdx}-${warmupIdx}`}
                                aria-label={`Remove warm-up ${warmupIdx + 1}`}
                                disabled={disabled}
                                onClick={() => {
                                  updateSlotAt(slotIdx, (current) => ({
                                    ...current,
                                    plannedWarmups: current.plannedWarmups.filter(
                                      (_, idx) => idx !== warmupIdx,
                                    ),
                                  }));
                                }}
                                className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text-muted transition-colors hover:border-danger hover:text-danger disabled:opacity-60 sm:mt-5"
                              >
                                Remove
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  {/* Step 4: Benchmark Toggle Guardrail & Program Comments */}
                  <div className="grid items-start gap-3 sm:grid-cols-2">
                    <div className="flex flex-col justify-center gap-1 rounded-md border border-border bg-surface p-3">
                      <label
                        htmlFor={benchmarkCheckboxId}
                        className={`inline-flex min-h-11 items-center gap-2.5 text-xs font-semibold ${
                          benchmarkEligibility.allowed && !disabled
                            ? "cursor-pointer text-text"
                            : "cursor-not-allowed text-text-muted"
                        }`}
                      >
                        <input
                          id={benchmarkCheckboxId}
                          data-testid={`slot-benchmark-checkbox-${dayIndex}-${slotIdx}`}
                          type="checkbox"
                          // A stored benchmark whose exercise is no longer eligible can be cleared.
                          checked={slot.isBenchmark}
                          disabled={
                            disabled || (!benchmarkEligibility.allowed && !slot.isBenchmark)
                          }
                          aria-invalid={benchmarkError !== undefined}
                          aria-describedby={describedBy(benchmarkCheckboxId, benchmarkError)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            updateSlotAt(slotIdx, (current) => ({
                              ...current,
                              isBenchmark: benchmarkEligibility.allowed ? checked : false,
                            }));
                          }}
                          className="h-4 w-4 accent-accent"
                        />
                        <span>Mark as Benchmark Slot</span>
                      </label>
                      <FieldError id={`${benchmarkCheckboxId}-error`} message={benchmarkError} />
                      {!benchmarkEligibility.allowed &&
                      benchmarkEligibility.reason !== undefined ? (
                        <p
                          data-testid={`slot-benchmark-reason-${dayIndex}-${slotIdx}`}
                          className="text-[11px] text-text-muted"
                        >
                          {benchmarkEligibility.reason}
                        </p>
                      ) : (
                        <p className="text-[11px] text-text-muted">
                          Tracked for end-of-mesocycle strength benchmarking.
                        </p>
                      )}
                    </div>

                    <TextField
                      id={fieldDomId(commentsKey)}
                      testId={`slot-comments-${dayIndex}-${slotIdx}`}
                      label="Program Comments / Cues"
                      background="bg-surface"
                      disabled={disabled}
                      value={slot.programComments}
                      error={form.error(commentsKey)}
                      placeholder="e.g. 3s eccentric, 2 min rest"
                      onChange={(programComments) => {
                        updateSlotAt(slotIdx, (current) => ({ ...current, programComments }));
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </article>
  );
}
