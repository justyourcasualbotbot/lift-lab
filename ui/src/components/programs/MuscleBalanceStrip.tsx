import { type ReactElement, useState } from "react";
import type { CatalogApiError } from "@/api/errorMap";
import type {
  MuscleGroup,
  MuscleGroupBalanceState,
  MuscleGuardrailStatus,
  Program,
  ResolvedExercise,
} from "@/api/types";
import { SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { CatalogErrorAlert } from "@/components/registry/formatters";
import { Badge, type Tone } from "@/components/ui/Badge";

const DEFAULT_MIN_FREQ_PER_WEEK = 2;
const DEFAULT_MAX_FREQ_PER_WEEK = 4;
const DEFAULT_MIN_EFFECTIVE_SETS = 6.0;
const DEFAULT_MAX_EFFECTIVE_SETS = 20.0;
const DEFAULT_APPROACHING_RATIO = 0.85;
export function formatGuardrailStatusLabel(status: MuscleGuardrailStatus): string {
  switch (status) {
    case "under_trained":
      return "Under-trained";
    case "optimal":
      return "Optimal";
    case "approaching_limit":
      return "Approaching";
    case "over_trained":
      return "Over-trained";
    case "unspecified":
      return "Unspecified";
  }
}

const STATUS_TONE: Readonly<Record<MuscleGuardrailStatus, Tone>> = {
  under_trained: "info",
  optimal: "success",
  approaching_limit: "warning",
  over_trained: "danger",
  unspecified: "neutral",
};

const BAR_FILL_CLASS: Readonly<Record<MuscleGuardrailStatus, string>> = {
  under_trained: "bg-info",
  optimal: "bg-success",
  approaching_limit: "bg-warning",
  over_trained: "bg-danger",
  unspecified: "bg-text-subtle",
};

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

/** One meter per muscle group: planned effective sets against the weekly maximum. */
export function GuardrailMeters({
  entries,
  muscleGroups,
}: {
  readonly entries: readonly MuscleGroupBalanceState[];
  readonly muscleGroups: readonly MuscleGroup[];
}): ReactElement {
  const nameById = new Map(muscleGroups.map((mg) => [mg.id, mg.name]));
  return (
    <div className="@container">
      <ul data-testid="balance-list" className="grid gap-x-6 gap-y-3.5 @lg:grid-cols-2">
        {entries.map((entry) => {
          const label = nameById.get(entry.muscleGroupId) ?? entry.muscleGroupId;
          const status = entry.guardrailStatus;
          const percent = Math.min(
            100,
            (entry.rolling7dEffectiveSets / DEFAULT_MAX_EFFECTIVE_SETS) * 100,
          );
          // "Under-trained" speaks for itself, unless the sets are enough and the days are not.
          const explain =
            status === "over_trained" ||
            status === "approaching_limit" ||
            (status === "under_trained" &&
              entry.rolling7dEffectiveSets >= DEFAULT_MIN_EFFECTIVE_SETS);
          return (
            <li
              key={entry.muscleGroupId}
              data-testid={`balance-row-${entry.muscleGroupId}`}
              className="min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                <span className="font-medium">{label}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] text-text-muted tabular-nums-metric">
                    <span data-testid={`balance-hits-${entry.muscleGroupId}`}>
                      {entry.rolling7dSessions}×/wk
                    </span>
                    {" · "}
                    <span data-testid={`balance-sets-${entry.muscleGroupId}`}>
                      {formatOneDecimal(entry.rolling7dEffectiveSets)}
                    </span>
                    /{DEFAULT_MAX_EFFECTIVE_SETS}
                  </span>
                  <Badge
                    tone={STATUS_TONE[status]}
                    testId={`balance-status-${entry.muscleGroupId}`}
                    small
                  >
                    {formatGuardrailStatusLabel(status)}
                  </Badge>
                </span>
              </div>
              <div
                className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
                aria-hidden="true"
              >
                <div
                  className={`h-full rounded-full ${BAR_FILL_CLASS[status]}`}
                  style={{ width: `${percent}%` }}
                />
              </div>
              {explain && entry.guardrailReason.length > 0 ? (
                <p className="mt-1.5 text-[11px] leading-snug text-text-muted">
                  {entry.guardrailReason}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface MuscleBalanceStripProps {
  readonly balance: readonly MuscleGroupBalanceState[];
  readonly muscleGroups: readonly MuscleGroup[];
  /** Absent where the figures are not edited, and always worked out on this device. */
  readonly source?: "server" | "local" | undefined;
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

  const trained = balance.filter(
    (entry) => entry.rolling7dEffectiveSets > 0 || entry.rolling7dSessions > 0,
  );
  const compactList = balance.length <= 6;
  const visible = [...(showAll || compactList ? balance : trained)].sort(
    (a, b) => b.rolling7dEffectiveSets - a.rolling7dEffectiveSets,
  );

  return (
    <section
      data-testid="muscle-balance-strip"
      aria-labelledby="muscle-balance-heading"
      className="card flex flex-col gap-4 p-4 lg:p-5"
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="muscle-balance-heading" className="text-sm font-bold">
            Weekly Volume Guardrails
          </h2>
          {source !== undefined ? (
            <Badge
              testId="balance-source-badge"
              dot={loading ? "neutral" : source === "server" ? "success" : "warning"}
            >
              {loading ? "Checking…" : source === "server" ? "Server Preview" : "Local Estimate"}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1 text-[11px] text-text-muted">
          Planned effective sets per week. A main muscle counts 1, a secondary one by its share,
          warm-ups 0. Aim for 6 to 20, on 2 to 4 days.
        </p>
      </div>

      {error !== null ? <CatalogErrorAlert error={error} testId="balance-preview-error" /> : null}

      {visible.length === 0 ? (
        <p
          data-testid="balance-empty-state"
          className="tile p-4 text-center text-xs text-text-muted"
        >
          Add a split day and pick exercises to see the weekly sets per muscle group.
        </p>
      ) : (
        <GuardrailMeters entries={visible} muscleGroups={muscleGroups} />
      )}

      {(!compactList && balance.length > 0) || onRefresh !== undefined ? (
        <div className="flex flex-wrap items-center gap-2">
          {!compactList && balance.length > 0 ? (
            <button
              type="button"
              data-testid="balance-toggle-all"
              aria-pressed={showAll}
              onClick={() => setShowAll((prev) => !prev)}
              className={SECONDARY_BUTTON_CLASS}
            >
              {showAll ? `Planned only (${trained.length})` : `All groups (${balance.length})`}
            </button>
          ) : null}
          {onRefresh !== undefined ? (
            <button
              type="button"
              data-testid="preview-balance-btn"
              disabled={loading}
              onClick={onRefresh}
              className={SECONDARY_BUTTON_CLASS}
            >
              {loading ? "Checking…" : "Check again"}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
