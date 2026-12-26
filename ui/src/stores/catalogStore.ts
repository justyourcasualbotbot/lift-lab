import { err, ok, type Result } from "ws-error-typescript";
import { create } from "zustand";
import { type CatalogApiClient, createCatalogApiClient, type NewestWinsResult } from "@/api/client";
import { type CatalogApiError, makeCatalogApiError, makeVersionUnknownError } from "@/api/errorMap";
import type {
  CachedProgramDetail,
  CatalogSnapshot,
  EquipmentSetupProfile,
  ListExercisesParams,
  ListProgramsParams,
  MasterExercise,
  Mesocycle,
  MesocycleAdvance,
  MesocyclePhase,
  MuscleGroup,
  MuscleGroupBalanceState,
  PinnedNote,
  Program,
  ProgramWithBalance,
  ResolvedExercise,
  UserExerciseOverlay,
} from "@/api/types";
import { serverFetch } from "@/pwa/serverConnection";
import {
  deleteCachedProgramDetail,
  loadCachedCatalogSnapshot,
  loadCachedProgramDetail,
  loadCachedProgramsSnapshot,
  type StorageError,
  saveCachedCatalogSnapshot,
  saveCachedProgramDetail,
  saveCachedProgramsSnapshot,
} from "@/storage/db";
import { useShellStore } from "@/stores/shellStore";

export type CatalogLoadStatus = "idle" | "loading" | "ready" | "error";
export type CatalogDataSource = "live" | "cache" | null;

export interface CatalogCacheAdapter {
  loadCatalog(): Promise<Result<CatalogSnapshot | null, StorageError>>;
  saveCatalog(snapshot: CatalogSnapshot): Promise<Result<CatalogSnapshot, StorageError>>;
  loadPrograms(): Promise<Result<readonly Program[] | null, StorageError>>;
  savePrograms(programs: readonly Program[]): Promise<Result<readonly Program[], StorageError>>;
  loadProgramDetail(programId: string): Promise<Result<CachedProgramDetail | null, StorageError>>;
  saveProgramDetail(
    detail: CachedProgramDetail,
  ): Promise<Result<CachedProgramDetail, StorageError>>;
  deleteProgramDetail(programId: string): Promise<Result<string, StorageError>>;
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
  readonly programDetailSource: CatalogDataSource;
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
  ) => Promise<NewestWinsResult<UserExerciseOverlay>>;
  saveEquipmentSetupProfile: (
    profile: EquipmentSetupProfile,
  ) => Promise<NewestWinsResult<EquipmentSetupProfile>>;
  /** The profile as the server has it now. An error means that it could not be checked. */
  latestEquipmentProfile: (
    profileId: string,
  ) => Promise<Result<EquipmentSetupProfile | undefined, CatalogApiError>>;
  upsertPinnedNote: (note: PinnedNote) => Promise<NewestWinsResult<PinnedNote>>;
  dismissPinnedNote: (noteId: string) => Promise<Result<PinnedNote, CatalogApiError>>;
  createOrUpdateProgram: (program: Program) => Promise<Result<ProgramWithBalance, CatalogApiError>>;
  setProgramArchived: (
    program: Program,
    archived: boolean,
  ) => Promise<Result<ProgramWithBalance, CatalogApiError>>;
  deleteProgram: (program: Program) => Promise<Result<string, CatalogApiError>>;
  advanceMesocyclePhase: (
    programId: string,
    mesocycleId: string,
    nextPhase: MesocyclePhase,
  ) => Promise<Result<MesocycleAdvance, CatalogApiError>>;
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
  loadProgramDetail: (programId) => loadCachedProgramDetail(programId),
  saveProgramDetail: (detail) => saveCachedProgramDetail(detail),
  deleteProgramDetail: (programId) => deleteCachedProgramDetail(programId),
};

const DEFAULT_API_CLIENT: CatalogApiClient = createCatalogApiClient({
  fetchFn: serverFetch,
  apiBasePath: () => useShellStore.getState().uiConfig.api_base_path,
});

let activeApiClient: CatalogApiClient = DEFAULT_API_CLIENT;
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
    programDetailSource: null,
    previewBalance: [],
    previewLoading: false,
    previewError: null,
    mutating: false,
    mutationError: null,
  };
}

// =============================================================================
// Request ordering
// =============================================================================

type Patch<T> = (value: T) => T;

