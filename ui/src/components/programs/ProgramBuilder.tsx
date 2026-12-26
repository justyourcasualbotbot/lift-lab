import { type FormEvent, type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type {
  FieldValidationIssue,
  Mesocycle,
  MesocyclePhase,
  PhaseWeekPlan,
  Program,
  ProgramStatus,
  ProgramWithBalance,
  WeightUnit,
  WorkoutSplitDay,
} from "@/api/types";
import {
  computeLocalPlannedBalance,
  MuscleBalanceStrip,
} from "@/components/programs/MuscleBalanceStrip";
import { createBlankExerciseSlot, SplitDayEditor } from "@/components/programs/SplitDayEditor";
import {
  CatalogErrorAlert,
  createClientId,
  formatEnumLabel,
  useCatalogSelector,
  useShellSelector,
} from "@/components/registry/formatters";
import { selectResolvedExercises } from "@/stores/catalogStore";

const PROGRAM_STATUS_OPTIONS: readonly ProgramStatus[] = [
  "draft",
  "active",
  "completed",
  "archived",
];

const MESOCYCLE_PHASE_ORDER: readonly MesocyclePhase[] = [
  "initial",
  "intense",
  "deload",
  "benchmark",
];

export function getNextMesocyclePhase(current: MesocyclePhase): MesocyclePhase {
  switch (current) {
    case "initial":
      return "intense";
    case "intense":
      return "deload";
    case "deload":
      return "benchmark";
    case "benchmark":
    case "unspecified":
      return "initial";
  }
}

export function createDraftProgram(historyWindowX = 6): Program {
  const now = Date.now();
  const programId = createClientId("prog");
  const mesocycle: Mesocycle = {
    id: createClientId("meso"),
    programId,
    userId: "",
    cycleNumber: 1,
    currentPhase: "initial",
    phaseWeekPlan: {
      initialWeeks: 2,
      intenseWeeks: 4,
      deloadWeeks: 1,
      benchmarkWeeks: 1,
    },
    startDateEpochMs: now,
    benchmarkDiscontinuous: true,
  };

  return {
    id: programId,
    userId: "",
    name: "",
    goal: "",
    status: "active",
    historyWindowX: historyWindowX >= 1 ? historyWindowX : 6,
    createdAtEpochMs: now,
    updatedAtEpochMs: now,
    splitDays: [],
    activeMesocycle: mesocycle,
    version: 0,
  };
}

function createSplitDay(
  programId: string,
  dayIndex: number,
  weightUnit: WeightUnit,
): WorkoutSplitDay {
  const splitDayId = createClientId("day");
  return {
    id: splitDayId,
    programId,
    dayIndex,
    name: `Day ${dayIndex + 1}`,
    targetMuscleGroupIds: [],
    slots: [createBlankExerciseSlot(splitDayId, 0, weightUnit)],
  };
}

function parseNonNegativeInt(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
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

function normalizeProgramForSubmit(draft: Program, fallbackName?: string): Program {
  const now = Date.now();
  const trimmedName = draft.name.trim();
  const effectiveName = trimmedName.length > 0 ? trimmedName : (fallbackName ?? "");
  const normalizedDays: readonly WorkoutSplitDay[] = draft.splitDays.map((day, dayIdx) => ({
    ...day,
    programId: draft.id,
    dayIndex: dayIdx,
    name: day.name.trim().length > 0 ? day.name.trim() : `Day ${dayIdx + 1}`,
    slots: day.slots.map((slot, slotIdx) => ({
      ...slot,
      splitDayId: day.id,
      orderIndex: slotIdx,
      ...(slot.structuralType === "superset" &&
      slot.supersetGroupId !== undefined &&
      slot.supersetGroupId.trim().length > 0
        ? { supersetGroupId: slot.supersetGroupId.trim() }
        : { supersetGroupId: undefined }),
    })),
  }));

  const activeMesocycle =
    draft.activeMesocycle !== undefined
      ? {
          ...draft.activeMesocycle,
          programId: draft.id,
          userId: draft.userId,
        }
      : undefined;

  return {
    ...draft,
    name: effectiveName,
    goal: draft.goal.trim(),
    createdAtEpochMs: draft.createdAtEpochMs > 0 ? draft.createdAtEpochMs : now,
    updatedAtEpochMs: now,
    splitDays: normalizedDays,
    ...(activeMesocycle !== undefined ? { activeMesocycle } : {}),
  };
}

function computeBalanceSignature(program: Program): string {
  return JSON.stringify(
    program.splitDays.map((day) => ({
      id: day.id,
      slots: day.slots.map((slot) => ({
        ex: slot.exerciseRefId,
        sets: slot.targetSets,
        st: slot.structuralType,
        sg: slot.supersetGroupId ?? "",
        bm: slot.isBenchmark,
        int: slot.defaultIntensifier,
      })),
    })),
  );
}

function isProgramPreviewReady(program: Program): boolean {
  if (program.splitDays.length === 0) {
    return false;
  }
  for (const day of program.splitDays) {
    if (day.slots.length === 0) {
      return false;
    }
    for (const slot of day.slots) {
      if (slot.exerciseRefId.trim().length === 0 || slot.targetSets < 1) {
        return false;
      }
      if (
        slot.structuralType === "superset" &&
        (slot.supersetGroupId === undefined || slot.supersetGroupId.trim().length === 0)
      ) {
        return false;
      }
      if (slot.targetRepSpec.kind === "rep_range") {
        if (
          slot.targetRepSpec.minReps < 1 ||
          slot.targetRepSpec.maxReps < slot.targetRepSpec.minReps
        ) {
          return false;
        }
      } else if (slot.targetRepSpec.totalRepPool < 1) {
        return false;
      }
    }
  }
  if (program.activeMesocycle !== undefined) {
    const plan = program.activeMesocycle.phaseWeekPlan;
    const totalWeeks =
      plan.initialWeeks + plan.intenseWeeks + plan.deloadWeeks + plan.benchmarkWeeks;
    if (totalWeeks < 1) {
      return false;
    }
  }
  return true;
}

function validateProgramDraft(program: Program): readonly FieldValidationIssue[] {
  const issues: FieldValidationIssue[] = [];

  if (program.name.trim().length === 0) {
    issues.push({
      fieldPath: "program.name",
      code: "invalid_field",
      message: "Program name is required.",
    });
  }
  if (program.historyWindowX < 1) {
    issues.push({
      fieldPath: "program.history_window_x",
      code: "invalid_field",
      message: "History window must be at least 1 session.",
    });
  }
  if (program.activeMesocycle !== undefined) {
    const plan = program.activeMesocycle.phaseWeekPlan;
    const totalWeeks =
      plan.initialWeeks + plan.intenseWeeks + plan.deloadWeeks + plan.benchmarkWeeks;
    if (totalWeeks < 1) {
      issues.push({
        fieldPath: "program.active_mesocycle.phase_week_plan",
        code: "invalid_domain_invariant",
        message: "Mesocycle phase week plan must schedule at least 1 total week.",
      });
    }
  }
  if (program.splitDays.length === 0) {
    issues.push({
      fieldPath: "program.split_days",
      code: "invalid_domain_invariant",
      message: "Add at least one split day before saving the program.",
    });
  }

  program.splitDays.forEach((day, dayIdx) => {
    if (day.name.trim().length === 0) {
      issues.push({
        fieldPath: `program.split_days[${dayIdx}].name`,
        code: "invalid_field",
        message: `Split day ${dayIdx + 1} requires a name.`,
      });
    }
    if (day.slots.length === 0) {
      issues.push({
        fieldPath: `program.split_days[${dayIdx}].slots`,
        code: "invalid_domain_invariant",
        message: `Split day "${day.name || `Day ${dayIdx + 1}`}" must contain at least one exercise slot.`,
      });
    }
    day.slots.forEach((slot, slotIdx) => {
      if (slot.exerciseRefId.trim().length === 0) {
        issues.push({
          fieldPath: `program.split_days[${dayIdx}].slots[${slotIdx}].exercise_ref_id`,
          code: "invalid_field",
          message: `Day ${dayIdx + 1}, Slot #${slotIdx + 1}: select a muscle group and exercise.`,
        });
      }
      if (slot.targetSets < 1) {
        issues.push({
          fieldPath: `program.split_days[${dayIdx}].slots[${slotIdx}].target_sets`,
          code: "invalid_field",
          message: `Day ${dayIdx + 1}, Slot #${slotIdx + 1}: working sets must be >= 1.`,
        });
      }
      if (
        slot.structuralType === "superset" &&
        (slot.supersetGroupId === undefined || slot.supersetGroupId.trim().length === 0)
      ) {
        issues.push({
          fieldPath: `program.split_days[${dayIdx}].slots[${slotIdx}].superset_group_id`,
          code: "invalid_domain_invariant",
          message: `Day ${dayIdx + 1}, Slot #${slotIdx + 1}: superset structure requires a Superset Group ID.`,
        });
      }
      if (slot.targetRepSpec.kind === "rep_range") {
        if (slot.targetRepSpec.minReps < 1) {
          issues.push({
            fieldPath: `program.split_days[${dayIdx}].slots[${slotIdx}].target_rep_spec.rep_range.min_reps`,
            code: "invalid_field",
            message: `Day ${dayIdx + 1}, Slot #${slotIdx + 1}: min reps must be >= 1.`,
          });
        } else if (slot.targetRepSpec.maxReps < slot.targetRepSpec.minReps) {
          issues.push({
            fieldPath: `program.split_days[${dayIdx}].slots[${slotIdx}].target_rep_spec.rep_range.max_reps`,
            code: "invalid_field",
            message: `Day ${dayIdx + 1}, Slot #${slotIdx + 1}: max reps must be >= min reps.`,
          });
        }
      } else if (slot.targetRepSpec.totalRepPool < 1) {
        issues.push({
          fieldPath: `program.split_days[${dayIdx}].slots[${slotIdx}].target_rep_spec.total_rep_pool`,
          code: "invalid_field",
          message: `Day ${dayIdx + 1}, Slot #${slotIdx + 1}: total rep pool must be >= 1.`,
        });
      }
    });
  });

  return issues;
}

export interface ProgramBuilderProps {
  readonly mode: "create" | "edit";
  readonly initialProgram?: Program | undefined;
  readonly initialPlannedBalance?: ProgramWithBalance["plannedBalance"] | undefined;
  readonly initialError?: CatalogApiError | null | undefined;
  readonly onSaved?: ((saved: ProgramWithBalance) => void) | undefined;
  readonly onCancel?: (() => void) | undefined;
}

export function ProgramBuilder({
  mode,
  initialProgram,
  initialPlannedBalance,
  initialError = null,
  onSaved,
  onCancel,
}: ProgramBuilderProps): ReactElement {
  const muscleGroups = useCatalogSelector((state) => state.muscleGroups);
  const masterExercises = useCatalogSelector((state) => state.masterExercises);
  const overlays = useCatalogSelector((state) => state.overlays);
  const equipmentProfiles = useCatalogSelector((state) => state.equipmentProfiles);
  const pinnedNotes = useCatalogSelector((state) => state.pinnedNotes);
  const storeMutating = useCatalogSelector((state) => state.mutating);
  const previewLoading = useCatalogSelector((state) => state.previewLoading);
  const previewError = useCatalogSelector((state) => state.previewError);
  const createOrUpdateProgram = useCatalogSelector((state) => state.createOrUpdateProgram);
  const advanceMesocyclePhase = useCatalogSelector((state) => state.advanceMesocyclePhase);
  const previewProgramBalance = useCatalogSelector((state) => state.previewProgramBalance);

  const weightUnit = useShellSelector((state) => state.weightUnit);
  const defaultHistoryWindowX = useShellSelector((state) => state.uiConfig.history_window_x);

  const [draft, setDraft] = useState<Program>(() =>
    initialProgram !== undefined ? initialProgram : createDraftProgram(defaultHistoryWindowX),
  );
  const [saving, setSaving] = useState<boolean>(false);
  const [advancingPhase, setAdvancingPhase] = useState<boolean>(false);
  const [formError, setFormError] = useState<CatalogApiError | null>(initialError);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [serverBalance, setServerBalance] = useState<{
    readonly signature: string;
    readonly entries: ProgramWithBalance["plannedBalance"];
  } | null>(() =>
    initialProgram !== undefined &&
    initialPlannedBalance !== undefined &&
    initialPlannedBalance.length > 0
      ? {
          signature: computeBalanceSignature(initialProgram),
          entries: initialPlannedBalance,
        }
      : null,
  );

  const previewSeqRef = useRef<number>(0);

  const catalogSlice = {
    masterExercises,
    overlays,
    equipmentProfiles,
    pinnedNotes,
  };
  const allResolvedExercises = selectResolvedExercises(catalogSlice, { includeArchived: true });
  const localBalance = computeLocalPlannedBalance(draft, muscleGroups, allResolvedExercises);
  const currentSignature = computeBalanceSignature(draft);
  const previewReady = isProgramPreviewReady(draft);

  const runServerBalancePreview = useCallback(
    async (candidate: Program, expectedSignature: string): Promise<void> => {
      const seq = previewSeqRef.current + 1;
      previewSeqRef.current = seq;
      const payload = normalizeProgramForSubmit(candidate, "Draft Preview");
      const res = await previewProgramBalance(payload);
      if (previewSeqRef.current !== seq) {
        return;
      }
      if (res.ok) {
        setServerBalance({
          signature: expectedSignature,
          entries: res.value,
        });
      }
    },
    [previewProgramBalance],
  );

  // Debounced live server balance preview whenever split days/slots are valid.
  useEffect(() => {
    if (!previewReady) {
      return;
    }
    if (serverBalance !== null && serverBalance.signature === currentSignature) {
      return;
    }
    const timer = globalThis.setTimeout(() => {
      void runServerBalancePreview(draft, currentSignature);
    }, 250);
    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [currentSignature, draft, previewReady, runServerBalancePreview, serverBalance]);

  const activeBalanceEntries =
    serverBalance !== null && serverBalance.signature === currentSignature
      ? serverBalance.entries
      : localBalance;
  const activeBalanceSource: "server" | "local" =
    serverBalance !== null && serverBalance.signature === currentSignature ? "server" : "local";

  const disabled = saving || advancingPhase || storeMutating;

  const updatePhaseWeekPlan = (patch: Partial<PhaseWeekPlan>): void => {
    setDraft((prev) => {
      const existingMeso: Mesocycle = prev.activeMesocycle ?? {
        id: createClientId("meso"),
        programId: prev.id,
        userId: prev.userId,
        cycleNumber: 1,
        currentPhase: "initial",
        phaseWeekPlan: {
          initialWeeks: 2,
          intenseWeeks: 4,
          deloadWeeks: 1,
          benchmarkWeeks: 1,
        },
        startDateEpochMs: Date.now(),
        benchmarkDiscontinuous: true,
      };
      return {
        ...prev,
        activeMesocycle: {
          ...existingMeso,
          phaseWeekPlan: {
            ...existingMeso.phaseWeekPlan,
            ...patch,
          },
        },
      };
    });
  };

  const handleAddSplitDay = (): void => {
    setSavedNotice(null);
    setDraft((prev) => ({
      ...prev,
      splitDays: [...prev.splitDays, createSplitDay(prev.id, prev.splitDays.length, weightUnit)],
    }));
  };

  const handleUpdateSplitDay = (dayIdx: number, nextDay: WorkoutSplitDay): void => {
    setSavedNotice(null);
    setDraft((prev) => ({
      ...prev,
      splitDays: prev.splitDays.map((day, idx) =>
        idx === dayIdx ? { ...nextDay, dayIndex: idx } : { ...day, dayIndex: idx },
      ),
    }));
  };

  const handleMoveSplitDay = (dayIdx: number, direction: -1 | 1): void => {
    setSavedNotice(null);
    setDraft((prev) => {
      const targetIdx = dayIdx + direction;
      if (targetIdx < 0 || targetIdx >= prev.splitDays.length) {
        return prev;
      }
      const copy = [...prev.splitDays];
      const current = copy[dayIdx];
      const swapped = copy[targetIdx];
      if (current === undefined || swapped === undefined) {
        return prev;
      }
      copy[dayIdx] = swapped;
      copy[targetIdx] = current;
      return {
        ...prev,
        splitDays: copy.map((day, idx) => ({ ...day, dayIndex: idx })),
      };
    });
  };

  const handleRemoveSplitDay = (dayIdx: number): void => {
    setSavedNotice(null);
    setDraft((prev) => ({
      ...prev,
      splitDays: prev.splitDays
        .filter((_, idx) => idx !== dayIdx)
        .map((day, idx) => ({ ...day, dayIndex: idx })),
    }));
  };

  const handleManualPreview = (): void => {
    if (!previewReady) {
      const issues = validateProgramDraft({
        ...draft,
        name: draft.name.trim().length > 0 ? draft.name : "Draft Preview",
      });
      setFormError(
        makeCatalogApiError({
          code: "INVALID_ARGUMENT",
          message:
            issues[0]?.message ??
            "Complete split days and exercise selections before previewing server balance.",
          source: "ui.ProgramBuilder",
          fieldErrors: issues,
        }),
      );
      return;
    }
    setFormError(null);
    void runServerBalancePreview(draft, currentSignature);
  };

  const handleAdvancePhase = async (): Promise<void> => {
    const activeMeso = draft.activeMesocycle;
    if (mode !== "edit" || activeMeso === undefined) {
      return;
    }
    const nextPhase = getNextMesocyclePhase(activeMeso.currentPhase);
    setAdvancingPhase(true);
    setFormError(null);
    setSavedNotice(null);
    try {
      const res = await advanceMesocyclePhase(draft.id, activeMeso.id, nextPhase);
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      setDraft((prev) => ({
        ...prev,
        activeMesocycle: res.value.mesocycle,
        version: res.value.programVersion,
      }));
      setSavedNotice(
        `Mesocycle advanced to ${formatEnumLabel(res.value.mesocycle.currentPhase)} phase.`,
      );
    } finally {
      setAdvancingPhase(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const normalized = normalizeProgramForSubmit(draft);
    const issues = validateProgramDraft(normalized);
    if (issues.length > 0) {
      setSavedNotice(null);
      setFormError(
        makeCatalogApiError({
          code: "INVALID_ARGUMENT",
          message: issues[0]?.message ?? "Review the program fields and retry.",
          source: "ui.ProgramBuilder",
          fieldErrors: issues,
        }),
      );
      return;
    }

    setSaving(true);
    setFormError(null);
    setSavedNotice(null);
    try {
      const res = await createOrUpdateProgram(normalized);
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      setDraft(res.value.program);
      setServerBalance({
        signature: computeBalanceSignature(res.value.program),
        entries: res.value.plannedBalance,
      });
      setFormError(null);
      setSavedNotice(mode === "create" ? "Program created and saved." : "Program changes saved.");
      onSaved?.(res.value);
    } finally {
      setSaving(false);
    }
  };

  const activeMeso = draft.activeMesocycle;
  const phasePlan = activeMeso?.phaseWeekPlan ?? {
    initialWeeks: 2,
    intenseWeeks: 4,
    deloadWeeks: 1,
    benchmarkWeeks: 1,
  };
  const totalMesocycleWeeks =
    phasePlan.initialWeeks +
    phasePlan.intenseWeeks +
    phasePlan.deloadWeeks +
    phasePlan.benchmarkWeeks;
  const nextPhase =
    activeMeso !== undefined ? getNextMesocyclePhase(activeMeso.currentPhase) : "intense";

  return (
    <form
      data-testid="program-builder"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      noValidate
      className="flex flex-col gap-5"
    >
      {/* Inline Pessimistic Error Banner */}
      {formError !== null ? (
        <CatalogErrorAlert
          error={formError}
          testId="program-builder-error"
          onDismiss={() => setFormError(null)}
        />
      ) : null}

      {/* Saved Confirmation Notice */}
      {savedNotice !== null ? (
        <output
          data-testid="program-saved-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success bg-surface px-4 py-3 text-sm font-semibold text-success"
        >
          <span>{savedNotice}</span>
          <button
            type="button"
            onClick={() => setSavedNotice(null)}
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text hover:border-accent hover:text-accent"
          >
            Dismiss
          </button>
        </output>
      ) : null}

      {/* Section 1: Program Metadata */}
      <section
        aria-labelledby="program-meta-heading"
        className="rounded-lg border border-border bg-surface p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="program-meta-heading" className="text-base font-bold text-text">
              {mode === "create" ? "1. New Program & Goal" : "1. Program Metadata"}
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              Define the program name, training goal, lifecycle status, and rolling history window.
            </p>
          </div>
          {onCancel !== undefined ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
            >
              Close
            </button>
          ) : null}
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor="program-name-input" className="text-xs font-semibold text-text">
              Program Name
            </label>
            <input
              id="program-name-input"
              data-testid="program-name-input"
              type="text"
              required
              value={draft.name}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                setDraft((prev) => ({ ...prev, name: event.target.value }));
              }}
              placeholder="e.g. Hypertrophy Upper / Lower Block"
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="program-status-select" className="text-xs font-semibold text-text">
              Status
            </label>
            <select
              id="program-status-select"
              data-testid="program-status-select"
              value={draft.status}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                setDraft((prev) => ({
                  ...prev,
                  status: event.target.value as ProgramStatus,
                }));
              }}
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text disabled:opacity-60"
            >
              {PROGRAM_STATUS_OPTIONS.map((status) => (
                <option key={status} value={status}>
                  {formatEnumLabel(status)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="program-history-window" className="text-xs font-semibold text-text">
              History Window (Sessions)
            </label>
            <input
              id="program-history-window"
              data-testid="program-history-window-input"
              type="number"
              min={1}
              max={20}
              value={draft.historyWindowX}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                setDraft((prev) => ({
                  ...prev,
                  historyWindowX: parsePositiveInt(event.target.value, 6),
                }));
              }}
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text tabular-nums-metric disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-4">
            <label htmlFor="program-goal-input" className="text-xs font-semibold text-text">
              Training Goal
            </label>
            <input
              id="program-goal-input"
              data-testid="program-goal-input"
              type="text"
              value={draft.goal}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                setDraft((prev) => ({ ...prev, goal: event.target.value }));
              }}
              placeholder="e.g. Build quad & back hypertrophy while peaking squat benchmark"
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
            />
          </div>
        </div>
      </section>

      {/* Section 2: Mesocycle Phase Plan */}
      <section
        data-testid="mesocycle-section"
        aria-labelledby="mesocycle-heading"
        className="rounded-lg border border-border bg-surface p-4 sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="mesocycle-heading" className="text-base font-bold text-text">
                2. Mesocycle Phase Plan
              </h2>
              {activeMeso !== undefined ? (
                <span
                  data-testid="mesocycle-current-phase"
                  className="rounded-full border border-accent bg-surface-elevated px-2.5 py-0.5 text-xs font-semibold text-accent"
                >
                  Phase: {formatEnumLabel(activeMeso.currentPhase)}
                </span>
              ) : null}
              <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-xs font-medium text-text-muted tabular-nums-metric">
                {totalMesocycleWeeks} wks total
              </span>
            </div>
            <p className="mt-1 text-xs text-text-muted">
              Mesocycle progression follows Initial → Intense → Deload → Benchmark → Initial.
            </p>
          </div>

          {mode === "edit" && activeMeso !== undefined ? (
            <button
              type="button"
              data-testid="advance-mesocycle-phase-btn"
              disabled={disabled}
              onClick={() => {
                void handleAdvancePhase();
              }}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-accent bg-surface-elevated px-4 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-text-inverse disabled:opacity-60"
            >
              {advancingPhase ? "Advancing…" : `Advance to ${formatEnumLabel(nextPhase)}`}
            </button>
          ) : null}
        </div>

        {/* Phase Stepper */}
        {activeMeso !== undefined ? (
          <ol
            aria-label="Mesocycle phase progression"
            className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {MESOCYCLE_PHASE_ORDER.map((phase) => {
              const isCurrent = activeMeso.currentPhase === phase;
              return (
                <li
                  key={phase}
                  className={`flex items-center justify-between rounded-md border px-3 py-2 text-xs font-semibold ${
                    isCurrent
                      ? "border-accent bg-surface-elevated text-accent"
                      : "border-border bg-bg text-text-muted"
                  }`}
                >
                  <span>{formatEnumLabel(phase)}</span>
                  {isCurrent ? (
                    <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold uppercase text-text-inverse">
                      Active
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : null}

        {/* Phase Week Allocation Inputs */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="meso-initial-weeks" className="text-xs font-semibold text-text">
              Initial Weeks
            </label>
            <input
              id="meso-initial-weeks"
              data-testid="meso-initial-weeks"
              type="number"
              min={0}
              max={16}
              value={phasePlan.initialWeeks}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                updatePhaseWeekPlan({
                  initialWeeks: parseNonNegativeInt(event.target.value, 0),
                });
              }}
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text tabular-nums-metric disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="meso-intense-weeks" className="text-xs font-semibold text-text">
              Intense Weeks
            </label>
            <input
              id="meso-intense-weeks"
              data-testid="meso-intense-weeks"
              type="number"
              min={0}
              max={16}
              value={phasePlan.intenseWeeks}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                updatePhaseWeekPlan({
                  intenseWeeks: parseNonNegativeInt(event.target.value, 0),
                });
              }}
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text tabular-nums-metric disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="meso-deload-weeks" className="text-xs font-semibold text-text">
              Deload Weeks
            </label>
            <input
              id="meso-deload-weeks"
              data-testid="meso-deload-weeks"
              type="number"
              min={0}
              max={8}
              value={phasePlan.deloadWeeks}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                updatePhaseWeekPlan({
                  deloadWeeks: parseNonNegativeInt(event.target.value, 0),
                });
              }}
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text tabular-nums-metric disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="meso-benchmark-weeks" className="text-xs font-semibold text-text">
              Benchmark Weeks
            </label>
            <input
              id="meso-benchmark-weeks"
              data-testid="meso-benchmark-weeks"
              type="number"
              min={0}
              max={4}
              value={phasePlan.benchmarkWeeks}
              disabled={disabled}
              onChange={(event) => {
                setSavedNotice(null);
                updatePhaseWeekPlan({
                  benchmarkWeeks: parseNonNegativeInt(event.target.value, 0),
                });
              }}
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text tabular-nums-metric disabled:opacity-60"
            />
          </div>
        </div>
      </section>

      {/* Section 3: Live Muscle-Group Frequency & Volume Balance Preview */}
      <MuscleBalanceStrip
        balance={activeBalanceEntries}
        muscleGroups={muscleGroups}
        source={activeBalanceSource}
        loading={previewLoading}
        error={previewError}
        onRefresh={handleManualPreview}
      />

      {/* Section 4: Split Days & Ordered Daily Exercise Slots */}
      <section aria-labelledby="split-days-heading" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-4">
          <div>
            <h2 id="split-days-heading" className="text-base font-bold text-text">
              3. Split Days &amp; Exercise Slots ({draft.splitDays.length})
            </h2>
            <p className="mt-0.5 text-xs text-text-muted">
              Add split days, pick muscle group first to filter active lifts, and configure
              structure, warm-ups, intensifiers, and benchmarks.
            </p>
          </div>
          <button
            type="button"
            data-testid="add-split-day-btn"
            disabled={disabled}
            onClick={handleAddSplitDay}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            + Add Split Day
          </button>
        </div>

        {draft.splitDays.length === 0 ? (
          <div
            data-testid="split-days-empty"
            className="rounded-lg border border-border bg-surface p-6 text-center"
          >
            <p className="text-sm font-semibold text-text">No split days configured yet</p>
            <p className="mt-1 text-xs text-text-muted">
              Start by adding your first split day to schedule ordered exercise slots.
            </p>
            <div className="mt-4">
              <button
                type="button"
                disabled={disabled}
                onClick={handleAddSplitDay}
                className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                + Add First Split Day
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {draft.splitDays.map((day, dayIdx) => (
              <SplitDayEditor
                key={day.id}
                day={day}
                dayIndex={dayIdx}
                totalDays={draft.splitDays.length}
                muscleGroups={muscleGroups}
                catalogSlice={catalogSlice}
                weightUnit={weightUnit}
                disabled={disabled}
                onChange={(nextDay) => handleUpdateSplitDay(dayIdx, nextDay)}
                onMoveUp={() => handleMoveSplitDay(dayIdx, -1)}
                onMoveDown={() => handleMoveSplitDay(dayIdx, 1)}
                onRemove={() => handleRemoveSplitDay(dayIdx)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4">
        <p className="text-xs text-text-muted">
          Pessimistic save: changes are confirmed by the server before updating saved state.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {onCancel !== undefined ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-4 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
            >
              Cancel
            </button>
          ) : null}

          <button
            type="submit"
            data-testid="save-program-btn"
            disabled={disabled}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-5 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {saving ? "Saving Program…" : mode === "create" ? "Save Program" : "Save Changes"}
          </button>
        </div>
      </div>
    </form>
  );
}
