import { type ReactElement, useState } from "react";
import type { CatalogApiError } from "@/api/errorMap";
import type {
  MuscleGroup,
  MuscleGroupBalanceState,
  MuscleGuardrailStatus,
  Program,
  ResolvedExercise,
} from "@/api/types";
import { CatalogErrorAlert } from "@/components/registry/formatters";

const DEFAULT_MIN_FREQ_PER_WEEK = 2;
const DEFAULT_MAX_FREQ_PER_WEEK = 4;
const DEFAULT_MIN_EFFECTIVE_SETS = 6.0;
const DEFAULT_MAX_EFFECTIVE_SETS = 20.0;
const DEFAULT_APPROACHING_RATIO = 0.85;
const BAR_SCALE_MAX_SETS = 20.0;
const BAR_SVG_WIDTH = 200;
const BAR_SVG_HEIGHT = 10;

export function formatGuardrailStatusLabel(status: MuscleGuardrailStatus): string {
  switch (status) {
    case "under_trained":
      return "Under-trained";
    case "optimal":
      return "Optimal";
    case "approaching_limit":
      return "Approaching Limit";
    case "over_trained":
      return "Over-trained";
    case "unspecified":
      return "Unspecified";
  }
}

function guardrailBadgeClasses(status: MuscleGuardrailStatus): string {
  switch (status) {
    case "optimal":
      return "border-success text-success bg-surface-elevated";
    case "approaching_limit":
      return "border-warning text-warning bg-surface-elevated";
    case "over_trained":
      return "border-danger text-danger bg-surface-elevated";
    case "under_trained":
      return "border-info text-info bg-surface-elevated";
    case "unspecified":
      return "border-border text-text-muted bg-surface-elevated";
  }
}

function guardrailBarFillClass(status: MuscleGuardrailStatus): string {
  switch (status) {
    case "optimal":
      return "fill-success";
    case "approaching_limit":
      return "fill-warning";
    case "over_trained":
      return "fill-danger";
    case "under_trained":
      return "fill-info";
    case "unspecified":
      return "fill-text-muted";
  }
}

function formatOneDecimal(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.0";
  }
  return (Math.round(value * 10) / 10).toFixed(1);
}

interface LocalGuardrailAssessment {
  readonly status: MuscleGuardrailStatus;
  readonly reason: string;
}

function classifyLocalGuardrail(
  sessions7d: number,
  effectiveSets7d: number,
  minFreq: number,
  maxFreq: number,
): LocalGuardrailAssessment {
  const overSets = effectiveSets7d > DEFAULT_MAX_EFFECTIVE_SETS;
  const overFreq = sessions7d > maxFreq;
  if (overSets || overFreq) {
    const clauses: string[] = [];
    if (overSets) {
      clauses.push(
        `Effective sets (${formatOneDecimal(effectiveSets7d)}) exceed weekly maximum (${formatOneDecimal(DEFAULT_MAX_EFFECTIVE_SETS)})`,
      );
    }
    if (overFreq) {
      clauses.push(`Weekly frequency (${sessions7d} sessions) exceeds maximum (${maxFreq})`);
    }
    return { status: "over_trained", reason: clauses.join("; ") };
  }

  const approachingSets = effectiveSets7d >= DEFAULT_MAX_EFFECTIVE_SETS * DEFAULT_APPROACHING_RATIO;
  const atMaxFreq =
    sessions7d === maxFreq && maxFreq > minFreq && effectiveSets7d >= DEFAULT_MIN_EFFECTIVE_SETS;
  if (approachingSets || atMaxFreq) {
    const clauses: string[] = [];
    if (approachingSets) {
      clauses.push(
        `Effective sets (${formatOneDecimal(effectiveSets7d)}) are approaching weekly maximum (${formatOneDecimal(DEFAULT_MAX_EFFECTIVE_SETS)})`,
      );
    }
    if (atMaxFreq) {
      clauses.push(`Weekly frequency (${sessions7d} sessions) is at weekly limit (${maxFreq})`);
    }
    return { status: "approaching_limit", reason: clauses.join("; ") };
  }

  const underSets = effectiveSets7d < DEFAULT_MIN_EFFECTIVE_SETS;
  const underFreq = sessions7d < minFreq;
  if (underSets || underFreq) {
    const clauses: string[] = [];
    if (underSets) {
      clauses.push(
        `Effective sets (${formatOneDecimal(effectiveSets7d)}) below weekly minimum (${formatOneDecimal(DEFAULT_MIN_EFFECTIVE_SETS)})`,
      );
    }
    if (underFreq) {
      clauses.push(`Weekly frequency (${sessions7d} sessions) below minimum (${minFreq})`);
    }
    return { status: "under_trained", reason: clauses.join("; ") };
  }

  return {
    status: "optimal",
    reason: `Optimal weekly balance (${formatOneDecimal(effectiveSets7d)} effective sets, ${sessions7d} sessions)`,
  };
}

