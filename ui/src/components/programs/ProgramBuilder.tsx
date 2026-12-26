import { type FormEvent, type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { type CatalogApiError, formatCatalogError, makeCatalogApiError } from "@/api/errorMap";
import type {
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
  controlClass,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "@/components/forms/classes";
import { ErrorSummary, focusControl } from "@/components/forms/ErrorSummary";
import { leaveFieldOnEnter } from "@/components/forms/enterKey";
import { parseWholeNumber } from "@/components/forms/numbers";
import { TextField } from "@/components/forms/TextField";
import { askToDiscard, confirmDiscard } from "@/components/guard/discardPrompt";
import { MesocycleSection } from "@/components/programs/MesocycleSection";
import {
  computeLocalPlannedBalance,
  MuscleBalanceStrip,
} from "@/components/programs/MuscleBalanceStrip";
import type { ProgramFormBinding } from "@/components/programs/programBinding";
import {
  activeText,
  balanceKey,
  contentKey,
  type FieldTexts,
  type FormIssue,
  fieldDomId,
  fieldKeys,
  findSlot,
  readField,
  type ServerFormIssue,
  serverFormIssues,
  toPayload,
  validateProgram,
  withWarmupKeys,
} from "@/components/programs/programForm";
import { createBlankExerciseSlot, SplitDayEditor } from "@/components/programs/SplitDayEditor";
import {
  CatalogErrorAlert,
  createClientId,
  formatEnumLabel,
  useCatalogSelector,
  useShellSelector,
} from "@/components/registry/formatters";
import { setUnsavedChanges, useUnsavedSource } from "@/pwa/unsavedChanges";
import { selectIsProgramViewOnly, selectResolvedExercises } from "@/stores/catalogStore";

export const PROGRAM_BUILDER_SOURCE = "program-builder";

const DEFAULT_PLAN: PhaseWeekPlan = {
  initialWeeks: 2,
  intenseWeeks: 4,
  deloadWeeks: 1,
  benchmarkWeeks: 1,
};

const PROGRAM_STATUS_OPTIONS: readonly ProgramStatus[] = [
  "draft",
  "active",
  "completed",
  "archived",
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

function createMesocycle(programId: string, userId: string, cycleNumber: number): Mesocycle {
  return {
    id: createClientId("meso"),
    programId,
    userId,
    cycleNumber,
    currentPhase: "initial",
    phaseWeekPlan: DEFAULT_PLAN,
    startDateEpochMs: Date.now(),
    benchmarkDiscontinuous: false,
  };
}

export function createDraftProgram(historyWindowX = 6): Program {
  const now = Date.now();
  const programId = createClientId("prog");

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
    activeMesocycle: createMesocycle(programId, "", 1),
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

/** "conflict": save refused. "exists": create refused. "behind": changed before an Advance. */
type Conflict = "conflict" | "exists" | "behind";

const CONFLICT_TEXT: Readonly<Record<Conflict, string>> = {
  conflict:
    "This program was changed somewhere else, so your save was not applied. Your changes are still on this screen.",
  exists:
    "This program already exists. An earlier save probably reached the server. Open it to see what was saved. Your changes are still on this screen.",
  behind: "This program changed somewhere else. Load the latest version to see it.",
};

export interface ProgramBuilderProps {
  readonly mode: "create" | "edit";
  readonly initialProgram?: Program | undefined;
  readonly initialPlannedBalance?: ProgramWithBalance["plannedBalance"] | undefined;
  /** All cycles of the program, ascending. */
  readonly mesocycles?: readonly Mesocycle[] | undefined;
  /** The program is a saved copy from this device: view only. */
  readonly cached?: boolean | undefined;
  readonly onSaved?: ((saved: ProgramWithBalance) => void) | undefined;
  readonly onCancel?: (() => void) | undefined;
  /** Loads the program again and replaces this builder; false if that failed. */
  readonly onLoadLatest?: (() => Promise<boolean>) | undefined;
  readonly renderProgramLink?:
    | ((programId: string, label: string, testId: string) => ReactElement)
    | undefined;
}

export function ProgramBuilder({
  mode,
  initialProgram,
  initialPlannedBalance,
  mesocycles = [],
  cached = false,
  onSaved,
  onCancel,
  onLoadLatest,
  renderProgramLink,
}: ProgramBuilderProps): ReactElement {
  const muscleGroups = useCatalogSelector((state) => state.muscleGroups);
  const masterExercises = useCatalogSelector((state) => state.masterExercises);
  const overlays = useCatalogSelector((state) => state.overlays);
  const equipmentProfiles = useCatalogSelector((state) => state.equipmentProfiles);
  const pinnedNotes = useCatalogSelector((state) => state.pinnedNotes);
  const catalogStatus = useCatalogSelector((state) => state.catalogStatus);
  const catalogSource = useCatalogSelector((state) => state.catalogSource);
  const catalogError = useCatalogSelector((state) => state.catalogError);
  const storeMutating = useCatalogSelector((state) => state.mutating);
  const previewLoading = useCatalogSelector((state) => state.previewLoading);
  const previewError = useCatalogSelector((state) => state.previewError);
  const loadCatalog = useCatalogSelector((state) => state.loadCatalog);
  const createOrUpdateProgram = useCatalogSelector((state) => state.createOrUpdateProgram);
  const advanceMesocyclePhase = useCatalogSelector((state) => state.advanceMesocyclePhase);
  const previewProgramBalance = useCatalogSelector((state) => state.previewProgramBalance);
  const clearMutationError = useCatalogSelector((state) => state.clearMutationError);

  const weightUnit = useShellSelector((state) => state.weightUnit);
  const defaultHistoryWindowX = useShellSelector((state) => state.uiConfig.history_window_x);

  /** The program as last loaded or saved. */
  const [baseline, setBaseline] = useState<Program>(() =>
    withWarmupKeys(initialProgram ?? createDraftProgram(defaultHistoryWindowX)),
  );
  const [draft, setDraft] = useState<Program>(baseline);
  const [texts, setTexts] = useState<FieldTexts>({});
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  /** The errors found by the last save attempt. */
  const [attempt, setAttempt] = useState<readonly FormIssue[]>([]);
  const [serverIssues, setServerIssues] = useState<readonly ServerFormIssue[]>([]);
  const [requestError, setRequestError] = useState<CatalogApiError | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [advancingPhase, setAdvancingPhase] = useState<boolean>(false);
  const [loadingLatest, setLoadingLatest] = useState<boolean>(false);
  const [loadFailed, setLoadFailed] = useState<boolean>(false);
  const [focusRequest, setFocusRequest] = useState<number>(0);
  const [serverBalance, setServerBalance] = useState<{
    readonly signature: string;
    readonly entries: ProgramWithBalance["plannedBalance"];
  } | null>(() =>
    initialProgram !== undefined &&
    initialPlannedBalance !== undefined &&
    initialPlannedBalance.length > 0
      ? { signature: balanceKey(initialProgram), entries: initialPlannedBalance }
      : null,
  );

  const summaryRef = useRef<HTMLDivElement>(null);
  const conflictRef = useRef<HTMLDivElement>(null);
  const previewSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const requestedBalanceRef = useRef<string | null>(serverBalance?.signature ?? null);

  // ---------------------------------------------------------------------------
  // Validation and dirtiness
  // ---------------------------------------------------------------------------

  const clientIssues = validateProgram(draft, texts, weightUnit);
  const liveServerIssues = serverIssues.filter(
    (issue) => issue.key === null || readField(draft, issue.key) === issue.valueWhenReported,
  );
  const dirty =
    contentKey(draft) !== contentKey(baseline) || clientIssues.some((issue) => issue.unreadable);
  useUnsavedSource(PROGRAM_BUILDER_SOURCE, dirty);

  const viewOnly = selectIsProgramViewOnly(draft);
  const readOnly = cached || viewOnly;
  const busy = saving || advancingPhase || loadingLatest || storeMutating;
  const disabled = busy || readOnly;

  const errorFor = (key: string): string | undefined => {
    // Only after a save attempt or after leaving the field.
    const client =
      attempt.some((issue) => issue.key === key) || touched.has(key)
        ? clientIssues.find((issue) => issue.key === key)?.message
        : undefined;
    return client ?? liveServerIssues.find((issue) => issue.key === key)?.message;
  };

  const form: ProgramFormBinding = {
    unit: weightUnit,
    text: (key, shown) => activeText(texts, key, weightUnit)?.text ?? shown,
    setText: (key, text, unit) => {
      setNotice(null);
      setTexts((prev) => ({ ...prev, [key]: { text, unit } }));
    },
    blur: (key) => setTouched((prev) => (prev.has(key) ? prev : new Set(prev).add(key))),
    error: errorFor,
    savedSlot: (slotId) => findSlot(baseline, slotId),
  };

  const summaryItems = [
    ...clientIssues.filter((issue) => attempt.some((listed) => listed.key === issue.key)),
    ...liveServerIssues,
  ];

  // Focus moves to the first invalid control, else to whatever explains the problem.
  useEffect(() => {
    if (focusRequest === 0) {
      return;
    }
    if (conflictRef.current !== null) {
      conflictRef.current.focus();
      return;
    }
    const invalid = document.querySelector<HTMLElement>(
      '[data-testid="program-builder"] [aria-invalid="true"]',
    );
    if (invalid !== null) {
      focusControl(invalid.id);
      return;
    }
    summaryRef.current?.focus();
  }, [focusRequest]);

  const adopt = (program: Program): void => {
    const next = withWarmupKeys(program);
    setBaseline(next);
    setDraft(next);
    setTexts({});
    setTouched(new Set());
    setAttempt([]);
    setServerIssues([]);
    setRequestError(null);
    setConflict(null);
  };

  // ---------------------------------------------------------------------------
  // Balance preview
  // ---------------------------------------------------------------------------

  const catalogSlice = { masterExercises, overlays, equipmentProfiles, pinnedNotes };
  const allResolvedExercises = selectResolvedExercises(catalogSlice, { includeArchived: true });
  const localBalance = computeLocalPlannedBalance(draft, muscleGroups, allResolvedExercises);
  const signature = balanceKey(draft);
  // A missing name does not stop a preview.
  const previewReady = !clientIssues.some((issue) => issue.key !== fieldKeys.name);
  const previewPayloadRef = useRef<Program>(draft);
  previewPayloadRef.current = toPayload(draft, baseline, weightUnit, "Draft Preview");

  const runServerBalancePreview = useCallback(
    async (expectedSignature: string): Promise<void> => {
      requestedBalanceRef.current = expectedSignature;
      const seq = previewSeqRef.current + 1;
      previewSeqRef.current = seq;
      const res = await previewProgramBalance(previewPayloadRef.current);
      if (previewSeqRef.current === seq && res.ok) {
        setServerBalance({ signature: expectedSignature, entries: res.value });
      }
    },
    [previewProgramBalance],
  );

  // Debounced, and only when something that changes the balance has changed.
  useEffect(() => {
    if (!previewReady || cached || requestedBalanceRef.current === signature) {
      return;
    }
    const timer = globalThis.setTimeout(() => {
      void runServerBalancePreview(signature);
    }, 250);
    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [signature, previewReady, cached, runServerBalancePreview]);

  const serverPreviewCurrent = serverBalance !== null && serverBalance.signature === signature;

  // ---------------------------------------------------------------------------
  // Edits
  // ---------------------------------------------------------------------------

  const editDraft = (updater: (prev: Program) => Program): void => {
    setNotice(null);
    setDraft(updater);
  };

  const updatePhaseWeekPlan = (patch: Partial<PhaseWeekPlan>): void => {
    editDraft((prev) => {
      const meso =
        prev.activeMesocycle ??
        createMesocycle(
          prev.id,
          prev.userId,
          // Never reuse the number of a past cycle.
          Math.max(0, ...mesocycles.map((cycle) => cycle.cycleNumber)) + 1,
        );
      return {
        ...prev,
        activeMesocycle: { ...meso, phaseWeekPlan: { ...meso.phaseWeekPlan, ...patch } },
      };
    });
  };

  const handleAddSplitDay = (): void => {
    editDraft((prev) => ({
      ...prev,
      splitDays: [...prev.splitDays, createSplitDay(prev.id, prev.splitDays.length, weightUnit)],
    }));
  };

  const handleUpdateSplitDay = (dayIdx: number, nextDay: WorkoutSplitDay): void => {
    editDraft((prev) => ({
      ...prev,
      splitDays: prev.splitDays.map((day, idx) =>
        idx === dayIdx ? { ...nextDay, dayIndex: idx } : { ...day, dayIndex: idx },
      ),
    }));
  };

  const handleMoveSplitDay = (dayIdx: number, direction: -1 | 1): void => {
    editDraft((prev) => {
      const targetIdx = dayIdx + direction;
      const copy = [...prev.splitDays];
      const current = copy[dayIdx];
      const swapped = copy[targetIdx];
      if (current === undefined || swapped === undefined) {
        return prev;
      }
      copy[dayIdx] = swapped;
      copy[targetIdx] = current;
      return { ...prev, splitDays: copy.map((day, idx) => ({ ...day, dayIndex: idx })) };
    });
  };

  const handleRemoveSplitDay = (dayIdx: number): void => {
    editDraft((prev) => ({
      ...prev,
      splitDays: prev.splitDays
        .filter((_, idx) => idx !== dayIdx)
        .map((day, idx) => ({ ...day, dayIndex: idx })),
    }));
  };

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  const showProblem = (): void => setFocusRequest((value) => value + 1);

  const showClientIssues = (): void => {
    setAttempt(clientIssues);
    setServerIssues([]);
    setRequestError(null);
    setConflict(null);
    showProblem();
  };

  const showRequestError = (error: CatalogApiError, sent: Program): void => {
    setRequestError(error);
    setServerIssues(serverFormIssues(sent, error.fieldErrors));
    setAttempt([]);
    showProblem();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy || readOnly) {
      return;
    }
    setNotice(null);
    if (clientIssues.length > 0) {
      showClientIssues();
      return;
    }

    const payload = toPayload(draft, baseline, weightUnit);
    setSaving(true);
    setRequestError(null);
    setConflict(null);
    setServerIssues([]);
    setAttempt([]);
    try {
      const res = await createOrUpdateProgram(payload);
      // The failure is shown here, not again on the registry page.
      clearMutationError();
      if (!res.ok) {
        if (res.error.code === "VERSION_CONFLICT") {
          setConflict(draft.version === 0 ? "exists" : "conflict");
          showProblem();
          return;
        }
        // The draft, not the trimmed payload: an error is shown until its field changes.
        showRequestError(res.error, draft);
        return;
      }
      adopt(res.value.program);
      requestedBalanceRef.current = balanceKey(res.value.program);
      setServerBalance({
        signature: balanceKey(res.value.program),
        entries: res.value.plannedBalance,
      });
      setNotice(mode === "create" ? "Program created and saved." : "Program changes saved.");
      setUnsavedChanges(PROGRAM_BUILDER_SOURCE, false);
      // The user may have left while it was saving; do not pull them back.
      if (mountedRef.current) {
        onSaved?.(res.value);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAdvancePhase = async (): Promise<void> => {
    const activeMeso = baseline.activeMesocycle;
    if (mode !== "edit" || activeMeso === undefined || dirty || disabled) {
      return;
    }
    setAdvancingPhase(true);
    setRequestError(null);
    setServerIssues([]);
    setAttempt([]);
    setNotice(null);
    try {
      const res = await advanceMesocyclePhase(
        baseline.id,
        activeMeso.id,
        getNextMesocyclePhase(activeMeso.currentPhase),
      );
      clearMutationError();
      if (!res.ok) {
        // Another tab or device advanced first.
        if (
          res.error.code === "VERSION_CONFLICT" ||
          res.error.code === "NOT_FOUND" ||
          res.error.fieldErrors.some((issue) => issue.code === "invalid_phase_transition")
        ) {
          setConflict("behind");
          showProblem();
          return;
        }
        showRequestError(res.error, baseline);
        return;
      }
      const { mesocycle, programVersion } = res.value;
      adopt({ ...baseline, activeMesocycle: mesocycle, version: programVersion });
      setNotice(
        mesocycle.id !== activeMeso.id
          ? `Cycle ${activeMeso.cycleNumber} finished. Cycle ${mesocycle.cycleNumber} started in the ${formatEnumLabel(mesocycle.currentPhase)} phase.`
          : `Moved to the ${formatEnumLabel(mesocycle.currentPhase)} phase.`,
      );
      if (programVersion === undefined) {
        setConflict("behind");
        showProblem();
      }
    } finally {
      setAdvancingPhase(false);
    }
  };

  const handleLoadLatest = async (): Promise<void> => {
    if (onLoadLatest === undefined) {
      return;
    }
    if (dirty || conflict === "conflict") {
      const discard = await askToDiscard({
        title: "Load the latest version?",
        body: "Your unsaved changes on this page will be lost.",
        confirmLabel: "Load latest",
        cancelLabel: "Keep my changes",
      });
      if (!discard) {
        return;
      }
    }
    setLoadFailed(false);
    setLoadingLatest(true);
    const loaded = await onLoadLatest();
    // On success this builder is already replaced.
    setLoadingLatest(false);
    setLoadFailed(!loaded);
  };

  const handleCancel = async (): Promise<void> => {
    if (await confirmDiscard(PROGRAM_BUILDER_SOURCE)) {
      onCancel?.();
    }
  };

  const handleDiscardChanges = async (): Promise<void> => {
    if (await askToDiscard()) {
      adopt(baseline);
    }
  };

  const activeMeso = draft.activeMesocycle;
  const saveBlockedReason = cached
    ? "You cannot save a saved copy. Connect to the server first."
    : viewOnly
      ? "You cannot save this copy. Load the latest version first."
      : null;
  const advanceBlockedReason = cached
    ? "You cannot advance a saved copy. Connect to the server first."
    : viewOnly
      ? "You cannot advance this copy. Load the latest version first."
      : dirty
        ? "Save or discard your changes before you advance."
        : busy
          ? "Please wait."
          : null;

  const requestTitle = requestError === null ? null : formatCatalogError(requestError);

  return (
    <form
      data-testid="program-builder"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      onKeyDown={leaveFieldOnEnter}
      noValidate
      className="flex flex-col gap-5"
    >
      {readOnly && conflict === null ? (
        <div
          role="status"
          data-testid="program-readonly-notice"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-warning bg-surface px-4 py-3 text-sm text-text"
        >
          <span>
            {cached
              ? "This is a saved copy from this device. You can read it, but not change it."
              : "This copy is view-only. Load the latest version to change it."}
          </span>
          {loadFailed ? (
            <span data-testid="reload-program-failed" className="font-semibold text-danger">
              The server could not be reached.
            </span>
          ) : null}
          {onLoadLatest !== undefined ? (
            <button
              type="button"
              data-testid="reload-program-btn"
              disabled={loadingLatest}
              onClick={() => {
                void handleLoadLatest();
              }}
              className={`ml-auto ${SECONDARY_BUTTON_CLASS}`}
            >
              {loadingLatest ? "Loading…" : "Try again"}
            </button>
          ) : null}
        </div>
      ) : null}

      {catalogStatus === "error" ? (
        <CatalogErrorAlert
          error={
            catalogError ??
            makeCatalogApiError({
              code: "UNKNOWN_ERROR",
              message: "The exercise list could not be loaded.",
              source: "ui.ProgramBuilder",
            })
          }
          testId="builder-catalog-error"
          retryLabel="Load exercises again"
          onRetry={() => {
            void loadCatalog({ includeArchived: true });
          }}
        />
      ) : catalogSource === "cache" ? (
        <p
          role="status"
          data-testid="builder-catalog-cached"
          className="rounded-lg border-2 border-warning bg-surface px-4 py-3 text-sm text-text"
        >
          Cached exercise list. It is a saved copy and may be out of date.
        </p>
      ) : null}

      {conflict !== null ? (
        <div
          ref={conflictRef}
          role="alert"
          tabIndex={-1}
          data-testid="version-conflict-panel"
          className="flex flex-col gap-2 rounded-lg border-2 border-warning bg-surface px-4 py-3 text-sm text-text"
        >
          <p className="font-bold">
            {conflict === "exists" ? "Program already exists" : "Program changed elsewhere"}
          </p>
          <p>{CONFLICT_TEXT[conflict]}</p>
          {loadFailed ? (
            <p data-testid="load-latest-failed" className="font-semibold text-danger">
              The latest version could not be loaded. Your changes are still here.
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 sm:justify-start">
            {conflict === "exists" ? (
              renderProgramLink?.(draft.id, "Open the saved program", "open-existing-program-link")
            ) : (
              <button
                type="button"
                data-testid="load-latest-btn"
                disabled={loadingLatest}
                onClick={() => {
                  void handleLoadLatest();
                }}
                className={PRIMARY_BUTTON_CLASS}
              >
                {loadingLatest ? "Loading…" : "Load latest"}
              </button>
            )}
          </div>
        </div>
      ) : null}

      {summaryItems.length > 0 ? (
        <ErrorSummary
          ref={summaryRef}
          testId="program-builder-error"
          title={requestTitle?.title ?? "There is a problem"}
          items={summaryItems.map((issue) => ({
            message: issue.summary,
            ...(issue.key !== null ? { targetId: fieldDomId(issue.key) } : {}),
          }))}
          requestId={requestTitle?.requestId}
        />
      ) : requestError !== null && requestError.fieldErrors.length === 0 ? (
        <div ref={summaryRef} tabIndex={-1}>
          <CatalogErrorAlert
            error={requestError}
            testId="program-builder-error"
            onDismiss={() => setRequestError(null)}
          />
        </div>
      ) : null}

      {notice !== null ? (
        <output
          data-testid="program-saved-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success bg-surface px-4 py-3 text-sm font-semibold text-success"
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className={SECONDARY_BUTTON_CLASS}>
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
          <div className="min-w-0">
            <h2 id="program-meta-heading" className="text-base font-bold text-text">
              {mode === "create" ? "1. New Program & Goal" : "1. Program Metadata"}
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              Name, goal, status, and how many past sessions to look back on.
            </p>
          </div>
          {onCancel !== undefined ? (
            <button
              type="button"
              data-testid="close-builder-btn"
              onClick={() => {
                void handleCancel();
              }}
              disabled={saving}
              className={SECONDARY_BUTTON_CLASS}
            >
              Close
            </button>
          ) : null}
        </div>

        <div className="mt-4 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextField
            id={fieldDomId(fieldKeys.name)}
            testId="program-name-input"
            label="Program Name"
            className="sm:col-span-2"
            required
            disabled={disabled}
            value={draft.name}
            placeholder="e.g. Hypertrophy Upper / Lower Block"
            error={errorFor(fieldKeys.name)}
            onBlur={() => form.blur(fieldKeys.name)}
            onChange={(name) => editDraft((prev) => ({ ...prev, name }))}
          />

          <div className="flex flex-col gap-1">
            <label htmlFor="program-status-select" className="text-xs font-semibold text-text">
              Status
            </label>
            <select
              id="program-status-select"
              data-testid="program-status-select"
              value={draft.status}
              disabled={disabled}
              onChange={(event) => {
                const status = event.target.value as ProgramStatus;
                editDraft((prev) => ({ ...prev, status }));
              }}
              className={controlClass(false)}
            >
              {PROGRAM_STATUS_OPTIONS.map((status) => (
                <option key={status} value={status}>
                  {formatEnumLabel(status)}
                </option>
              ))}
            </select>
          </div>

          <TextField
            id={fieldDomId(fieldKeys.historyWindow)}
            testId="program-history-window-input"
            label="History Window (Sessions)"
            inputMode="numeric"
            disabled={disabled}
            value={form.text(fieldKeys.historyWindow, String(draft.historyWindowX))}
            error={errorFor(fieldKeys.historyWindow)}
            onBlur={() => form.blur(fieldKeys.historyWindow)}
            onChange={(text) => {
              form.setText(fieldKeys.historyWindow, text);
              const parsed = parseWholeNumber(text);
              if (parsed !== null) {
                editDraft((prev) => ({ ...prev, historyWindowX: parsed }));
              }
            }}
          />

          <TextField
            id="program-goal"
            testId="program-goal-input"
            label="Training Goal"
            className="sm:col-span-2 lg:col-span-4"
            disabled={disabled}
            value={draft.goal}
            placeholder="e.g. Build quad and back size while peaking the squat"
            onChange={(goal) => editDraft((prev) => ({ ...prev, goal }))}
          />
        </div>
      </section>

      <MesocycleSection
        mesocycle={activeMeso}
        defaultPlan={DEFAULT_PLAN}
        cycles={mesocycles}
        form={form}
        disabled={disabled}
        onWeeksChange={updatePhaseWeekPlan}
        advance={
          mode === "edit" && activeMeso !== undefined
            ? {
                nextPhase: getNextMesocyclePhase(activeMeso.currentPhase),
                busy: advancingPhase,
                blockedReason: advanceBlockedReason,
                onAdvance: () => {
                  void handleAdvancePhase();
                },
              }
            : undefined
        }
      />

      {/* Section 3: Live Muscle-Group Frequency & Volume Balance Preview */}
      <MuscleBalanceStrip
        balance={serverPreviewCurrent ? serverBalance.entries : localBalance}
        muscleGroups={muscleGroups}
        source={serverPreviewCurrent ? "server" : "local"}
        loading={previewLoading}
        error={previewError}
        onRefresh={() => {
          if (previewReady) {
            void runServerBalancePreview(signature);
          } else {
            showClientIssues();
          }
        }}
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
            id={fieldDomId(fieldKeys.splitDays)}
            type="button"
            data-testid="add-split-day-btn"
            aria-describedby={
              errorFor(fieldKeys.splitDays) !== undefined ? "split-days-error" : undefined
            }
            disabled={disabled}
            onClick={handleAddSplitDay}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            + Add Split Day
          </button>
          {errorFor(fieldKeys.splitDays) !== undefined ? (
            <p id="split-days-error" className="w-full text-xs font-semibold text-danger">
              {errorFor(fieldKeys.splitDays)}
            </p>
          ) : null}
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
                form={form}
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
        <p className="text-xs text-text-muted" id="save-note">
          {saveBlockedReason ??
            (dirty ? "You have unsaved changes." : "Changes are saved on the server.")}
        </p>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {onCancel !== undefined ? (
            <button
              type="button"
              data-testid="cancel-program-btn"
              onClick={() => {
                void handleCancel();
              }}
              disabled={saving}
              className={SECONDARY_BUTTON_CLASS}
            >
              Cancel
            </button>
          ) : null}

          {mode === "edit" && dirty && !readOnly ? (
            <button
              type="button"
              data-testid="discard-changes-btn"
              disabled={busy}
              onClick={() => {
                void handleDiscardChanges();
              }}
              className={SECONDARY_BUTTON_CLASS}
            >
              Discard changes
            </button>
          ) : null}

          <button
            type="submit"
            data-testid="save-program-btn"
            disabled={disabled}
            aria-describedby="save-note"
            className={PRIMARY_BUTTON_CLASS}
          >
            {saving ? "Saving Program…" : mode === "create" ? "Save Program" : "Save Changes"}
          </button>
        </div>
      </div>
    </form>
  );
}
