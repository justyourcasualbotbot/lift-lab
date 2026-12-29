import { type CSSProperties, type ReactElement, useState } from "react";
import type { MuscleGroup, ResolvedExercise, WeightUnit } from "@/api/types";
import { EYEBROW_CLASS, SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { EquipmentProfileAccordion } from "@/components/registry/EquipmentProfileAccordion";
import { formatEnumLabel } from "@/components/registry/formatters";
import { useViewportClass } from "@/components/shell/viewportClass";
import { Badge } from "@/components/ui/Badge";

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
  const viewport = useViewportClass();
  const [openId, setOpenId] = useState<string | null>(null);
  const muscleNameById = new Map<string, string>(muscleGroups.map((mg) => [mg.id, mg.name]));

  // On the desktop the panel is a column of its own, so one exercise is always open.
  const shownId = exercises.some((exercise) => exercise.exerciseRefId === openId)
    ? openId
    : viewport === "desktop"
      ? exercises[0]?.exerciseRefId
      : null;

  return (
    <ul
      data-testid="registry-list"
      className="card master-detail divide-y divide-divider"
      style={{ "--rows": exercises.length } as CSSProperties}
    >
      {exercises.map((exercise) => {
        const id = exercise.exerciseRefId;
        const primaryMuscleName =
          muscleNameById.get(exercise.primaryMuscleGroupId) ??
          (exercise.primaryMuscleGroupId.length > 0
            ? formatEnumLabel(exercise.primaryMuscleGroupId)
            : "Unassigned");
        const isPendingArchive = pendingArchiveId === id;
        const kind = [
          primaryMuscleName,
          ...(exercise.equipmentCategory !== "unspecified"
            ? [formatEnumLabel(exercise.equipmentCategory)]
            : []),
        ].join(" · ");
        const open = shownId === id;

        return (
          <li key={id} data-testid={`exercise-row-${id}`}>
            <EquipmentProfileAccordion
              exercise={exercise}
              weightUnit={weightUnit}
              open={open}
              onToggle={() => setOpenId(open && viewport !== "desktop" ? null : id)}
              onUse={() => setOpenId(id)}
              heading={
                <>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-words text-sm font-semibold">
                      {exercise.displayName}
                    </span>
                    {exercise.isCustom ? <Badge>Custom</Badge> : null}
                    {exercise.isArchived ? <Badge>Archived</Badge> : null}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-text-muted">{kind}</span>
                </>
              }
              details={
                <section aria-label={`About ${exercise.displayName}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={EYEBROW_CLASS}>{kind}</p>
                      <h2 className="mt-0.5 break-words text-lg font-bold tracking-tight">
                        {exercise.displayName}
                      </h2>
                    </div>
                    <button
                      type="button"
                      data-testid={`archive-toggle-${id}`}
                      disabled={mutating || isPendingArchive}
                      onClick={() => {
                        void onToggleArchive(exercise);
                      }}
                      className={`shrink-0 ${SECONDARY_BUTTON_CLASS}`}
                    >
                      {isPendingArchive ? "Saving…" : exercise.isArchived ? "Restore" : "Archive"}
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <Badge>{primaryMuscleName} (main)</Badge>
                    {exercise.secondaryMuscles.map((secondary) => (
                      <Badge key={secondary.muscleGroupId}>
                        {muscleNameById.get(secondary.muscleGroupId) ??
                          formatEnumLabel(secondary.muscleGroupId)}{" "}
                        ({Math.round(secondary.volumeWeight * 100)}%)
                      </Badge>
                    ))}
                    {exercise.movementPattern !== "unspecified" ? (
                      <Badge>{formatEnumLabel(exercise.movementPattern)}</Badge>
                    ) : null}
                    {exercise.isBenchmarkEligible ? <Badge>Benchmark Eligible</Badge> : null}
                  </div>

                  {exercise.biomechanicalProfile.trim().length > 0 ? (
                    <p className="mt-3 text-xs text-text-muted">
                      {exercise.biomechanicalProfile.replaceAll("_", " ")}
                    </p>
                  ) : null}
                </section>
              }
            />
          </li>
        );
      })}
    </ul>
  );
}
