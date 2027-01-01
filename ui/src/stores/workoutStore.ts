// The running workout. Every change is applied in memory and saved at once. Also skipped days
// and changes of notes and setup profiles, which are made during a workout.
import { err, makeError, ok, type Result, type WsError } from "ws-error-typescript";
import { create } from "zustand";
import type { EquipmentSetupProfile, PinnedNote } from "@/api/types";
import type {
  HydrationBundle,
  JointFlag,
  ReadinessTag,
  ScheduleAdjustment,
  ScheduleResolutionMode,
  SetClusterType,
  SetKind,
  StimulusRating,
  WorkoutDraft,
  WorkoutSession,
} from "@/api/workoutTypes";
import { type AccordionEvent, type AccordionState, reduceAccordion } from "@/fsm/accordionFsm";
import { readTimer, type TimerView } from "@/fsm/timerFsm";
import { setUnsavedChanges } from "@/pwa/unsavedChanges";
import type { DraftRecord, LiftLabDb, MetadataDelta } from "@/storage/db";
import { localDate, newUuidV7 } from "@/storage/ids";
import {
  addScheduleAdjustment,
  claimPersistRequest,
  createDraft,
  discardDraft,
  finishDraft,
  getDeviceId,
  listLocalRecords,
  loadDraft,
  putMetadataDelta,
  saveDraft,
  type WorkoutDbError,
  type WorkoutDbErrorCode,
} from "@/storage/workoutDb";
import { useSyncStore } from "@/stores/syncStore";
import { createDraftSaver, type SaveState } from "@/workout/draftSaver";
import { type DroppedEntry, type FinishPlan, planFinish } from "@/workout/finishWorkout";
import { highestVersion, mergePinnedNotes } from "@/workout/metadata";
import {
  addCluster,
  addSet,
  applyTimer,
  type ClusterPatch,
  changeCluster,
  changeExercise,
  changeSessionNote,
  type Edit,
  type EditErrorCode,
  type RunningWorkout,
  removeCluster,
  removeSet,
  restoreRunning,
  startRunning,
  swapExercise,
  tapTimer,
  toDraft,
  unlogSet,
} from "@/workout/runningWorkout";
import type { WorkoutProblem } from "@/workout/validateWorkout";

export type WorkoutErrorCode =
  | WorkoutDbErrorCode
  | EditErrorCode
  | "NO_WORKOUT"
  | "WORKOUT_RUNNING"
  /** A start, finish, or discard is under way. */
  | "BUSY"
  /** No download, no active mesocycle, or the day is not in the program. */
  | "NO_PLAN"
  /** See `problems`. */
  | "INVALID_WORKOUT";

export type WorkoutError = WsError<WorkoutErrorCode>;
type ActionResult<T = null> = Promise<Result<T, WorkoutError>>;
type EditResult = Result<null, WorkoutError>;

export type WorkoutStatus =
  /** Not read yet. Do not offer a start. */
  | "loading"
  | "none"
  | "running"
  /** The storage could not be read, so there may be a running workout. See `loadError`. */
  | "unreadable";

export type WorkoutNotice =
  /** Another tab saved first. Its version is shown; the last change here was dropped. */
  | "changed_elsewhere"
  /** Another tab finished or discarded the workout. */
  | "ended_elsewhere";

export interface FinishedWorkout {
  readonly session: WorkoutSession;
  readonly dropped: readonly DroppedEntry[];
}

export interface WorkoutState {
  readonly status: WorkoutStatus;
  readonly loadError: WorkoutError | null;
  /** What the lifter entered. Its `accordionState` and `timerState` are not kept up to date. */
  readonly draft: WorkoutDraft | null;
  /** A slot has the id of its exercise. */
  readonly accordion: AccordionState;
  /** Phase, and which sets are done. */
  readonly timer: TimerView;
  readonly save: SaveState;
  readonly busy: "starting" | "finishing" | "discarding" | null;
  /** A skipped day, muscle group change, note, or setup is being stored: one at a time. */
  readonly recording: boolean;
  readonly notice: WorkoutNotice | null;
  /** Of the last refused finish. */
  readonly problems: readonly WorkoutProblem[];
}

