// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "ws-error-typescript";
import type { CatalogApiClient } from "@/api/client";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type {
  EquipmentSetupProfile,
  MasterExercise,
  Mesocycle,
  MuscleGroup,
  MuscleGroupBalanceState,
  Program,
  UserExerciseOverlay,
  WorkoutSplitDay,
} from "@/api/types";
import { DiscardDialog } from "@/components/guard/DiscardDialog";
import { answerDiscardPrompt } from "@/components/guard/discardPrompt";
import {
  computeLocalPlannedBalance,
  MuscleBalanceStrip,
} from "@/components/programs/MuscleBalanceStrip";
import { getNextMesocyclePhase, ProgramBuilder } from "@/components/programs/ProgramBuilder";
import {
  moveSlot,
  moveWithinSuperset,
  serverFormIssues,
  slotNumbers,
  validateProgram,
} from "@/components/programs/programForm";
import { getBenchmarkEligibilityState } from "@/components/programs/SplitDayEditor";
import { setJustSavedProgram } from "@/components/programs/savedProgram";
import { hasUnsavedChanges } from "@/pwa/unsavedChanges";
import { ProgramsView } from "@/routes/programs";
import { ProgramDetailView } from "@/routes/programs.$programId";
import { resetCatalogStore, selectResolvedExercises, useCatalogStore } from "@/stores/catalogStore";
import { useShellStore } from "@/stores/shellStore";

const SAMPLE_MUSCLE_GROUPS: readonly MuscleGroup[] = [
  {
    id: "quads",
    name: "Quadriceps",
    region: "lower_quad",
    defaultRecoveryHours: 72,
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 3,
  },
  {
    id: "glutes",
    name: "Glutes",
    region: "lower_hinge",
    defaultRecoveryHours: 60,
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 4,
  },
  {
    id: "chest",
    name: "Chest",
    region: "upper_push",
    defaultRecoveryHours: 48,
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 4,
  },
  {
    id: "lats",
    name: "Lats",
    region: "upper_pull",
    defaultRecoveryHours: 48,
    defaultMinFreqPerWeek: 2,
    defaultMaxFreqPerWeek: 4,
  },
];

const SAMPLE_MASTER_EXERCISES: readonly MasterExercise[] = [
  {
    id: "ex-barbell-back-squat",
    canonicalName: "Barbell Back Squat",
    movementPattern: "squat",
    equipmentCategory: "barbell",
    primaryMuscleGroupId: "quads",
    secondaryMuscles: [{ muscleGroupId: "glutes", volumeWeight: 0.5 }],
    isBenchmarkEligible: true,
    biomechanicalProfile: "high_bar_bilateral_knee_dominant_squat",
    createdAtEpochMs: 1_730_000_000_000,
  },
  {
    id: "ex-leg-extension",
    canonicalName: "Leg Extension",
    movementPattern: "isolation",
    equipmentCategory: "machine",
    primaryMuscleGroupId: "quads",
    secondaryMuscles: [],
    isBenchmarkEligible: false,
    biomechanicalProfile: "seated_knee_extension_isolation",
    createdAtEpochMs: 1_730_000_000_000,
  },
  {
    id: "ex-archived-quad",
    canonicalName: "Archived Sissy Squat",
    movementPattern: "squat",
    equipmentCategory: "bodyweight",
    primaryMuscleGroupId: "quads",
    secondaryMuscles: [],
    isBenchmarkEligible: false,
    biomechanicalProfile: "archived_quad_variant",
    createdAtEpochMs: 1_730_000_000_000,
  },
  {
    id: "ex-barbell-bench-press",
    canonicalName: "Barbell Bench Press",
    movementPattern: "horizontal_push",
    equipmentCategory: "barbell",
    primaryMuscleGroupId: "chest",
    secondaryMuscles: [],
    isBenchmarkEligible: true,
    biomechanicalProfile: "flat_press_mid_range_barbell",
    createdAtEpochMs: 1_730_000_000_000,
  },
  {
    id: "ex-lat-pulldown",
    canonicalName: "Lat Pulldown",
    movementPattern: "vertical_pull",
    equipmentCategory: "cable",
    primaryMuscleGroupId: "lats",
    secondaryMuscles: [],
    isBenchmarkEligible: false,
    biomechanicalProfile: "vertical_pull_cable",
    createdAtEpochMs: 1_730_000_000_000,
  },
];

const SAMPLE_OVERLAYS: readonly UserExerciseOverlay[] = [
  {
    exerciseRefId: "ex-archived-quad",
    userId: "local_primary",
    masterExerciseId: "ex-archived-quad",
    isCustom: false,
    customSecondaryMuscles: [],
    isArchived: true,
    updatedAtEpochMs: 1_730_000_100_000,
    version: 1,
  },
];

const SAMPLE_PROFILES: readonly EquipmentSetupProfile[] = [
  {
    id: "prof-squat-home",
    userId: "local_primary",
    exerciseRefId: "ex-barbell-back-squat",
    profileName: "Home Rack",
    isDefault: true,
    attributes: {
      jHookHeight: "Hole 12",
      safetyPinSlot: "Hole 6",
      customKv: {},
    },
    loadIncrementKg: 2.5,
    updatedAtEpochMs: 1_730_000_200_000,
    version: 1,
  },
];

const SAMPLE_SPLIT_DAY: WorkoutSplitDay = {
  id: "day-lower-a",
  programId: "prog-strength-1",
  dayIndex: 0,
  name: "Lower A — Quad & Glute",
  targetMuscleGroupIds: ["quads", "glutes"],
  slots: [
    {
      id: "slot-squat",
      splitDayId: "day-lower-a",
      orderIndex: 0,
      exerciseRefId: "ex-barbell-back-squat",
      equipmentProfileId: "prof-squat-home",
      structuralType: "standard",
      isBenchmark: true,
      plannedWarmups: [{ sets: 2, reps: 5, weightKg: 60, weightUnit: "kg" }],
      targetSets: 4,
      targetRepSpec: { kind: "rep_range", minReps: 5, maxReps: 8 },
      weightUnit: "kg",
      defaultIntensifier: "none",
      programComments: "Controlled 2s descent",
    },
    {
      id: "slot-leg-ext",
      splitDayId: "day-lower-a",
      orderIndex: 1,
      exerciseRefId: "ex-leg-extension",
      structuralType: "superset",
      supersetGroupId: "A",
      isBenchmark: false,
      plannedWarmups: [],
      targetSets: 3,
      targetRepSpec: { kind: "total_rep_pool", totalRepPool: 40 },
      startingWeightKg: 0,
      weightUnit: "kg",
      defaultIntensifier: "dropset",
      programComments: "",
    },
    {
      id: "slot-pulldown",
      splitDayId: "day-lower-a",
      orderIndex: 2,
      exerciseRefId: "ex-lat-pulldown",
      structuralType: "superset",
      supersetGroupId: "A",
      isBenchmark: false,
      plannedWarmups: [],
      targetSets: 3,
      targetRepSpec: { kind: "rep_range", minReps: 10, maxReps: 14 },
      weightUnit: "kg",
      defaultIntensifier: "none",
      programComments: "",
    },
  ],
};

const SAMPLE_PROGRAM: Program = {
  version: 1,
  id: "prog-strength-1",
  userId: "local_primary",
  name: "Powerbuilding Mesocycle A",
  goal: "Peak squat strength while growing quads and upper back",
  status: "active",
  historyWindowX: 6,
  createdAtEpochMs: 1_730_000_000_000,
  updatedAtEpochMs: 1_730_000_500_000,
  splitDays: [SAMPLE_SPLIT_DAY],
  activeMesocycle: {
    id: "meso-1",
    programId: "prog-strength-1",
    userId: "local_primary",
    cycleNumber: 1,
    currentPhase: "initial",
    phaseWeekPlan: {
      initialWeeks: 2,
      intenseWeeks: 4,
      deloadWeeks: 1,
      benchmarkWeeks: 1,
    },
    startDateEpochMs: 1_730_000_000_000,
    benchmarkDiscontinuous: true,
  },
};