interface LoadHandle<T> {
  /** False once a later request for the same resource has started. */
  isCurrent(): boolean;
  /** Reapplies the writes that committed while this request was in flight. */
  apply(value: T): T;
  close(): void;
}

function createLoadTracker<T>() {
  let sequence = 0;
  const open = new Set<Patch<T>[]>();
  const observe = (): LoadHandle<T> => {
    const mine = sequence;
    const patches: Patch<T>[] = [];
    open.add(patches);
    return {
      isCurrent: () => mine === sequence,
      apply: (value) => patches.reduce((next, patch) => patch(next), value),
      close: () => {
        open.delete(patches);
      },
    };
  };
  return {
    observe,
    begin(): LoadHandle<T> {
      sequence += 1;
      return observe();
    },
    commit(patch: Patch<T>): void {
      for (const patches of open) {
        patches.push(patch);
      }
    },
    invalidate(): void {
      sequence += 1;
      open.clear();
    },
  };
}

type CatalogData = Pick<
  CatalogSnapshot,
  "muscleGroups" | "masterExercises" | "overlays" | "equipmentProfiles" | "pinnedNotes"
>;

const catalogLoads = createLoadTracker<CatalogData>();
const programListLoads = createLoadTracker<readonly Program[]>();
const programDetailLoads = createLoadTracker<ProgramWithBalance>();
let previewSequence = 0;
/** The program the detail view asked for last. */
let detailTargetId: string | null = null;
/** Programs deleted here. A response that was already under way must not bring one back. */
const deletedProgramIds = new Set<string>();
let pendingMutations = 0;
let storeGeneration = 0;

// =============================================================================
// Merging
// =============================================================================

function upsertByKey<T>(
  items: readonly T[],
  nextItem: T,
  getKey: (item: T) => string,
  replaces: (next: T, current: T) => boolean = () => true,
): readonly T[] {
  const targetKey = getKey(nextItem);
  let found = false;
  const updated = items.map((existing) => {
    if (getKey(existing) !== targetKey) {
      return existing;
    }
    found = true;
    return replaces(nextItem, existing) ? nextItem : existing;
  });
  return found ? updated : [...updated, nextItem];
}

interface Versioned {
  readonly version: number;
  readonly updatedAtEpochMs: number;
}

/** The server's newest-wins order: (version, updated_at). */
function isAtLeastAsNew(next: Versioned, current: Versioned): boolean {
  return (
    next.version > current.version ||
    (next.version === current.version && next.updatedAtEpochMs >= current.updatedAtEpochMs)
  );
}

function mergeEquipmentProfile(
  profiles: readonly EquipmentSetupProfile[],
  saved: EquipmentSetupProfile,
  keptNewer: boolean,
): readonly EquipmentSetupProfile[] {
  const merged = upsertByKey(profiles, saved, (item) => item.id, isAtLeastAsNew);
  if (keptNewer || !saved.isDefault || !merged.includes(saved)) {
    return merged;
  }
  // Mirrors the server: the sibling that loses the default flag gets a new version.
  return merged.map((profile) =>
    profile.id !== saved.id &&
    profile.exerciseRefId === saved.exerciseRefId &&
    profile.isDefault &&
    profile.updatedAtEpochMs <= saved.updatedAtEpochMs
      ? {
          ...profile,
          isDefault: false,
          version: profile.version + 1,
          updatedAtEpochMs: Math.max(profile.updatedAtEpochMs + 1, saved.updatedAtEpochMs),
        }
      : profile,
  );
}

function newestProgram(current: Program, next: Program): Program {
  return current.version !== undefined &&
    (next.version === undefined || current.version > next.version)
    ? current
    : next;
}

function upsertProgram(programs: readonly Program[], next: Program): readonly Program[] {
  return upsertByKey(
    programs,
    next,
    (item) => item.id,
    (incoming, current) => newestProgram(current, incoming) === incoming,
  );
}

function upsertCycle(cycles: readonly Mesocycle[], next: Mesocycle): readonly Mesocycle[] {
  return [...upsertByKey(cycles, next, (cycle) => cycle.id)].sort(
    (lhs, rhs) => lhs.cycleNumber - rhs.cycleNumber,
  );
}