/**
 * Computes an immediate client-side planned muscle-group balance summary mirroring
 * `lift_core::compute_planned_program_balance` (1.0 primary, secondary volumeWeight,
 * 0.0 warmups) so the strip updates immediately while the server preview round-trip runs.
 */
export function computeLocalPlannedBalance(
  program: Program,
  muscleGroups: readonly MuscleGroup[],
  resolvedExercises: readonly ResolvedExercise[],
): readonly MuscleGroupBalanceState[] {
  if (muscleGroups.length === 0) {
    return [];
  }

  const exerciseByRefId = new Map<string, ResolvedExercise>();
  for (const exercise of resolvedExercises) {
    exerciseByRefId.set(exercise.exerciseRefId, exercise);
  }

  const accumulators = new Map<string, { effectiveSets: number; dayIndices: Set<number> }>();
  for (const mg of muscleGroups) {
    accumulators.set(mg.id, { effectiveSets: 0, dayIndices: new Set<number>() });
  }

  const recordHit = (muscleGroupId: string, sets: number, weight: number, dayIdx: number): void => {
    const acc = accumulators.get(muscleGroupId);
    if (acc === undefined) {
      return;
    }
    acc.effectiveSets += sets * weight;
    acc.dayIndices.add(dayIdx);
  };

  for (let dayIdx = 0; dayIdx < program.splitDays.length; dayIdx += 1) {
    const day = program.splitDays[dayIdx];
    if (day === undefined) {
      continue;
    }
    for (const slot of day.slots) {
      if (slot.targetSets <= 0 || slot.exerciseRefId.trim().length === 0) {
        continue;
      }
      const exercise = exerciseByRefId.get(slot.exerciseRefId);
      if (exercise === undefined) {
        continue;
      }
      recordHit(exercise.primaryMuscleGroupId, slot.targetSets, 1.0, dayIdx);
      for (const secondary of exercise.secondaryMuscles) {
        recordHit(secondary.muscleGroupId, slot.targetSets, secondary.volumeWeight, dayIdx);
      }
    }
  }

  return muscleGroups.map((mg) => {
    const acc = accumulators.get(mg.id);
    const sessions = acc?.dayIndices.size ?? 0;
    const effectiveSets = acc?.effectiveSets ?? 0;
    const minFreq =
      mg.defaultMinFreqPerWeek > 0 ? mg.defaultMinFreqPerWeek : DEFAULT_MIN_FREQ_PER_WEEK;
    const maxFreq =
      mg.defaultMaxFreqPerWeek > 0 ? mg.defaultMaxFreqPerWeek : DEFAULT_MAX_FREQ_PER_WEEK;
    const assessment = classifyLocalGuardrail(sessions, effectiveSets, minFreq, maxFreq);

    return {
      userId: program.userId,
      muscleGroupId: mg.id,
      rolling7dSessions: sessions,
      daysSinceLastHit: -1,
      rolling7dEffectiveSets: effectiveSets,
      guardrailStatus: assessment.status,
      guardrailReason: assessment.reason,
    };
  });
}

