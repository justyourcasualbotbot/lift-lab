import { err, ok, type Result } from "ws-error-typescript";
import { create } from "zustand";
import { type CatalogApiClient, defaultCatalogApiClient } from "@/api/client";
import type { CatalogApiError } from "@/api/errorMap";
import type {
  CatalogSnapshot,
  EquipmentSetupProfile,
  ListExercisesParams,
  ListProgramsParams,
  MasterExercise,
  Mesocycle,
  MesocyclePhase,
  MuscleGroup,
  MuscleGroupBalanceState,
  PinnedNote,
  Program,
  ProgramWithBalance,
  ResolvedExercise,
  UserExerciseOverlay,
} from "@/api/types";
import {
  loadCachedCatalogSnapshot,
  loadCachedProgramsSnapshot,
  type StorageError,
  saveCachedCatalogSnapshot,
  saveCachedProgramsSnapshot,
} from "@/storage/db";

export type CatalogLoadStatus = "idle" | "loading" | "ready" | "error";
export type CatalogDataSource = "live" | "cache" | null;

export interface CatalogCacheAdapter {
  loadCatalog(): Promise<Result<CatalogSnapshot | null, StorageError>>;
  saveCatalog(snapshot: CatalogSnapshot): Promise<Result<CatalogSnapshot, StorageError>>;
  loadPrograms(): Promise<Result<readonly Program[] | null, StorageError>>;
  savePrograms(programs: readonly Program[]): Promise<Result<readonly Program[], StorageError>>;
}

export interface ResolvedExercisesFilterOptions {
  readonly muscleGroupId?: string | undefined;
  readonly includeArchived?: boolean | undefined;
  readonly searchQuery?: string | undefined;
}

export interface CatalogState {
  readonly catalogStatus: CatalogLoadStatus;
  readonly catalogError: CatalogApiError | null;
  readonly catalogSource: CatalogDataSource;
  readonly muscleGroups: readonly MuscleGroup[];
  readonly masterExercises: readonly MasterExercise[];
  readonly overlays: readonly UserExerciseOverlay[];
  readonly equipmentProfiles: readonly EquipmentSetupProfile[];
  readonly pinnedNotes: readonly PinnedNote[];
  readonly programsStatus: CatalogLoadStatus;
  readonly programsError: CatalogApiError | null;
  readonly programsSource: CatalogDataSource;
  readonly programs: readonly Program[];
  readonly activeProgramDetail: ProgramWithBalance | null;
  readonly programDetailStatus: CatalogLoadStatus;
  readonly programDetailError: CatalogApiError | null;
  readonly previewBalance: readonly MuscleGroupBalanceState[];
  readonly previewLoading: boolean;
  readonly previewError: CatalogApiError | null;
  readonly mutating: boolean;
  readonly mutationError: CatalogApiError | null;
}

export interface CatalogActions {
  setApiClient: (client: CatalogApiClient) => void;
  setCacheAdapter: (adapter: CatalogCacheAdapter) => void;
  resetCatalogStore: () => void;
  clearMutationError: () => void;
  loadCatalog: (params?: ListExercisesParams) => Promise<Result<CatalogSnapshot, CatalogApiError>>;
  loadPrograms: (
    params?: ListProgramsParams,
  ) => Promise<Result<readonly Program[], CatalogApiError>>;
  loadProgram: (programId: string) => Promise<Result<ProgramWithBalance, CatalogApiError>>;
  appendMasterExercise: (
    exercise: MasterExercise,
  ) => Promise<Result<MasterExercise, CatalogApiError>>;
  upsertUserExerciseOverlay: (
    overlay: UserExerciseOverlay,
  ) => Promise<Result<UserExerciseOverlay, CatalogApiError>>;
  saveEquipmentSetupProfile: (
    profile: EquipmentSetupProfile,
  ) => Promise<Result<EquipmentSetupProfile, CatalogApiError>>;
  upsertPinnedNote: (note: PinnedNote) => Promise<Result<PinnedNote, CatalogApiError>>;
  dismissPinnedNote: (noteId: string) => Promise<Result<PinnedNote, CatalogApiError>>;
  createOrUpdateProgram: (program: Program) => Promise<Result<ProgramWithBalance, CatalogApiError>>;
  advanceMesocyclePhase: (
    programId: string,
    mesocycleId: string,
    nextPhase: MesocyclePhase,
  ) => Promise<Result<Mesocycle, CatalogApiError>>;
  previewProgramBalance: (
    program: Program,
  ) => Promise<Result<readonly MuscleGroupBalanceState[], CatalogApiError>>;
}

