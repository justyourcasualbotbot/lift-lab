import { type ReactElement, useState } from "react";
import type {
  EquipmentSetupAttributes,
  EquipmentSetupProfile,
  ExerciseStructuralType,
  IntensifierType,
  MuscleGroup,
  PlannedWarmupSet,
  ProgramExerciseSlot,
  ResolvedExercise,
  TargetRepSpec,
  WeightUnit,
  WorkoutSplitDay,
} from "@/api/types";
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

function parseOptionalNonNegativeNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return undefined;
  }
  return parsed;
}

function parsePositiveInt(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return parsed;
}

export interface SplitDayEditorProps {
  readonly day: WorkoutSplitDay;
  readonly dayIndex: number;
  readonly totalDays: number;
  readonly muscleGroups: readonly MuscleGroup[];
  readonly catalogSlice: CatalogExerciseSlice;
  readonly weightUnit: WeightUnit;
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
  weightUnit,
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
  const [warmupKeysBySlotId, setWarmupKeysBySlotId] = useState<
    Readonly<Record<string, readonly string[]>>
  >(() => {
    const initial: Record<string, readonly string[]> = {};
    for (const slot of day.slots) {
      initial[slot.id] = slot.plannedWarmups.map(() => createClientId("wu"));
    }
    return initial;
  });

  const supersetGroupCounts = new Map<string, number>();
  for (const slot of day.slots) {
    if (
      slot.structuralType === "superset" &&
      slot.supersetGroupId !== undefined &&
      slot.supersetGroupId.trim().length > 0
    ) {
      const key = slot.supersetGroupId.trim();
      supersetGroupCounts.set(key, (supersetGroupCounts.get(key) ?? 0) + 1);
    }
  }