export interface MuscleBalanceStripProps {
  readonly balance: readonly MuscleGroupBalanceState[];
  readonly muscleGroups: readonly MuscleGroup[];
  readonly source: "server" | "local";
  readonly loading?: boolean | undefined;
  readonly error?: CatalogApiError | null | undefined;
  readonly onRefresh?: (() => void) | undefined;
  readonly initialShowAll?: boolean | undefined;
}

export function MuscleBalanceStrip({
  balance,
  muscleGroups,
  source,
  loading = false,
  error = null,
  onRefresh,
  initialShowAll = false,
}: MuscleBalanceStripProps): ReactElement {
  const [showAll, setShowAll] = useState<boolean>(initialShowAll);

  const muscleNameById = new Map<string, string>();
  for (const mg of muscleGroups) {
    muscleNameById.set(mg.id, mg.name);
  }

  const trainedEntries = balance.filter(
    (entry) => entry.rolling7dEffectiveSets > 0 || entry.rolling7dSessions > 0,
  );
  const compactList = balance.length <= 6;
  const visibleEntries =
    showAll || compactList
      ? [...balance].sort((a, b) => b.rolling7dEffectiveSets - a.rolling7dEffectiveSets)
      : [...trainedEntries].sort((a, b) => b.rolling7dEffectiveSets - a.rolling7dEffectiveSets);

  const counts = {
    optimal: 0,
    approaching_limit: 0,
    over_trained: 0,
    under_trained: 0,
  };
  for (const entry of balance) {
    if (entry.guardrailStatus === "optimal") {
      counts.optimal += 1;
    } else if (entry.guardrailStatus === "approaching_limit") {
      counts.approaching_limit += 1;
    } else if (entry.guardrailStatus === "over_trained") {
      counts.over_trained += 1;
    } else if (entry.guardrailStatus === "under_trained") {
      counts.under_trained += 1;
    }
  }

  const minTickX = Math.round((DEFAULT_MIN_EFFECTIVE_SETS / BAR_SCALE_MAX_SETS) * BAR_SVG_WIDTH);
  const approachingTickX = Math.round(
    ((DEFAULT_MAX_EFFECTIVE_SETS * DEFAULT_APPROACHING_RATIO) / BAR_SCALE_MAX_SETS) * BAR_SVG_WIDTH,
  );

  return (
    <section
      data-testid="muscle-balance-strip"
      aria-labelledby="muscle-balance-heading"
      className="rounded-lg border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="muscle-balance-heading" className="text-base font-bold text-text">
              Live Muscle-Group Balance Preview
            </h2>
            <span
              data-testid="balance-source-badge"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] font-semibold text-text"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  loading ? "bg-info" : source === "server" ? "bg-success" : "bg-warning"
                }`}
                aria-hidden="true"
              />
              <span>
                {loading
                  ? "Previewing…"
                  : source === "server"
                    ? "Server Preview"
                    : "Local Estimate"}
              </span>
            </span>
          </div>
          <p className="mt-1 text-xs text-text-muted">
            Weekly planned frequency and effective sets (1.0× primary, 0.5× secondary, 0× warm-ups;
            target band 6–20 eff. sets/wk).
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!compactList && balance.length > 0 ? (
            <button
              type="button"
              data-testid="balance-toggle-all"
              aria-pressed={showAll}
              onClick={() => setShowAll((prev) => !prev)}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent"
            >
              {showAll
                ? `Trained Only (${trainedEntries.length})`
                : `Show All Groups (${balance.length})`}
            </button>
          ) : null}

          {onRefresh !== undefined ? (
            <button
              type="button"
              data-testid="preview-balance-btn"
              disabled={loading}
              onClick={onRefresh}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
            >
              {loading ? "Refreshing…" : "Preview Balance"}
            </button>
          ) : null}
        </div>
      </div>

      {/* Summary Status Counts */}
      {balance.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-md border border-border bg-surface-elevated px-2.5 py-1 text-text tabular-nums-metric">
            Trained: {trainedEntries.length}/{balance.length}
          </span>
          <span className="rounded-md border border-success bg-surface-elevated px-2.5 py-1 font-medium text-success tabular-nums-metric">
            Optimal: {counts.optimal}
          </span>
          <span className="rounded-md border border-warning bg-surface-elevated px-2.5 py-1 font-medium text-warning tabular-nums-metric">
            Approaching: {counts.approaching_limit}
          </span>
          <span className="rounded-md border border-danger bg-surface-elevated px-2.5 py-1 font-medium text-danger tabular-nums-metric">
            Over: {counts.over_trained}
          </span>
          <span className="rounded-md border border-info bg-surface-elevated px-2.5 py-1 font-medium text-info tabular-nums-metric">
            Under: {counts.under_trained}
          </span>
        </div>
      ) : null}

      {error !== null ? (
        <div className="mt-3">
          <CatalogErrorAlert error={error} testId="balance-preview-error" />
        </div>
      ) : null}

      {visibleEntries.length === 0 ? (
        <div
          data-testid="balance-empty-state"
          className="mt-4 rounded-md border border-border bg-bg p-4 text-center text-xs text-text-muted"
        >
          Add a split day and pick exercises to see live weekly muscle-group hits and effective
          sets.
        </div>
      ) : (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2" data-testid="balance-list">
          {visibleEntries.map((entry) => {
            const label = muscleNameById.get(entry.muscleGroupId) ?? entry.muscleGroupId;
            const statusText = formatGuardrailStatusLabel(entry.guardrailStatus);
            const rawWidth = Math.round(
              (entry.rolling7dEffectiveSets / BAR_SCALE_MAX_SETS) * BAR_SVG_WIDTH,
            );
            const barWidth = Math.min(
              BAR_SVG_WIDTH,
              Math.max(entry.rolling7dEffectiveSets > 0 ? 6 : 0, rawWidth),
            );

            return (
              <li
                key={entry.muscleGroupId}
                data-testid={`balance-row-${entry.muscleGroupId}`}
                className="flex flex-col gap-2 rounded-md border border-border bg-bg p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-semibold text-text">{label}</span>
                    <span
                      data-testid={`balance-hits-${entry.muscleGroupId}`}
                      className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[11px] font-semibold text-text tabular-nums-metric"
                    >
                      {entry.rolling7dSessions}x/wk
                    </span>
                  </div>

                  <span
                    data-testid={`balance-status-${entry.muscleGroupId}`}
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${guardrailBadgeClasses(entry.guardrailStatus)}`}
                  >
                    {statusText}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <svg
                    viewBox={`0 0 ${BAR_SVG_WIDTH} ${BAR_SVG_HEIGHT}`}
                    className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full"
                    role="img"
                    aria-label={`${label}: ${formatOneDecimal(entry.rolling7dEffectiveSets)} effective sets per week, ${entry.rolling7dSessions} weekly hits, status ${statusText}`}
                  >
                    <rect
                      x="0"
                      y="0"
                      width={BAR_SVG_WIDTH}
                      height={BAR_SVG_HEIGHT}
                      rx="5"
                      className="fill-surface-elevated"
                    />
                    {barWidth > 0 ? (
                      <rect
                        x="0"
                        y="0"
                        width={barWidth}
                        height={BAR_SVG_HEIGHT}
                        rx="5"
                        className={guardrailBarFillClass(entry.guardrailStatus)}
                      />
                    ) : null}
                    <line
                      x1={minTickX}
                      y1="0"
                      x2={minTickX}
                      y2={BAR_SVG_HEIGHT}
                      strokeWidth="1.5"
                      className="stroke-border"
                    />
                    <line
                      x1={approachingTickX}
                      y1="0"
                      x2={approachingTickX}
                      y2={BAR_SVG_HEIGHT}
                      strokeWidth="1.5"
                      className="stroke-border"
                    />
                  </svg>

                  <span
                    data-testid={`balance-sets-${entry.muscleGroupId}`}
                    className="shrink-0 text-xs font-semibold text-text tabular-nums-metric"
                  >
                    {formatOneDecimal(entry.rolling7dEffectiveSets)} eff. sets
                  </span>
                </div>

                {entry.guardrailReason.length > 0 ? (
                  <p className="text-[11px] leading-snug text-text-muted">
                    {entry.guardrailReason}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