export type CatalogStore = CatalogState & CatalogActions;

const DEFAULT_CACHE_ADAPTER: CatalogCacheAdapter = {
  loadCatalog: () => loadCachedCatalogSnapshot(),
  saveCatalog: (snapshot) => saveCachedCatalogSnapshot(snapshot),
  loadPrograms: () => loadCachedProgramsSnapshot(),
  savePrograms: (programs) => saveCachedProgramsSnapshot(programs),
};

let activeApiClient: CatalogApiClient = defaultCatalogApiClient;
let activeCacheAdapter: CatalogCacheAdapter = DEFAULT_CACHE_ADAPTER;

function createInitialState(): CatalogState {
  return {
    catalogStatus: "idle",
    catalogError: null,
    catalogSource: null,
    muscleGroups: [],
    masterExercises: [],
    overlays: [],
    equipmentProfiles: [],
    pinnedNotes: [],
    programsStatus: "idle",
    programsError: null,
    programsSource: null,
    programs: [],
    activeProgramDetail: null,
    programDetailStatus: "idle",
    programDetailError: null,
    previewBalance: [],
    previewLoading: false,
    previewError: null,
    mutating: false,
    mutationError: null,
  };
}

function isCacheFallbackEligible(error: CatalogApiError): boolean {
  return error.code === "NETWORK_ERROR" || error.code === "TIMEOUT";
}

function upsertByKey<T>(
  items: readonly T[],
  nextItem: T,
  getKey: (item: T) => string,
): readonly T[] {
  const targetKey = getKey(nextItem);
  let replaced = false;
  const updated = items.map((existing) => {
    if (getKey(existing) === targetKey) {
      replaced = true;
      return nextItem;
    }
    return existing;
  });
  return replaced ? updated : [...updated, nextItem];
}

function mergeEquipmentProfile(
  profiles: readonly EquipmentSetupProfile[],
  saved: EquipmentSetupProfile,
): readonly EquipmentSetupProfile[] {
  let replaced = false;
  const next = profiles.map((existing) => {
    if (existing.id === saved.id) {
      replaced = true;
      return saved;
    }
    if (saved.isDefault && existing.exerciseRefId === saved.exerciseRefId && existing.isDefault) {
      return {
        ...existing,
        isDefault: false,
      };
    }
    return existing;
  });
  return replaced ? next : [...next, saved];
}

function buildSnapshotFromState(state: CatalogState): CatalogSnapshot {
  return {
    muscleGroups: state.muscleGroups,
    masterExercises: state.masterExercises,
    overlays: state.overlays,
    equipmentProfiles: state.equipmentProfiles,
    pinnedNotes: state.pinnedNotes,
    cachedAtEpochMs: Date.now(),
  };
}

function persistCatalogBestEffort(snapshot: CatalogSnapshot): void {
  void activeCacheAdapter.saveCatalog(snapshot);
}

function persistProgramsBestEffort(programs: readonly Program[]): void {
  void activeCacheAdapter.savePrograms(programs);
}

