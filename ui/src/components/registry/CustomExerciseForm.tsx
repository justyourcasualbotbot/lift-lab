import { type FormEvent, type ReactElement, useEffect, useRef, useState } from "react";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type {
  FieldValidationIssue,
  MuscleGroup,
  SecondaryMuscleWeight,
  UserExerciseOverlay,
} from "@/api/types";
import { controlClass } from "@/components/forms/classes";
import { ErrorSummary } from "@/components/forms/ErrorSummary";
import { leaveFieldOnEnter } from "@/components/forms/enterKey";
import { describedBy, FieldError, TextField } from "@/components/forms/TextField";
import { confirmDiscard } from "@/components/guard/discardPrompt";
import {
  CatalogErrorAlert,
  createClientId,
  useCatalogSelector,
} from "@/components/registry/formatters";
import { issueFor, summaryItems, withoutField } from "@/components/registry/registryForm";
import { setUnsavedChanges, useUnsavedSource } from "@/pwa/unsavedChanges";

const DEFAULT_SECONDARY_VOLUME_WEIGHT = 0.5;

export const CUSTOM_EXERCISE_SOURCE = "registry-custom-exercise";

const FIELD_IDS: Readonly<Record<string, string>> = {
  "user_exercise_overlay.custom_name": "custom-exercise-name",
  "user_exercise_overlay.custom_primary_muscle_id": "custom-exercise-primary-muscle",
};

export interface CustomExerciseFormProps {
  readonly muscleGroups: readonly MuscleGroup[];
  readonly initialError?: CatalogApiError | null | undefined;
  readonly onCreated?: ((overlay: UserExerciseOverlay) => void) | undefined;
  readonly onCancel?: (() => void) | undefined;
}

