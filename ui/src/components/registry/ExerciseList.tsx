import type { ReactElement } from "react";
import type { MuscleGroup, ResolvedExercise, WeightUnit } from "@/api/types";
import { EquipmentProfileAccordion } from "@/components/registry/EquipmentProfileAccordion";
import { formatEnumLabel } from "@/components/registry/formatters";

export interface ExerciseListProps {
  readonly exercises: readonly ResolvedExercise[];
  readonly muscleGroups: readonly MuscleGroup[];
  readonly weightUnit: WeightUnit;
  readonly mutating?: boolean | undefined;
  readonly pendingArchiveId?: string | null | undefined;
  readonly onToggleArchive: (exercise: ResolvedExercise) => void | Promise<void>;
}

export function ExerciseList({
  exercises,
  muscleGroups,
  weightUnit,
  mutating = false,
  pendingArchiveId = null,
  onToggleArchive,
}: ExerciseListProps): ReactElement {
  const muscleNameById = new Map<string, string>(muscleGroups.map((mg) => [mg.id, mg.name]));

  return (
    <ul data-testid="registry-list" className="flex flex-col gap-3">
      {exercises.map((exercise) => {
        const primaryMuscleName =
          muscleNameById.get(exercise.primaryMuscleGroupId) ??
          (exercise.primaryMuscleGroupId.length > 0
            ? formatEnumLabel(exercise.primaryMuscleGroupId)
            : "Unassigned");
        const isPendingArchive = pendingArchiveId === exercise.exerciseRefId;
        const archiveDisabled = mutating || isPendingArchive;

        return (
          <li
            key={exercise.exerciseRefId}
            data-testid={`exercise-row-${exercise.exerciseRefId}`}
            className="rounded-lg border border-border bg-surface p-4 sm:p-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words text-base font-bold text-text">
                    {exercise.displayName}
                  </h2>

                  <span
                    data-testid={`exercise-tier-badge-${exercise.exerciseRefId}`}
                    className={
                      exercise.isCustom
                        ? "rounded border border-accent bg-surface-elevated px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-accent"
                        : "rounded border border-border bg-surface-elevated px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-text-muted"
                    }
                  >
                    {exercise.isCustom ? "Custom" : "Master"}
                  </span>

                  {exercise.isBenchmarkEligible ? (
                    <span className="rounded border border-success bg-surface px-2 py-0.5 text-[11px] font-semibold text-success">
                      Benchmark Eligible
                    </span>
                  ) : null}

                  {exercise.isArchived ? (
                    <span className="rounded border border-warning bg-surface px-2 py-0.5 text-[11px] font-semibold text-warning">
                      Archived
                    </span>
                  ) : null}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="rounded-md border border-border bg-surface-elevated px-2.5 py-1 font-semibold text-text">
                    Primary: {primaryMuscleName}
                  </span>

                  {exercise.secondaryMuscles.map((sec) => {
                    const secName =
                      muscleNameById.get(sec.muscleGroupId) ?? formatEnumLabel(sec.muscleGroupId);
                    const pct = Math.round(sec.volumeWeight * 100);
                    return (
                      <span
                        key={sec.muscleGroupId}
                        className="rounded-md border border-border bg-bg px-2.5 py-1 text-text-muted tabular-nums-metric"
                      >
                        {secName} ({pct}%)
                      </span>
                    );
                  })}

                  {exercise.equipmentCategory !== "unspecified" ? (
                    <span className="rounded-md border border-border bg-bg px-2.5 py-1 text-text-muted">
                      {formatEnumLabel(exercise.equipmentCategory)}
                    </span>
                  ) : null}

                  {exercise.movementPattern !== "unspecified" ? (
                    <span className="rounded-md border border-border bg-bg px-2.5 py-1 text-text-muted">
                      {formatEnumLabel(exercise.movementPattern)}
                    </span>
                  ) : null}
                </div>

                {exercise.biomechanicalProfile.trim().length > 0 ? (
                  <p className="mt-2 text-xs text-text-muted">{exercise.biomechanicalProfile}</p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  data-testid={`archive-toggle-${exercise.exerciseRefId}`}
                  disabled={archiveDisabled}
                  onClick={() => {
                    void onToggleArchive(exercise);
                  }}
                  className={
                    exercise.isArchived
                      ? "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-accent bg-surface-elevated px-3.5 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-text-inverse disabled:opacity-60"
                      : "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-warning hover:text-warning disabled:opacity-60"
                  }
                >
                  {isPendingArchive ? "Saving…" : exercise.isArchived ? "Restore" : "Archive"}
                </button>
              </div>
            </div>

            <EquipmentProfileAccordion exercise={exercise} weightUnit={weightUnit} />
          </li>
        );
      })}
    </ul>
  );
}