  const updateSlotAt = (
    slotIdx: number,
    updater: (current: ProgramExerciseSlot) => ProgramExerciseSlot,
  ): void => {
    const nextSlots = day.slots.map((slot, idx) =>
      idx === slotIdx ? { ...updater(slot), orderIndex: idx } : { ...slot, orderIndex: idx },
    );
    onChange({
      ...day,
      slots: nextSlots,
    });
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
    const targetIdx = slotIdx + direction;
    if (targetIdx < 0 || targetIdx >= day.slots.length) {
      return;
    }
    const copy = [...day.slots];
    const current = copy[slotIdx];
    const swapped = copy[targetIdx];
    if (current === undefined || swapped === undefined) {
      return;
    }
    copy[slotIdx] = swapped;
    copy[targetIdx] = current;
    onChange({
      ...day,
      slots: copy.map((slot, idx) => ({ ...slot, orderIndex: idx })),
    });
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

  const dayNameInputId = `split-day-name-${day.id}`;

  return (
    <article
      data-testid={`split-day-card-${dayIndex}`}
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 sm:p-5"
    >
      {/* Split Day Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <span className="rounded bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-accent tabular-nums-metric">
              Day {dayIndex + 1}
            </span>
            <label htmlFor={dayNameInputId} className="text-xs font-semibold text-text-muted">
              Split Day Name
            </label>
          </div>
          <input
            id={dayNameInputId}
            data-testid={`split-day-name-${dayIndex}`}
            type="text"
            value={day.name}
            disabled={disabled}
            onChange={(event) =>
              onChange({
                ...day,
                name: event.target.value,
              })
            }
            placeholder="e.g. Lower A — Quad Focus"
            className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm font-medium text-text placeholder:text-text-muted disabled:opacity-60"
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
            type="button"
            data-testid={`add-slot-btn-${dayIndex}`}
            disabled={disabled}
            onClick={handleAddSlot}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-accent bg-surface-elevated px-3.5 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-text-inverse disabled:opacity-60"
          >
            + Add Exercise Slot
          </button>
        </div>

        {day.slots.length === 0 ? (
          <div className="rounded-md border border-border bg-bg p-4 text-center text-xs text-text-muted">
            No exercise slots on this day yet. Click &ldquo;+ Add Exercise Slot&rdquo; to begin.
          </div>
        ) : (
          <ol className="flex flex-col gap-3">
            {day.slots.map((slot, slotIdx) => {
              const resolvedExercise = exerciseByRefId.get(slot.exerciseRefId);
              const selectedMuscleId =
                muscleFilterBySlotId[slot.id] ?? resolvedExercise?.primaryMuscleGroupId ?? "";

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

              const isSetupExpanded = expandedSlotIds.includes(slot.id);
              const benchmarkEligibility = getBenchmarkEligibilityState(slot, resolvedExercise);

              const supersetKey = slot.supersetGroupId?.trim() ?? "";
              const supersetPairCount =
                slot.structuralType === "superset" && supersetKey.length > 0
                  ? (supersetGroupCounts.get(supersetKey) ?? 0)
                  : 0;

              const setupChipText =
                selectedProfile !== undefined
                  ? `Setup: ${selectedProfile.profileName} · ${formatLoadIncrement(selectedProfile.loadIncrementKg, weightUnit)}`
                  : resolvedExercise !== undefined
                    ? "Setup: None saved"
                    : "Setup: Pick exercise first";

              const setupAttributes =
                selectedProfile !== undefined
                  ? summarizeSetupAttributes(selectedProfile.attributes)
                  : [];

              const muscleSelectId = `slot-muscle-${day.id}-${slot.id}`;
              const exerciseSelectId = `slot-exercise-${day.id}-${slot.id}`;
              const profileSelectId = `slot-profile-${day.id}-${slot.id}`;
              const structuralSelectId = `slot-structural-${day.id}-${slot.id}`;
              const supersetGroupInputId = `slot-superset-${day.id}-${slot.id}`;
              const intensifierSelectId = `slot-intensifier-${day.id}-${slot.id}`;
              const targetSetsId = `slot-sets-${day.id}-${slot.id}`;
              const repModeId = `slot-rep-mode-${day.id}-${slot.id}`;
              const minRepsId = `slot-min-reps-${day.id}-${slot.id}`;
              const maxRepsId = `slot-max-reps-${day.id}-${slot.id}`;
              const repPoolId = `slot-rep-pool-${day.id}-${slot.id}`;
              const startingWeightId = `slot-start-weight-${day.id}-${slot.id}`;
              const benchmarkCheckboxId = `slot-benchmark-${day.id}-${slot.id}`;
              const commentsId = `slot-comments-${day.id}-${slot.id}`;

              return (
                <li
                  key={slot.id}
                  data-testid={`slot-card-${dayIndex}-${slotIdx}`}
                  className="flex flex-col gap-3 rounded-md border border-border bg-bg p-3.5"
                >
                  {/* Slot Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-text tabular-nums-metric">
                        #{slotIdx + 1}
                      </span>
                      <span className="text-sm font-bold text-text">
                        {resolvedExercise?.displayName ?? "Unassigned Exercise Slot"}
                      </span>
                      {slot.structuralType === "superset" && supersetKey.length > 0 ? (
                        <span
                          data-testid={`slot-superset-badge-${dayIndex}-${slotIdx}`}
                          className="rounded-full border border-accent bg-surface-elevated px-2.5 py-0.5 text-[11px] font-semibold text-accent"
                        >
                          Superset {supersetKey}
                          {supersetPairCount > 1 ? ` · Paired (${supersetPairCount})` : ""}
                        </span>
                      ) : null}
                      {benchmarkEligibility.allowed && slot.isBenchmark ? (
                        <span className="rounded-full border border-success bg-surface-elevated px-2 py-0.5 text-[11px] font-semibold text-success">
                          Benchmark
                        </span>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`move-slot-up-${dayIndex}-${slotIdx}`}
                        disabled={disabled || slotIdx === 0}
                        onClick={() => handleMoveSlot(slotIdx, -1)}
                        aria-label={`Move slot ${slotIdx + 1} up`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-2 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        data-testid={`move-slot-down-${dayIndex}-${slotIdx}`}
                        disabled={disabled || slotIdx >= day.slots.length - 1}
                        onClick={() => handleMoveSlot(slotIdx, 1)}
                        aria-label={`Move slot ${slotIdx + 1} down`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-2 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                      >
                        ↓
                      </button>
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
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-3 text-sm text-text disabled:opacity-60"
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
                        onChange={(event) => {
                          const nextExerciseRefId = event.target.value;
                          const nextResolved = exerciseByRefId.get(nextExerciseRefId);
                          const defaultProfile =
                            nextExerciseRefId.length > 0
                              ? selectDefaultEquipmentProfile(catalogSlice, nextExerciseRefId)
                              : undefined;
                          const nextTargets =
                            selectedMuscleId.length > 0 &&
                            !day.targetMuscleGroupIds.includes(selectedMuscleId)
                              ? [...day.targetMuscleGroupIds, selectedMuscleId]
                              : day.targetMuscleGroupIds;
                          const nextSlots = day.slots.map((item, idx) =>
                            idx === slotIdx
                              ? {
                                  ...item,
                                  orderIndex: idx,
                                  exerciseRefId: nextExerciseRefId,
                                  equipmentProfileId: defaultProfile?.id,
                                  isBenchmark:
                                    nextResolved?.isBenchmarkEligible === true
                                      ? item.isBenchmark
                                      : false,
                                }
                              : { ...item, orderIndex: idx },
                          );
                          onChange({
                            ...day,
                            targetMuscleGroupIds: nextTargets,
                            slots: nextSlots,
                          });
                        }}
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-3 text-sm text-text disabled:opacity-60"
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
                    </div>
                  </div>

                  {/* Step 2: Auto-Populated Collapsed Equipment Setup Profile */}
                  <div className="rounded-md border border-border bg-surface p-2.5">
                    <button
                      type="button"
                      data-testid={`slot-setup-toggle-${dayIndex}-${slotIdx}`}
                      aria-expanded={isSetupExpanded}
                      disabled={disabled || resolvedExercise === undefined}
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
                            onChange={(event) => {
                              const nextProfileId = event.target.value;
                              updateSlotAt(slotIdx, (current) => ({
                                ...current,
                                equipmentProfileId:
                                  nextProfileId.length > 0 ? nextProfileId : undefined,
                              }));
                            }}
                            className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-xs text-text disabled:opacity-60"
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
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex flex-col gap-1">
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
                        onChange={(event) => {
                          const nextType = event.target.value as ExerciseStructuralType;
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            structuralType: nextType,
                            supersetGroupId:
                              nextType === "superset"
                                ? current.supersetGroupId &&
                                  current.supersetGroupId.trim().length > 0
                                  ? current.supersetGroupId
                                  : "A"
                                : undefined,
                            isBenchmark: nextType === "standard" ? current.isBenchmark : false,
                          }));
                        }}
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text disabled:opacity-60"
                      >
                        {STRUCTURAL_TYPES.map((st) => (
                          <option key={st} value={st}>
                            {formatEnumLabel(st)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {slot.structuralType === "superset" ? (
                      <div className="flex flex-col gap-1">
                        <label
                          htmlFor={supersetGroupInputId}
                          className="text-xs font-semibold text-text"
                        >
                          Superset Group ID
                        </label>
                        <input
                          id={supersetGroupInputId}
                          data-testid={`slot-superset-group-${dayIndex}-${slotIdx}`}
                          type="text"
                          value={slot.supersetGroupId ?? ""}
                          disabled={disabled}
                          onChange={(event) => {
                            const nextVal = event.target.value;
                            updateSlotAt(slotIdx, (current) => ({
                              ...current,
                              supersetGroupId: nextVal.trim().length > 0 ? nextVal : undefined,
                            }));
                          }}
                          placeholder="e.g. A, B"
                          className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text placeholder:text-text-muted disabled:opacity-60"
                        />
                      </div>
                    ) : null}

                    <div className="flex flex-col gap-1">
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
                        onChange={(event) => {
                          const nextIntensifier = event.target.value as IntensifierType;
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            defaultIntensifier: nextIntensifier,
                            isBenchmark: nextIntensifier === "none" ? current.isBenchmark : false,
                          }));
                        }}
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text disabled:opacity-60"
                      >
                        {INTENSIFIER_TYPES.map((intensifier) => (
                          <option key={intensifier} value={intensifier}>
                            {formatEnumLabel(intensifier)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label htmlFor={targetSetsId} className="text-xs font-semibold text-text">
                        Working Sets
                      </label>
                      <input
                        id={targetSetsId}
                        data-testid={`slot-target-sets-${dayIndex}-${slotIdx}`}
                        type="number"
                        min={1}
                        max={20}
                        step={1}
                        value={slot.targetSets}
                        disabled={disabled}
                        onChange={(event) => {
                          const nextSets = parsePositiveInt(event.target.value, 1);
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            targetSets: nextSets,
                          }));
                        }}
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text tabular-nums-metric disabled:opacity-60"
                      />
                    </div>
                  </div>

                  {/* Rep Spec & Optional Starting Weight */}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex flex-col gap-1">
                      <label htmlFor={repModeId} className="text-xs font-semibold text-text">
                        Rep Target Mode
                      </label>
                      <select
                        id={repModeId}
                        data-testid={`slot-rep-mode-${dayIndex}-${slotIdx}`}
                        value={slot.targetRepSpec.kind}
                        disabled={disabled}
                        onChange={(event) => {
                          const nextKind = event.target.value as TargetRepSpec["kind"];
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            targetRepSpec:
                              nextKind === "total_rep_pool"
                                ? { kind: "total_rep_pool", totalRepPool: 30 }
                                : { kind: "rep_range", minReps: 6, maxReps: 10 },
                          }));
                        }}
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text disabled:opacity-60"
                      >
                        <option value="rep_range">Rep Range</option>
                        <option value="total_rep_pool">Total Rep Pool</option>
                      </select>
                    </div>

                    {slot.targetRepSpec.kind === "rep_range" ? (
                      <>
                        <div className="flex flex-col gap-1">
                          <label htmlFor={minRepsId} className="text-xs font-semibold text-text">
                            Min Reps
                          </label>
                          <input
                            id={minRepsId}
                            data-testid={`slot-min-reps-${dayIndex}-${slotIdx}`}
                            type="number"
                            min={1}
                            max={100}
                            value={slot.targetRepSpec.minReps}
                            disabled={disabled}
                            onChange={(event) => {
                              const nextMin = parsePositiveInt(event.target.value, 1);
                              updateSlotAt(slotIdx, (current) => {
                                const currentMax =
                                  current.targetRepSpec.kind === "rep_range"
                                    ? current.targetRepSpec.maxReps
                                    : nextMin;
                                return {
                                  ...current,
                                  targetRepSpec: {
                                    kind: "rep_range",
                                    minReps: nextMin,
                                    maxReps: Math.max(nextMin, currentMax),
                                  },
                                };
                              });
                            }}
                            className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text tabular-nums-metric disabled:opacity-60"
                          />
                        </div>

                        <div className="flex flex-col gap-1">
                          <label htmlFor={maxRepsId} className="text-xs font-semibold text-text">
                            Max Reps
                          </label>
                          <input
                            id={maxRepsId}
                            data-testid={`slot-max-reps-${dayIndex}-${slotIdx}`}
                            type="number"
                            min={1}
                            max={100}
                            value={slot.targetRepSpec.maxReps}
                            disabled={disabled}
                            onChange={(event) => {
                              const nextMax = parsePositiveInt(event.target.value, 1);
                              updateSlotAt(slotIdx, (current) => {
                                const currentMin =
                                  current.targetRepSpec.kind === "rep_range"
                                    ? current.targetRepSpec.minReps
                                    : 1;
                                return {
                                  ...current,
                                  targetRepSpec: {
                                    kind: "rep_range",
                                    minReps: currentMin,
                                    maxReps: nextMax,
                                  },
                                };
                              });
                            }}
                            className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text tabular-nums-metric disabled:opacity-60"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col gap-1 sm:col-span-1 lg:col-span-2">
                        <label htmlFor={repPoolId} className="text-xs font-semibold text-text">
                          Total Rep Pool
                        </label>
                        <input
                          id={repPoolId}
                          data-testid={`slot-rep-pool-${dayIndex}-${slotIdx}`}
                          type="number"
                          min={1}
                          max={200}
                          value={slot.targetRepSpec.totalRepPool}
                          disabled={disabled}
                          onChange={(event) => {
                            const nextPool = parsePositiveInt(event.target.value, 1);
                            updateSlotAt(slotIdx, (current) => ({
                              ...current,
                              targetRepSpec: { kind: "total_rep_pool", totalRepPool: nextPool },
                            }));
                          }}
                          className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text tabular-nums-metric disabled:opacity-60"
                        />
                      </div>
                    )}

                    <div className="flex flex-col gap-1">
                      <label htmlFor={startingWeightId} className="text-xs font-semibold text-text">
                        Starting Weight (kg)
                      </label>
                      <input
                        id={startingWeightId}
                        data-testid={`slot-starting-weight-${dayIndex}-${slotIdx}`}
                        type="number"
                        min={0}
                        step="0.5"
                        value={
                          slot.startingWeightKg !== undefined ? String(slot.startingWeightKg) : ""
                        }
                        disabled={disabled}
                        onChange={(event) => {
                          const parsed = parseOptionalNonNegativeNumber(event.target.value);
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            startingWeightKg: parsed,
                          }));
                        }}
                        placeholder="Optional"
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-2.5 text-xs text-text placeholder:text-text-muted tabular-nums-metric disabled:opacity-60"
                      />
                      <span className="text-[11px] text-text-muted">
                        Optional — leave blank for Session 1 calibration
                      </span>
                    </div>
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
                          const nextWarmup: PlannedWarmupSet = {
                            sets: 1,
                            reps: 8,
                            weightUnit: "kg",
                          };
                          setWarmupKeysBySlotId((prev) => ({
                            ...prev,
                            [slot.id]: [...(prev[slot.id] ?? []), createClientId("wu")],
                          }));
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
                        {slot.plannedWarmups.map((warmup, warmupIdx) => {
                          const warmupKey =
                            warmupKeysBySlotId[slot.id]?.[warmupIdx] ??
                            `${slot.id}-w-${warmup.sets}-${warmup.reps}-${warmup.weightKg ?? "opt"}`;
                          const wSetsId = `warmup-sets-${slot.id}-${warmupKey}`;
                          const wRepsId = `warmup-reps-${slot.id}-${warmupKey}`;
                          const wWeightId = `warmup-weight-${slot.id}-${warmupKey}`;
                          return (
                            <div
                              key={warmupKey}
                              data-testid={`slot-warmup-row-${dayIndex}-${slotIdx}-${warmupIdx}`}
                              className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]"
                            >
                              <div className="flex flex-col gap-1">
                                <label
                                  htmlFor={wSetsId}
                                  className="text-[11px] font-medium text-text-muted"
                                >
                                  Sets
                                </label>
                                <input
                                  id={wSetsId}
                                  type="number"
                                  min={1}
                                  max={10}
                                  value={warmup.sets}
                                  disabled={disabled}
                                  onChange={(event) => {
                                    const nextSets = parsePositiveInt(event.target.value, 1);
                                    updateSlotAt(slotIdx, (current) => ({
                                      ...current,
                                      plannedWarmups: current.plannedWarmups.map((item, idx) =>
                                        idx === warmupIdx ? { ...item, sets: nextSets } : item,
                                      ),
                                    }));
                                  }}
                                  className="min-h-11 w-full rounded-md border border-border bg-bg px-2.5 text-xs text-text tabular-nums-metric"
                                />
                              </div>

                              <div className="flex flex-col gap-1">
                                <label
                                  htmlFor={wRepsId}
                                  className="text-[11px] font-medium text-text-muted"
                                >
                                  Reps
                                </label>
                                <input
                                  id={wRepsId}
                                  type="number"
                                  min={1}
                                  max={50}
                                  value={warmup.reps}
                                  disabled={disabled}
                                  onChange={(event) => {
                                    const nextReps = parsePositiveInt(event.target.value, 1);
                                    updateSlotAt(slotIdx, (current) => ({
                                      ...current,
                                      plannedWarmups: current.plannedWarmups.map((item, idx) =>
                                        idx === warmupIdx ? { ...item, reps: nextReps } : item,
                                      ),
                                    }));
                                  }}
                                  className="min-h-11 w-full rounded-md border border-border bg-bg px-2.5 text-xs text-text tabular-nums-metric"
                                />
                              </div>

                              <div className="flex flex-col gap-1">
                                <label
                                  htmlFor={wWeightId}
                                  className="text-[11px] font-medium text-text-muted"
                                >
                                  Weight (kg, optional)
                                </label>
                                <input
                                  id={wWeightId}
                                  type="number"
                                  min={0}
                                  step="0.5"
                                  value={
                                    warmup.weightKg !== undefined ? String(warmup.weightKg) : ""
                                  }
                                  disabled={disabled}
                                  onChange={(event) => {
                                    const parsedWeight = parseOptionalNonNegativeNumber(
                                      event.target.value,
                                    );
                                    updateSlotAt(slotIdx, (current) => ({
                                      ...current,
                                      plannedWarmups: current.plannedWarmups.map((item, idx) =>
                                        idx === warmupIdx
                                          ? {
                                              ...item,
                                              weightKg: parsedWeight,
                                              weightUnit: "kg",
                                            }
                                          : item,
                                      ),
                                    }));
                                  }}
                                  placeholder="Optional"
                                  className="min-h-11 w-full rounded-md border border-border bg-bg px-2.5 text-xs text-text placeholder:text-text-muted tabular-nums-metric"
                                />
                              </div>

                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => {
                                  setWarmupKeysBySlotId((prev) => ({
                                    ...prev,
                                    [slot.id]: (prev[slot.id] ?? []).filter(
                                      (_, idx) => idx !== warmupIdx,
                                    ),
                                  }));
                                  updateSlotAt(slotIdx, (current) => ({
                                    ...current,
                                    plannedWarmups: current.plannedWarmups.filter(
                                      (_, idx) => idx !== warmupIdx,
                                    ),
                                  }));
                                }}
                                className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text-muted transition-colors hover:border-danger hover:text-danger"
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
                  <div className="grid gap-3 sm:grid-cols-2">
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
                          checked={benchmarkEligibility.allowed && slot.isBenchmark}
                          disabled={disabled || !benchmarkEligibility.allowed}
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

                    <div className="flex flex-col gap-1">
                      <label htmlFor={commentsId} className="text-xs font-semibold text-text">
                        Program Comments / Cues
                      </label>
                      <input
                        id={commentsId}
                        data-testid={`slot-comments-${dayIndex}-${slotIdx}`}
                        type="text"
                        value={slot.programComments}
                        disabled={disabled}
                        onChange={(event) => {
                          const nextComments = event.target.value;
                          updateSlotAt(slotIdx, (current) => ({
                            ...current,
                            programComments: nextComments,
                          }));
                        }}
                        placeholder="e.g. 3s eccentric, 2 min rest"
                        className="min-h-11 w-full rounded-md border border-border bg-surface px-3 text-xs text-text placeholder:text-text-muted disabled:opacity-60"
                      />
                    </div>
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
