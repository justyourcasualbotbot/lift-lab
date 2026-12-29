import { type ReactElement, useState } from "react";
import type { Program } from "@/api/types";
import {
  computeLocalPlannedBalance,
  MuscleBalanceStrip,
} from "@/components/programs/MuscleBalanceStrip";
import {
  countSets,
  dayCardLine,
  formatSetTarget,
  formatStartingWeight,
  plural,
  splitDayName,
} from "@/components/programs/planSummary";
import {
  formatEnumLabel,
  useCatalogSelector,
  useShellSelector,
} from "@/components/registry/formatters";
import { Badge } from "@/components/ui/Badge";
import { PeekCarousel, PeekItem } from "@/components/ui/PeekCarousel";
import { selectResolvedExercises } from "@/stores/catalogStore";

/** One program to read: its split days, the exercises of a day, and the weekly guardrails. */
export function ProgramPreview({
  program,
  action,
}: {
  readonly program: Program;
  readonly action: ReactElement;
}): ReactElement {
  const muscleGroups = useCatalogSelector((state) => state.muscleGroups);
  const masterExercises = useCatalogSelector((state) => state.masterExercises);
  const overlays = useCatalogSelector((state) => state.overlays);
  const equipmentProfiles = useCatalogSelector((state) => state.equipmentProfiles);
  const pinnedNotes = useCatalogSelector((state) => state.pinnedNotes);
  const weightUnit = useShellSelector((state) => state.weightUnit);
  const [selectedDayId, setSelectedDayId] = useState<string | null>(null);

  const exercises = selectResolvedExercises(
    { masterExercises, overlays, equipmentProfiles, pinnedNotes },
    { includeArchived: true },
  );
  const exerciseById = new Map(exercises.map((exercise) => [exercise.exerciseRefId, exercise]));
  const muscleNameById = new Map(muscleGroups.map((mg) => [mg.id, mg.name]));
  const balance = computeLocalPlannedBalance(program, muscleGroups, exercises);

  const days = program.splitDays;
  const day = days.find((item) => item.id === selectedDayId) ?? days[0];
  const cycle = program.activeMesocycle;

  return (
    <section
      data-testid="program-preview"
      aria-labelledby="program-preview-heading"
      className="flex flex-col gap-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h2
              id="program-preview-heading"
              tabIndex={-1}
              className="break-words text-lg font-bold tracking-tight"
            >
              {program.name}
            </h2>
            <Badge tone={program.status === "active" ? "success" : "neutral"}>
              {formatEnumLabel(program.status)}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-text-muted tabular-nums">
            {plural(days.length, "split day")}
            {cycle !== undefined
              ? ` · Cycle ${cycle.cycleNumber} · ${formatEnumLabel(cycle.currentPhase)} phase`
              : ""}
          </p>
        </div>
        {action}
      </div>

      {days.length > 0 ? (
        <PeekCarousel label="Split days" testId="preview-day-carousel">
          {days.map((item, index) => (
            <PeekItem
              key={item.id}
              testId={`preview-day-${index}`}
              active={item.id === day?.id}
              onSelect={() => setSelectedDayId(item.id)}
              kicker={`Day ${index + 1}`}
              title={splitDayName(item.name).title}
              sub={dayCardLine(item.name, item.slots)}
            />
          ))}
        </PeekCarousel>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)] lg:items-start lg:gap-6">
        <div className="card @container overflow-hidden">
          {day === undefined ? (
            <p className="px-4 py-6 text-center text-xs text-text-muted">
              This program has no split days yet.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 bg-surface-2 px-4 py-3 lg:px-5">
                <div className="min-w-0">
                  <h3 className="break-words text-sm font-bold">{day.name}</h3>
                  <p className="text-[11px] text-text-muted tabular-nums">
                    {plural(day.slots.length, "exercise")} ·{" "}
                    {plural(countSets(day.slots), "working set")}
                  </p>
                </div>
                <span className="shrink-0 text-[11px] text-text-muted">Sets × Reps · Load</span>
              </div>
              {day.slots.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-text-muted">
                  No exercises on this day yet.
                </p>
              ) : (
                <ol data-testid="preview-slots" className="divide-y divide-divider">
                  {day.slots.map((slot) => {
                    const exercise = exerciseById.get(slot.exerciseRefId);
                    const notes = [
                      muscleNameById.get(exercise?.primaryMuscleGroupId ?? "") ?? "Unassigned",
                      ...(slot.supersetGroupId !== undefined
                        ? [`Superset ${slot.supersetGroupId}`]
                        : slot.structuralType !== "standard"
                          ? [formatEnumLabel(slot.structuralType)]
                          : []),
                      ...(slot.defaultIntensifier !== "none" &&
                      slot.defaultIntensifier !== "unspecified"
                        ? [formatEnumLabel(slot.defaultIntensifier)]
                        : []),
                      ...(slot.isBenchmark ? ["Benchmark"] : []),
                    ];
                    const weight = formatStartingWeight(slot, weightUnit);
                    return (
                      <li
                        key={slot.id}
                        className="flex items-center justify-between gap-3 px-4 py-3.5 text-xs @lg:grid @lg:grid-cols-[minmax(0,1fr)_7rem_6rem] lg:px-5"
                      >
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold">
                            {exercise?.displayName ?? "Unknown exercise"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-text-muted">{notes.join(" · ")}</p>
                        </div>
                        <div className="shrink-0 text-right font-semibold tabular-nums-metric @lg:contents">
                          <p className="@lg:text-left">{formatSetTarget(slot)}</p>
                          <p className="text-text-muted @lg:text-text">{weight || "—"}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          )}
        </div>

        <div className="lg:sticky lg:top-8">
          <MuscleBalanceStrip balance={balance} muscleGroups={muscleGroups} />
        </div>
      </div>
    </section>
  );
}