const SAMPLE_BALANCE_ALL_STATUSES: readonly MuscleGroupBalanceState[] = [
  {
    userId: "local_primary",
    muscleGroupId: "quads",
    rolling7dSessions: 2,
    daysSinceLastHit: -1,
    rolling7dEffectiveSets: 12.0,
    guardrailStatus: "optimal",
    guardrailReason: "Optimal weekly balance (12.0 effective sets, 2 sessions)",
  },
  {
    userId: "local_primary",
    muscleGroupId: "glutes",
    rolling7dSessions: 1,
    daysSinceLastHit: -1,
    rolling7dEffectiveSets: 2.0,
    guardrailStatus: "under_trained",
    guardrailReason:
      "Effective sets (2.0) below weekly minimum (6.0); Weekly frequency (1 sessions) below minimum (2)",
  },
  {
    userId: "local_primary",
    muscleGroupId: "chest",
    rolling7dSessions: 3,
    daysSinceLastHit: -1,
    rolling7dEffectiveSets: 18.0,
    guardrailStatus: "approaching_limit",
    guardrailReason: "Effective sets (18.0) are approaching weekly maximum (20.0)",
  },
  {
    userId: "local_primary",
    muscleGroupId: "lats",
    rolling7dSessions: 5,
    daysSinceLastHit: -1,
    rolling7dEffectiveSets: 24.5,
    guardrailStatus: "over_trained",
    guardrailReason:
      "Effective sets (24.5) exceed weekly maximum (20.0); Weekly frequency (5 sessions) exceeds maximum (4)",
  },
];

function seedCatalog(): void {
  useCatalogStore.setState({
    catalogStatus: "ready",
    catalogError: null,
    catalogSource: "live",
    muscleGroups: SAMPLE_MUSCLE_GROUPS,
    masterExercises: SAMPLE_MASTER_EXERCISES,
    overlays: SAMPLE_OVERLAYS,
    equipmentProfiles: SAMPLE_PROFILES,
    pinnedNotes: [],
  });
}