export const useCatalogStore = create<CatalogStore>((set, get) => ({
  ...createInitialState(),

  setApiClient: (client) => {
    activeApiClient = client;
  },

  setCacheAdapter: (adapter) => {
    activeCacheAdapter = adapter;
  },

  resetCatalogStore: () => {
    activeApiClient = defaultCatalogApiClient;
    activeCacheAdapter = DEFAULT_CACHE_ADAPTER;
    set(createInitialState());
  },

  clearMutationError: () => {
    set({ mutationError: null });
  },

  loadCatalog: async (params) => {
    set({ catalogStatus: "loading", catalogError: null });

    const [muscleGroupsRes, exercisesRes] = await Promise.all([
      activeApiClient.listMuscleGroups(),
      activeApiClient.listExercises(params),
    ]);

    if (muscleGroupsRes.ok && exercisesRes.ok) {
      const snapshot: CatalogSnapshot = {
        muscleGroups: muscleGroupsRes.value,
        masterExercises: exercisesRes.value.masterExercises,
        overlays: exercisesRes.value.overlays,
        equipmentProfiles: exercisesRes.value.equipmentProfiles,
        pinnedNotes: exercisesRes.value.pinnedNotes,
        cachedAtEpochMs: Date.now(),
      };
      set({
        catalogStatus: "ready",
        catalogError: null,
        catalogSource: "live",
        muscleGroups: snapshot.muscleGroups,
        masterExercises: snapshot.masterExercises,
        overlays: snapshot.overlays,
        equipmentProfiles: snapshot.equipmentProfiles,
        pinnedNotes: snapshot.pinnedNotes,
      });

      const isUnfiltered =
        (params?.muscleGroupId === undefined || params.muscleGroupId.length === 0) &&
        (params?.searchQuery === undefined || params.searchQuery.length === 0);
      if (isUnfiltered) {
        persistCatalogBestEffort(snapshot);
      }
      return ok(snapshot);
    }

    const failure = !muscleGroupsRes.ok
      ? muscleGroupsRes.error
      : !exercisesRes.ok
        ? exercisesRes.error
        : null;
    if (failure === null) {
      return err(
        // Unreachable guard for strict type narrowing.
        (muscleGroupsRes as { readonly ok: false; readonly error: CatalogApiError }).error,
      );
    }

    if (isCacheFallbackEligible(failure)) {
      const cachedRes = await activeCacheAdapter.loadCatalog();
      if (cachedRes.ok && cachedRes.value !== null) {
        const cached = cachedRes.value;
        set({
          catalogStatus: "ready",
          catalogError: null,
          catalogSource: "cache",
          muscleGroups: cached.muscleGroups,
          masterExercises: cached.masterExercises,
          overlays: cached.overlays,
          equipmentProfiles: cached.equipmentProfiles,
          pinnedNotes: cached.pinnedNotes,
        });
        return ok(cached);
      }
    }

    set({
      catalogStatus: "error",
      catalogError: failure,
      catalogSource: null,
    });
    return err(failure);
  },

  loadPrograms: async (params) => {
    set({ programsStatus: "loading", programsError: null });

    const res = await activeApiClient.listPrograms(params);
    if (res.ok) {
      set({
        programsStatus: "ready",
        programsError: null,
        programsSource: "live",
        programs: res.value,
      });
      persistProgramsBestEffort(res.value);
      return res;
    }

    if (isCacheFallbackEligible(res.error)) {
      const cachedRes = await activeCacheAdapter.loadPrograms();
      if (cachedRes.ok && cachedRes.value !== null) {
        set({
          programsStatus: "ready",
          programsError: null,
          programsSource: "cache",
          programs: cachedRes.value,
        });
        return ok(cachedRes.value);
      }
    }

    set({
      programsStatus: "error",
      programsError: res.error,
      programsSource: null,
    });
    return res;
  },

  loadProgram: async (programId) => {
    set({ programDetailStatus: "loading", programDetailError: null });

    const res = await activeApiClient.getProgram(programId);
    if (!res.ok) {
      set({
        programDetailStatus: "error",
        programDetailError: res.error,
      });
      return res;
    }

    const currentPrograms = get().programs;
    const syncedPrograms = currentPrograms.some((p) => p.id === res.value.program.id)
      ? upsertByKey(currentPrograms, res.value.program, (p) => p.id)
      : currentPrograms;

    set({
      programDetailStatus: "ready",
      programDetailError: null,
      activeProgramDetail: res.value,
      programs: syncedPrograms,
    });
    return res;
  },

  appendMasterExercise: async (exercise) => {
    set({ mutating: true, mutationError: null });

    const res = await activeApiClient.appendMasterExercise(exercise);
    if (!res.ok) {
      set({ mutating: false, mutationError: res.error });
      return res;
    }

    const nextMasterExercises = upsertByKey(get().masterExercises, res.value, (item) => item.id);
    set({
      masterExercises: nextMasterExercises,
      mutating: false,
      mutationError: null,
    });
    persistCatalogBestEffort(buildSnapshotFromState(get()));
    return res;
  },

  upsertUserExerciseOverlay: async (overlay) => {
    set({ mutating: true, mutationError: null });

    const res = await activeApiClient.upsertUserExerciseOverlay(overlay);
    if (!res.ok) {
      set({ mutating: false, mutationError: res.error });
      return res;
    }

    const nextOverlays = upsertByKey(get().overlays, res.value, (item) => item.exerciseRefId);
    set({
      overlays: nextOverlays,
      mutating: false,
      mutationError: null,
    });
    persistCatalogBestEffort(buildSnapshotFromState(get()));
    return res;
  },

  saveEquipmentSetupProfile: async (profile) => {
    set({ mutating: true, mutationError: null });

    const res = await activeApiClient.saveEquipmentSetupProfile(profile);
    if (!res.ok) {
      set({ mutating: false, mutationError: res.error });
      return res;
    }

    const nextProfiles = mergeEquipmentProfile(get().equipmentProfiles, res.value);
    set({
      equipmentProfiles: nextProfiles,
      mutating: false,
      mutationError: null,
    });
    persistCatalogBestEffort(buildSnapshotFromState(get()));
    return res;
  },

  upsertPinnedNote: async (note) => {
    set({ mutating: true, mutationError: null });

    const res = await activeApiClient.upsertPinnedNote(note);
    if (!res.ok) {
      set({ mutating: false, mutationError: res.error });
      return res;
    }

    const nextNotes = upsertByKey(get().pinnedNotes, res.value, (item) => item.id);
    set({
      pinnedNotes: nextNotes,
      mutating: false,
      mutationError: null,
    });
    persistCatalogBestEffort(buildSnapshotFromState(get()));
    return res;
  },

  dismissPinnedNote: async (noteId) => {
    set({ mutating: true, mutationError: null });

    const res = await activeApiClient.dismissPinnedNote(noteId);
    if (!res.ok) {
      set({ mutating: false, mutationError: res.error });
      return res;
    }

    const nextNotes = upsertByKey(get().pinnedNotes, res.value, (item) => item.id);
    set({
      pinnedNotes: nextNotes,
      mutating: false,
      mutationError: null,
    });
    persistCatalogBestEffort(buildSnapshotFromState(get()));
    return res;
  },

  createOrUpdateProgram: async (program) => {
    set({ mutating: true, mutationError: null });

    const res = await activeApiClient.createOrUpdateProgram(program);
    if (!res.ok) {
      set({ mutating: false, mutationError: res.error });
      return res;
    }

    const nextPrograms = upsertByKey(get().programs, res.value.program, (item) => item.id);
    set({
      programs: nextPrograms,
      programsStatus: get().programsStatus === "idle" ? "ready" : get().programsStatus,
      programsSource: "live",
      activeProgramDetail: res.value,
      programDetailStatus: "ready",
      programDetailError: null,
      previewBalance: res.value.plannedBalance,
      mutating: false,
      mutationError: null,
    });
    persistProgramsBestEffort(nextPrograms);
    return res;
  },

  advanceMesocyclePhase: async (programId, mesocycleId, nextPhase) => {
    set({ mutating: true, mutationError: null });

    const res = await activeApiClient.advanceMesocyclePhase(programId, mesocycleId, nextPhase);
    if (!res.ok) {
      set({ mutating: false, mutationError: res.error });
      return res;
    }

    const updatedMesocycle = res.value;
    const nextPrograms = get().programs.map((program) =>
      program.id === programId
        ? {
            ...program,
            activeMesocycle: updatedMesocycle,
          }
        : program,
    );
    const currentDetail = get().activeProgramDetail;
    const nextDetail: ProgramWithBalance | null =
      currentDetail !== null && currentDetail.program.id === programId
        ? {
            ...currentDetail,
            program: {
              ...currentDetail.program,
              activeMesocycle: updatedMesocycle,
            },
          }
        : currentDetail;

    set({
      programs: nextPrograms,
      activeProgramDetail: nextDetail,
      mutating: false,
      mutationError: null,
    });
    persistProgramsBestEffort(nextPrograms);
    return res;
  },

  previewProgramBalance: async (program) => {
    set({ previewLoading: true, previewError: null });

    const res = await activeApiClient.previewProgramBalance(program);
    if (!res.ok) {
      set({
        previewLoading: false,
        previewError: res.error,
      });
      return res;
    }

    set({
      previewBalance: res.value,
      previewLoading: false,
      previewError: null,
    });
    return res;
  },
}));

