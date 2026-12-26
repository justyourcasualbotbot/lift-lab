import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { makeCatalogApiError } from "@/api/errorMap";
import type {
  EquipmentSetupProfile,
  MasterExercise,
  MuscleGroup,
  MuscleGroupBalanceState,
  Program,
  UserExerciseOverlay,
  WorkoutSplitDay,
} from "@/api/types";
import {
  computeLocalPlannedBalance,
  MuscleBalanceStrip,
} from "@/components/programs/MuscleBalanceStrip";
import { getNextMesocyclePhase, ProgramBuilder } from "@/components/programs/ProgramBuilder";
import { getBenchmarkEligibilityState, SplitDayEditor } from "@/components/programs/SplitDayEditor";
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

describe("ProgramDetailView states & mesocycle progression order", () => {
  beforeEach(() => {
    resetCatalogStore();
    useShellStore.getState().reset();
    seedCatalog();
  });

  it("follows exact mesocycle phase progression initial -> intense -> deload -> benchmark -> initial", () => {
    expect(getNextMesocyclePhase("initial")).toBe("intense");
    expect(getNextMesocyclePhase("intense")).toBe("deload");
    expect(getNextMesocyclePhase("deload")).toBe("benchmark");
    expect(getNextMesocyclePhase("benchmark")).toBe("initial");
  });

  it("renders loading, not-found, error, and populated ProgramBuilder states", () => {
    useCatalogStore.setState({ programDetailStatus: "loading", activeProgramDetail: null });
    expect(renderToStaticMarkup(<ProgramDetailView programId="prog-strength-1" />)).toContain(
      'data-testid="program-detail-loading"',
    );

    useCatalogStore.setState({
      programDetailStatus: "error",
      programDetailError: makeCatalogApiError({ code: "NOT_FOUND", message: "Program not found" }),
      activeProgramDetail: null,
    });
    expect(renderToStaticMarkup(<ProgramDetailView programId="prog-missing" />)).toContain(
      'data-testid="program-detail-not-found"',
    );

    useCatalogStore.setState({
      programDetailStatus: "error",
      programDetailError: makeCatalogApiError({
        code: "INTERNAL",
        message: "Database unavailable",
      }),
      activeProgramDetail: null,
    });
    const errHtml = renderToStaticMarkup(<ProgramDetailView programId="prog-strength-1" />);
    expect(errHtml).toContain('data-testid="program-detail-error"');
    expect(errHtml).toContain('role="alert"');
    expect(errHtml).toContain(">Retry<");

    useCatalogStore.setState({
      programDetailStatus: "ready",
      programDetailError: null,
      activeProgramDetail: {
        program: SAMPLE_PROGRAM,
        plannedBalance: SAMPLE_BALANCE_ALL_STATUSES,
        mesocycles: [],
      },
    });
    const detailHtml = renderToStaticMarkup(<ProgramDetailView programId="prog-strength-1" />);
    expect(detailHtml).toContain('data-testid="program-detail-view"');
    expect(detailHtml).toContain('data-testid="advance-mesocycle-phase-btn"');
    expect(detailHtml).toContain("Advance to Intense");
    expect(detailHtml).toContain("Powerbuilding Mesocycle A");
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

describe("SplitDayEditor & ProgramBuilder domain & accessibility invariants", () => {
  beforeEach(() => {
    resetCatalogStore();
    useShellStore.getState().reset();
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

  it("renders muscle-group-first filtering, collapsed equipment profile, optional startingWeightKg, superset badge, and benchmark disable state", () => {
    const state = useCatalogStore.getState();
    const html = renderToStaticMarkup(
      <SplitDayEditor
        day={SAMPLE_SPLIT_DAY}
        dayIndex={0}
        totalDays={1}
        muscleGroups={SAMPLE_MUSCLE_GROUPS}
        catalogSlice={state}
        weightUnit="kg"
        onChange={() => {}}
      />,
    );

    // Muscle-group-first exercise select for Slot 0 (quads) includes active quad lifts, excludes archived & chest
    expect(html).toContain('data-testid="slot-muscle-select-0-0"');
    expect(html).toContain('data-testid="slot-exercise-select-0-0"');
    expect(html).toContain("Barbell Back Squat");
    expect(html).toContain("Leg Extension");
    expect(html).not.toContain("Archived Sissy Squat");
    expect(html).not.toContain("Barbell Bench Press");

    // Collapsed-by-default auto-populated Equipment Setup Profile behind exercise name
    expect(html).toContain('data-testid="slot-setup-toggle-0-0"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Setup: Home Rack · 2.5 kg");
    expect(html).not.toContain('data-testid="slot-setup-panel-0-0"');

    // Optional startingWeightKg helper text & blank vs zero preservation
    expect(html).toContain("Optional — leave blank for Session 1 calibration");
    expect(html).toContain('data-testid="slot-starting-weight-0-0"');
    expect(html).toContain('data-testid="slot-starting-weight-0-1"');
    expect(html).toContain('value="0"');

    // Superset group pairing badge on paired slots #2 and #3
    expect(html).toContain('data-testid="slot-superset-badge-0-1"');
    expect(html).toContain("Superset A · Paired (2)");

    // Benchmark checkbox enabled on slot 0 (eligible standard+none), disabled with reason on slot 1 (ineligible + superset + dropset)
    expect(html).toContain('data-testid="slot-benchmark-checkbox-0-0"');
    expect(html).toContain('data-testid="slot-benchmark-reason-0-1"');
    expect(html).toContain(
      "Requires Standard structure, no intensifier, and a benchmark-eligible exercise.",
    );
  });

  it("renders inline role=alert error banner with server 422 BENCHMARK_ELIGIBILITY_VIOLATION and fieldErrors", () => {
    const serverError = makeCatalogApiError({
      code: "BENCHMARK_ELIGIBILITY_VIOLATION",
      httpStatus: 422,
      message: "is_benchmark requires exercise_is_benchmark_eligible to be true",
      requestId: "req-bench-422",
      fieldErrors: [
        {
          fieldPath: "program_exercise_slot.is_benchmark",
          code: "benchmark_eligibility_violation",
          message: "Leg Extension is not benchmark-eligible",
        },
      ],
    });

    const html = renderToStaticMarkup(
      <ProgramBuilder
        mode="edit"
        initialProgram={SAMPLE_PROGRAM}
        initialPlannedBalance={SAMPLE_BALANCE_ALL_STATUSES}
        initialError={serverError}
      />,
    );

    expect(html).toContain('data-testid="program-builder-error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Exercise Not Eligible for Benchmark");
    expect(html).toContain("program_exercise_slot.is_benchmark");
    expect(html).toContain("Leg Extension is not benchmark-eligible");
    expect(html).toContain("req-bench-422");
  });
});