export type SkipMode = Exclude<ScheduleResolutionMode, "unspecified" | "replace_muscle_group">;

export interface PinnedNoteChange {
  /** Left out for a new note. */
  readonly id?: string | undefined;
  readonly exerciseRefId: string;
  readonly programId?: string | undefined;
  readonly content: string;
  readonly status: Exclude<PinnedNote["status"], "unspecified">;
}

export type EquipmentProfileChange = Omit<
  EquipmentSetupProfile,
  "id" | "userId" | "version" | "updatedAtEpochMs"
> & { readonly id?: string | undefined };

export interface WorkoutActions {
  /** Restores the running workout. Call at the app start and when a workout page opens. */
  load: () => ActionResult;
  startWorkout: (
    splitDayId: string,
    options?: { readonly timerOn?: boolean },
  ) => ActionResult<string>;
  /** What a finish would store, drop, and refuse. null without a workout. Changes nothing. */
  previewFinish: () => FinishPlan | null;
  finishWorkout: () => ActionResult<FinishedWorkout>;
  /** Deletes the workout for good. Ask the lifter first. */
  discardWorkout: () => ActionResult;
  /** Tries a failed save again without a change. */
  retrySave: () => Promise<void>;
  /** After `DRAFT_NOT_FOUND`: stores the workout of this tab again. */
  keepWorkout: () => ActionResult;
  dismissNotice: () => void;

  changeCluster: (setId: string, clusterIndex: number, patch: ClusterPatch) => EditResult;
  addCluster: (
    setId: string,
    type: Exclude<SetClusterType, "unspecified" | "primary">,
  ) => EditResult;
  removeCluster: (setId: string, clusterIndex: number) => EditResult;
  addSet: (exerciseId: string, kind?: Exclude<SetKind, "unspecified">) => EditResult;
  removeSet: (setId: string) => EditResult;
  /** "Not done after all": clears the reps of the set. */
  unlogSet: (setId: string) => EditResult;
  swapExercise: (exerciseId: string, newExerciseRefId: string, reason?: string) => EditResult;
  setExerciseProfile: (
    exerciseId: string,
    profile: EquipmentSetupProfile | undefined,
  ) => EditResult;
  setJointFlag: (
    exerciseId: string,
    flag: Exclude<JointFlag, "unspecified"> | undefined,
  ) => EditResult;
  setStimulusRating: (
    exerciseId: string,
    rating: Exclude<StimulusRating, "unspecified"> | undefined,
  ) => EditResult;
  setReadiness: (tag: Exclude<ReadinessTag, "unspecified"> | undefined) => EditResult;
  /** Blank text removes the note. Without an exercise it is about the whole workout. */
  setSessionNote: (content: string, exerciseId?: string) => EditResult;

  openCard: (cardId: string) => EditResult;
  completeCard: (cardId: string) => EditResult;
  pickSlot: (cardId: string, exerciseId: string) => EditResult;

  tapTimer: () => EditResult;
  undoTap: () => EditResult;
  pauseTimer: () => EditResult;
  resumeTimer: () => EditResult;
  setTimerOn: (on: boolean) => EditResult;

  /**
   * Not during a workout. `splitDayId` is the day the lifter saw. This one and the next answer
   * `ALREADY_RECORDED` for a repeat on the same date.
   */
  skipDay: (splitDayId: string, mode: SkipMode, reason?: string) => ActionResult;
  /** Trains `substituteId` instead of `replacedId` on this day; does not move the next day. */
  replaceMuscleGroup: (
    splitDayId: string,
    replacedId: string,
    substituteId: string,
    reason?: string,
  ) => ActionResult;
  /** Both return the id. A new note with the text of an active one is that one. */
  savePinnedNote: (change: PinnedNoteChange) => ActionResult<string>;
  saveEquipmentProfile: (change: EquipmentProfileChange) => ActionResult<string>;