export function resetCatalogStore(): void {
  useCatalogStore.getState().resetCatalogStore();
}

// =============================================================================
// Pure Selectors
// =============================================================================

export function selectMuscleGroupById(
  state: Pick<CatalogState, "muscleGroups">,
  muscleGroupId: string,
): MuscleGroup | undefined {
  return state.muscleGroups.find((mg) => mg.id === muscleGroupId);
}

export function selectDefaultEquipmentProfile(
  state: Pick<CatalogState, "equipmentProfiles">,
  exerciseRefId: string,
): EquipmentSetupProfile | undefined {
  return state.equipmentProfiles.find(
    (profile) => profile.exerciseRefId === exerciseRefId && profile.isDefault,
  );
}

export function selectResolvedExercises(
  state: Pick<CatalogState, "masterExercises" | "overlays" | "equipmentProfiles" | "pinnedNotes">,
  options?: ResolvedExercisesFilterOptions,
): readonly ResolvedExercise[] {
  const overlaysByMasterId = new Map<string, UserExerciseOverlay>();
  const overlaysByRefId = new Map<string, UserExerciseOverlay>();
  for (const overlay of state.overlays) {
    overlaysByRefId.set(overlay.exerciseRefId, overlay);
    if (!overlay.isCustom && overlay.masterExerciseId !== undefined) {
      overlaysByMasterId.set(overlay.masterExerciseId, overlay);
    }
  }

  const profilesByRefId = new Map<string, EquipmentSetupProfile[]>();
  for (const profile of state.equipmentProfiles) {
    const existing = profilesByRefId.get(profile.exerciseRefId);
    if (existing !== undefined) {
      existing.push(profile);
    } else {
      profilesByRefId.set(profile.exerciseRefId, [profile]);
    }
  }

  const activeNotesByRefId = new Map<string, PinnedNote[]>();
  for (const note of state.pinnedNotes) {
    if (note.status !== "active") {
      continue;
    }
    const existing = activeNotesByRefId.get(note.exerciseRefId);
    if (existing !== undefined) {
      existing.push(note);
    } else {
      activeNotesByRefId.set(note.exerciseRefId, [note]);
    }
  }

  const consumedOverlayRefs = new Set<string>();
  const resolved: ResolvedExercise[] = [];

  for (const master of state.masterExercises) {
    const directOverlay = overlaysByMasterId.get(master.id);
    const refOverlay = overlaysByRefId.get(master.id);
    const overlay =
      directOverlay ?? (refOverlay !== undefined && !refOverlay.isCustom ? refOverlay : undefined);

    if (overlay !== undefined) {
      consumedOverlayRefs.add(overlay.exerciseRefId);
    }

    const exerciseRefId = overlay?.exerciseRefId ?? master.id;
    const displayName =
      overlay?.customName !== undefined && overlay.customName.trim().length > 0
        ? overlay.customName
        : master.canonicalName;
    const primaryMuscleGroupId =
      overlay?.customPrimaryMuscleId !== undefined &&
      overlay.customPrimaryMuscleId.trim().length > 0
        ? overlay.customPrimaryMuscleId
        : master.primaryMuscleGroupId;
    const secondaryMuscles =
      overlay !== undefined && overlay.customSecondaryMuscles.length > 0
        ? overlay.customSecondaryMuscles
        : master.secondaryMuscles;
    const isBenchmarkEligible = overlay?.isBenchmarkEligibleOverride ?? master.isBenchmarkEligible;
    const isArchived = overlay?.isArchived ?? false;

    const profiles =
      profilesByRefId.get(exerciseRefId) ??
      (exerciseRefId !== master.id ? (profilesByRefId.get(master.id) ?? []) : []);
    const defaultEquipmentProfile = profiles.find((profile) => profile.isDefault);
    const activePinnedNotes =
      activeNotesByRefId.get(exerciseRefId) ??
      (exerciseRefId !== master.id ? (activeNotesByRefId.get(master.id) ?? []) : []);

    resolved.push({
      exerciseRefId,
      displayName,
      isCustom: false,
      isArchived,
      masterExercise: master,
      ...(overlay !== undefined ? { overlay } : {}),
      primaryMuscleGroupId,
      secondaryMuscles,
      isBenchmarkEligible,
      equipmentCategory: master.equipmentCategory,
      movementPattern: master.movementPattern,
      biomechanicalProfile: master.biomechanicalProfile,
      equipmentProfiles: profiles,
      ...(defaultEquipmentProfile !== undefined ? { defaultEquipmentProfile } : {}),
      activePinnedNotes,
    });
  }

  for (const overlay of state.overlays) {
    if (consumedOverlayRefs.has(overlay.exerciseRefId)) {
      continue;
    }
    const exerciseRefId = overlay.exerciseRefId;
    const displayName =
      overlay.customName !== undefined && overlay.customName.trim().length > 0
        ? overlay.customName
        : exerciseRefId;
    const profiles = profilesByRefId.get(exerciseRefId) ?? [];
    const defaultEquipmentProfile = profiles.find((profile) => profile.isDefault);
    const activePinnedNotes = activeNotesByRefId.get(exerciseRefId) ?? [];

    resolved.push({
      exerciseRefId,
      displayName,
      isCustom: overlay.isCustom,
      isArchived: overlay.isArchived,
      overlay,
      primaryMuscleGroupId: overlay.customPrimaryMuscleId ?? "",
      secondaryMuscles: overlay.customSecondaryMuscles,
      isBenchmarkEligible: overlay.isBenchmarkEligibleOverride ?? false,
      equipmentCategory: "unspecified",
      movementPattern: "unspecified",
      biomechanicalProfile: "",
      equipmentProfiles: profiles,
      ...(defaultEquipmentProfile !== undefined ? { defaultEquipmentProfile } : {}),
      activePinnedNotes,
    });
  }

  const includeArchived = options?.includeArchived ?? false;
  const muscleGroupFilter =
    options?.muscleGroupId !== undefined && options.muscleGroupId.trim().length > 0
      ? options.muscleGroupId.trim()
      : null;
  const searchFilter =
    options?.searchQuery !== undefined && options.searchQuery.trim().length > 0
      ? options.searchQuery.trim().toLowerCase()
      : null;

  return resolved
    .filter((item) => {
      if (!includeArchived && item.isArchived) {
        return false;
      }
      if (muscleGroupFilter !== null && item.primaryMuscleGroupId !== muscleGroupFilter) {
        return false;
      }
      if (searchFilter !== null) {
        const haystack = [
          item.displayName,
          item.masterExercise?.canonicalName ?? "",
          item.biomechanicalProfile,
          item.exerciseRefId,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(searchFilter)) {
          return false;
        }
      }
      return true;
    })
    .sort((lhs, rhs) => {
      const byName = lhs.displayName.localeCompare(rhs.displayName);
      return byName !== 0 ? byName : lhs.exerciseRefId.localeCompare(rhs.exerciseRefId);
    });
}
