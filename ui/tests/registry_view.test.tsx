import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { makeCatalogApiError } from "@/api/errorMap";
import type {
  EquipmentSetupProfile,
  MasterExercise,
  MuscleGroup,
  PinnedNote,
  ResolvedExercise,
  UserExerciseOverlay,
} from "@/api/types";
import { CustomExerciseForm } from "@/components/registry/CustomExerciseForm";
import { EquipmentProfileAccordion } from "@/components/registry/EquipmentProfileAccordion";
import { ExerciseList } from "@/components/registry/ExerciseList";
import { RegistryRouteView, RegistryView } from "@/routes/registry";
import { resetCatalogStore, selectResolvedExercises, useCatalogStore } from "@/stores/catalogStore";
import { useShellStore } from "@/stores/shellStore";

const SAMPLE_MUSCLE_GROUPS: readonly MuscleGroup[] = [
  {
    id: "chest",
    name: "Chest",
    region: "upper_push",
    defaultRecoveryHours: 48,
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 4,
  },
  {
    id: "triceps",
    name: "Triceps",
    region: "arms",
    defaultRecoveryHours: 36,
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 4,
  },
  {
    id: "back_lats",
    name: "Lats",
    region: "upper_pull",
    defaultRecoveryHours: 48,
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 4,
  },
  {
    id: "quads",
    name: "Quads",
    region: "lower_quad",
    defaultRecoveryHours: 72,
    defaultMinFreqPerWeek: 1,
    defaultMaxFreqPerWeek: 3,
  },
];

const SAMPLE_MASTER_EXERCISES: readonly MasterExercise[] = [
  {
    id: "ex-bench",
    canonicalName: "Barbell Bench Press",
    movementPattern: "horizontal_push",
    equipmentCategory: "barbell",
    primaryMuscleGroupId: "chest",
    secondaryMuscles: [{ muscleGroupId: "triceps", volumeWeight: 0.5 }],
    isBenchmarkEligible: true,
    biomechanicalProfile: "Mid-range stretched horizontal press on flat bench",
    createdAtEpochMs: 1_730_000_000_000,
  },
  {
    id: "ex-pulldown",
    canonicalName: "Lat Pulldown",
    movementPattern: "vertical_pull",
    equipmentCategory: "cable",
    primaryMuscleGroupId: "back_lats",
    secondaryMuscles: [],
    isBenchmarkEligible: false,
    biomechanicalProfile: "Vertical humeral adduction on cable tower",
    createdAtEpochMs: 1_730_000_000_000,
  },
];

const SAMPLE_OVERLAYS: readonly UserExerciseOverlay[] = [
  {
    exerciseRefId: "custom-ex-row",
    userId: "local_primary",
    isCustom: true,
    customName: "Chest-Supported Single-Arm Row",
    customPrimaryMuscleId: "back_lats",
    customSecondaryMuscles: [{ muscleGroupId: "triceps", volumeWeight: 0.5 }],
    isBenchmarkEligibleOverride: false,
    isArchived: false,
    updatedAtEpochMs: 1_730_000_100_000,
    version: 1,
  },
];

const SAMPLE_PROFILES: readonly EquipmentSetupProfile[] = [
  {
    id: "prof-bench-home",
    userId: "local_primary",
    exerciseRefId: "ex-bench",
    profileName: "Home Rack",
    isDefault: true,
    attributes: {
      benchAngleDeg: 0,
      jHookHeight: "Hole 14",
      safetyPinSlot: "Hole 7",
      cablePulleyHeight: "Notch 12",
      seatSlot: "Slot 3",
      attachment: "Fat Gripz",
      gripWidth: "Pinky on rings",
      customKv: {},
    },
    loadIncrementKg: 2.5,
    updatedAtEpochMs: 1_730_000_200_000,
    version: 1,
  },
];

const SAMPLE_PINNED_NOTES: readonly PinnedNote[] = [
  {
    id: "note-bench-1",
    userId: "local_primary",
    exerciseRefId: "ex-bench",
    content: "Pause 1s on chest and drive heels down",
    status: "active",
    updatedAtEpochMs: 1_730_000_300_000,
    version: 1,
  },
  {
    id: "note-bench-dismissed",
    userId: "local_primary",
    exerciseRefId: "ex-bench",
    content: "Old dismissed cue should stay hidden",
    status: "dismissed",
    updatedAtEpochMs: 1_730_000_300_000,
    version: 2,
  },
];