  /** Replaces what the store works with, and forgets its state. */
  configure: (deps: Partial<WorkoutStoreDeps>) => void;
}

export type WorkoutStore = WorkoutState & WorkoutActions;

/** What the workout needs from the sync store. */
export interface SyncPort {
  readonly bundle: () => HydrationBundle | null;
  readonly equipmentProfiles: () => readonly EquipmentSetupProfile[];
  readonly onLocalChange: () => Promise<void>;
  /** Reads the bundle and the records from the storage again. */
  readonly refresh: () => Promise<unknown>;
}

export interface WorkoutStoreDeps {
  /** undefined: the database of the app. */
  readonly db: LiftLabDb | undefined;
  readonly now: () => number;
  readonly sync: SyncPort;
  /** Asks the browser not to clear the storage. */
  readonly requestPersist: () => Promise<unknown>;
}

const STORE_SOURCE = "stores.workout";
const MAX_LOAD_INCREMENT_KG = 100;
const MAX_BENCH_ANGLE_DEG = 90;

const DEFAULT_DEPS: WorkoutStoreDeps = {
  db: undefined,
  now: () => Date.now(),
  sync: {
    bundle: () => useSyncStore.getState().bundle?.bundle ?? null,
    equipmentProfiles: () => useSyncStore.getState().equipmentProfiles,
    onLocalChange: () => useSyncStore.getState().onLocalChange(),
    refresh: () => useSyncStore.getState().refresh(),
  },
  requestPersist: async () => {
    // Missing without HTTPS, whatever the types say.
    const storage: Partial<StorageManager> | undefined = globalThis.navigator?.storage;
    await storage?.persist?.();
  },
};

const fail = (code: WorkoutErrorCode, message: string): Result<never, WorkoutError> =>
  err(makeError(code, message, STORE_SOURCE));

const IDLE_TIMER: TimerView = { phase: { mode: "idle" }, sets: {} };

const noWorkout = {
  draft: null,
  accordion: { cards: [] },
  timer: IDLE_TIMER,
  save: { status: "saved" },
  problems: [],
} as const satisfies Partial<WorkoutState>;

const initialState = (): WorkoutState => ({
  ...noWorkout,
  status: "loading",
  loadError: null,
  busy: null,
  recording: false,
  notice: null,
});

const isBlank = (text: string): boolean => text.trim() === "";

/** As the server refuses them for good. */
function profileProblem(profile: EquipmentProfileChange): string | undefined {
  const { loadIncrementKg, profileName, attributes } = profile;
  if (isBlank(profileName)) {
    return "Enter a name for the setup.";
  }
  if (!(loadIncrementKg > 0 && loadIncrementKg <= MAX_LOAD_INCREMENT_KG)) {
    return `Enter a weight step above 0 and up to ${MAX_LOAD_INCREMENT_KG} kg.`;
  }
  const angle = attributes.benchAngleDeg;
  return angle !== undefined && !(Math.abs(angle) <= MAX_BENCH_ANGLE_DEG)
    ? `Enter a bench angle from -${MAX_BENCH_ANGLE_DEG} to ${MAX_BENCH_ANGLE_DEG} degrees.`
    : undefined;
}

const catalogIds = (bundle: HydrationBundle | null): ReadonlySet<string> | undefined =>
  bundle === null
    ? undefined
    : new Set([
        ...bundle.masterExercises.map((exercise) => exercise.id),
        ...bundle.overlays.map((overlay) => overlay.exerciseRefId),
      ]);