/** A new cycle closes the one that was advanced; old cycles are never dropped. */
function advanceCycles(
  cycles: readonly Mesocycle[],
  advancedId: string,
  next: Mesocycle,
): readonly Mesocycle[] {
  const closed = cycles.map((cycle) =>
    cycle.id === advancedId && next.id !== advancedId && cycle.endDateEpochMs === undefined
      ? {
          ...cycle,
          endDateEpochMs: Math.max(next.startDateEpochMs, cycle.startDateEpochMs),
        }
      : cycle,
  );
  return upsertCycle(closed, next);
}

function includesAdvance(program: Program, advance: MesocycleAdvance): boolean {
  return (
    program.version !== undefined &&
    advance.programVersion !== undefined &&
    program.version >= advance.programVersion
  );
}

function adoptAdvance(program: Program, advance: MesocycleAdvance): Program {
  if (includesAdvance(program, advance)) {
    return program;
  }
  // Only a copy exactly one version behind matches the server's content.
  const inStep =
    advance.programVersion !== undefined && program.version === advance.programVersion - 1;
  return {
    ...program,
    activeMesocycle: advance.mesocycle,
    version: inStep ? advance.programVersion : undefined,
  };
}

// =============================================================================
// Cache
// =============================================================================

let cacheQueue: Promise<void> = Promise.resolve();

/** Serialises writes, so read-merge-write updates cannot lose each other. Best effort. */
function writeCache(task: (cache: CatalogCacheAdapter) => Promise<unknown>): Promise<void> {
  const cache = activeCacheAdapter;
  cacheQueue = cacheQueue
    .then(async () => {
      await task(cache);
    })
    .catch(() => undefined);
  return cacheQueue;
}

/** Merges into the cached complete list; without one, nothing is written. */
async function patchCachedPrograms(
  cache: CatalogCacheAdapter,
  patch: Patch<readonly Program[]>,
): Promise<void> {
  const cached = await cache.loadPrograms();
  if (cached.ok && cached.value !== null) {
    await cache.savePrograms(patch(cached.value));
  }
}

async function readCachedProgramDetail(programId: string): Promise<ProgramWithBalance | null> {
  await cacheQueue;
  const [detailRes, listRes] = await Promise.all([
    activeCacheAdapter.loadProgramDetail(programId),
    activeCacheAdapter.loadPrograms(),
  ]);
  const record = detailRes.ok ? detailRes.value : null;
  const listed = listRes.ok ? listRes.value?.find((item) => item.id === programId) : undefined;
  const program =
    record === null
      ? listed
      : listed === undefined
        ? record.program
        : newestProgram(listed, record.program);
  if (program === undefined) {
    return null;
  }
  const cycles = record?.mesocycles ?? [];
  return {
    program,
    plannedBalance: [],
    mesocycles:
      program.activeMesocycle !== undefined ? upsertCycle(cycles, program.activeMesocycle) : cycles,
  };
}

// =============================================================================
// Committing server-confirmed writes
// =============================================================================

function catalogData(state: CatalogState): CatalogData {
  return {
    muscleGroups: state.muscleGroups,
    masterExercises: state.masterExercises,
    overlays: state.overlays,
    equipmentProfiles: state.equipmentProfiles,
    pinnedNotes: state.pinnedNotes,
  };
}

function commitCatalog(patch: Patch<CatalogData>): Promise<void> {
  catalogLoads.commit(patch);
  useCatalogStore.setState((state) => patch(catalogData(state)));
  return writeCache(async (cache) => {
    const cached = await cache.loadCatalog();
    if (cached.ok && cached.value !== null) {
      await cache.saveCatalog({ ...cached.value, ...patch(cached.value) });
    }
  });
}

function commitProgram(saved: ProgramWithBalance): Promise<void> {
  const listPatch: Patch<readonly Program[]> = (programs) => upsertProgram(programs, saved.program);
  const detailPatch: Patch<ProgramWithBalance> = (detail) =>
    detail.program.id === saved.program.id &&
    newestProgram(detail.program, saved.program) === saved.program
      ? saved
      : detail;
  programListLoads.commit(listPatch);
  programDetailLoads.commit(detailPatch);
  // An unloaded list stays unloaded; its status is only set by loadPrograms.
  useCatalogStore.setState((state) => ({
    programs: listPatch(state.programs),
    activeProgramDetail:
      state.activeProgramDetail === null ? null : detailPatch(state.activeProgramDetail),
  }));
  return writeCache(async (cache) => {
    await patchCachedPrograms(cache, listPatch);
    await cache.saveProgramDetail({ program: saved.program, mesocycles: saved.mesocycles });
  });
}