describe("ProgramsView 4 UX states (loading, empty, populated, error)", () => {
  beforeEach(() => {
    resetCatalogStore();
    useShellStore.getState().reset();
    seedCatalog();
  });

  it("renders loading state cleanly when programsStatus is loading", () => {
    useCatalogStore.setState({
      programsStatus: "loading",
      programsError: null,
      programsSource: null,
      programs: [],
    });

    const html = renderToStaticMarkup(<ProgramsView />);
    expect(html).toContain('data-testid="programs-loading"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading training programs");
    expect(html).not.toContain('data-testid="programs-list"');
  });

  it("renders empty state with + New Program CTA when programs list is empty", () => {
    useCatalogStore.setState({
      programsStatus: "ready",
      programsError: null,
      programsSource: "live",
      programs: [],
    });

    const html = renderToStaticMarkup(<ProgramsView />);
    expect(html).toContain('data-testid="programs-empty"');
    expect(html).toContain("No training programs yet");
    expect(html).toContain('data-testid="empty-new-program-btn"');
  });

  it("renders populated program cards with phase badge, split counts, and Open Builder link", () => {
    useCatalogStore.setState({
      programsStatus: "ready",
      programsError: null,
      programsSource: "live",
      programs: [SAMPLE_PROGRAM],
    });

    const html = renderToStaticMarkup(<ProgramsView />);
    expect(html).toContain('data-testid="programs-list"');
    expect(html).toContain('data-testid="program-card-prog-strength-1"');
    expect(html).toContain("Powerbuilding Mesocycle A");
    expect(html).toContain("Phase: Initial");
    expect(html).toContain("1 split day");
    expect(html).toContain("3 exercise slots");
    expect(html).toContain('data-testid="open-program-prog-strength-1"');
    expect(html).toContain("Open Builder");
  });

  it("renders error state with Retry button and catalogErrorDisplayMap fallback for unknown backend codes", () => {
    useCatalogStore.setState({
      programsStatus: "error",
      programsError: makeCatalogApiError({
        code: "UNKNOWN_ERROR",
        catalogErrorCode: "PROGRAM_SCHEMA_DRIFT_999",
        message: "Unrecognized backend program list fault",
        requestId: "req-prog-err-7",
      }),
      programsSource: null,
      programs: [],
    });

    const html = renderToStaticMarkup(<ProgramsView />);
    expect(html).toContain('data-testid="programs-error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Unexpected Catalog Error (PROGRAM_SCHEMA_DRIFT_999)");
    expect(html).toContain("Unrecognized backend program list fault");
    expect(html).toContain("req-prog-err-7");
    expect(html).toContain(">Retry<");
  });
});

describe("MuscleBalanceStrip & computeLocalPlannedBalance", () => {
  it("renders all 4 guardrail statuses with weekly hits, effective sets, SVG bars, and reasons", () => {
    const html = renderToStaticMarkup(
      <MuscleBalanceStrip
        balance={SAMPLE_BALANCE_ALL_STATUSES}
        muscleGroups={SAMPLE_MUSCLE_GROUPS}
        source="server"
        initialShowAll={true}
      />,
    );

    expect(html).toContain('data-testid="muscle-balance-strip"');
    expect(html).toContain("Server Preview");

    // All 4 statuses rendered with metrics and guardrail reasons
    expect(html).toContain('data-testid="balance-status-quads"');
    expect(html).toContain(">Optimal<");
    expect(html).toContain("2x/wk");
    expect(html).toContain("12.0 eff. sets");

    expect(html).toContain('data-testid="balance-status-glutes"');
    expect(html).toContain(">Under-trained<");
    expect(html).toContain("2.0 eff. sets");

    expect(html).toContain('data-testid="balance-status-chest"');
    expect(html).toContain(">Approaching Limit<");
    expect(html).toContain("18.0 eff. sets");

    expect(html).toContain('data-testid="balance-status-lats"');
    expect(html).toContain(">Over-trained<");
    expect(html).toContain("24.5 eff. sets");
    expect(html).toContain("exceed weekly maximum (20.0)");
    expect(html).toContain("<svg");
  });

  it("computes local planned balance with 1.0x primary and 0.5x secondary effective sets (0x warmups)", () => {
    const resolved = selectResolvedExercises(
      {
        masterExercises: SAMPLE_MASTER_EXERCISES,
        overlays: SAMPLE_OVERLAYS,
        equipmentProfiles: SAMPLE_PROFILES,
        pinnedNotes: [],
      },
      { includeArchived: true },
    );

    const local = computeLocalPlannedBalance(SAMPLE_PROGRAM, SAMPLE_MUSCLE_GROUPS, resolved);
    const quads = local.find((item) => item.muscleGroupId === "quads");
    const glutes = local.find((item) => item.muscleGroupId === "glutes");
    const lats = local.find((item) => item.muscleGroupId === "lats");

    // 4 sets squat + 3 sets leg extension = 7.0 eff. sets (2 warmups excluded), 1 day hit
    expect(quads?.rolling7dEffectiveSets).toBe(7);
    expect(quads?.rolling7dSessions).toBe(1);
    expect(quads?.guardrailStatus).toBe("under_trained");

    // 4 sets squat * 0.5 secondary = 2.0 eff. sets
    expect(glutes?.rolling7dEffectiveSets).toBe(2);
    expect(glutes?.rolling7dSessions).toBe(1);

    // 3 sets lat pulldown = 3.0 eff. sets
    expect(lats?.rolling7dEffectiveSets).toBe(3);
    expect(lats?.rolling7dSessions).toBe(1);
  });
});

describe("mesocycle phase order", () => {
  it("follows initial -> intense -> deload -> benchmark -> initial", () => {
    expect(getNextMesocyclePhase("initial")).toBe("intense");
    expect(getNextMesocyclePhase("intense")).toBe("deload");
    expect(getNextMesocyclePhase("deload")).toBe("benchmark");
    expect(getNextMesocyclePhase("benchmark")).toBe("initial");
  });
});

describe("benchmark eligibility", () => {
  beforeEach(() => {
    resetCatalogStore();
    seedCatalog();
  });

  it("enforces benchmark eligibility guardrail strictly across exercise, structure, and intensifier", () => {
    const resolved = selectResolvedExercises(useCatalogStore.getState(), { includeArchived: true });
    const squat = resolved.find((ex) => ex.exerciseRefId === "ex-barbell-back-squat");
    const legExt = resolved.find((ex) => ex.exerciseRefId === "ex-leg-extension");
    const baseSlot = SAMPLE_SPLIT_DAY.slots[0];
    expect(squat).toBeDefined();
    expect(legExt).toBeDefined();
    expect(baseSlot).toBeDefined();
    if (baseSlot === undefined) {
      return;
    }

    // Eligible: standard + none + isBenchmarkEligible=true
    expect(getBenchmarkEligibilityState(baseSlot, squat).allowed).toBe(true);

    // Ineligible: exercise has isBenchmarkEligible=false
    expect(getBenchmarkEligibilityState(baseSlot, legExt).allowed).toBe(false);

    // Ineligible: structuralType is myorep_match or superset
    expect(
      getBenchmarkEligibilityState({ ...baseSlot, structuralType: "myorep_match" }, squat).allowed,
    ).toBe(false);
    expect(
      getBenchmarkEligibilityState(
        { ...baseSlot, structuralType: "superset", supersetGroupId: "A" },
        squat,
      ).allowed,
    ).toBe(false);

    // Ineligible: defaultIntensifier is dropset
    expect(
      getBenchmarkEligibilityState({ ...baseSlot, defaultIntensifier: "dropset" }, squat).allowed,
    ).toBe(false);
  });
});

// -----------------------------------------------------------------------------
// Interaction tests
// -----------------------------------------------------------------------------

const MESO = SAMPLE_PROGRAM.activeMesocycle as Mesocycle;

/** One standard slot, so it is valid as it stands. */
const PLAIN_PROGRAM: Program = {
  ...SAMPLE_PROGRAM,
  splitDays: [{ ...SAMPLE_SPLIT_DAY, slots: SAMPLE_SPLIT_DAY.slots.slice(0, 1) }],
};

function detail(program: Program, mesocycles: readonly Mesocycle[] = [MESO]) {
  return { program, plannedBalance: [], mesocycles };
}

function fakeApi() {
  return {
    listMuscleGroups: vi.fn(async () => ok(SAMPLE_MUSCLE_GROUPS)),
    listExercises: vi.fn(async () =>
      ok({
        masterExercises: SAMPLE_MASTER_EXERCISES,
        overlays: SAMPLE_OVERLAYS,
        equipmentProfiles: SAMPLE_PROFILES,
        pinnedNotes: [],
      }),
    ),
    listPrograms: vi.fn(async () => ok([] as readonly Program[])),
    getProgram: vi.fn<CatalogApiClient["getProgram"]>(async () => ok(detail(PLAIN_PROGRAM))),
    createOrUpdateProgram: vi.fn<CatalogApiClient["createOrUpdateProgram"]>(async (program) =>
      ok(detail({ ...program, version: (program.version ?? 0) + 1 })),
    ),
    advanceMesocyclePhase: vi.fn<CatalogApiClient["advanceMesocyclePhase"]>(),
    deleteProgram: vi.fn<CatalogApiClient["deleteProgram"]>(async (programId) => ok(programId)),
    previewProgramBalance: vi.fn<CatalogApiClient["previewProgramBalance"]>(async () => ok([])),
    appendMasterExercise: vi.fn(),
    upsertUserExerciseOverlay: vi.fn(),
    saveEquipmentSetupProfile: vi.fn(),
    upsertPinnedNote: vi.fn(),
    dismissPinnedNote: vi.fn(),
  };
}

let api: ReturnType<typeof fakeApi>;

function installFakes(): void {
  resetCatalogStore();
  useShellStore.getState().reset();
  seedCatalog();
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
}

function failure(code: CatalogApiError["code"], extra: Partial<CatalogApiError> = {}) {
  return err({ ...makeCatalogApiError({ code, message: `${code} happened` }), ...extra });
}

function renderEdit(
  program: Program = PLAIN_PROGRAM,
  props: Partial<Parameters<typeof ProgramBuilder>[0]> = {},
) {
  const user = userEvent.setup();
  const view = render(
    <>
      <ProgramBuilder mode="edit" initialProgram={program} {...props} />
      <DiscardDialog />
    </>,
  );
  return { user, view };
}

const input = (testId: string): HTMLInputElement => screen.getByTestId(testId) as HTMLInputElement;
const button = (testId: string): HTMLButtonElement =>
  screen.getByTestId(testId) as HTMLButtonElement;
const select = (testId: string): HTMLSelectElement =>
  screen.getByTestId(testId) as HTMLSelectElement;

function sentProgram(call = 0): Program {
  const program = api.createOrUpdateProgram.mock.calls[call]?.[0];
  if (program === undefined) {
    throw new Error("no program was saved");
  }
  return program;
}

function firstSlot(program: Program) {
  const slot = program.splitDays[0]?.slots[0];
  if (slot === undefined) {
    throw new Error("no slot");
  }
  return slot;
}

/** The text a control is described by. */
function description(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

afterEach(() => {
  // A prompt left open by a failed test must not leak into the next one.
  act(() => answerDiscardPrompt(false));
});

describe("unsaved changes", () => {
  beforeEach(installFakes);

  it("is dirty only while the content differs from what was loaded", async () => {
    const { user } = renderEdit();
    expect(hasUnsavedChanges()).toBe(false);

    await user.type(input("program-name-input"), "x");
    expect(hasUnsavedChanges()).toBe(true);
    await user.type(input("program-name-input"), "{Backspace}");
    expect(hasUnsavedChanges()).toBe(false);

    await user.clear(input("meso-intense-weeks"));
    expect(hasUnsavedChanges()).toBe(true);
    await user.type(input("meso-intense-weeks"), "4");
    expect(hasUnsavedChanges()).toBe(false);

    // Switching a rep mode or a structure and back is not a change.
    await user.selectOptions(select("slot-rep-mode-0-0"), "total_rep_pool");
    await user.selectOptions(select("slot-rep-mode-0-0"), "rep_range");
    await user.selectOptions(select("slot-structural-select-0-0"), "superset");
    await user.selectOptions(select("slot-structural-select-0-0"), "standard");
    expect(input("slot-max-reps-0-0").value).toBe("8");
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("is clean again after a save, even though the server fills values", async () => {
    api.createOrUpdateProgram.mockImplementation(async (program) =>
      ok(detail({ ...program, version: 2, userId: "server-user", updatedAtEpochMs: 1 })),
    );
    const { user } = renderEdit();
    await user.type(input("program-name-input"), " 2");
    await user.click(button("save-program-btn"));
    await screen.findByTestId("program-saved-banner");
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("asks before Close and Cancel; Escape keeps the draft and focus stays inside", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(
      <>
        <ProgramBuilder mode="create" onCancel={onCancel} />
        <DiscardDialog />
      </>,
    );
    await user.type(input("program-name-input"), "Draft");
    await user.click(button("cancel-program-btn"));

    const dialog = await screen.findByRole("alertdialog");
    expect(document.activeElement).toBe(button("discard-cancel-btn"));
    await user.tab();
    expect(document.activeElement).toBe(button("discard-confirm-btn"));
    await user.tab();
    expect(document.activeElement).toBe(button("discard-cancel-btn"));
    expect(dialog.getAttribute("aria-modal")).toBe("true");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(input("program-name-input").value).toBe("Draft");

    await user.click(button("close-builder-btn"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
  });

  it("makes Advance unavailable, with the reason, and can discard the changes", async () => {
    const { user } = renderEdit();
    expect(button("advance-mesocycle-phase-btn").disabled).toBe(false);
    await user.type(input("program-name-input"), "x");
    expect(button("advance-mesocycle-phase-btn").disabled).toBe(true);
    expect(description(button("advance-mesocycle-phase-btn"))).toContain(
      "Save or discard your changes before you advance.",
    );

    await user.click(button("discard-changes-btn"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(button("advance-mesocycle-phase-btn").disabled).toBe(false));
    expect(input("program-name-input").value).toBe(PLAIN_PROGRAM.name);
  });
});

describe("stale saves and view-only copies", () => {
  beforeEach(installFakes);

  async function openDetail() {
    const user = userEvent.setup();
    render(
      <>
        <ProgramDetailView programId={PLAIN_PROGRAM.id} />
        <DiscardDialog />
      </>,
    );
    await screen.findByTestId("program-builder");
    return user;
  }

  it("keeps the draft on a conflict and replaces it only after confirmation", async () => {
    api.createOrUpdateProgram.mockResolvedValue(failure("VERSION_CONFLICT"));
    const user = await openDetail();
    await user.clear(input("program-name-input"));
    await user.type(input("program-name-input"), "My draft");
    await user.click(button("save-program-btn"));

    const panel = await screen.findByTestId("version-conflict-panel");
    expect(panel.textContent).toContain("changed somewhere else");
    expect(document.activeElement).toBe(panel);
    expect(input("program-name-input").value).toBe("My draft");

    api.getProgram.mockResolvedValue(
      ok(detail({ ...PLAIN_PROGRAM, name: "Saved elsewhere", version: 7 })),
    );
    await user.click(button("load-latest-btn"));
    await user.click(await screen.findByTestId("discard-cancel-btn"));
    expect(input("program-name-input").value).toBe("My draft");

    await user.click(button("load-latest-btn"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(input("program-name-input").value).toBe("Saved elsewhere"));
    expect(screen.queryByTestId("version-conflict-panel")).toBeNull();
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("keeps the draft when the latest version cannot be loaded", async () => {
    api.createOrUpdateProgram.mockResolvedValue(failure("VERSION_CONFLICT"));
    const user = await openDetail();
    await user.type(input("program-name-input"), " mine");
    await user.click(button("save-program-btn"));
    await screen.findByTestId("version-conflict-panel");

    api.getProgram.mockResolvedValue(failure("NETWORK_ERROR"));
    await user.click(button("load-latest-btn"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await screen.findByTestId("load-latest-failed");
    expect(input("program-name-input").value).toBe(`${PLAIN_PROGRAM.name} mine`);

    // Nor does the server coming back replace it.
    const calls = api.getProgram.mock.calls.length;
    api.getProgram.mockResolvedValue(ok(detail({ ...PLAIN_PROGRAM, name: "Saved elsewhere" })));
    act(() => useShellStore.getState().countServerAnswer());
    await wait(50);
    expect(api.getProgram).toHaveBeenCalledTimes(calls);
    expect(input("program-name-input").value).toBe(`${PLAIN_PROGRAM.name} mine`);
  });

  it("opens a program that could not be loaded once the server answers", async () => {
    api.getProgram.mockResolvedValue(failure("NETWORK_ERROR"));
    render(<ProgramDetailView programId={PLAIN_PROGRAM.id} />);
    await screen.findByTestId("program-detail-error");
    // Still failing: one try for each answer, no loop.
    act(() => useShellStore.getState().countServerAnswer());
    await wait(50);
    expect(api.getProgram).toHaveBeenCalledTimes(2);

    api.getProgram.mockResolvedValue(ok(detail(PLAIN_PROGRAM)));
    act(() => useShellStore.getState().countServerAnswer());
    await screen.findByTestId("program-builder");
    expect(api.getProgram).toHaveBeenCalledTimes(3);
  });

  it("says a new program already exists and links to it", async () => {
    api.createOrUpdateProgram.mockResolvedValue(failure("VERSION_CONFLICT"));
    const user = userEvent.setup();
    render(
      <ProgramBuilder
        mode="create"
        renderProgramLink={(id, label, testId) => (
          <a href={`/programs/${id}`} data-testid={testId}>
            {label}
          </a>
        )}
      />,
    );
    await user.type(input("program-name-input"), "Twice");
    await user.click(screen.getByTestId("add-split-day-btn"));
    await user.selectOptions(select("slot-muscle-select-0-0"), "quads");
    await user.selectOptions(select("slot-exercise-select-0-0"), "ex-leg-extension");
    await user.click(button("save-program-btn"));

    expect((await screen.findByTestId("version-conflict-panel")).textContent).toContain(
      "already exists",
    );
    expect(screen.getByTestId("open-existing-program-link").getAttribute("href")).toBe(
      `/programs/${sentProgram().id}`,
    );
    expect(screen.queryByTestId("load-latest-btn")).toBeNull();
  });

  it.each([
    ["a saved copy", { cached: true }, PLAIN_PROGRAM],
    ["an unknown version", {}, { ...PLAIN_PROGRAM, version: undefined }],
  ])("disables Save and Advance for %s and says why", (_name, props, program) => {
    renderEdit(program as Program, props);
    expect(button("save-program-btn").disabled).toBe(true);
    expect(button("advance-mesocycle-phase-btn").disabled).toBe(true);
    expect(description(button("save-program-btn"))).toContain("You cannot save");
    expect(description(button("advance-mesocycle-phase-btn"))).toContain("You cannot advance");
    expect(screen.getByTestId("program-readonly-notice")).toBeTruthy();
  });

  it("asks to load the latest when an Advance finds other changes", async () => {
    api.advanceMesocyclePhase.mockResolvedValue(
      ok({ mesocycle: { ...MESO, currentPhase: "intense" }, programVersion: 9 }),
    );
    const user = await openDetail();
    await user.click(button("advance-mesocycle-phase-btn"));
    await screen.findByTestId("version-conflict-panel");
    expect(button("save-program-btn").disabled).toBe(true);
    expect(screen.getByTestId("load-latest-btn")).toBeTruthy();
  });
});

describe("review regressions", () => {
  beforeEach(installFakes);

  const BENCHMARK: Program = PLAIN_PROGRAM; // squat, standard, no intensifier, benchmark
  const benchmark = () => input("slot-benchmark-checkbox-0-0");

  it("never restores a benchmark onto a slot that is not eligible", async () => {
    const { user } = renderEdit(BENCHMARK);
    await user.selectOptions(select("slot-intensifier-select-0-0"), "dropset");
    await user.selectOptions(select("slot-structural-select-0-0"), "giant_set");
    await user.selectOptions(select("slot-structural-select-0-0"), "standard");
    expect(benchmark().checked).toBe(false);
    await user.click(button("save-program-btn"));
    await waitFor(() => expect(api.createOrUpdateProgram).toHaveBeenCalled());
    expect(firstSlot(sentProgram()).isBenchmark).toBe(false);

    await user.selectOptions(select("slot-exercise-select-0-0"), "ex-leg-extension");
    await user.selectOptions(select("slot-exercise-select-0-0"), "ex-barbell-back-squat");
    expect(benchmark().checked).toBe(false);
  });

  it("lets the user clear a stored benchmark whose exercise is no longer eligible", async () => {
    useCatalogStore.setState({
      masterExercises: SAMPLE_MASTER_EXERCISES.map((item) => ({
        ...item,
        isBenchmarkEligible: false,
      })),
    });
    const { user } = renderEdit(BENCHMARK);
    expect(benchmark().checked).toBe(true);
    await user.click(benchmark());
    expect(benchmark().checked).toBe(false);
    expect(benchmark().disabled).toBe(true);
  });

  it("offers the latest version when another tab has already advanced", async () => {
    api.advanceMesocyclePhase.mockResolvedValue(
      failure("INVALID_ARGUMENT", {
        fieldErrors: [
          { fieldPath: "next_phase", code: "invalid_phase_transition", message: "expected deload" },
        ],
      }),
    );
    const { user } = renderEdit(PLAIN_PROGRAM, { onLoadLatest: async () => true });
    await user.click(button("advance-mesocycle-phase-btn"));
    await screen.findByTestId("version-conflict-panel");
    expect(screen.getByTestId("load-latest-btn")).toBeTruthy();
    expect(screen.queryByTestId("program-builder-error")).toBeNull();
  });

  it("shows the restored muscle group and exercise after Discard changes", async () => {
    const { user } = renderEdit();
    await user.selectOptions(select("slot-muscle-select-0-0"), "chest");
    expect(select("slot-exercise-select-0-0").value).toBe("");
    await user.click(button("discard-changes-btn"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(select("slot-muscle-select-0-0").value).toBe("quads"));
    expect(select("slot-exercise-select-0-0").value).toBe("ex-barbell-back-squat");
    expect(select("slot-exercise-select-0-0").disabled).toBe(false);
  });

  it("removes the summary with its last error, and keeps an error on a padded name", async () => {
    api.createOrUpdateProgram.mockResolvedValue(
      failure("INVALID_ARGUMENT", {
        fieldErrors: [{ fieldPath: "program.name", code: "invalid_field", message: "bad name" }],
      }),
    );
    const { user } = renderEdit();
    await user.type(input("program-name-input"), "  ");
    await user.type(input("program-goal-input"), "!");
    await user.click(button("save-program-btn"));
    expect((await screen.findByTestId("program-builder-error")).textContent).toContain("bad name");
    expect(input("program-name-input").getAttribute("aria-invalid")).toBe("true");
    await user.type(input("program-name-input"), "x");
    expect(screen.queryByTestId("program-builder-error")).toBeNull();
  });

  it("blocks unreadable weeks on a program without a mesocycle", async () => {
    const { user } = renderEdit({ ...PLAIN_PROGRAM, activeMesocycle: undefined });
    const weeks = input("meso-intense-weeks");
    await user.clear(weeks);
    await user.type(weeks, "abc");
    expect(hasUnsavedChanges()).toBe(true);
    await user.click(button("save-program-btn"));
    expect(api.createOrUpdateProgram).not.toHaveBeenCalled();
    expect(description(weeks)).toContain("Enter a whole number from 0 to 52.");
  });

  it("keeps focus in the dialog when the backdrop is clicked", async () => {
    const { user } = renderEdit();
    await user.type(input("program-name-input"), "x");
    await user.click(button("discard-changes-btn"));
    await user.click(await screen.findByRole("alertdialog"));
    expect(document.activeElement).toBe(button("discard-cancel-btn"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("replaces a cached exercise list when the program is loaded live again", async () => {
    useCatalogStore.setState({ catalogSource: "cache" });
    api.getProgram.mockResolvedValueOnce(failure("NETWORK_ERROR"));
    const user = userEvent.setup();
    useCatalogStore.getState().setCacheAdapter({
      loadCatalog: async () => ok(null),
      saveCatalog: async (value) => ok(value),
      loadPrograms: async () => ok([PLAIN_PROGRAM]),
      savePrograms: async (value) => ok(value),
      loadProgramDetail: async () => ok(null),
      saveProgramDetail: async (value) => ok(value),
      deleteProgramDetail: async (programId) => ok(programId),
    });
    render(<ProgramDetailView programId={PLAIN_PROGRAM.id} />);
    await screen.findByTestId("builder-catalog-cached");
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByTestId("builder-catalog-cached")).toBeNull());
    expect(button("save-program-btn").disabled).toBe(false);
  });
});

describe("number fields", () => {
  beforeEach(installFakes);

  it("keeps what is typed: no reset to a default, no doubled digit, no rewritten max", async () => {
    const { user } = renderEdit();
    const weeks = input("meso-intense-weeks");
    await user.clear(weeks);
    expect(weeks.value).toBe("");
    await user.type(weeks, "9");
    expect(weeks.value).toBe("9");

    const min = input("slot-min-reps-0-0");
    await user.clear(min);
    await user.type(min, "12");
    expect(min.value).toBe("12");
    expect(input("slot-max-reps-0-0").value).toBe("8");
    await user.type(min, "{Backspace}{Backspace}6");
    expect(min.value).toBe("6");
    expect(input("slot-max-reps-0-0").value).toBe("8");
  });

  it("validates on blur with the shared bounds", async () => {
    const { user } = renderEdit();
    const sets = input("slot-target-sets-0-0");
    await user.clear(sets);
    await user.type(sets, "25");
    expect(sets.getAttribute("aria-invalid")).toBe("false");
    await user.tab();
    expect(sets.getAttribute("aria-invalid")).toBe("true");
    expect(description(sets)).toContain("Enter a whole number from 1 to 20.");

    const history = input("program-history-window-input");
    await user.clear(history);
    await user.tab();
    expect(description(history)).toContain("Enter a whole number from 1 to 20.");

    const weeks = input("meso-deload-weeks");
    await user.clear(weeks);
    await user.type(weeks, "53");
    await user.tab();
    expect(description(weeks)).toContain("from 0 to 52");
  });

  it("blocks saving, focuses the first bad field and links it from the summary", async () => {
    const { user } = renderEdit();
    const min = input("slot-min-reps-0-0");
    await user.clear(min);
    await user.type(min, "9");
    await user.clear(input("program-name-input"));
    await user.click(button("save-program-btn"));

    expect(api.createOrUpdateProgram).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(input("program-name-input")));
    const summary = screen.getByTestId("program-builder-error");
    expect(summary.getAttribute("role")).toBe("alert");
    expect(summary.tabIndex).toBe(-1);
    const link = within(summary).getByRole("link", { name: /Max reps must be at least min reps/ });
    await user.click(link);
    expect(document.activeElement).toBe(input("slot-max-reps-0-0"));
    expect(input("slot-max-reps-0-0").getAttribute("aria-invalid")).toBe("true");
  });
});

describe("supersets", () => {
  beforeEach(installFakes);

  const TWO_SLOTS: Program = {
    ...SAMPLE_PROGRAM,
    splitDays: [
      {
        ...SAMPLE_SPLIT_DAY,
        slots: SAMPLE_SPLIT_DAY.slots.slice(0, 2).map((slot) => ({
          ...slot,
          structuralType: "standard" as const,
          supersetGroupId: undefined,
          defaultIntensifier: "none" as const,
          isBenchmark: false,
        })),
      },
    ],
  };

  it("hints first, blocks saving with a field error, then pairs and re-evaluates", async () => {
    const { user } = renderEdit(TWO_SLOTS);
    await wait(300);
    api.previewProgramBalance.mockClear();

    await user.selectOptions(select("slot-structural-select-0-0"), "superset");
    const group = input("slot-superset-group-0-0");
    expect(group.value).toBe("A");
    expect(group.getAttribute("aria-invalid")).toBe("false");
    expect(description(group)).toContain("needs 2 or more exercises");

    await user.click(button("save-program-btn"));
    expect(api.createOrUpdateProgram).not.toHaveBeenCalled();
    expect(group.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(group));

    // The neighbour joins the same group.
    await user.selectOptions(select("slot-structural-select-0-1"), "superset");
    expect(input("slot-superset-group-0-1").value).toBe("A");
    expect(group.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByTestId("slot-superset-badge-0-0").textContent).toContain("Paired (2)");

    // Removing it makes the first one a lone superset again.
    await user.click(screen.getByTestId("remove-slot-btn-0-1"));
    expect(description(input("slot-superset-group-0-0"))).toContain("needs 2 or more exercises");
  });

  it("delays the server preview until the superset is valid", async () => {
    const program: Program = {
      ...TWO_SLOTS,
      splitDays: TWO_SLOTS.splitDays.map((day) => ({
        ...day,
        slots: day.slots.map((slot, index) =>
          index === 0 ? { ...slot, structuralType: "superset", supersetGroupId: "A" } : slot,
        ),
      })),
    };
    const { user } = renderEdit(program);
    await wait(300);
    expect(api.previewProgramBalance).not.toHaveBeenCalled();
    await user.selectOptions(select("slot-structural-select-0-1"), "superset");
    await waitFor(() => expect(api.previewProgramBalance).toHaveBeenCalledTimes(1));
  });

  it("requires superset exercises to be next to each other and clears the group on a type change", async () => {
    const { user } = renderEdit(SAMPLE_PROGRAM);
    // Slots 2 and 3 are group A. A second exercise between them splits the group.
    await user.selectOptions(select("slot-structural-select-0-0"), "superset");
    expect(input("slot-superset-group-0-0").value).toBe("A");
    await user.selectOptions(select("slot-structural-select-0-1"), "standard");
    expect((await screen.findByRole("alertdialog")).textContent).toContain("Split superset A?");
    await user.click(button("discard-confirm-btn"));
    for (const id of ["slot-superset-group-0-0", "slot-superset-group-0-2"]) {
      await waitFor(() => expect(input(id).getAttribute("aria-invalid")).toBe("true"));
      expect(description(input(id))).toContain("next to each other");
    }
    // Joining them again asks nothing and clears the marks.
    await user.selectOptions(select("slot-structural-select-0-1"), "superset");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(input("slot-superset-group-0-0").getAttribute("aria-invalid")).toBe("false");

    await user.selectOptions(select("slot-structural-select-0-0"), "standard");
    await user.selectOptions(select("slot-structural-select-0-1"), "standard");
    await user.selectOptions(select("slot-structural-select-0-2"), "standard");
    await user.click(button("save-program-btn"));
    await waitFor(() => expect(api.createOrUpdateProgram).toHaveBeenCalled());
    for (const slot of sentProgram().splitDays[0]?.slots ?? []) {
      expect(slot.supersetGroupId).toBeUndefined();
    }
  });
});

describe("hand test follow-ups", () => {
  beforeEach(installFakes);

  it("leaves the field on Enter and never saves", async () => {
    const { user } = renderEdit();
    await user.type(input("program-name-input"), " 2{Enter}");
    expect(document.activeElement).not.toBe(input("program-name-input"));
    await user.clear(input("slot-target-sets-0-0"));
    await user.type(input("slot-target-sets-0-0"), "25{Enter}");
    // Leaving the field checks it.
    expect(input("slot-target-sets-0-0").getAttribute("aria-invalid")).toBe("true");
    expect(api.createOrUpdateProgram).not.toHaveBeenCalled();
    expect(input("program-name-input").value).toBe(`${PLAIN_PROGRAM.name} 2`);
  });

  it("switches giant sets to a total rep pool and back", async () => {
    const { user } = renderEdit();
    await user.selectOptions(select("slot-structural-select-0-0"), "giant_set");
    expect(select("slot-rep-mode-0-0").value).toBe("total_rep_pool");
    expect(input("slot-rep-pool-0-0").value).toBe("30");

    await user.clear(input("slot-rep-pool-0-0"));
    await user.type(input("slot-rep-pool-0-0"), "50");
    await user.selectOptions(select("slot-structural-select-0-0"), "myorep_match");
    expect(select("slot-rep-mode-0-0").value).toBe("rep_range");
    await user.selectOptions(select("slot-structural-select-0-0"), "standard");
    expect(hasUnsavedChanges()).toBe(false);

    // A pool that was already chosen is kept.
    await user.selectOptions(select("slot-rep-mode-0-0"), "total_rep_pool");
    await user.clear(input("slot-rep-pool-0-0"));
    await user.type(input("slot-rep-pool-0-0"), "40");
    await user.selectOptions(select("slot-structural-select-0-0"), "giant_set");
    expect(input("slot-rep-pool-0-0").value).toBe("40");
    await user.click(button("save-program-btn"));
    await waitFor(() => expect(api.createOrUpdateProgram).toHaveBeenCalled());
    expect(firstSlot(sentProgram()).targetRepSpec).toEqual({
      kind: "total_rep_pool",
      totalRepPool: 40,
    });
  });

  it("moves a superset as one and never puts an exercise inside it", async () => {
    const [day] = PLAIN_PROGRAM.splitDays;
    const slots = ["1", "2", "3", "4"].map((id, orderIndex) => ({
      ...firstSlot(PLAIN_PROGRAM),
      id,
      orderIndex,
      isBenchmark: false,
      programComments: id,
      ...(id === "2" || id === "3"
        ? { structuralType: "superset" as const, supersetGroupId: "A" }
        : {}),
    }));
    const { user } = renderEdit({
      ...PLAIN_PROGRAM,
      splitDays: day === undefined ? [] : [{ ...day, slots }],
    });
    const order = () => [0, 1, 2, 3].map((index) => input(`slot-comments-0-${index}`).value).join();
    const move = (direction: "up" | "down", id: string) =>
      user.click(button(`move-slot-${direction}-0-${order().split(",").indexOf(id)}`));
    expect(order()).toBe("1,2,3,4");

    const numbers = () =>
      [0, 1, 2, 3].map((index) => screen.getByTestId(`slot-number-0-${index}`).textContent).join();
    expect(numbers()).toBe("#1,#2.1,#2.2,#3");
    // Only the first can go up and only the last can go down.
    expect(screen.queryByTestId("move-slot-down-0-1")).toBeNull();
    expect(screen.queryByTestId("move-slot-up-0-2")).toBeNull();

    await move("up", "2");
    expect(order()).toBe("2,3,1,4");
    expect(numbers()).toBe("#1.1,#1.2,#2,#3");
    expect(button("move-slot-up-0-0").disabled).toBe(true);
    await move("down", "3");
    expect(order()).toBe("1,2,3,4");
    expect(hasUnsavedChanges()).toBe(false);

    // A regular exercise passes the whole superset.
    await move("down", "1");
    expect(order()).toBe("2,3,1,4");
    await move("up", "4");
    expect(order()).toBe("2,3,4,1");
    await move("up", "4");
    expect(order()).toBe("4,2,3,1");
    await move("down", "3");
    expect(order()).toBe("4,1,2,3");
    expect(button("move-slot-down-0-3").disabled).toBe(true);
    expect(button("move-slot-down-0-3").getAttribute("aria-label")).toBe("Move superset A down");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByTestId("slot-superset-badge-0-2").textContent).toContain("Paired (2)");
  });

  it("passes supersets of three and another superset", () => {
    const slot = (id: string, group?: string) => ({
      ...firstSlot(PLAIN_PROGRAM),
      id,
      structuralType: group === undefined ? ("standard" as const) : ("superset" as const),
      supersetGroupId: group,
    });
    const slots = [
      slot("a1", "A"),
      slot("a2", "A"),
      slot("a3", "A"),
      slot("b1", "B"),
      slot("b2", "B"),
    ];
    const ids = (index: number, direction: -1 | 1) =>
      moveSlot(slots, index, direction)
        ?.map((item) => item.id)
        .join() ?? null;
    expect(ids(1, 1)).toBe("b1,b2,a1,a2,a3");
    expect(ids(4, -1)).toBe("b1,b2,a1,a2,a3");
    expect(ids(2, -1)).toBeNull();
    expect(ids(3, 1)).toBeNull();
    expect(moveSlot(slots, 0, 1)?.map((item) => item.orderIndex)).toEqual([0, 1, 2, 3, 4]);

    expect(slotNumbers(slots)).toEqual(["1.1", "1.2", "1.3", "2.1", "2.2"]);
    const placed = (index: number, place: number) =>
      moveWithinSuperset(slots, index, place)
        .map((item) => item.id)
        .join();
    expect(placed(0, 2)).toBe("a2,a3,a1,b1,b2");
    expect(placed(2, 0)).toBe("a3,a1,a2,b1,b2");
    expect(placed(4, 0)).toBe("a1,a2,a3,b2,b1");
    expect(placed(1, 1)).toBe("a1,a2,a3,b1,b2");
    // A place outside its own superset changes nothing.
    expect(moveWithinSuperset(slots, 3, 2)).toBe(slots);
    expect(moveWithinSuperset(slots, 9, 0)).toBe(slots);
    expect(moveWithinSuperset(slots, 0, 1).map((item) => item.orderIndex)).toEqual([0, 1, 2, 3, 4]);

    // A superset that is already split comes together again.
    const split = [slot("a1", "A"), slot("x"), slot("a2", "A")];
    expect(moveSlot(split, 0, 1)?.map((item) => item.id)).toEqual(["x", "a1", "a2"]);
    expect(moveSlot(split, 2, -1)?.map((item) => item.id)).toEqual(["a1", "a2", "x"]);
  });

  it("uses the same numbers in messages", () => {
    const [day] = PLAIN_PROGRAM.splitDays;
    const slots = ["1", "2.1", "2.2", "3"].map((id, orderIndex) => ({
      ...firstSlot(PLAIN_PROGRAM),
      id,
      orderIndex,
      targetSets: 99,
      ...(id.startsWith("2.") ? { structuralType: "superset" as const, supersetGroupId: "A" } : {}),
    }));
    const program = { ...PLAIN_PROGRAM, splitDays: day === undefined ? [] : [{ ...day, slots }] };
    const names = validateProgram(program, {}, "kg").map((issue) => issue.summary.split(",")[1]);
    expect(names).toEqual([" exercise 1", " exercise 2.1", " exercise 2.2", " exercise 3"]);

    const server = serverFormIssues(
      program,
      [2, 3, 9].map((index) => ({
        fieldPath: `program.split_days[0].slots[${index}].target_sets`,
        code: "invalid_field",
        message: "Refused.",
      })),
    );
    expect(server.map((issue) => issue.summary)).toEqual([
      "Day 1, exercise 2.2: Refused.",
      "Day 1, exercise 3: Refused.",
      "Day 1, exercise 10: Refused.",
    ]);
  });

  it("changes the order inside a superset and saves it", async () => {
    const [day] = PLAIN_PROGRAM.splitDays;
    const slots = ["w", "x", "y", "z"].map((id, orderIndex) => ({
      ...firstSlot(PLAIN_PROGRAM),
      id,
      orderIndex,
      isBenchmark: false,
      programComments: id,
      ...(id === "w" ? {} : { structuralType: "superset" as const, supersetGroupId: "A" }),
    }));
    const { user } = renderEdit({
      ...PLAIN_PROGRAM,
      splitDays: day === undefined ? [] : [{ ...day, slots }],
    });
    // A regular exercise has no superset order.
    expect(screen.queryByTestId("slot-superset-order-0-0")).toBeNull();
    const last = select("slot-superset-order-0-3");
    expect([...last.options].map((option) => option.text)).toEqual(["2.1", "2.2", "2.3"]);
    expect(last.selectedOptions[0]?.text).toBe("2.3");

    await user.selectOptions(last, "2.1");
    expect([0, 1, 2, 3].map((index) => input(`slot-comments-0-${index}`).value).join()).toBe(
      "w,z,x,y",
    );
    // The same box, now on the first exercise.
    expect(select("slot-superset-order-0-1")).toBe(last);
    expect(last.selectedOptions[0]?.text).toBe("2.1");
    expect(screen.getByTestId("move-slot-up-0-1").getAttribute("aria-label")).toBe(
      "Move superset A up",
    );

    await user.click(screen.getByTestId("save-program-btn"));
    await waitFor(() => expect(api.createOrUpdateProgram).toHaveBeenCalledTimes(1));
    expect(sentProgram().splitDays[0]?.slots.map((slot) => [slot.id, slot.orderIndex])).toEqual([
      ["w", 0],
      ["z", 1],
      ["x", 2],
      ["y", 3],
    ]);
  });

  it("asks when a structure change splits a superset of three", async () => {
    const three: Program = {
      ...PLAIN_PROGRAM,
      splitDays: PLAIN_PROGRAM.splitDays.map((day) => ({
        ...day,
        slots: [0, 1, 2].map((index) => ({
          ...firstSlot(PLAIN_PROGRAM),
          id: `three-${index}`,
          orderIndex: index,
          isBenchmark: false,
          structuralType: "superset" as const,
          supersetGroupId: "A",
        })),
      })),
    };
    const { user } = renderEdit(three);
    const structure = select("slot-structural-select-0-1");
    await user.selectOptions(structure, "giant_set");
    await user.click(await screen.findByTestId("discard-cancel-btn"));
    expect(structure.value).toBe("superset");
    expect(hasUnsavedChanges()).toBe(false);

    await user.selectOptions(structure, "giant_set");
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await waitFor(() => expect(structure.value).toBe("giant_set"));
    expect(input("slot-rep-pool-0-1").value).toBe("30");
    expect(input("slot-superset-group-0-0").getAttribute("aria-invalid")).toBe("true");
  });

  it("does not pull the user back when a save ends after they left", async () => {
    const onSaved = vi.fn();
    let finish: () => void = () => {};
    api.createOrUpdateProgram.mockImplementation(
      (program) =>
        new Promise((resolve) => {
          finish = () => resolve(ok(detail(program)));
        }),
    );
    const { user, view } = renderEdit(PLAIN_PROGRAM, { onSaved });
    await user.click(button("save-program-btn"));
    view.unmount();
    finish();
    await wait(20);
    expect(api.createOrUpdateProgram).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("reports a saved program to the page, but not a failed save", async () => {
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<ProgramDetailView programId={PLAIN_PROGRAM.id} onSaved={onSaved} />);
    await user.type(await screen.findByTestId("program-name-input"), " 2");
    api.createOrUpdateProgram.mockResolvedValueOnce(failure("INTERNAL"));
    await user.click(button("save-program-btn"));
    await screen.findByTestId("program-builder-error");
    expect(onSaved).not.toHaveBeenCalled();
    await user.click(button("save-program-btn"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0]?.[0].name).toBe(`${PLAIN_PROGRAM.name} 2`);
  });

  it("announces a program saved in the editor once on the programs page", async () => {
    useCatalogStore.setState({ programsStatus: "ready" });
    setJustSavedProgram(PLAIN_PROGRAM);
    const view = render(<ProgramsView />);
    const banner = screen.getByTestId("program-created-banner");
    expect(banner.textContent).toContain(PLAIN_PROGRAM.name);
    expect(document.activeElement).toBe(banner);
    view.unmount();
    render(<ProgramsView />);
    expect(screen.queryByTestId("program-created-banner")).toBeNull();
  });
});

describe("archive and delete on the programs page", () => {
  const ARCHIVED: Program = {
    ...PLAIN_PROGRAM,
    id: "old",
    name: "Old plan",
    status: "archived",
    version: 4,
  };

  beforeEach(() => {
    installFakes();
    useCatalogStore.setState({
      programs: [PLAIN_PROGRAM, ARCHIVED],
      programsStatus: "ready",
      programsSource: "live",
    });
  });

  function renderPrograms() {
    const user = userEvent.setup();
    render(
      <>
        <ProgramsView />
        <DiscardDialog />
      </>,
    );
    return user;
  }

  it("hides archived programs, archives without opening, and restores", async () => {
    const user = renderPrograms();
    expect(screen.queryByTestId("program-card-old")).toBeNull();
    expect(screen.queryByTestId(`delete-program-${PLAIN_PROGRAM.id}`)).toBeNull();

    await user.click(button(`archive-program-${PLAIN_PROGRAM.id}`));
    const notice = await screen.findByTestId("program-action-notice");
    expect(notice.textContent).toContain(`Archived: ${PLAIN_PROGRAM.name}`);
    expect(document.activeElement).toBe(notice.parentElement);
    expect(sentProgram().status).toBe("archived");
    expect(sentProgram().splitDays).toEqual(PLAIN_PROGRAM.splitDays);
    expect(screen.getByTestId("programs-all-archived")).toBeTruthy();

    await user.click(screen.getByTestId("programs-show-archived"));
    await user.click(button("archive-program-old"));
    await waitFor(() => expect(api.createOrUpdateProgram).toHaveBeenCalledTimes(2));
    expect(sentProgram(1)).toMatchObject({ id: "old", status: "active", version: 4 });
  });

  it("deletes an archived program only after a confirmation", async () => {
    const user = renderPrograms();
    await user.click(screen.getByTestId("programs-show-archived"));
    await user.click(button("delete-program-old"));
    expect((await screen.findByRole("alertdialog")).textContent).toContain('Delete "Old plan"?');
    await user.click(button("discard-cancel-btn"));
    expect(api.deleteProgram).not.toHaveBeenCalled();

    await user.click(button("delete-program-old"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    expect((await screen.findByTestId("program-action-notice")).textContent).toContain(
      "Deleted: Old plan",
    );
    expect(api.deleteProgram).toHaveBeenCalledExactlyOnceWith("old", 4);
    expect(screen.queryByTestId("program-card-old")).toBeNull();
  });

  it("keeps the program and says why when the server refuses", async () => {
    api.deleteProgram.mockResolvedValue(
      err(
        makeCatalogApiError({
          code: "PROGRAM_HAS_HISTORY",
          message: "This program has logged workouts, so it cannot be deleted. Archive it instead.",
        }),
      ),
    );
    const user = renderPrograms();
    await user.click(screen.getByTestId("programs-show-archived"));
    await user.click(button("delete-program-old"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    expect((await screen.findByTestId("program-action-error")).textContent).toContain(
      "has logged workouts",
    );
    expect(screen.getByTestId("program-action-error").textContent).toContain("Cannot Be Deleted");
    expect(screen.getByTestId("program-card-old")).toBeTruthy();
    expect(api.listPrograms).not.toHaveBeenCalled();
  });

  it("reloads the list when the program was changed elsewhere", async () => {
    api.createOrUpdateProgram.mockResolvedValue(failure("VERSION_CONFLICT"));
    const user = renderPrograms();
    await user.click(button(`archive-program-${PLAIN_PROGRAM.id}`));
    expect((await screen.findByTestId("program-action-error")).textContent).toContain(
      "changed or deleted somewhere else",
    );
    await waitFor(() => expect(api.listPrograms).toHaveBeenCalledTimes(1));
  });

  it("does not claim a current list when the reload fails", async () => {
    api.createOrUpdateProgram.mockResolvedValue(failure("VERSION_CONFLICT"));
    api.listPrograms.mockResolvedValue(failure("INTERNAL") as never);
    const user = renderPrograms();
    await user.click(button(`archive-program-${PLAIN_PROGRAM.id}`));
    const alert = await screen.findByTestId("program-action-error");
    expect(alert.textContent).toContain("Refresh the list");
    expect(document.activeElement).toBe(alert.parentElement);
  });

  it("runs one action for a double click", async () => {
    renderPrograms();
    const archive = button(`archive-program-${PLAIN_PROGRAM.id}`);
    act(() => {
      archive.click();
      archive.click();
    });
    await screen.findByTestId("program-action-notice");
    expect(api.createOrUpdateProgram).toHaveBeenCalledTimes(1);
  });

  it("explains disabled buttons when the version is not known", () => {
    useCatalogStore.setState({ programs: [{ ...PLAIN_PROGRAM, version: undefined }] });
    renderPrograms();
    expect(button(`archive-program-${PLAIN_PROGRAM.id}`).disabled).toBe(true);
    expect(screen.getByTestId("programs-list").textContent).toContain("Refresh to archive");
  });

  it("offers neither on a saved copy", async () => {
    useCatalogStore.setState({ programsSource: "cache" });
    const user = renderPrograms();
    await user.click(screen.getByTestId("programs-show-archived"));
    expect(button("delete-program-old").disabled).toBe(true);
    expect(button(`archive-program-${PLAIN_PROGRAM.id}`).disabled).toBe(true);
    expect(screen.getByTestId("programs-list").textContent).toContain("Connect to the server");
  });
});

describe("profiles and cycles", () => {
  beforeEach(installFakes);

  it("keeps 'No setup profile' as none", async () => {
    const { user } = renderEdit();
    await user.click(screen.getByTestId("slot-setup-toggle-0-0"));
    await user.selectOptions(select("slot-profile-select-0-0"), "");
    await user.click(button("save-program-btn"));
    await screen.findByTestId("program-saved-banner");
    expect(firstSlot(sentProgram()).equipmentProfileId).toBeUndefined();
    expect(screen.getByTestId("slot-setup-chip-0-0").textContent).toContain("No setup profile");
  });

  it("starts new mesocycles with a continuous benchmark", async () => {
    const user = userEvent.setup();
    render(<ProgramBuilder mode="create" />);
    await user.type(input("program-name-input"), "New");
    await user.click(screen.getByTestId("add-split-day-btn"));
    await user.selectOptions(select("slot-muscle-select-0-0"), "quads");
    await user.selectOptions(select("slot-exercise-select-0-0"), "ex-leg-extension");
    await user.click(button("save-program-btn"));
    await waitFor(() => expect(api.createOrUpdateProgram).toHaveBeenCalled());
    expect(sentProgram().activeMesocycle?.benchmarkDiscontinuous).toBe(false);
    expect(sentProgram().activeMesocycle?.cycleNumber).toBe(1);
  });

  it("numbers a new mesocycle after the past ones", async () => {
    const past: Mesocycle = {
      ...MESO,
      id: "old",
      cycleNumber: 3,
      endDateEpochMs: 1_731_000_000_000,
    };
    const { user } = renderEdit(
      { ...PLAIN_PROGRAM, activeMesocycle: undefined },
      { mesocycles: [past] },
    );
    await user.clear(input("meso-intense-weeks"));
    await user.type(input("meso-intense-weeks"), "5");
    expect(screen.getByTestId("mesocycle-cycle-number").textContent).toBe("Cycle 4");
  });

  it("lists past cycles and reports the new cycle after Benchmark", async () => {
    const first: Mesocycle = { ...MESO, currentPhase: "benchmark" };
    const second: Mesocycle = { ...MESO, id: "meso-2", cycleNumber: 2, currentPhase: "initial" };
    api.getProgram.mockResolvedValue(
      ok(detail({ ...PLAIN_PROGRAM, activeMesocycle: first }, [first])),
    );
    api.advanceMesocyclePhase.mockResolvedValue(ok({ mesocycle: second, programVersion: 2 }));
    const user = userEvent.setup();
    render(<ProgramDetailView programId={PLAIN_PROGRAM.id} />);
    await user.click(await screen.findByTestId("advance-mesocycle-phase-btn"));

    expect((await screen.findByTestId("program-saved-banner")).textContent).toContain(
      "Cycle 1 finished. Cycle 2 started",
    );
    expect(screen.getByTestId("mesocycle-cycle-number").textContent).toBe("Cycle 2");
    expect(screen.getByTestId("mesocycle-cycle-1").textContent).toContain(" to ");
    expect(screen.getByTestId("mesocycle-cycle-1").getAttribute("aria-current")).toBeNull();
    expect(screen.getByTestId("mesocycle-cycle-2").textContent).toContain("Current");
    expect(screen.getByTestId("mesocycle-cycle-2").textContent).toContain("4 intense");
    expect(hasUnsavedChanges()).toBe(false);
  });
});

describe("weight units", () => {
  beforeEach(installFakes);

  const WEIGHTED: Program = {
    ...PLAIN_PROGRAM,
    splitDays: PLAIN_PROGRAM.splitDays.map((day) => ({
      ...day,
      slots: day.slots.map((slot) => ({
        ...slot,
        startingWeightKg: 100,
        plannedWarmups: [{ sets: 2, reps: 5, weightKg: 60.001234, weightUnit: "kg" as const }],
      })),
    })),
  };
  const setUnit = (unit: "kg" | "lb") =>
    act(() => useShellStore.getState().setWeightUnit(unit, { persist: false }));

  it("converts what is shown, not what is stored", async () => {
    const { user } = renderEdit(WEIGHTED);
    expect(input("slot-starting-weight-0-0").value).toBe("100");
    setUnit("lb");
    expect(input("slot-starting-weight-0-0").value).toBe("220.46");
    expect(input("warmup-weight-0-0-0").value).toBe("132.28");
    expect(hasUnsavedChanges()).toBe(false);

    await user.type(input("program-name-input"), " 2");
    await user.click(button("save-program-btn"));
    await screen.findByTestId("program-saved-banner");
    const slot = firstSlot(sentProgram());
    expect(slot.startingWeightKg).toBe(100);
    expect(slot.weightUnit).toBe("kg");
    expect(slot.plannedWarmups[0]?.weightKg).toBe(60.001234);
    expect(slot.plannedWarmups[0]?.weightUnit).toBe("kg");
  });

  it("stores what is entered in lb as kg, tagged lb", async () => {
    setUnit("lb");
    const { user } = renderEdit(WEIGHTED);
    const start = input("slot-starting-weight-0-0");
    await user.clear(start);
    await user.type(start, "225");
    expect(start.value).toBe("225");
    await user.click(button("save-program-btn"));
    await screen.findByTestId("program-saved-banner");
    expect(firstSlot(sentProgram()).startingWeightKg).toBeCloseTo(102.05828325, 8);
    expect(firstSlot(sentProgram()).weightUnit).toBe("lb");

    setUnit("kg");
    expect(input("slot-starting-weight-0-0").value).toBe("102.058");
  });

  it("restores the exact stored value when the shown value is typed again", async () => {
    setUnit("lb");
    const { user } = renderEdit(WEIGHTED);
    const start = input("slot-starting-weight-0-0");
    await user.clear(start);
    expect(hasUnsavedChanges()).toBe(true);
    await user.type(start, "220.46");
    expect(hasUnsavedChanges()).toBe(false);
  });

  it("limits weights in the shown unit", async () => {
    setUnit("lb");
    const { user } = renderEdit(WEIGHTED);
    const start = input("slot-starting-weight-0-0");
    await user.clear(start);
    await user.type(start, "4410");
    await user.tab();
    expect(description(start)).toContain("from 0 to 4409.24 lb");
    await user.clear(start);
    await user.type(start, "4409.24");
    expect(start.getAttribute("aria-invalid")).toBe("false");
  });
});

describe("server errors, preview and catalog state", () => {
  beforeEach(installFakes);

  it("shows field errors on their controls and unmatched ones in the summary", async () => {
    api.createOrUpdateProgram.mockResolvedValue(
      failure("INVALID_ARGUMENT", {
        fieldErrors: [
          {
            fieldPath: "program.split_days[0].slots[0].equipment_profile_id",
            code: "invalid_field",
            message: "unknown equipment profile",
          },
          {
            fieldPath: "program.active_mesocycle.cycle_number",
            code: "duplicate_cycle_number",
            message: "cycle_number 1 is already used",
          },
        ],
      }),
    );
    const { user } = renderEdit();
    await user.click(button("save-program-btn"));

    // The setup panel opens to show the error, and takes focus.
    const profile = (await screen.findByTestId("slot-profile-select-0-0")) as HTMLSelectElement;
    expect(profile.getAttribute("aria-invalid")).toBe("true");
    expect(description(profile)).toContain("unknown equipment profile");
    await waitFor(() => expect(document.activeElement).toBe(profile));

    const summary = screen.getByTestId("program-builder-error");
    expect(within(summary).getAllByRole("link")).toHaveLength(1);
    expect(summary.textContent).toContain("cycle_number 1 is already used");

    // Editing the field clears its error.
    await user.selectOptions(profile, "");
    expect(profile.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByTestId("program-builder-error").textContent).not.toContain(
      "unknown equipment profile",
    );
  });

  it("asks for a new preview only when the balance can change", async () => {
    const { user } = renderEdit();
    await waitFor(() => expect(api.previewProgramBalance).toHaveBeenCalledTimes(1));
    await user.type(input("program-name-input"), " x");
    await user.type(input("slot-comments-0-0"), " y");
    await user.type(input("slot-starting-weight-0-0"), "5");
    await wait(300);
    expect(api.previewProgramBalance).toHaveBeenCalledTimes(1);

    await user.clear(input("slot-target-sets-0-0"));
    await user.type(input("slot-target-sets-0-0"), "5");
    await waitFor(() => expect(api.previewProgramBalance).toHaveBeenCalledTimes(2));
  });

  it("labels a cached or failed exercise list", () => {
    useCatalogStore.setState({ catalogSource: "cache" });
    const { view } = renderEdit();
    expect(screen.getByTestId("builder-catalog-cached").textContent).toContain("out of date");
    view.unmount();

    useCatalogStore.setState({
      catalogStatus: "error",
      catalogSource: null,
      catalogError: makeCatalogApiError({ code: "INTERNAL", message: "boom" }),
    });
    renderEdit();
    expect(screen.getByTestId("builder-catalog-error").textContent).toContain("boom");
  });
});
