import { type ReactElement, useEffect, useState } from "react";
import { makeCatalogApiError } from "@/api/errorMap";
import type { ResolvedExercise, UserExerciseOverlay } from "@/api/types";
import { confirmDiscard } from "@/components/guard/discardPrompt";
import {
  CUSTOM_EXERCISE_SOURCE,
  CustomExerciseForm,
} from "@/components/registry/CustomExerciseForm";
import { ExerciseList } from "@/components/registry/ExerciseList";
import {
  CatalogErrorAlert,
  useCatalogSelector,
  useShellSelector,
} from "@/components/registry/formatters";
import { useUnsavedSources } from "@/pwa/unsavedChanges";
import { selectResolvedExercises } from "@/stores/catalogStore";

export interface RegistryViewProps {
  readonly initialMuscleGroupId?: string | undefined;
  readonly initialSearchQuery?: string | undefined;
  readonly initialShowArchived?: boolean | undefined;
  readonly initialShowCustomForm?: boolean | undefined;
}

function buildArchiveOverlay(exercise: ResolvedExercise): UserExerciseOverlay {
  const nextArchived = !exercise.isArchived;
  const nextVersion = (exercise.overlay?.version ?? 0) + 1;
  const userId = exercise.overlay?.userId ?? "";

  if (exercise.isCustom) {
    return {
      exerciseRefId: exercise.exerciseRefId,
      userId,
      isCustom: true,
      customName: exercise.overlay?.customName ?? exercise.displayName,
      customPrimaryMuscleId:
        exercise.overlay?.customPrimaryMuscleId ?? exercise.primaryMuscleGroupId,
      customSecondaryMuscles: exercise.overlay?.customSecondaryMuscles ?? exercise.secondaryMuscles,
      isBenchmarkEligibleOverride:
        exercise.overlay?.isBenchmarkEligibleOverride ?? exercise.isBenchmarkEligible,
      isArchived: nextArchived,
      updatedAtEpochMs: Date.now(),
      version: nextVersion,
    };
  }

  const masterExerciseId =
    exercise.masterExercise?.id ?? exercise.overlay?.masterExerciseId ?? exercise.exerciseRefId;

  return {
    exerciseRefId: exercise.exerciseRefId,
    userId,
    masterExerciseId,
    isCustom: false,
    ...(exercise.overlay?.customName !== undefined
      ? { customName: exercise.overlay.customName }
      : {}),
    ...(exercise.overlay?.customPrimaryMuscleId !== undefined
      ? { customPrimaryMuscleId: exercise.overlay.customPrimaryMuscleId }
      : {}),
    customSecondaryMuscles: exercise.overlay?.customSecondaryMuscles ?? [],
    ...(exercise.overlay?.isBenchmarkEligibleOverride !== undefined
      ? { isBenchmarkEligibleOverride: exercise.overlay.isBenchmarkEligibleOverride }
      : {}),
    isArchived: nextArchived,
    updatedAtEpochMs: Date.now(),
    version: nextVersion,
  };
}