export function CustomExerciseForm({
  muscleGroups,
  initialError = null,
  onCreated,
  onCancel,
}: CustomExerciseFormProps): ReactElement {
  const upsertUserExerciseOverlay = useCatalogSelector((state) => state.upsertUserExerciseOverlay);
  const clearMutationError = useCatalogSelector((state) => state.clearMutationError);
  const storeMutating = useCatalogSelector((state) => state.mutating);

  const [customName, setCustomName] = useState<string>("");
  const [customPrimaryMuscleId, setCustomPrimaryMuscleId] = useState<string>("");
  const [selectedSecondaryIds, setSelectedSecondaryIds] = useState<readonly string[]>([]);
  const [benchmarkEligible, setBenchmarkEligible] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<CatalogApiError | null>(initialError);

  const [keptNewer, setKeptNewer] = useState<boolean>(false);
  const [nameTouched, setNameTouched] = useState<boolean>(false);
  const [failures, setFailures] = useState<number>(0);
  const summaryRef = useRef<HTMLDivElement>(null);

  const disabled = submitting || storeMutating;

  useUnsavedSource(
    CUSTOM_EXERCISE_SOURCE,
    customName.trim().length > 0 ||
      customPrimaryMuscleId.length > 0 ||
      selectedSecondaryIds.length > 0 ||
      benchmarkEligible,
  );

  // Focus the first invalid control, else the summary.
  useEffect(() => {
    if (failures === 0) {
      return;
    }
    const invalid = document.querySelector<HTMLElement>(
      '[data-testid="custom-exercise-form"] [aria-invalid="true"]',
    );
    (invalid ?? summaryRef.current)?.focus();
  }, [failures]);

  const nameError =
    issueFor(formError, "user_exercise_overlay.custom_name") ??
    (nameTouched && customName.trim().length === 0 ? "Enter a name." : undefined);
  const muscleError = issueFor(formError, "user_exercise_overlay.custom_primary_muscle_id");

  const handleCancel = async (): Promise<void> => {
    if (await confirmDiscard(CUSTOM_EXERCISE_SOURCE)) {
      onCancel?.();
    }
  };

  const secondaryCandidates = muscleGroups.filter((mg) => mg.id !== customPrimaryMuscleId);

  const handlePrimaryMuscleChange = (nextPrimaryId: string): void => {
    setCustomPrimaryMuscleId(nextPrimaryId);
    setSelectedSecondaryIds((prev) => prev.filter((id) => id !== nextPrimaryId));
  };

  const handleToggleSecondary = (muscleId: string, checked: boolean): void => {
    setSelectedSecondaryIds((prev) => {
      if (checked) {
        return prev.includes(muscleId) ? prev : [...prev, muscleId];
      }
      return prev.filter((id) => id !== muscleId);
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const fieldErrors: FieldValidationIssue[] = [];

    const trimmedName = customName.trim();
    if (trimmedName.length === 0) {
      fieldErrors.push({
        fieldPath: "user_exercise_overlay.custom_name",
        code: "invalid_field",
        message: "Enter a name.",
      });
    }

    if (customPrimaryMuscleId.trim().length === 0) {
      fieldErrors.push({
        fieldPath: "user_exercise_overlay.custom_primary_muscle_id",
        code: "invalid_field",
        message: "Pick a primary muscle group.",
      });
    }

    if (fieldErrors.length > 0) {
      setFormError(
        makeCatalogApiError({
          code: "INVALID_ARGUMENT",
          message: "Check the fields below.",
          source: "ui.CustomExerciseForm",
          fieldErrors,
        }),
      );
      setFailures((value) => value + 1);
      return;
    }

    const secondaryMuscles: readonly SecondaryMuscleWeight[] = selectedSecondaryIds
      .filter((id) => id !== customPrimaryMuscleId)
      .map((muscleGroupId) => ({
        muscleGroupId,
        volumeWeight: DEFAULT_SECONDARY_VOLUME_WEIGHT,
      }));

    const overlay: UserExerciseOverlay = {
      exerciseRefId: createClientId("custom-ex"),
      userId: "",
      isCustom: true,
      customName: trimmedName,
      customPrimaryMuscleId,
      customSecondaryMuscles: secondaryMuscles,
      isBenchmarkEligibleOverride: benchmarkEligible,
      isArchived: false,
      updatedAtEpochMs: Date.now(),
      version: 1,
    };

    setSubmitting(true);
    setFormError(null);
    setKeptNewer(false);
    try {
      const result = await upsertUserExerciseOverlay(overlay);
      // Shown here, not again in the page banner.
      clearMutationError();
      if (!result.ok) {
        setFormError(result.error);
        setFailures((value) => value + 1);
        return;
      }
      if (result.keptNewer === true) {
        setKeptNewer(true);
        return;
      }

      setCustomName("");
      setCustomPrimaryMuscleId("");
      setSelectedSecondaryIds([]);
      setBenchmarkEligible(false);
      setNameTouched(false);
      setFormError(null);
      setUnsavedChanges(CUSTOM_EXERCISE_SOURCE, false);
      onCreated?.(result.value);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      data-testid="custom-exercise-form"
      aria-labelledby="custom-exercise-form-heading"
      className="rounded-lg border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="custom-exercise-form-heading" className="text-base font-bold text-text">
            New Custom Exercise
          </h2>
          <p className="mt-1 text-xs text-text-muted">
            Saved as a user-scoped overlay without altering the append-only master registry.
          </p>
        </div>

        {onCancel !== undefined ? (
          <button
            type="button"
            onClick={() => {
              void handleCancel();
            }}
            disabled={submitting}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
          >
            Close
          </button>
        ) : null}
      </div>

      {keptNewer ? (
        <p
          role="status"
          data-testid="custom-exercise-kept-newer"
          className="mt-3 rounded-md border-2 border-warning bg-bg px-3 py-2 text-sm text-text"
        >
          A newer version was kept. Your change was not saved. The list shows the newer version.
        </p>
      ) : null}

      {formError !== null ? (
        <div className="mt-3">
          {formError.fieldErrors.length > 0 ? (
            <ErrorSummary
              ref={summaryRef}
              testId="custom-exercise-error"
              title="There is a problem"
              items={summaryItems(formError.fieldErrors, FIELD_IDS)}
              requestId={formError.requestId}
              onDismiss={() => setFormError(null)}
            />
          ) : (
            <CatalogErrorAlert
              error={formError}
              testId="custom-exercise-error"
              onDismiss={() => setFormError(null)}
            />
          )}
        </div>
      ) : null}

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        onKeyDown={leaveFieldOnEnter}
        className="mt-4 flex flex-col gap-4"
        noValidate
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="custom-exercise-name"
            testId="custom-exercise-name-input"
            label="Exercise Name"
            required
            value={customName}
            disabled={disabled}
            error={nameError}
            onChange={(value) => {
              setCustomName(value);
              setFormError((prev) => withoutField(prev, "user_exercise_overlay.custom_name"));
            }}
            onBlur={() => setNameTouched(true)}
            placeholder="e.g. Chest-Supported Single-Arm Row"
          />

          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor="custom-exercise-primary-muscle"
              className="text-xs font-semibold text-text"
            >
              Primary Muscle Group
            </label>
            <select
              id="custom-exercise-primary-muscle"
              data-testid="custom-exercise-primary-muscle-select"
              required
              value={customPrimaryMuscleId}
              disabled={disabled}
              aria-invalid={muscleError !== undefined}
              aria-describedby={describedBy("custom-exercise-primary-muscle", muscleError)}
              onChange={(event) => {
                handlePrimaryMuscleChange(event.target.value);
                setFormError((prev) =>
                  withoutField(prev, "user_exercise_overlay.custom_primary_muscle_id"),
                );
              }}
              className={controlClass(muscleError !== undefined)}
            >
              <option value="">Select primary muscle group…</option>
              {muscleGroups.map((mg) => (
                <option key={mg.id} value={mg.id}>
                  {mg.name}
                </option>
              ))}
            </select>
            <FieldError id="custom-exercise-primary-muscle-error" message={muscleError} />
          </div>
        </div>

        <fieldset className="rounded-md border border-border bg-bg p-3">
          <legend className="px-1 text-xs font-semibold text-text">
            Secondary Muscle Groups (optional, 0.5× volume weight)
          </legend>
          {secondaryCandidates.length === 0 ? (
            <p className="mt-1 text-xs text-text-muted">No secondary muscle groups available.</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {secondaryCandidates.map((mg) => {
                const checkboxId = `custom-secondary-muscle-${mg.id}`;
                const checked = selectedSecondaryIds.includes(mg.id);
                return (
                  <label
                    key={mg.id}
                    htmlFor={checkboxId}
                    className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs font-medium transition-colors ${
                      checked
                        ? "border-accent bg-surface text-accent"
                        : "border-border bg-surface text-text hover:border-accent"
                    }`}
                  >
                    <input
                      id={checkboxId}
                      data-testid={`custom-secondary-checkbox-${mg.id}`}
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) => handleToggleSecondary(mg.id, event.target.checked)}
                      className="h-4 w-4 accent-accent"
                    />
                    <span>{mg.name}</span>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label
            htmlFor="custom-exercise-benchmark"
            className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-text"
          >
            <input
              id="custom-exercise-benchmark"
              data-testid="custom-exercise-benchmark-checkbox"
              type="checkbox"
              checked={benchmarkEligible}
              disabled={disabled}
              onChange={(event) => setBenchmarkEligible(event.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            <span>Benchmark Eligible (allow benchmark slot assignment)</span>
          </label>

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {onCancel !== undefined ? (
              <button
                type="button"
                onClick={() => {
                  void handleCancel();
                }}
                disabled={submitting}
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-4 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
              >
                Cancel
              </button>
            ) : null}
            <button
              type="submit"
              data-testid="custom-exercise-submit"
              disabled={disabled}
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {submitting ? "Saving…" : "Create Custom Exercise"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
