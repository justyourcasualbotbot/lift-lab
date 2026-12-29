import type { ReactElement } from "react";
import type { Mesocycle, MesocyclePhase, PhaseWeekPlan } from "@/api/types";
import { SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { parseWholeNumber } from "@/components/forms/numbers";
import { TextField } from "@/components/forms/TextField";
import type { ProgramFormBinding } from "@/components/programs/programBinding";
import { fieldDomId, fieldKeys, WEEK_FIELDS, weekLabel } from "@/components/programs/programForm";
import { formatEnumLabel } from "@/components/registry/formatters";
import { Badge } from "@/components/ui/Badge";

const PHASE_ORDER: readonly MesocyclePhase[] = ["initial", "intense", "deload", "benchmark"];

const WEEK_TEST_IDS: Readonly<Record<keyof PhaseWeekPlan, string>> = {
  initialWeeks: "meso-initial-weeks",
  intenseWeeks: "meso-intense-weeks",
  deloadWeeks: "meso-deload-weeks",
  benchmarkWeeks: "meso-benchmark-weeks",
};

function formatDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export interface MesocycleSectionProps {
  readonly mesocycle: Mesocycle | undefined;
  /** Shown while a program has no mesocycle yet. */
  readonly defaultPlan: PhaseWeekPlan;
  /** Every cycle of the program, ascending; may be empty. */
  readonly cycles: readonly Mesocycle[];
  readonly form: ProgramFormBinding;
  readonly disabled: boolean;
  readonly onWeeksChange: (patch: Partial<PhaseWeekPlan>) => void;
  /** Absent in create mode. */
  readonly advance?:
    | {
        readonly nextPhase: MesocyclePhase;
        readonly busy: boolean;
        /** Why Advance is unavailable, or null. */
        readonly blockedReason: string | null;
        readonly onAdvance: () => void;
      }
    | undefined;
}

export function MesocycleSection({
  mesocycle,
  defaultPlan,
  cycles,
  form,
  disabled,
  onWeeksChange,
  advance,
}: MesocycleSectionProps): ReactElement {
  const plan = mesocycle?.phaseWeekPlan ?? defaultPlan;
  const totalWeeks = WEEK_FIELDS.reduce((sum, week) => sum + plan[week], 0);
  // The current cycle is shown as the draft has it.
  const history = cycles.map((cycle) => (cycle.id === mesocycle?.id ? mesocycle : cycle));

  return (
    <section
      data-testid="mesocycle-section"
      aria-labelledby="mesocycle-heading"
      className="card p-4 lg:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="mesocycle-heading" className="text-sm font-bold">
              2. Mesocycle Phase Plan
            </h2>
            {mesocycle !== undefined ? (
              <>
                <Badge testId="mesocycle-cycle-number">Cycle {mesocycle.cycleNumber}</Badge>
                <Badge testId="mesocycle-current-phase">
                  Phase: {formatEnumLabel(mesocycle.currentPhase)}
                </Badge>
              </>
            ) : null}
            <Badge>{totalWeeks} wks total</Badge>
          </div>
          <p className="mt-1 text-xs text-text-muted">
            Phases run in this order: Initial, Intense, Deload, Benchmark. Then a new cycle starts.
          </p>
        </div>

        {advance !== undefined && mesocycle !== undefined ? (
          <div className="flex shrink-0 flex-col gap-1 sm:max-w-56 sm:items-end">
            <button
              type="button"
              data-testid="advance-mesocycle-phase-btn"
              disabled={advance.busy || advance.blockedReason !== null}
              aria-describedby={advance.blockedReason !== null ? "advance-blocked" : undefined}
              onClick={advance.onAdvance}
              className={SECONDARY_BUTTON_CLASS}
            >
              {advance.busy ? "Advancing…" : `Advance to ${formatEnumLabel(advance.nextPhase)}`}
            </button>
            {advance.blockedReason !== null ? (
              <p
                id="advance-blocked"
                data-testid="advance-blocked-reason"
                className="text-xs text-text-muted sm:text-right"
              >
                {advance.blockedReason}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {mesocycle !== undefined ? (
        <ol
          aria-label="Mesocycle phase progression"
          className="mt-4 grid grid-cols-2 gap-2 @lg:grid-cols-4"
        >
          {PHASE_ORDER.map((phase) => {
            const isCurrent = mesocycle.currentPhase === phase;
            return (
              <li
                key={phase}
                aria-current={isCurrent ? "step" : undefined}
                className={`flex flex-wrap items-center justify-between gap-1 rounded-tile px-3 py-2 text-xs font-semibold ${
                  isCurrent ? "bg-accent text-accent-fg" : "bg-surface-2 text-text-muted"
                }`}
              >
                <span>{formatEnumLabel(phase)}</span>
                {isCurrent ? <span className="text-[10px] font-bold uppercase">Now</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      <div className="mt-4 grid grid-cols-2 items-start gap-3 @lg:grid-cols-4">
        {WEEK_FIELDS.map((week) => {
          const key = fieldKeys.week(week);
          return (
            <TextField
              key={week}
              id={fieldDomId(key)}
              testId={WEEK_TEST_IDS[week]}
              label={weekLabel(week)}
              inputMode="numeric"
              suffix="wks"
              disabled={disabled}
              value={form.text(key, String(plan[week]))}
              error={form.error(key)}
              onBlur={() => form.blur(key)}
              onChange={(text) => {
                form.setText(key, text);
                const parsed = parseWholeNumber(text);
                if (parsed !== null) {
                  onWeeksChange({ [week]: parsed });
                }
              }}
            />
          );
        })}
      </div>

      {history.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-xs font-semibold">Cycles</h3>
          <ol data-testid="mesocycle-history" className="mt-1 divide-y divide-divider">
            {history.map((cycle) => {
              const isCurrent = cycle.id === mesocycle?.id;
              return (
                <li
                  key={cycle.id}
                  data-testid={`mesocycle-cycle-${cycle.cycleNumber}`}
                  aria-current={isCurrent ? "true" : undefined}
                  className="py-2.5 text-xs"
                >
                  <p className="font-semibold text-text">
                    Cycle {cycle.cycleNumber}
                    {isCurrent ? <span className="text-text-muted"> · Current</span> : null}
                  </p>
                  <p className="mt-0.5 text-text-muted">
                    {cycle.endDateEpochMs === undefined
                      ? `Started ${formatDate(cycle.startDateEpochMs)}`
                      : `${formatDate(cycle.startDateEpochMs)} to ${formatDate(cycle.endDateEpochMs)}`}
                  </p>
                  <p className="mt-0.5 text-text-muted">
                    Weeks:{" "}
                    {WEEK_FIELDS.map(
                      (week) =>
                        `${cycle.phaseWeekPlan[week]} ${weekLabel(week).replace(" weeks", "").toLowerCase()}`,
                    ).join(", ")}
                  </p>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
