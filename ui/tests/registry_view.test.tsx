// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "ws-error-typescript";
import type { CatalogApiClient } from "@/api/client";
import { makeCatalogApiError } from "@/api/errorMap";
import type {
  EquipmentSetupProfile,
  MasterExercise,
  MuscleGroup,
  PinnedNote,
  ResolvedExercise,
  UserExerciseOverlay,
} from "@/api/types";
import { DiscardDialog } from "@/components/guard/DiscardDialog";
import { answerDiscardPrompt } from "@/components/guard/discardPrompt";
import { CustomExerciseForm } from "@/components/registry/CustomExerciseForm";
import { EquipmentProfileAccordion } from "@/components/registry/EquipmentProfileAccordion";
import { ExerciseList } from "@/components/registry/ExerciseList";
import { hasUnsavedChanges } from "@/pwa/unsavedChanges";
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

  it("renders the populated state with the first exercise open, custom badge, muscle chips, source badge, and mutation error banner", () => {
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
    expect(html).toContain(">Custom<");
    expect(html).toContain("Chest (main)");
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

  it("renders Archive / Restore toggle on master exercises and NEVER renders a Delete button", async () => {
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

    const user = userEvent.setup();
    render(<RegistryView initialShowArchived={true} />);

    // Active master exercise shows Archive
    await user.click(screen.getByTestId("equipment-toggle-ex-bench"));
    expect(screen.getByTestId("archive-toggle-ex-bench").textContent).toBe("Archive");
    expect(screen.getByTestId("exercise-row-ex-bench").textContent).not.toContain("Archived");
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();

    // Archived master exercise shows Restore + Archived badge
    await user.click(screen.getByTestId("equipment-toggle-ex-pulldown"));
    expect(screen.queryByTestId("archive-toggle-ex-bench")).toBeNull();
    expect(screen.getByTestId("archive-toggle-ex-pulldown").textContent).toBe("Restore");
    expect(screen.getByTestId("exercise-row-ex-pulldown").textContent).toContain("Archived");

    // Strict append-only invariant: zero Delete controls anywhere
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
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

  const closed = {
    open: false,
    onToggle: () => {},
    heading: "Barbell Bench Press",
    details: "About the exercise",
  } as const;

  it("shows a closed row (aria-expanded=false) with default profile chip and pinned note count", () => {
    const html = renderToStaticMarkup(
      <EquipmentProfileAccordion {...closed} exercise={sampleExercise} weightUnit="kg" />,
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
      <EquipmentProfileAccordion {...closed} exercise={sampleExercise} weightUnit="lb" />,
    );
    expect(lbHtml).toContain("Default: Home Rack · 5.5 lb");

    const noProfileExercise: ResolvedExercise = {
      ...sampleExercise,
      equipmentProfiles: [],
      defaultEquipmentProfile: undefined,
      activePinnedNotes: [],
    };
    const emptyHtml = renderToStaticMarkup(
      <EquipmentProfileAccordion {...closed} exercise={noProfileExercise} weightUnit="kg" />,
    );
    expect(emptyHtml).not.toContain('data-testid="default-profile-chip-ex-bench"');
    expect(emptyHtml).not.toContain('data-testid="pinned-notes-count-ex-bench"');
  });

  it("renders setup attributes, inline profile form, and active pinned notes with Dismiss when open", () => {
    const html = renderToStaticMarkup(
      <EquipmentProfileAccordion
        {...closed}
        exercise={sampleExercise}
        weightUnit="kg"
        open={true}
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
    expect(html).toContain("There is a problem");
    expect(html).toContain("custom user exercise requires a non-empty custom_name");
    expect(html).toContain("custom user exercise requires a non-empty custom_primary_muscle_id");
    // Each message links to its control, which is marked invalid and described by it.
    expect(html).toContain('href="#custom-exercise-name"');
    expect(html).toContain('href="#custom-exercise-primary-muscle"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="custom-exercise-name-error"');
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

// -----------------------------------------------------------------------------
// Interaction tests
// -----------------------------------------------------------------------------

function fakeApi() {
  return {
    listMuscleGroups: vi.fn(async () => ok(SAMPLE_MUSCLE_GROUPS)),
    listExercises: vi.fn<CatalogApiClient["listExercises"]>(async () =>
      ok({
        masterExercises: SAMPLE_MASTER_EXERCISES,
        overlays: SAMPLE_OVERLAYS,
        equipmentProfiles: SAMPLE_PROFILES,
        pinnedNotes: SAMPLE_PINNED_NOTES,
      }),
    ),
    saveEquipmentSetupProfile: vi.fn<CatalogApiClient["saveEquipmentSetupProfile"]>(
      async (profile) => ok(profile),
    ),
    upsertUserExerciseOverlay: vi.fn<CatalogApiClient["upsertUserExerciseOverlay"]>(
      async (overlay) => ok(overlay),
    ),
    upsertPinnedNote: vi.fn<CatalogApiClient["upsertPinnedNote"]>(async (note) => ok(note)),
  };
}

let api: ReturnType<typeof fakeApi>;

describe("registry forms", () => {
  beforeEach(() => {
    resetCatalogStore();
    useShellStore.getState().reset();
    seedPopulatedCatalog();
    api = fakeApi();
    useCatalogStore.getState().setApiClient(api as unknown as CatalogApiClient);
    useCatalogStore.getState().setCacheAdapter({
      loadCatalog: async () => ok(null),
      saveCatalog: async (value) => ok(value),
      loadPrograms: async () => ok(null),
      savePrograms: async (value) => ok(value),
      loadProgramDetail: async () => ok(null),
      saveProgramDetail: async (value) => ok(value),
      deleteProgramDetail: async (programId) => ok(programId),
    });
  });

  afterEach(() => {
    act(() => answerDiscardPrompt(false));
  });

  const input = (testId: string): HTMLInputElement =>
    screen.getByTestId(testId) as HTMLInputElement;

  async function openProfiles() {
    const user = userEvent.setup();
    render(
      <>
        <RegistryView />
        <DiscardDialog />
      </>,
    );
    await user.click(screen.getByTestId("equipment-toggle-ex-bench"));
    return user;
  }

  const setUnit = (unit: "kg" | "lb") =>
    act(() => useShellStore.getState().setWeightUnit(unit, { persist: false }));

  it("keeps the stored increment when only the shown unit changes", async () => {
    setUnit("lb");
    const user = await openProfiles();
    await user.click(screen.getByTestId("edit-profile-btn-prof-bench-home"));
    expect(input("profile-increment-input-ex-bench").value).toBe("5.51");
    expect(hasUnsavedChanges()).toBe(false);
    await user.click(screen.getByTestId("save-profile-btn-ex-bench"));
    await waitFor(() => expect(api.saveEquipmentSetupProfile).toHaveBeenCalled());
    expect(api.saveEquipmentSetupProfile.mock.calls[0]?.[0].loadIncrementKg).toBe(2.5);
  });

  it("converts an increment entered in lb and checks the bounds", async () => {
    setUnit("lb");
    const user = await openProfiles();
    const increment = input("profile-increment-input-ex-bench");
    expect(increment.value).toBe("5");
    await user.clear(increment);
    await user.type(increment, "0");
    await user.tab();
    expect(increment.getAttribute("aria-invalid")).toBe("true");
    await user.type(input("profile-name-input-ex-bench"), "Micro");
    await user.click(screen.getByTestId("save-profile-btn-ex-bench"));
    expect(api.saveEquipmentSetupProfile).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(increment));

    await user.clear(increment);
    await user.type(increment, "2.5");
    await user.click(screen.getByTestId("save-profile-btn-ex-bench"));
    await waitFor(() => expect(api.saveEquipmentSetupProfile).toHaveBeenCalled());
    expect(api.saveEquipmentSetupProfile.mock.calls[0]?.[0].loadIncrementKg).toBeCloseTo(
      1.133980925,
      9,
    );
  });

  it("asks before replacing a profile that was saved in another tab", async () => {
    const user = await openProfiles();
    await user.click(screen.getByTestId("edit-profile-btn-prof-bench-home"));
    const name = input("profile-name-input-ex-bench");
    await user.clear(name);
    await user.type(name, "Rack from tab 2{Enter}");
    expect(api.saveEquipmentSetupProfile).not.toHaveBeenCalled();

    // The other tab saves once.
    const stored = SAMPLE_PROFILES.find((profile) => profile.id === "prof-bench-home");
    const other = SAMPLE_PROFILES.map((profile) =>
      profile === stored
        ? { ...profile, profileName: "Rack from tab 1", version: profile.version + 1 }
        : profile,
    );
    api.listExercises.mockResolvedValue(
      ok({
        masterExercises: SAMPLE_MASTER_EXERCISES,
        overlays: SAMPLE_OVERLAYS,
        equipmentProfiles: other,
        pinnedNotes: SAMPLE_PINNED_NOTES,
      }),
    );
    await user.click(screen.getByTestId("save-profile-btn-ex-bench"));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Rack from tab 1");
    await user.click(screen.getByTestId("discard-cancel-btn"));
    expect(api.saveEquipmentSetupProfile).not.toHaveBeenCalled();
    expect(name.value).toBe("Rack from tab 2");

    await user.click(screen.getByTestId("save-profile-btn-ex-bench"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(api.saveEquipmentSetupProfile).toHaveBeenCalledTimes(1));
    const sent = api.saveEquipmentSetupProfile.mock.calls[0]?.[0];
    expect(sent?.profileName).toBe("Rack from tab 2");
    // Above the stored version, so the server keeps it.
    expect(sent?.version).toBe((stored?.version ?? 0) + 2);
  });

  it("does not save a profile it could not check, and saves a double click once", async () => {
    const user = await openProfiles();
    await user.click(screen.getByTestId("edit-profile-btn-prof-bench-home"));
    await user.type(input("profile-name-input-ex-bench"), " mine");
    api.listExercises.mockResolvedValueOnce(
      err(makeCatalogApiError({ code: "NETWORK_ERROR", message: "offline" })),
    );
    await user.click(screen.getByTestId("save-profile-btn-ex-bench"));
    await screen.findByTestId("equipment-profile-error-ex-bench");
    expect(api.saveEquipmentSetupProfile).not.toHaveBeenCalled();
    expect(input("profile-name-input-ex-bench").value).toContain(" mine");

    const form = screen.getByTestId("equipment-profile-form-ex-bench");
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    await waitFor(() => expect(api.saveEquipmentSetupProfile).toHaveBeenCalled());
    await waitFor(() => expect(input("profile-name-input-ex-bench").value).toBe(""));
    expect(api.saveEquipmentSetupProfile).toHaveBeenCalledTimes(1);
  });

  it("says a newer profile was kept and shows it", async () => {
    api.saveEquipmentSetupProfile.mockImplementation(async (profile) => ({
      ...ok({ ...profile, profileName: "Newer Rack", loadIncrementKg: 5, version: 9 }),
      keptNewer: true,
    }));
    const user = await openProfiles();
    await user.click(screen.getByTestId("edit-profile-btn-prof-bench-home"));
    await user.type(input("profile-name-input-ex-bench"), " mine");
    await user.click(screen.getByTestId("save-profile-btn-ex-bench"));

    expect((await screen.findByTestId("profile-kept-newer-ex-bench")).textContent).toContain(
      "Your change was not saved",
    );
    expect(input("profile-name-input-ex-bench").value).toBe("Newer Rack");
    expect(input("profile-increment-input-ex-bench").value).toBe("5");
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("says a newer pinned note was kept and keeps the typed text", async () => {
    api.upsertPinnedNote.mockImplementation(async (note) => ({
      ...ok({ ...note, content: "Newer cue", version: 9 }),
      keptNewer: true,
    }));
    const user = await openProfiles();
    await user.type(input("pinned-note-input-ex-bench"), "My cue");
    await user.click(screen.getByTestId("submit-note-btn-ex-bench"));
    await screen.findByTestId("note-kept-newer-ex-bench");
    expect(screen.getByTestId("equipment-panel-ex-bench").textContent).toContain("Newer cue");
    expect(input("pinned-note-input-ex-bench").value).toBe("My cue");
  });

  it("links the empty-note error to its input and moves focus there", async () => {
    const user = await openProfiles();
    await user.click(screen.getByTestId("submit-note-btn-ex-bench"));
    const note = input("pinned-note-input-ex-bench");
    expect(document.activeElement).toBe(note);
    expect(note.getAttribute("aria-invalid")).toBe("true");
    const described = document.getElementById(note.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toContain("Enter a note before pinning.");
    await user.type(note, "x");
    expect(note.getAttribute("aria-invalid")).toBe("false");
  });

  it("says a newer exercise was kept when an archive is refused", async () => {
    api.upsertUserExerciseOverlay.mockImplementation(async (overlay) => ({
      ...ok({ ...overlay, isArchived: false, version: 9 }),
      keptNewer: true,
    }));
    const user = userEvent.setup();
    render(<RegistryView />);
    await user.click(screen.getByTestId("archive-toggle-ex-bench"));
    expect((await screen.findByTestId("registry-kept-newer")).textContent).toContain(
      "Barbell Bench Press",
    );
  });

  it("asks before Cancel Edit or another Edit drops typed text", async () => {
    const user = await openProfiles();
    await user.click(screen.getByTestId("edit-profile-btn-prof-bench-home"));
    await user.type(input("profile-name-input-ex-bench"), " x");
    expect(hasUnsavedChanges()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Cancel Edit" }));
    await user.click(await screen.findByTestId("discard-cancel-btn"));
    expect(input("profile-name-input-ex-bench").value).toBe("Home Rack x");

    await user.click(screen.getByRole("button", { name: "Cancel Edit" }));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(input("profile-name-input-ex-bench").value).toBe(""));
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("keeps a row with typed text on screen through filtering and a refresh", async () => {
    const user = await openProfiles();
    await user.type(input("pinned-note-input-ex-bench"), "half a note");
    await user.type(input("registry-search-input"), "pulldown");
    await user.click(screen.getByTestId("registry-refresh-btn"));
    expect(input("pinned-note-input-ex-bench").value).toBe("half a note");
  });

  it("asks before hiding a filled custom exercise form, and saves nothing", async () => {
    const user = userEvent.setup();
    render(
      <>
        <RegistryView />
        <DiscardDialog />
      </>,
    );
    await user.click(screen.getByTestId("toggle-custom-exercise-form"));
    await user.type(input("custom-exercise-name-input"), "Row");
    await user.click(screen.getByTestId("toggle-custom-exercise-form"));
    await user.click(await screen.findByTestId("discard-cancel-btn"));
    expect(input("custom-exercise-name-input").value).toBe("Row");

    await user.click(screen.getByTestId("toggle-custom-exercise-form"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(screen.queryByTestId("custom-exercise-form")).toBeNull());
    expect(hasUnsavedChanges()).toBe(false);
    expect(api.upsertUserExerciseOverlay).not.toHaveBeenCalled();
  });
});