/** The API itself says the program does not exist, not a proxy or a wrong path. */
function isProgramGone(error: CatalogApiError): boolean {
  return error.code === "NOT_FOUND" && error.catalogErrorCode === "not_found";
}

function commitDelete(programId: string): Promise<void> {
  deletedProgramIds.add(programId);
  return evictProgram(programId);
}

/** Forgets a program the server no longer has, here and in the offline copy. */
function evictProgram(programId: string): Promise<void> {
  const listPatch: Patch<readonly Program[]> = (programs) =>
    programs.filter((program) => program.id !== programId);
  programListLoads.commit(listPatch);
  useCatalogStore.setState((state) => ({
    programs: listPatch(state.programs),
    ...(state.activeProgramDetail?.program.id === programId
      ? { activeProgramDetail: null, programDetailStatus: "idle", programDetailSource: null }
      : {}),
  }));
  return writeCache(async (cache) => {
    await patchCachedPrograms(cache, listPatch);
    await cache.deleteProgramDetail(programId);
  });
}

function commitAdvance(
  programId: string,
  advancedId: string,
  advance: MesocycleAdvance,
): Promise<void> {
  const listPatch: Patch<readonly Program[]> = (programs) =>
    programs.map((program) =>
      program.id === programId ? adoptAdvance(program, advance) : program,
    );
  const detailPatch = <T extends CachedProgramDetail>(detail: T): T =>
    detail.program.id !== programId || includesAdvance(detail.program, advance)
      ? detail
      : {
          ...detail,
          program: adoptAdvance(detail.program, advance),
          mesocycles: advanceCycles(detail.mesocycles, advancedId, advance.mesocycle),
        };
  programListLoads.commit(listPatch);
  programDetailLoads.commit(detailPatch);
  useCatalogStore.setState((state) => ({
    programs: listPatch(state.programs),
    activeProgramDetail:
      state.activeProgramDetail === null ? null : detailPatch(state.activeProgramDetail),
  }));
  return writeCache(async (cache) => {
    await patchCachedPrograms(cache, listPatch);
    const cached = await cache.loadProgramDetail(programId);
    if (cached.ok && cached.value !== null) {
      await cache.saveProgramDetail(detailPatch(cached.value));
    }
  });
}

/** Reloads the profiles, whose versions the server may have changed beside the saved one. */
async function refreshEquipmentProfiles(): Promise<
  Result<readonly EquipmentSetupProfile[], CatalogApiError>
> {
  const handle = catalogLoads.observe();
  try {
    const res = await activeApiClient.listExercises({ includeArchived: true });
    if (!res.ok) {
      return res;
    }
    if (handle.isCurrent() && useCatalogStore.getState().catalogStatus === "ready") {
      const { equipmentProfiles } = handle.apply({
        ...catalogData(useCatalogStore.getState()),
        equipmentProfiles: res.value.equipmentProfiles,
      });
      await commitCatalog((data) => ({ ...data, equipmentProfiles }));
    }
    return ok(res.value.equipmentProfiles);
  } catch (cause) {
    return err(unexpectedError(cause));
  } finally {
    handle.close();
  }
}

// =============================================================================
// Helpers for actions
// =============================================================================

/** Network failures, timeouts and gateway errors: the server is not reachable. */
export function isCacheFallbackEligible(error: CatalogApiError): boolean {
  return (
    error.code === "NETWORK_ERROR" ||
    error.code === "TIMEOUT" ||
    error.httpStatus === 502 ||
    error.httpStatus === 503 ||
    error.httpStatus === 504
  );
}

function unexpectedError(cause: unknown): CatalogApiError {
  return makeCatalogApiError({
    code: "UNKNOWN_ERROR",
    message: cause instanceof Error ? cause.message : "Unexpected failure",
    source: "stores.catalogStore",
  });
}