export function RegistryView({
  initialMuscleGroupId = "",
  initialSearchQuery = "",
  initialShowArchived = false,
  initialShowCustomForm = false,
}: RegistryViewProps): ReactElement {
  const catalogStatus = useCatalogSelector((state) => state.catalogStatus);
  const catalogError = useCatalogSelector((state) => state.catalogError);
  const catalogSource = useCatalogSelector((state) => state.catalogSource);
  const muscleGroups = useCatalogSelector((state) => state.muscleGroups);
  const masterExercises = useCatalogSelector((state) => state.masterExercises);
  const overlays = useCatalogSelector((state) => state.overlays);
  const equipmentProfiles = useCatalogSelector((state) => state.equipmentProfiles);
  const pinnedNotes = useCatalogSelector((state) => state.pinnedNotes);
  const mutating = useCatalogSelector((state) => state.mutating);
  const mutationError = useCatalogSelector((state) => state.mutationError);
  const loadCatalog = useCatalogSelector((state) => state.loadCatalog);
  const upsertUserExerciseOverlay = useCatalogSelector((state) => state.upsertUserExerciseOverlay);
  const clearMutationError = useCatalogSelector((state) => state.clearMutationError);

  const weightUnit = useShellSelector((state) => state.weightUnit);

  const [selectedMuscleGroupId, setSelectedMuscleGroupId] = useState<string>(initialMuscleGroupId);
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);
  const [showArchived, setShowArchived] = useState<boolean>(initialShowArchived);
  const [showCustomForm, setShowCustomForm] = useState<boolean>(initialShowCustomForm);
  const [pendingArchiveId, setPendingArchiveId] = useState<string | null>(null);
  const [keptNewerName, setKeptNewerName] = useState<string | null>(null);
  const unsavedSources = useUnsavedSources().split("\n");

  useEffect(() => {
    if (catalogStatus === "idle") {
      void loadCatalog({ includeArchived: true });
    }
  }, [catalogStatus, loadCatalog]);

  const catalogSlice = {
    masterExercises,
    overlays,
    equipmentProfiles,
    pinnedNotes,
  };

  const allExercisesIncludingArchived = selectResolvedExercises(catalogSlice, {
    includeArchived: true,
  });
  const exercisesInArchiveScope = selectResolvedExercises(catalogSlice, {
    includeArchived: showArchived,
  });
  const matching = selectResolvedExercises(catalogSlice, {
    ...(selectedMuscleGroupId.length > 0 ? { muscleGroupId: selectedMuscleGroupId } : {}),
    includeArchived: showArchived,
    ...(searchQuery.trim().length > 0 ? { searchQuery } : {}),
  });
  // A row with unsaved text stays on screen, whatever the filters say.
  const matchingIds = new Set(matching.map((item) => item.exerciseRefId));
  const filteredExercises = [
    ...matching,
    ...allExercisesIncludingArchived.filter(
      (item) =>
        !matchingIds.has(item.exerciseRefId) &&
        (unsavedSources.includes(`registry-profile:${item.exerciseRefId}`) ||
          unsavedSources.includes(`registry-note:${item.exerciseRefId}`)),
    ),
  ];

  const countByMuscleGroup = new Map<string, number>();
  for (const exercise of exercisesInArchiveScope) {
    countByMuscleGroup.set(
      exercise.primaryMuscleGroupId,
      (countByMuscleGroup.get(exercise.primaryMuscleGroupId) ?? 0) + 1,
    );
  }

  const hasData = allExercisesIncludingArchived.length > 0;
  const archivedCount = allExercisesIncludingArchived.filter((item) => item.isArchived).length;
  const hasActiveFilters = selectedMuscleGroupId.length > 0 || searchQuery.trim().length > 0;

  const handleRefresh = (): void => {
    void loadCatalog({ includeArchived: true });
  };

  const handleToggleArchive = async (exercise: ResolvedExercise): Promise<void> => {
    setPendingArchiveId(exercise.exerciseRefId);
    setKeptNewerName(null);
    try {
      const result = await upsertUserExerciseOverlay(buildArchiveOverlay(exercise));
      if (result.ok && result.keptNewer === true) {
        setKeptNewerName(exercise.displayName);
      }
    } finally {
      setPendingArchiveId(null);
    }
  };

  const handleToggleCustomForm = async (): Promise<void> => {
    if (!showCustomForm) {
      setShowCustomForm(true);
    } else if (await confirmDiscard(CUSTOM_EXERCISE_SOURCE)) {
      setShowCustomForm(false);
    }
  };

  const handleClearFilters = (): void => {
    setSelectedMuscleGroupId("");
    setSearchQuery("");
  };

  const sourceLabel =
    catalogSource === "live"
      ? "Live Catalog"
      : catalogSource === "cache"
        ? "Cached Snapshot"
        : catalogStatus === "loading" || catalogStatus === "idle"
          ? "Loading…"
          : "Unavailable";

  const sourceDotClass =
    catalogSource === "live"
      ? "bg-success"
      : catalogSource === "cache"
        ? "bg-warning"
        : catalogStatus === "error"
          ? "bg-danger"
          : "bg-info";

  return (
    <div className="flex flex-col gap-5" data-testid="registry-view">
      {/* Header Bar */}
      <section className="rounded-lg border border-border bg-surface p-4 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-text">Exercise Registry</h1>
              <span
                data-testid="registry-source-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-xs font-semibold text-text"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${sourceDotClass}`}
                  aria-hidden="true"
                />
                <span>{sourceLabel}</span>
              </span>
            </div>
            <p className="mt-1.5 max-w-2xl text-sm text-text-muted">
              Two-tier append-only master catalog with user-scoped custom overlays, collapsed
              equipment setup profiles, and persistent pinned form notes.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="registry-refresh-btn"
              onClick={handleRefresh}
              disabled={catalogStatus === "loading"}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
            >
              {catalogStatus === "loading" ? "Refreshing…" : "Refresh"}
            </button>

            <button
              type="button"
              data-testid="toggle-custom-exercise-form"
              aria-expanded={showCustomForm}
              onClick={() => {
                void handleToggleCustomForm();
              }}
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover"
            >
              {showCustomForm ? "Hide Custom Form" : "+ New Custom Exercise"}
            </button>
          </div>
        </div>
      </section>

      {/* Global Mutation Error Banner */}
      {mutationError !== null ? (
        <CatalogErrorAlert
          error={mutationError}
          testId="registry-mutation-error"
          onDismiss={clearMutationError}
        />
      ) : null}

      {keptNewerName !== null ? (
        <p
          role="status"
          data-testid="registry-kept-newer"
          className="rounded-lg border-2 border-warning bg-surface px-4 py-3 text-sm text-text"
        >
          A newer version of {keptNewerName} was kept. Your change was not saved. The newer version
          is shown.
        </p>
      ) : null}

      {/* Inline Custom Exercise Authoring Card */}
      {showCustomForm ? (
        <CustomExerciseForm
          muscleGroups={muscleGroups}
          onCreated={() => setShowCustomForm(false)}
          onCancel={() => setShowCustomForm(false)}
        />
      ) : null}

      {/* Filter Bar */}
      <section
        aria-label="Filter exercise registry"
        className="rounded-lg border border-border bg-surface p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-md">
            <label
              htmlFor="registry-search-input"
              className="text-xs font-semibold text-text-muted"
            >
              Search exercises
            </label>
            <input
              id="registry-search-input"
              data-testid="registry-search-input"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search by name, biomechanics, or ID…"
              className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted"
            />
          </div>

          <label
            htmlFor="registry-show-archived"
            className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 self-start rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text sm:self-end"
          >
            <input
              id="registry-show-archived"
              data-testid="registry-show-archived"
              type="checkbox"
              checked={showArchived}
              onChange={(event) => setShowArchived(event.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            <span>Show archived{archivedCount > 0 ? ` (${archivedCount})` : ""}</span>
          </label>
        </div>

        <fieldset
          data-testid="registry-muscle-filters"
          className="mt-3 flex flex-wrap items-center gap-1.5 border-0 p-0"
        >
          <legend className="sr-only">Filter by primary muscle group</legend>
          <button
            type="button"
            data-testid="muscle-filter-all"
            aria-pressed={selectedMuscleGroupId === ""}
            onClick={() => setSelectedMuscleGroupId("")}
            className={
              selectedMuscleGroupId === ""
                ? "inline-flex min-h-11 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-text-inverse"
                : "inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent"
            }
          >
            <span>All</span>
            <span className="tabular-nums-metric opacity-90">
              ({exercisesInArchiveScope.length})
            </span>
          </button>

          {muscleGroups.map((mg) => {
            const count = countByMuscleGroup.get(mg.id) ?? 0;
            const active = selectedMuscleGroupId === mg.id;
            return (
              <button
                key={mg.id}
                type="button"
                data-testid={`muscle-filter-${mg.id}`}
                aria-pressed={active}
                onClick={() => setSelectedMuscleGroupId(mg.id)}
                className={
                  active
                    ? "inline-flex min-h-11 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-text-inverse"
                    : "inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent"
                }
              >
                <span>{mg.name}</span>
                <span className="tabular-nums-metric opacity-90">({count})</span>
              </button>
            );
          })}
        </fieldset>
      </section>

      {/* Main Content: 4 UX States (loading, error, empty, populated) */}
      {catalogStatus === "error" && hasData ? (
        <CatalogErrorAlert
          error={
            catalogError ??
            makeCatalogApiError({
              code: "UNKNOWN_ERROR",
              message: "Unable to refresh the exercise registry.",
              source: "ui.RegistryView",
            })
          }
          testId="registry-refresh-error"
          onRetry={handleRefresh}
          retryLabel="Retry"
        />
      ) : null}

      {!hasData && (catalogStatus === "loading" || catalogStatus === "idle") ? (
        <section
          data-testid="registry-loading"
          aria-busy="true"
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-6"
        >
          <p className="text-sm font-semibold text-text">Loading exercise registry…</p>
          <p className="text-xs text-text-muted">
            Fetching muscle groups, master lifts, overlays, equipment setup profiles, and pinned
            notes.
          </p>
          <div className="mt-2 grid gap-3">
            {[1, 2, 3].map((slot) => (
              <div
                key={slot}
                className="h-20 animate-pulse rounded-md border border-border bg-surface-elevated"
                aria-hidden="true"
              />
            ))}
          </div>
        </section>
      ) : !hasData && catalogStatus === "error" ? (
        <section data-testid="registry-error">
          <CatalogErrorAlert
            error={
              catalogError ??
              makeCatalogApiError({
                code: "UNKNOWN_ERROR",
                message: "Unable to load the exercise registry.",
                source: "ui.RegistryView",
              })
            }
            onRetry={handleRefresh}
            retryLabel="Retry"
          />
        </section>
      ) : allExercisesIncludingArchived.length === 0 ? (
        <section
          data-testid="registry-empty"
          className="rounded-lg border border-border bg-surface p-6 text-center"
        >
          <h2 className="text-base font-bold text-text">No exercises in the registry yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-text-muted">
            The master catalog is currently empty. Refresh to sync with the server or create a
            user-scoped custom exercise to get started.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setShowCustomForm(true)}
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover"
            >
              + New Custom Exercise
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-4 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent"
            >
              Refresh Catalog
            </button>
          </div>
        </section>
      ) : filteredExercises.length === 0 ? (
        <section
          data-testid="registry-empty"
          className="rounded-lg border border-border bg-surface p-6 text-center"
        >
          <h2 className="text-base font-bold text-text">No exercises match your current filters</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-text-muted">
            {hasActiveFilters
              ? "Try clearing your search query or switching back to all muscle groups."
              : !showArchived && archivedCount > 0
                ? `All ${archivedCount} exercises in this view are archived. Enable "Show archived" to inspect or restore them.`
                : "Adjust your filters to view exercises in the registry."}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {hasActiveFilters ? (
              <button
                type="button"
                data-testid="registry-clear-filters-btn"
                onClick={handleClearFilters}
                className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover"
              >
                Clear Filters
              </button>
            ) : null}
            {!showArchived && archivedCount > 0 ? (
              <button
                type="button"
                onClick={() => setShowArchived(true)}
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-4 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent"
              >
                Show Archived ({archivedCount})
              </button>
            ) : null}
          </div>
        </section>
      ) : (
        <ExerciseList
          exercises={filteredExercises}
          muscleGroups={muscleGroups}
          weightUnit={weightUnit}
          mutating={mutating}
          pendingArchiveId={pendingArchiveId}
          onToggleArchive={handleToggleArchive}
        />
      )}
    </div>
  );
}

export function RegistryRouteView(): ReactElement {
  return <RegistryView />;
}