export function createWorkoutStore(overrides: Partial<WorkoutStoreDeps> = {}) {
  return create<WorkoutStore>((set, get) => {
    let deps: WorkoutStoreDeps = { ...DEFAULT_DEPS, ...overrides };
    /** The truth in memory; the state shows it. */
    let workout: RunningWorkout | null = null;
    let saver = newSaver();

    function newSaver() {
      const own = createDraftSaver({
        save: (draft, baseRevision) => saveDraft(draft, baseRevision, deps.db),
        onState: (save) => {
          if (own === saver) {
            setUnsavedChanges("workout", save.status !== "saved");
            set({ save });
          }
        },
        onConflict: (error) => resolveConflict(error),
      });
      return own;
    }

    const show = (next: RunningWorkout): void => {
      workout = next;
      set({
        status: "running",
        loadError: null,
        draft: next.draft,
        accordion: next.accordion,
        timer: readTimer(next.timer),
      });
    };

    function adopt(record: DraftRecord | null, notice: WorkoutNotice | null): void {
      saver.adopt(record?.revision ?? 0);
      if (record === null) {
        workout = null;
        set({ ...noWorkout, status: "none", loadError: null, notice });
      } else {
        show(restoreRunning(record.draft));
        set({ notice, problems: [] });
      }
    }

    /** The stored workout wins over the one of this tab. false: it cannot be read. */
    async function takeStored(): Promise<boolean> {
      const stored = await loadDraft(deps.db);
      if (!stored.ok) {
        return false;
      }
      adopt(stored.value, stored.value === null ? "ended_elsewhere" : "changed_elsewhere");
      return true;
    }

    /** false: what is in this tab stays, as a failed save. */
    async function resolveConflict({ code }: WorkoutDbError): Promise<boolean> {
      if (code === "DRAFT_CONFLICT") {
        return takeStored();
      }
      return code === "DRAFT_NOT_FOUND" && (await endIfUploaded());
    }

    /**
     * For a workout whose row is gone. Unless the server has it, this tab may hold the only copy.
     * The downloaded data may come from another tab, so it is read again first.
     */
    async function endIfUploaded(): Promise<boolean> {
      const id = workout?.draft.id;
      await deps.sync.refresh();
      const bundle = deps.sync.bundle();
      const known = [
        ...(bundle?.recentSessions ?? []),
        ...(bundle?.exerciseHistory ?? []).flatMap((history) => history.entries),
      ];
      if (id === undefined || !known.some((own) => own.sessionId === id)) {
        return false;
      }
      adopt(null, "ended_elsewhere");
      return true;
    }

    /** For a finish or discard that the storage refused. */
    async function storageFailed(error: WorkoutDbError): Promise<Result<never, WorkoutError>> {
      if (!(await resolveConflict(error))) {
        set({ save: { status: "failed", error } });
        setUnsavedChanges("workout", true);
      }
      return err(error);
    }

    function edit(change: (current: RunningWorkout) => Edit): EditResult {
      // Nothing may change once the finished workout is being built: it would be lost.
      if (get().busy !== null) {
        return fail("BUSY", "Please wait a moment.");
      }
      if (workout === null) {
        return fail("NO_WORKOUT", "No workout is running.");
      }
      const next = change(workout);
      if (!next.ok) {
        return next;
      }
      if (next.value !== workout) {
        show(next.value);
        saver.push(toDraft(next.value));
      }
      return ok(null);
    }

    const editAccordion = (event: AccordionEvent): EditResult =>
      edit((current) => {
        const accordion = reduceAccordion(current.accordion, event);
        return ok(accordion === current.accordion ? current : { ...current, accordion });
      });

    async function whileBusy<T>(
      busy: NonNullable<WorkoutState["busy"]>,
      body: () => ActionResult<T>,
    ): ActionResult<T> {
      if (get().busy !== null) {
        return fail("BUSY", "Please wait a moment.");
      }
      set({ busy });
      try {
        return await body();
      } finally {
        set({ busy: null });
      }
    }

    /** The workout that the lifter sees, with no save under way. */
    async function settledWorkout(): ActionResult<RunningWorkout> {
      const seen = workout;
      await saver.settled();
      if (seen === null) {
        return fail("NO_WORKOUT", "No workout is running.");
      }
      // The last save met a newer version: the lifter must see that one first.
      return workout === seen
        ? ok(seen)
        : fail("DRAFT_CONFLICT", "The workout was changed in another tab. Check it first.");
    }

    /** A second tap on the same button must not store the same thing twice. */
    async function whileRecording<T>(body: () => ActionResult<T>): ActionResult<T> {
      if (get().recording) {
        return fail("BUSY", "Please wait a moment.");
      }
      set({ recording: true });
      try {
        return await body();
      } finally {
        set({ recording: false });
      }
    }

    async function askToKeepData(): Promise<void> {
      const first = await claimPersistRequest(deps.db);
      if (first.ok && first.value) {
        // A refusal changes nothing for the app.
        await deps.requestPersist().catch(() => undefined);
      }
    }

    async function addAdjustment(
      splitDayId: string,
      fields: Pick<ScheduleAdjustment, "kind" | "resolutionMode"> & Partial<ScheduleAdjustment>,
    ): ActionResult {
      const program = deps.sync.bundle()?.program;
      const mesocycle = program?.activeMesocycle;
      if (
        program === undefined ||
        mesocycle === undefined ||
        !program.splitDays.some((day) => day.id === splitDayId)
      ) {
        return fail("NO_PLAN", "This training day is not in the downloaded program.");
      }
      const now = deps.now();
      const saved = await addScheduleAdjustment(
        {
          id: newUuidV7(now),
          userId: program.userId,
          mesocycleId: mesocycle.id,
          plannedSplitDayId: splitDayId,
          occurredDate: localDate(now),
          applyToFutureProposalFlag: false,
          createdAtEpochMs: now,
          ...fields,
        },
        deps.db,
      );
      if (!saved.ok) {
        if (saved.error.code !== "DRAFT_EXISTS") {
          return saved;
        }
        // Started in another tab, or not read yet: show it.
        void get().load();
        return fail("WORKOUT_RUNNING", "Finish or discard the running workout first.");
      }
      void deps.sync.onLocalChange();
      return ok(null);
    }

    /** `build` gets the version above every one that this phone knows. */
    async function saveMetadata(
      id: string,
      downloaded: readonly (PinnedNote | EquipmentSetupProfile)[],
      build: (row: {
        readonly id: string;
        readonly userId: string;
        readonly version: number;
        readonly updatedAtEpochMs: number;
      }) => MetadataDelta,
    ): ActionResult<string> {
      const records = await listLocalRecords(deps.db);
      if (!records.ok) {
        return records;
      }
      const version = highestVersion(id, downloaded, records.value.metadata) + 1;
      const userId = deps.sync.bundle()?.program?.userId ?? "";
      const saved = await putMetadataDelta(
        build({ id, userId, version, updatedAtEpochMs: deps.now() }),
        deps.db,
      );
      if (!saved.ok) {
        return saved;
      }
      void deps.sync.onLocalChange();
      return ok(id);
    }

    return {
      ...initialState(),

      load: async () => {
        const own = saver;
        if (workout !== null && get().save.status === "failed") {
          // The only copy of the last changes is here.
          own.push(toDraft(workout));
        }
        await own.settled();
        const revision = own.revision();
        const before = workout;
        const stored = await loadDraft(deps.db);
        // Changed or ended here meanwhile: this tab knows better.
        if (own !== saver || workout !== before || get().busy !== null) {
          return ok(null);
        }
        if (!stored.ok) {
          if (workout === null) {
            set({ status: "unreadable", loadError: stored.error });
          }
          return stored;
        }
        if (before === null) {
          adopt(stored.value, get().notice);
        } else if (stored.value === null) {
          // Ended elsewhere, or gone: a save finds out which, and keeps what is here if gone.
          own.push(toDraft(before));
          await own.settled();
        } else if (
          get().save.status === "saved" &&
          (stored.value.id !== before.draft.id || stored.value.revision !== revision)
        ) {
          adopt(stored.value, "changed_elsewhere");
        }
        return ok(null);
      },

      startWorkout: (splitDayId, options) =>
        whileBusy("starting", async () => {
          if (workout !== null) {
            return fail("WORKOUT_RUNNING", "A workout is already running.");
          }
          const program = deps.sync.bundle()?.program;
          const mesocycle = program?.activeMesocycle;
          const day = program?.splitDays.find((candidate) => candidate.id === splitDayId);
          if (
            program === undefined ||
            mesocycle === undefined ||
            mesocycle.currentPhase === "unspecified" ||
            day === undefined
          ) {
            return fail("NO_PLAN", "This training day is not in the downloaded program.");
          }
          const device = await getDeviceId(deps.db);
          if (!device.ok) {
            return device;
          }
          const started = startRunning({
            program,
            mesocycle,
            day,
            profiles: deps.sync.equipmentProfiles(),
            deviceId: device.value,
            nowEpochMs: deps.now(),
            timerOn: options?.timerOn ?? true,
          });
          const created = await createDraft(toDraft(started), deps.db);
          if (!created.ok) {
            if (created.error.code === "DRAFT_EXISTS") {
              await takeStored();
            }
            return created;
          }
          adopt(created.value, null);
          void deps.sync.refresh();
          void askToKeepData();
          return ok(created.value.id);
        }),

      previewFinish: () =>
        workout === null ? null : planFinish(workout, deps.now(), catalogIds(deps.sync.bundle())),

      finishWorkout: () =>
        whileBusy("finishing", async () => {
          const current = await settledWorkout();
          if (!current.ok) {
            return current;
          }
          const plan = planFinish(current.value, deps.now(), catalogIds(deps.sync.bundle()));
          set({ problems: plan.problems });
          if (plan.problems.length > 0) {
            return fail("INVALID_WORKOUT", "Some entries need a correction before you finish.");
          }
          const finished = await finishDraft(plan.session, saver.revision(), deps.db);
          if (!finished.ok) {
            return storageFailed(finished.error);
          }
          adopt(null, null);
          void deps.sync.onLocalChange();
          return ok({ session: finished.value.session, dropped: plan.dropped });
        }),

      discardWorkout: () =>
        whileBusy("discarding", async () => {
          const current = await settledWorkout();
          if (!current.ok) {
            return current;
          }
          const discarded = await discardDraft(current.value.draft.id, saver.revision(), deps.db);
          if (!discarded.ok && discarded.error.code !== "DRAFT_NOT_FOUND") {
            return storageFailed(discarded.error);
          }
          adopt(null, null);
          void deps.sync.onLocalChange();
          return ok(null);
        }),

      retrySave: async () => {
        if (workout !== null && get().save.status === "failed" && get().busy === null) {
          saver.push(toDraft(workout));
        }
        await saver.settled();
      },

      keepWorkout: () =>
        whileBusy("starting", async () => {
          await saver.settled();
          const { save } = get();
          if (workout === null) {
            return fail("NO_WORKOUT", "No workout is running.");
          }
          if (save.status !== "failed" || save.error.code !== "DRAFT_NOT_FOUND") {
            return ok(null);
          }
          if (await endIfUploaded()) {
            return fail("NO_WORKOUT", "This workout is already finished and uploaded.");
          }
          const created = await createDraft(toDraft(workout), deps.db);
          if (!created.ok) {
            return created;
          }
          saver.adopt(created.value.revision);
          return ok(null);
        }),

      dismissNotice: () => set({ notice: null }),

      changeCluster: (setId, clusterIndex, patch) =>
        edit((current) => changeCluster(current, setId, clusterIndex, patch, deps.now())),
      addCluster: (setId, type) => edit((current) => addCluster(current, setId, type)),
      removeCluster: (setId, clusterIndex) =>
        edit((current) => removeCluster(current, setId, clusterIndex)),
      addSet: (exerciseId, kind = "working") =>
        edit((current) => addSet(current, exerciseId, kind)),
      removeSet: (setId) => edit((current) => removeSet(current, setId)),
      unlogSet: (setId) => edit((current) => unlogSet(current, setId)),
      swapExercise: (exerciseId, newExerciseRefId, reason) => {
        if (catalogIds(deps.sync.bundle())?.has(newExerciseRefId) !== true) {
          return fail("INVALID_VALUE", "This exercise is not in the downloaded catalog.");
        }
        const profiles = deps.sync.equipmentProfiles();
        return edit((current) =>
          swapExercise(current, { exerciseId, newExerciseRefId, reason, profiles }),
        );
      },
      setExerciseProfile: (exerciseId, equipmentProfileSnapshot) =>
        edit((current) => changeExercise(current, exerciseId, { equipmentProfileSnapshot })),
      setJointFlag: (exerciseId, jointFlag) =>
        edit((current) => changeExercise(current, exerciseId, { jointFlag })),
      setStimulusRating: (exerciseId, stimulusRating) =>
        edit((current) => changeExercise(current, exerciseId, { stimulusRating })),
      setReadiness: (readinessTag) =>
        edit((current) => ok({ ...current, draft: { ...current.draft, readinessTag } })),
      setSessionNote: (content, exerciseId) =>
        edit((current) => changeSessionNote(current, content, exerciseId, deps.now())),

      openCard: (cardId) => editAccordion({ type: "open", cardId }),
      completeCard: (cardId) => editAccordion({ type: "complete", cardId }),
      pickSlot: (cardId, slotId) => editAccordion({ type: "pick_slot", cardId, slotId }),

      tapTimer: () => edit((current) => tapTimer(current, deps.now())),
      undoTap: () => edit((current) => ok(applyTimer(current, { type: "undo_tap" }))),
      pauseTimer: () =>
        edit((current) => ok(applyTimer(current, { type: "pause", atEpochMs: deps.now() }))),
      resumeTimer: () =>
        edit((current) => ok(applyTimer(current, { type: "resume", atEpochMs: deps.now() }))),
      setTimerOn: (on) =>
        edit((current) => ok(applyTimer(current, { type: on ? "turn_on" : "turn_off" }))),

      skipDay: (splitDayId, mode, reason) =>
        whileRecording(async () =>
          addAdjustment(splitDayId, { kind: "skipped_day", resolutionMode: mode, reason }),
        ),

      replaceMuscleGroup: (splitDayId, replacedId, substituteId, reason) =>
        whileRecording(async () =>
          isBlank(replacedId) || isBlank(substituteId) || replacedId === substituteId
            ? fail("INVALID_VALUE", "Choose two different muscle groups.")
            : addAdjustment(splitDayId, {
                kind: "muscle_group_override",
                resolutionMode: "replace_muscle_group",
                replacedMuscleGroupId: replacedId,
                substituteMuscleGroupId: substituteId,
                reason,
              }),
        ),

      savePinnedNote: ({ id, content, ...change }) =>
        whileRecording(async () => {
          if (isBlank(content)) {
            return fail("INVALID_VALUE", "Enter a text for the note.");
          }
          if (id === undefined) {
            const records = await listLocalRecords(deps.db);
            if (!records.ok) {
              return records;
            }
            const notes = mergePinnedNotes(deps.sync.bundle(), records.value.metadata);
            const same = notes.find(
              (note) =>
                note.status === change.status &&
                note.exerciseRefId === change.exerciseRefId &&
                note.programId === change.programId &&
                note.content === content,
            );
            if (same !== undefined) {
              return ok(same.id);
            }
          }
          const downloaded = deps.sync.bundle()?.pinnedNotes ?? [];
          return saveMetadata(id ?? newUuidV7(), downloaded, (row) => ({
            kind: "pinned_note",
            value: { ...change, ...row, content },
          }));
        }),

      saveEquipmentProfile: ({ id, ...change }) =>
        whileRecording(async () => {
          const problem = profileProblem(change);
          const downloaded = deps.sync.bundle()?.equipmentProfiles ?? [];
          return problem !== undefined
            ? fail("INVALID_VALUE", problem)
            : saveMetadata(id ?? newUuidV7(), downloaded, (row) => ({
                kind: "equipment_profile",
                value: { ...change, ...row },
              }));
        }),

      configure: (changes) => {
        deps = { ...deps, ...changes };
        workout = null;
        saver = newSaver();
        setUnsavedChanges("workout", false);
        set(initialState());
      },
    };
  });
}

export const useWorkoutStore = createWorkoutStore();