async function runMutation<R extends Result<unknown, CatalogApiError>>(
  work: () => Promise<R>,
): Promise<R> {
  const generation = storeGeneration;
  pendingMutations += 1;
  useCatalogStore.setState(
    pendingMutations === 1 ? { mutating: true, mutationError: null } : { mutating: true },
  );
  let result: R;
  try {
    result = await work();
  } catch (cause) {
    result = err(unexpectedError(cause)) as R;
  }
  if (generation === storeGeneration) {
    pendingMutations -= 1;
    useCatalogStore.setState({
      mutating: pendingMutations > 0,
      ...(result.ok ? {} : { mutationError: result.error }),
    });
  }
  return result;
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
    activeApiClient = DEFAULT_API_CLIENT;
    activeCacheAdapter = DEFAULT_CACHE_ADAPTER;
    catalogLoads.invalidate();
    programListLoads.invalidate();
    programDetailLoads.invalidate();
    previewSequence += 1;
    detailTargetId = null;
    deletedProgramIds.clear();
    pendingMutations = 0;
    storeGeneration += 1;
    set(createInitialState());
  },

  clearMutationError: () => {
    set({ mutationError: null });
  },

  loadCatalog: async (params) => {
    // The store holds archived rows too; selectors hide them.
    const request: ListExercisesParams = {
      ...params,
      includeArchived: params?.includeArchived ?? true,
    };
    const handle = catalogLoads.begin();
    set({ catalogStatus: "loading", catalogError: null });
    try {
      const [muscleGroupsRes, exercisesRes] = await Promise.all([
        activeApiClient.listMuscleGroups(),
        activeApiClient.listExercises(request),
      ]);

      if (muscleGroupsRes.ok && exercisesRes.ok) {
        const snapshot: CatalogSnapshot = {
          ...handle.apply({
            muscleGroups: muscleGroupsRes.value,
            masterExercises: exercisesRes.value.masterExercises,
            overlays: exercisesRes.value.overlays,
            equipmentProfiles: exercisesRes.value.equipmentProfiles,
            pinnedNotes: exercisesRes.value.pinnedNotes,
          }),
          cachedAtEpochMs: Date.now(),
        };
        if (!handle.isCurrent()) {
          return ok(snapshot);
        }
        const { cachedAtEpochMs: _cachedAt, ...data } = snapshot;
        set({ ...data, catalogStatus: "ready", catalogError: null, catalogSource: "live" });

        const isComplete =
          request.includeArchived === true &&
          (request.muscleGroupId ?? "").length === 0 &&
          (request.searchQuery ?? "").length === 0;
        if (isComplete) {
          await writeCache((cache) => cache.saveCatalog(snapshot));
        }
        return ok(snapshot);
      }

      const failure = !muscleGroupsRes.ok
        ? muscleGroupsRes.error
        : (exercisesRes as { readonly error: CatalogApiError }).error;

      if (isCacheFallbackEligible(failure)) {
        await cacheQueue;
        const cachedRes = await activeCacheAdapter.loadCatalog();
        if (cachedRes.ok && cachedRes.value !== null) {
          const cached: CatalogSnapshot = { ...cachedRes.value, ...handle.apply(cachedRes.value) };
          if (handle.isCurrent()) {
            const { cachedAtEpochMs: _cachedAt, ...data } = cached;
            set({ ...data, catalogStatus: "ready", catalogError: null, catalogSource: "cache" });
          }
          return ok(cached);
        }
      }

      if (handle.isCurrent()) {
        set({ catalogStatus: "error", catalogError: failure, catalogSource: null });
      }
      return err(failure);
    } finally {
      handle.close();
    }
  },

  loadPrograms: async (params) => {
    // Only the complete list is kept: a partial one is handed back, never stored.
    if (params?.includeArchived === false) {
      return activeApiClient.listPrograms(params);
    }
    const handle = programListLoads.begin();
    set({ programsStatus: "loading", programsError: null });
    try {
      const res = await activeApiClient.listPrograms({ includeArchived: true });
      if (res.ok) {
        const programs = handle.apply(res.value);
        if (handle.isCurrent()) {
          set({
            programsStatus: "ready",
            programsError: null,
            programsSource: "live",
            programs,
          });
          await writeCache((cache) => cache.savePrograms(programs));
        }
        return ok(programs);
      }

      if (isCacheFallbackEligible(res.error)) {
        await cacheQueue;
        const cachedRes = await activeCacheAdapter.loadPrograms();
        if (cachedRes.ok && cachedRes.value !== null) {
          const programs = handle.apply(cachedRes.value);
          if (handle.isCurrent()) {
            set({
              programsStatus: "ready",
              programsError: null,
              programsSource: "cache",
              programs,
            });
          }
          return ok(programs);
        }
      }

      if (handle.isCurrent()) {
        set({ programsStatus: "error", programsError: res.error, programsSource: null });
      }
      return res;
    } finally {
      handle.close();
    }
  },

  loadProgram: async (programId) => {
    const handle = programDetailLoads.begin();
    detailTargetId = programId;
    set({ programDetailStatus: "loading", programDetailError: null, programDetailSource: null });
    try {
      const loaded = await activeApiClient.getProgram(programId);
      const res = deletedProgramIds.has(programId)
        ? err(
            makeCatalogApiError({
              code: "NOT_FOUND",
              catalogErrorCode: "not_found",
              message: "This program was deleted.",
            }),
          )
        : loaded;
      if (res.ok) {
        const detail = handle.apply(res.value);
        if (!handle.isCurrent()) {
          return ok(detail);
        }
        const syncListed: Patch<readonly Program[]> = (programs) =>
          programs.map((item) =>
            item.id === detail.program.id ? newestProgram(item, detail.program) : item,
          );
        programListLoads.commit(syncListed);
        set({
          programDetailStatus: "ready",
          programDetailError: null,
          programDetailSource: "live",
          activeProgramDetail: detail,
          programs: syncListed(get().programs),
        });
        await writeCache(async (cache) => {
          await patchCachedPrograms(cache, (programs) => upsertProgram(programs, detail.program));
          await cache.saveProgramDetail({
            program: detail.program,
            mesocycles: detail.mesocycles,
          });
        });
        return ok(detail);
      }

      if (isProgramGone(res.error)) {
        await evictProgram(programId);
      }

      if (isCacheFallbackEligible(res.error)) {
        const cached = await readCachedProgramDetail(programId);
        if (cached !== null) {
          const detail = handle.apply(cached);
          if (handle.isCurrent()) {
            set({
              programDetailStatus: "ready",
              programDetailError: null,
              programDetailSource: "cache",
              activeProgramDetail: detail,
            });
          }
          return ok(detail);
        }
      }

      if (handle.isCurrent()) {
        set({ programDetailStatus: "error", programDetailError: res.error });
      }
      return res;
    } finally {
      handle.close();
    }
  },

  appendMasterExercise: (exercise) =>
    runMutation(async () => {
      const res = await activeApiClient.appendMasterExercise(exercise);
      if (res.ok) {
        await commitCatalog((data) => ({
          ...data,
          masterExercises: upsertByKey(data.masterExercises, res.value, (item) => item.id),
        }));
      }
      return res;
    }),

  upsertUserExerciseOverlay: (overlay) =>
    runMutation(async () => {
      const res = await activeApiClient.upsertUserExerciseOverlay(overlay);
      if (res.ok) {
        await commitCatalog((data) => ({
          ...data,
          overlays: upsertByKey(
            data.overlays,
            res.value,
            (item) => item.exerciseRefId,
            isAtLeastAsNew,
          ),
        }));
      }
      return res;
    }),

  saveEquipmentSetupProfile: (profile) =>
    runMutation(async () => {
      const res = await activeApiClient.saveEquipmentSetupProfile(profile);
      if (res.ok) {
        const keptNewer = res.keptNewer === true;
        await commitCatalog((data) => ({
          ...data,
          equipmentProfiles: mergeEquipmentProfile(data.equipmentProfiles, res.value, keptNewer),
        }));
        if ((res.value.isDefault || keptNewer) && get().catalogStatus === "ready") {
          await refreshEquipmentProfiles();
        }
      }
      return res;
    }),

  latestEquipmentProfile: async (profileId) => {
    const res = await refreshEquipmentProfiles();
    return res.ok ? ok(res.value.find((profile) => profile.id === profileId)) : res;
  },

  upsertPinnedNote: (note) =>
    runMutation(async () => {
      const res = await activeApiClient.upsertPinnedNote(note);
      if (res.ok) {
        await commitCatalog((data) => ({
          ...data,
          pinnedNotes: upsertByKey(data.pinnedNotes, res.value, (item) => item.id, isAtLeastAsNew),
        }));
      }
      return res;
    }),

  dismissPinnedNote: (noteId) =>
    runMutation(async () => {
      const res = await activeApiClient.dismissPinnedNote(noteId);
      if (res.ok) {
        await commitCatalog((data) => ({
          ...data,
          pinnedNotes: upsertByKey(data.pinnedNotes, res.value, (item) => item.id, isAtLeastAsNew),
        }));
      }
      return res;
    }),

  createOrUpdateProgram: (program) =>
    runMutation(async () => {
      const res = await activeApiClient.createOrUpdateProgram(program);
      if (!res.ok) {
        if (isProgramGone(res.error)) {
          await evictProgram(program.id);
        }
        return res;
      }
      const saved = res.value;
      const written = commitProgram(saved);
      // A balance preview still in flight is older than the saved result.
      previewSequence += 1;
      set({ previewLoading: false, previewError: null });
      // Never replace the detail of another program the user has moved on to.
      if (detailTargetId === null || detailTargetId === saved.program.id) {
        set({
          activeProgramDetail: saved,
          programDetailStatus: "ready",
          programDetailError: null,
          programDetailSource: "live",
          previewBalance: saved.plannedBalance,
        });
      }
      await written;
      return res;
    }),

  setProgramArchived: (program, archived) =>
    get().createOrUpdateProgram({
      ...program,
      status: archived ? "archived" : "active",
      updatedAtEpochMs: Date.now(),
    }),

  deleteProgram: (program) =>
    runMutation(async () => {
      if (program.version === undefined) {
        return err(makeVersionUnknownError());
      }
      const res = await activeApiClient.deleteProgram(program.id, program.version);
      if (res.ok || isProgramGone(res.error)) {
        await commitDelete(program.id);
      }
      return res;
    }),

  advanceMesocyclePhase: (programId, mesocycleId, nextPhase) =>
    runMutation<Result<MesocycleAdvance, CatalogApiError>>(async () => {
      const { activeProgramDetail, programs } = get();
      const local =
        activeProgramDetail?.program.id === programId
          ? activeProgramDetail.program
          : programs.find((item) => item.id === programId);
      if (local !== undefined && local.version === undefined) {
        return err(makeVersionUnknownError());
      }

      const res = await activeApiClient.advanceMesocyclePhase(programId, mesocycleId, nextPhase);
      if (!res.ok) {
        return res;
      }
      const advance = res.value;
      await commitAdvance(programId, mesocycleId, advance);

      const baseVersion = local?.version;
      if (baseVersion === undefined || advance.programVersion === baseVersion + 1) {
        return res;
      }
      // Advance carries no version, so it can succeed over changes made elsewhere.
      const fresh = await activeApiClient.getProgram(programId);
      if (fresh.ok) {
        await commitProgram(fresh.value);
      }
      return ok({ mesocycle: advance.mesocycle, programVersion: undefined });
    }),

  previewProgramBalance: async (program) => {
    previewSequence += 1;
    const mine = previewSequence;
    set({ previewLoading: true, previewError: null });

    let res: Result<readonly MuscleGroupBalanceState[], CatalogApiError>;
    try {
      res = await activeApiClient.previewProgramBalance(program);
    } catch (cause) {
      res = err(unexpectedError(cause));
    }
    if (mine !== previewSequence) {
      return res;
    }
    set(
      res.ok
        ? { previewBalance: res.value, previewLoading: false, previewError: null }
        : { previewLoading: false, previewError: res.error },
    );
    return res;
  },
}));

/** Once the server answers: replaces saved copies and "cannot connect" errors with live data. */
export function reloadAfterReconnect(): void {
  const state = useCatalogStore.getState();
  const isStale = (
    status: CatalogState["catalogStatus"],
    source: CatalogState["catalogSource"],
    error: CatalogApiError | null,
  ): boolean =>
    (status === "ready" && source === "cache") ||
    (status === "error" && error !== null && isCacheFallbackEligible(error));
  if (isStale(state.catalogStatus, state.catalogSource, state.catalogError)) {
    void state.loadCatalog({ includeArchived: true });
  }
  if (isStale(state.programsStatus, state.programsSource, state.programsError)) {
    void state.loadPrograms({ includeArchived: true });
  }
}

export function resetCatalogStore(): void {
  useCatalogStore.getState().resetCatalogStore();
}

// =============================================================================
// Pure Selectors
// =============================================================================

/** A program with no known server version must not be written. */
export function selectIsProgramViewOnly(program: Pick<Program, "version">): boolean {
  return program.version === undefined;
}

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