function seedPopulatedCatalog(overrides?: {
  readonly overlays?: readonly UserExerciseOverlay[];
  readonly masterExercises?: readonly MasterExercise[];
  readonly equipmentProfiles?: readonly EquipmentSetupProfile[];
  readonly pinnedNotes?: readonly PinnedNote[];
  readonly catalogSource?: "live" | "cache";
}): void {
  useCatalogStore.setState({
    catalogStatus: "ready",
    catalogError: null,
    catalogSource: overrides?.catalogSource ?? "live",
    muscleGroups: SAMPLE_MUSCLE_GROUPS,
    masterExercises: overrides?.masterExercises ?? SAMPLE_MASTER_EXERCISES,
    overlays: overrides?.overlays ?? SAMPLE_OVERLAYS,
    equipmentProfiles: overrides?.equipmentProfiles ?? SAMPLE_PROFILES,
    pinnedNotes: overrides?.pinnedNotes ?? SAMPLE_PINNED_NOTES,
  });
}

describe("RegistryRouteView UX states (loading, empty, populated, error)", () => {
  beforeEach(() => {
    resetCatalogStore();
    useShellStore.getState().reset();
  });

  it("renders the loading state cleanly when catalogStatus is loading", () => {
    useCatalogStore.setState({
      catalogStatus: "loading",
      catalogError: null,
      catalogSource: null,
    });

    const html = renderToStaticMarkup(<RegistryRouteView />);

    expect(html).toContain('data-testid="registry-loading"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading exercise registry");
    expect(html).not.toContain('data-testid="registry-list"');
  });

  it("renders distinct empty-catalog vs zero-filter-matches empty states", () => {
    // 1. Empty catalog (zero exercises total)
    useCatalogStore.setState({
      catalogStatus: "ready",
      catalogSource: "live",
      muscleGroups: SAMPLE_MUSCLE_GROUPS,
      masterExercises: [],
      overlays: [],
      equipmentProfiles: [],
      pinnedNotes: [],
    });

    const emptyCatalogHtml = renderToStaticMarkup(<RegistryRouteView />);
    expect(emptyCatalogHtml).toContain('data-testid="registry-empty"');
    expect(emptyCatalogHtml).toContain("No exercises in the registry yet");
    expect(emptyCatalogHtml).not.toContain('data-testid="registry-clear-filters-btn"');

    // 2. Populated catalog, zero filter matches
    seedPopulatedCatalog();
    const emptyFilterHtml = renderToStaticMarkup(
      <RegistryView initialSearchQuery="does-not-exist-xyz" />,
    );
    expect(emptyFilterHtml).toContain('data-testid="registry-empty"');
    expect(emptyFilterHtml).toContain("No exercises match your current filters");
    expect(emptyFilterHtml).toContain('data-testid="registry-clear-filters-btn"');
    expect(emptyFilterHtml).toContain("Clear Filters");
  });

  it("renders the populated state with two-tier badges, muscle chips, source badge, and mutation error banner", () => {
    seedPopulatedCatalog({ catalogSource: "cache" });
    useCatalogStore.setState({
      mutationError: makeCatalogApiError({
        code: "CONFLICT",
        message: "Stale overlay version",
        requestId: "req-conflict-42",
      }),
    });

    const html = renderToStaticMarkup(<RegistryRouteView />);

    expect(html).toContain('data-testid="registry-list"');
    expect(html).toContain("Cached Snapshot");
    expect(html).toContain("Barbell Bench Press");
    expect(html).toContain("Chest-Supported Single-Arm Row");
    expect(html).toContain(">Master<");
    expect(html).toContain(">Custom<");
    expect(html).toContain("Primary: Chest");
    expect(html).toContain("Triceps (50%)");
    expect(html).toContain("Barbell");
    expect(html).toContain("Horizontal Push");
    expect(html).toContain("Benchmark Eligible");
    expect(html).toContain('data-testid="registry-mutation-error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Update Conflict");
    expect(html).toContain("req-conflict-42");
  });

  it("renders error state with Retry button and maps unknown backend codes via catalogErrorDisplayMap fallback", () => {
    useCatalogStore.setState({
      catalogStatus: "error",
      catalogError: makeCatalogApiError({
        code: "UNKNOWN_ERROR",
        catalogErrorCode: "FUTURE_CATALOG_DRIFT_CODE",
        message: "Unrecognized backend catalog fault",
        requestId: "req-err-99",
      }),
      catalogSource: null,
    });

    const html = renderToStaticMarkup(<RegistryRouteView />);

    expect(html).toContain('data-testid="registry-error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Unexpected Catalog Error (FUTURE_CATALOG_DRIFT_CODE)");
    expect(html).toContain("Unrecognized backend catalog fault");
    expect(html).toContain("req-err-99");
    expect(html).toContain(">Retry<");
  });
});

describe("Append-only master registry invariant", () => {
  beforeEach(() => {
    resetCatalogStore();
    useShellStore.getState().reset();
  });

  it("renders Archive / Restore toggle on master exercises and NEVER renders a Delete button", () => {
    seedPopulatedCatalog({
      overlays: [
        {
          exerciseRefId: "ex-pulldown",
          userId: "local_primary",
          masterExerciseId: "ex-pulldown",
          isCustom: false,
          customSecondaryMuscles: [],
          isArchived: true,
          updatedAtEpochMs: 1_730_000_500_000,
          version: 2,
        },
      ],
    });

    const html = renderToStaticMarkup(<RegistryView initialShowArchived={true} />);

    // Active master exercise shows Archive
    expect(html).toContain('data-testid="archive-toggle-ex-bench"');
    expect(html).toContain(">Archive<");

    // Archived master exercise shows Restore + Archived badge
    expect(html).toContain('data-testid="archive-toggle-ex-pulldown"');
    expect(html).toContain(">Restore<");
    expect(html).toContain(">Archived<");

    // Strict append-only invariant: zero Delete controls anywhere
    expect(html.toLowerCase()).not.toContain(">delete<");
    expect(html.toLowerCase()).not.toContain("delete exercise");
  });
});

describe("EquipmentProfileAccordion collapsed-by-default & expanded setup attributes/notes", () => {
  const sampleExercise: ResolvedExercise = {
    exerciseRefId: "ex-bench",
    displayName: "Barbell Bench Press",
    isCustom: false,
    isArchived: false,
    masterExercise: SAMPLE_MASTER_EXERCISES[0],
    primaryMuscleGroupId: "chest",
    secondaryMuscles: [{ muscleGroupId: "triceps", volumeWeight: 0.5 }],
    isBenchmarkEligible: true,
    equipmentCategory: "barbell",
    movementPattern: "horizontal_push",
    biomechanicalProfile: "Mid-range stretched horizontal press on flat bench",
    equipmentProfiles: SAMPLE_PROFILES,
    defaultEquipmentProfile: SAMPLE_PROFILES[0],
    activePinnedNotes: SAMPLE_PINNED_NOTES.filter((note) => note.status === "active"),
  };

  it("stays collapsed by default (aria-expanded=false) with default profile chip and pinned note count", () => {
    const html = renderToStaticMarkup(
      <EquipmentProfileAccordion exercise={sampleExercise} weightUnit="kg" />,
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-testid="default-profile-chip-ex-bench"');
    expect(html).toContain("Default: Home Rack · 2.5 kg");
    expect(html).toContain('data-testid="pinned-notes-count-ex-bench"');
    expect(html).toContain("1 pinned note");

    // Setup attributes, form, and note content must stay hidden while collapsed
    expect(html).not.toContain('data-testid="equipment-panel-ex-bench"');
    expect(html).not.toContain("Hole 14");
    expect(html).not.toContain("Pause 1s on chest");
  });

  it("formats default profile chip in lb when weightUnit is lb and handles missing profile cleanly", () => {
    const lbHtml = renderToStaticMarkup(
      <EquipmentProfileAccordion exercise={sampleExercise} weightUnit="lb" />,
    );
    expect(lbHtml).toContain("Default: Home Rack · 5.5 lb");

    const noProfileExercise: ResolvedExercise = {
      ...sampleExercise,
      equipmentProfiles: [],
      defaultEquipmentProfile: undefined,
      activePinnedNotes: [],
    };
    const emptyHtml = renderToStaticMarkup(
      <EquipmentProfileAccordion exercise={noProfileExercise} weightUnit="kg" />,
    );
    expect(emptyHtml).toContain("No setup profile");
    expect(emptyHtml).not.toContain('data-testid="pinned-notes-count-ex-bench"');
  });

  it("renders setup attributes, inline profile form, and active pinned notes with Dismiss when initialExpanded=true", () => {
    const html = renderToStaticMarkup(
      <EquipmentProfileAccordion
        exercise={sampleExercise}
        weightUnit="kg"
        initialExpanded={true}
      />,
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-testid="equipment-panel-ex-bench"');

    // All setup attributes visible
    expect(html).toContain("0°");
    expect(html).toContain("Hole 14");
    expect(html).toContain("Hole 7");
    expect(html).toContain("Notch 12");
    expect(html).toContain("Slot 3");
    expect(html).toContain("Fat Gripz");
    expect(html).toContain("Pinky on rings");

    // Inline profile form visible with accessible labels
    expect(html).toContain('data-testid="equipment-profile-form-ex-bench"');
    expect(html).toContain("Profile Name");
    expect(html).toContain("Load Increment (kg)");
    expect(html).toContain("Bench Angle");
    expect(html).toContain("J-Hook Height");
    expect(html).toContain("Safety Pin Slot");
    expect(html).toContain("Cable Pulley Height");
    expect(html).toContain("Seat Slot");
    expect(html).toContain("Attachment");
    expect(html).toContain("Grip Width");

    // Active pinned notes + Dismiss button + Add Pinned Note form
    expect(html).toContain('data-testid="pinned-note-item-note-bench-1"');
    expect(html).toContain("Pause 1s on chest and drive heels down");
    expect(html).toContain('data-testid="dismiss-note-btn-note-bench-1"');
    expect(html).toContain(">Dismiss<");
    expect(html).toContain('data-testid="pinned-note-form-ex-bench"');
    expect(html).toContain("Add Pinned Note");
  });
});

describe("CustomExerciseForm accessibility & inline validation errors", () => {
  it("renders properly labeled fields, muscle options, and inline role=alert error banner with fieldErrors", () => {
    const validationError = makeCatalogApiError({
      code: "INVALID_ARGUMENT",
      message: "Custom exercise payload failed validation.",
      requestId: "req-val-17",
      fieldErrors: [
        {
          fieldPath: "user_exercise_overlay.custom_name",
          code: "invalid_field",
          message: "custom user exercise requires a non-empty custom_name",
        },
        {
          fieldPath: "user_exercise_overlay.custom_primary_muscle_id",
          code: "invalid_field",
          message: "custom user exercise requires a non-empty custom_primary_muscle_id",
        },
      ],
    });

    const html = renderToStaticMarkup(
      <CustomExerciseForm muscleGroups={SAMPLE_MUSCLE_GROUPS} initialError={validationError} />,
    );

    expect(html).toContain('data-testid="custom-exercise-form"');
    expect(html).toContain('for="custom-exercise-name"');
    expect(html).toContain('id="custom-exercise-name"');
    expect(html).toContain('for="custom-exercise-primary-muscle"');
    expect(html).toContain('id="custom-exercise-primary-muscle"');
    expect(html).toContain('for="custom-exercise-benchmark"');
    expect(html).toContain('id="custom-exercise-benchmark"');

    // Muscle options populated in primary select and secondary checkboxes
    expect(html).toContain('<option value="chest">Chest</option>');
    expect(html).toContain('<option value="back_lats">Lats</option>');
    expect(html).toContain('data-testid="custom-secondary-checkbox-triceps"');

    // Inline error banner with role="alert", formatted title/detail, fieldErrors, and requestId
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="custom-exercise-error"');
    expect(html).toContain("Invalid Input");
    expect(html).toContain("user_exercise_overlay.custom_name");
    expect(html).toContain("custom user exercise requires a non-empty custom_name");
    expect(html).toContain("user_exercise_overlay.custom_primary_muscle_id");
    expect(html).toContain("req-val-17");
  });
});

describe("Muscle-group & search filtering via selectResolvedExercises + ExerciseList", () => {
  beforeEach(() => {
    resetCatalogStore();
    useShellStore.getState().reset();
  });

  it("filters resolved exercises by primary muscle group and search query cleanly", () => {
    seedPopulatedCatalog();
    const state = useCatalogStore.getState();

    const latExercises = selectResolvedExercises(state, {
      muscleGroupId: "back_lats",
      includeArchived: false,
    });
    expect(latExercises.map((ex) => ex.exerciseRefId)).toEqual(["custom-ex-row", "ex-pulldown"]);

    const searchHtml = renderToStaticMarkup(
      <ExerciseList
        exercises={selectResolvedExercises(state, {
          muscleGroupId: "back_lats",
          searchQuery: "single-arm",
        })}
        muscleGroups={SAMPLE_MUSCLE_GROUPS}
        weightUnit="kg"
        onToggleArchive={() => {}}
      />,
    );

    expect(searchHtml).toContain("Chest-Supported Single-Arm Row");
    expect(searchHtml).not.toContain("Barbell Bench Press");
    expect(searchHtml).not.toContain("Lat Pulldown");
  });
});
