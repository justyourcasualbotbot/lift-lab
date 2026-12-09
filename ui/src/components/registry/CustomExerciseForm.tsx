import { type FormEvent, type ReactElement, useState } from "react";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type {
  FieldValidationIssue,
  MuscleGroup,
  SecondaryMuscleWeight,
  UserExerciseOverlay,
} from "@/api/types";
import {
  CatalogErrorAlert,
  createClientId,
  useCatalogSelector,
} from "@/components/registry/formatters";

const DEFAULT_SECONDARY_VOLUME_WEIGHT = 0.5;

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
  const storeMutating = useCatalogSelector((state) => state.mutating);

  const [customName, setCustomName] = useState<string>("");
  const [customPrimaryMuscleId, setCustomPrimaryMuscleId] = useState<string>("");
  const [selectedSecondaryIds, setSelectedSecondaryIds] = useState<readonly string[]>([]);
  const [benchmarkEligible, setBenchmarkEligible] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<CatalogApiError | null>(initialError);

  const disabled = submitting || storeMutating;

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
        message: "Exercise name is required.",
      });
    }

    if (customPrimaryMuscleId.trim().length === 0) {
      fieldErrors.push({
        fieldPath: "user_exercise_overlay.custom_primary_muscle_id",
        code: "invalid_field",
        message: "Primary muscle group is required.",
      });
    }

    if (fieldErrors.length > 0) {
      setFormError(
        makeCatalogApiError({
          code: "INVALID_ARGUMENT",
          message: fieldErrors[0]?.message ?? "Review the custom exercise fields and retry.",
          source: "ui.CustomExerciseForm",
          fieldErrors,
        }),
      );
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
    try {
      const result = await upsertUserExerciseOverlay(overlay);
      if (!result.ok) {
        setFormError(result.error);
        return;
      }

      setCustomName("");
      setCustomPrimaryMuscleId("");
      setSelectedSecondaryIds([]);
      setBenchmarkEligible(false);
      setFormError(null);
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
            onClick={onCancel}
            disabled={submitting}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
          >
            Close
          </button>
        ) : null}
      </div>

      {formError !== null ? (
        <div className="mt-3">
          <CatalogErrorAlert
            error={formError}
            testId="custom-exercise-error"
            onDismiss={() => setFormError(null)}
          />
        </div>
      ) : null}

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mt-4 flex flex-col gap-4"
        noValidate
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="custom-exercise-name" className="text-xs font-semibold text-text">
              Exercise Name
            </label>
            <input
              id="custom-exercise-name"
              data-testid="custom-exercise-name-input"
              type="text"
              required
              value={customName}
              disabled={disabled}
              onChange={(event) => setCustomName(event.target.value)}
              placeholder="e.g. Chest-Supported Single-Arm Row"
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col gap-1.5">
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
              onChange={(event) => handlePrimaryMuscleChange(event.target.value)}
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text disabled:opacity-60"
            >
              <option value="">Select primary muscle group…</option>
              {muscleGroups.map((mg) => (
                <option key={mg.id} value={mg.id}>
                  {mg.name}
                </option>
              ))}
            </select>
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

          <div className="flex flex-wrap items-center gap-2">
            {onCancel !== undefined ? (
              <button
                type="button"
                onClick={onCancel}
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
