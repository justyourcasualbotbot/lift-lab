import { type ReactElement, useEffect, useState } from "react";
import { makeCatalogApiError } from "@/api/errorMap";
import type { ResolvedExercise, UserExerciseOverlay } from "@/api/types";
import {
  CHECK_LABEL_CLASS,
  CHECKBOX_CLASS,
  controlClass,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "@/components/forms/classes";
import { confirmDiscard } from "@/components/guard/discardPrompt";
import { plural } from "@/components/programs/planSummary";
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
import { Badge } from "@/components/ui/Badge";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { PeekCarousel, PeekItem } from "@/components/ui/PeekCarousel";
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

  const sourceTone =
    catalogSource === "live"
      ? "success"
      : catalogSource === "cache"
        ? "warning"
        : catalogStatus === "error"
          ? "danger"
          : "neutral";

  return (
    <div className="flex flex-col gap-4 lg:gap-5" data-testid="registry-view">
      <PageHeader
        title="Exercise Registry"
        subtitle={`${plural(filteredExercises.length, "lift")} shown · select one for its setup and notes`}
        badges={
          <Badge testId="registry-source-badge" dot={sourceTone}>
            {sourceLabel}
          </Badge>
        }
        actions={
          <>
            <button
              type="button"
              data-testid="registry-refresh-btn"
              onClick={handleRefresh}
              disabled={catalogStatus === "loading"}
              className={SECONDARY_BUTTON_CLASS}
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
              className={PRIMARY_BUTTON_CLASS}
            >
              {showCustomForm ? "Close Form" : "+ Custom Lift"}
            </button>
          </>
        }
      />

      {mutationError !== null ? (
        <CatalogErrorAlert
          error={mutationError}
          testId="registry-mutation-error"
          onDismiss={clearMutationError}
        />
      ) : null}

      {keptNewerName !== null ? (
        <Notice tone="warning" testId="registry-kept-newer">
          A newer version of {keptNewerName} was kept. Your change was not saved. The newer version
          is shown.
        </Notice>
      ) : null}

      {showCustomForm ? (
        <CustomExerciseForm
          muscleGroups={muscleGroups}
          onCreated={() => setShowCustomForm(false)}
          onCancel={() => setShowCustomForm(false)}
        />
      ) : null}

      <section aria-label="Filter exercise registry" className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="registry-search-input" className="sr-only">
            Search exercises
          </label>
          <input
            id="registry-search-input"
            data-testid="registry-search-input"
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search lifts…"
            className={`${controlClass(false)} lg:max-w-sm`}
          />
          <label
            htmlFor="registry-show-archived"
            className={`${CHECK_LABEL_CLASS} shrink-0 text-text-muted`}
          >
            <input
              id="registry-show-archived"
              data-testid="registry-show-archived"
              type="checkbox"
              checked={showArchived}
              onChange={(event) => setShowArchived(event.target.checked)}
              className={CHECKBOX_CLASS}
            />
            <span>
              <span className="sr-only">Show </span>Archived
              {archivedCount > 0 ? ` (${archivedCount})` : ""}
            </span>
          </label>
        </div>

        <PeekCarousel label="Filter by main muscle group" testId="registry-muscle-filters">
          <PeekItem
            testId="muscle-filter-all"
            active={selectedMuscleGroupId === ""}
            onSelect={() => setSelectedMuscleGroupId("")}
            title="All Lifts"
            sub={plural(exercisesInArchiveScope.length, "lift")}
          />
          {muscleGroups.map((mg) => (
            <PeekItem
              key={mg.id}
              testId={`muscle-filter-${mg.id}`}
              active={selectedMuscleGroupId === mg.id}
              onSelect={() => setSelectedMuscleGroupId(mg.id)}
              title={mg.name}
              sub={plural(countByMuscleGroup.get(mg.id) ?? 0, "lift")}
            />
          ))}
        </PeekCarousel>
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
          className="card flex flex-col gap-3 p-4 lg:p-5"
        >
          <p className="text-xs font-semibold">Loading exercise registry…</p>
          {[1, 2, 3].map((slot) => (
            <div key={slot} className="tile h-16 animate-pulse" aria-hidden="true" />
          ))}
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
        <section data-testid="registry-empty" className="card p-6 text-center">
          <h2 className="text-sm font-bold">No exercises in the registry yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-text-muted">
            The exercise list is empty. Refresh to load it from the server, or create your own lift.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setShowCustomForm(true)}
              className={PRIMARY_BUTTON_CLASS}
            >
              + Custom Lift
            </button>
            <button type="button" onClick={handleRefresh} className={SECONDARY_BUTTON_CLASS}>
              Refresh Catalog
            </button>
          </div>
        </section>
      ) : filteredExercises.length === 0 ? (
        <section data-testid="registry-empty" className="card p-6 text-center">
          <h2 className="text-sm font-bold">No exercises match your current filters</h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-text-muted">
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
                className={PRIMARY_BUTTON_CLASS}
              >
                Clear Filters
              </button>
            ) : null}
            {!showArchived && archivedCount > 0 ? (
              <button
                type="button"
                onClick={() => setShowArchived(true)}
                className={SECONDARY_BUTTON_CLASS}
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
