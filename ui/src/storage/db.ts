import Dexie, { type EntityTable, type Table } from "dexie";
import { err, makeError, ok, type Result, type WsError } from "ws-error-typescript";
import type {
  CachedProgramDetail,
  CatalogSnapshot,
  EquipmentSetupProfile,
  PinnedNote,
  Program,
} from "@/api/types";
import type { ScheduleAdjustment, WorkoutDraft, WorkoutSession } from "@/api/workoutTypes";
import {
  type ThemePreference,
  type UiRuntimeConfig,
  validateUiRuntimeConfig,
  type WeightUnit,
} from "@/config/uiConfig";

export const LIFT_LAB_DB_NAME = "lift-lab-db";
export const LIFT_LAB_DB_SCHEMA_VERSION = 2;

export interface AppMetaRecord {
  readonly key: string;
  readonly value: string;
  readonly updatedAt: number;
}

export interface CachedConfigRecord {
  readonly id: string;
  readonly config: UiRuntimeConfig;
  readonly cachedAt: number;
}

/** "uploaded": the server has it, the downloaded bundle does not show it yet. */
export type LocalRecordStatus = "pending" | "uploaded" | "rejected";

/** Why the server (or the phone) refused a record for good. */
export interface Rejection {
  readonly code: string;
  readonly message: string;
}

export interface HydrationRecord {
  readonly id: "current";
  /** New with every download, so that two tabs notice each other. */
  readonly downloadId: string;
  /** The HydrationBundle as it arrived. */
  readonly bytes: Uint8Array;
  /** Phone clock. */
  readonly storedAtEpochMs: number;
}

export interface DraftRecord {
  readonly id: string;
  readonly status: "draft";
  readonly startedAtEpochMs: number;
  /** Goes up with every save; a save names the one it is based on. */
  readonly revision: number;
  readonly draft: WorkoutDraft;
}

export interface SessionRecord {
  readonly id: string;
  readonly status: LocalRecordStatus;
  readonly startedAtEpochMs: number;
  readonly revision: number;
  readonly session: WorkoutSession;
  readonly rejection?: Rejection | undefined;
}

export type WorkoutRecord = DraftRecord | SessionRecord;

export interface ScheduleAdjustmentRecord {
  readonly id: string;
  readonly status: LocalRecordStatus;
  readonly createdAtEpochMs: number;
  readonly adjustment: ScheduleAdjustment;
  readonly rejection?: Rejection | undefined;
}

export type MetadataDelta =
  | { readonly kind: "pinned_note"; readonly value: PinnedNote }
  | { readonly kind: "equipment_profile"; readonly value: EquipmentSetupProfile };

export type MetadataDeltaRecord = MetadataDelta & {
  /** "<kind>:<id of the note or profile>" */
  readonly key: string;
  readonly status: LocalRecordStatus;
  /** New with every change and never used again, to notice one made while uploading. */
  readonly changeId: string;
  readonly rejection?: Rejection | undefined;
};

export interface ShellPreferences {
  readonly theme: ThemePreference;
  readonly weightUnit: WeightUnit;
  readonly updatedAt: number;
}

export interface StorageSummary {
  readonly dbName: string;
  readonly schemaVersion: number;
  readonly available: boolean;
  readonly metaCount: number;
  readonly cachedConfigCount: number;
  readonly pendingQueueCount: number;
}

export type StorageErrorCode =
  | "STORAGE_UNAVAILABLE"
  | "STORAGE_READ_FAILED"
  | "STORAGE_WRITE_FAILED"
  /** An older tab keeps the database open, so the upgrade cannot run. */
  | "STORAGE_BLOCKED"
  | "STORAGE_QUOTA_EXCEEDED";

export type StorageError = WsError<StorageErrorCode>;

const STORAGE_SOURCE = "storage.db";
const PREFS_META_KEY = "shell_preferences";
const UI_CONFIG_CACHE_ID = "ui_runtime_config";
export const CATALOG_SNAPSHOT_META_KEY = "catalog_snapshot_v1";
export const PROGRAMS_SNAPSHOT_META_KEY = "programs_snapshot_v1";
export const PROGRAM_DETAIL_META_KEY_PREFIX = "program_detail_v1:";

export class LiftLabDb extends Dexie {
  appMeta!: EntityTable<AppMetaRecord, "key">;
  cachedConfigs!: EntityTable<CachedConfigRecord, "id">;
  hydration!: EntityTable<HydrationRecord, "id">;
  workouts!: EntityTable<WorkoutRecord, "id">;
  scheduleAdjustments!: EntityTable<ScheduleAdjustmentRecord, "id">;
  metadataDeltas!: Table<MetadataDeltaRecord, string>;
  /** True while another connection holds back the upgrade. */
  upgradeBlocked = false;

  constructor(dbName = LIFT_LAB_DB_NAME) {
    // A saved set must be on disk, not only in the browser's write buffer.
    super(dbName, { chromeTransactionDurability: "strict" });
    this.version(1).stores({
      appMeta: "key",
      cachedConfigs: "id",
      pendingQueue: "++seq, id, kind, status, createdAt",
    });
    this.version(LIFT_LAB_DB_SCHEMA_VERSION).stores({
      pendingQueue: null,
      hydration: "id",
      workouts: "id, status, startedAtEpochMs",
      scheduleAdjustments: "id, status, createdAtEpochMs",
      metadataDeltas: "key, status",
    });
    this.on("blocked", () => {
      this.upgradeBlocked = true;
    });
    this.on("ready", () => {
      this.upgradeBlocked = false;
    });
  }
}

let sharedDb: LiftLabDb | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

export function getLiftLabDb(): LiftLabDb | null {
  if (!isIndexedDbAvailable()) {
    return null;
  }
  if (sharedDb === null) {
    sharedDb = new LiftLabDb(LIFT_LAB_DB_NAME);
  }
  return sharedDb;
}

function storageFailure(code: StorageErrorCode, message: string): Result<never, StorageError> {
  return err(makeError(code, message, STORAGE_SOURCE));
}

/** Dexie wraps the browser's error, sometimes twice. */
export function hasErrorName(cause: unknown, name: string): boolean {
  let current = cause;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    const error = current as { readonly name?: unknown; readonly inner?: unknown };
    if (error.name === name) {
      return true;
    }
    current = error.inner;
  }
  return false;
}

/**
 * The opened database. Waits for the open before anything is queued on it: while an old tab
 * blocks the upgrade, a queued request would hang and could still run long after it was given up.
 */
export async function openDb(db?: LiftLabDb): Promise<Result<LiftLabDb, StorageError>> {
  const target = db ?? getLiftLabDb();
  if (target === null) {
    return storageFailure(
      "STORAGE_UNAVAILABLE",
      "IndexedDB is not available in this runtime environment.",
    );
  }
  if (target.isOpen()) {
    return ok(target);
  }
  const blocked = () =>
    storageFailure(
      "STORAGE_BLOCKED",
      "Close other Lift Lab tabs so that the storage can be upgraded.",
    );
  return new Promise((resolve) => {
    const onBlocked = () => resolve(blocked());
    const wasBlocked = target.upgradeBlocked;
    const done = () => {
      target.upgradeBlocked = false;
      target.on.blocked.unsubscribe(onBlocked);
    };
    target.on("blocked", onBlocked);
    target.open().then(
      () => {
        done();
        resolve(ok(target));
      },
      (cause: unknown) => {
        done();
        const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB failure";
        const code = hasErrorName(cause, "QuotaExceededError")
          ? "STORAGE_QUOTA_EXCEEDED"
          : "STORAGE_READ_FAILED";
        resolve(storageFailure(code, `Failed to open the database: ${detail}`));
      },
    );
    // The event does not fire again for an open that is already waiting.
    if (wasBlocked) {
      resolve(blocked());
    }
  });
}

function parseShellPreferences(
  rawJson: string,
  fallbackUpdatedAt: number,
): ShellPreferences | null {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const theme = record["theme"];
    const weightUnit = record["weightUnit"];
    const updatedAt = record["updatedAt"];
    if (
      (theme !== "dark" && theme !== "light" && theme !== "system") ||
      (weightUnit !== "kg" && weightUnit !== "lb")
    ) {
      return null;
    }
    return {
      theme,
      weightUnit,
      updatedAt: typeof updatedAt === "number" ? updatedAt : fallbackUpdatedAt,
    };
  } catch {
    return null;
  }
}

export async function loadShellPreferences(
  db?: LiftLabDb,
): Promise<Result<ShellPreferences | null, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  try {
    const record = await targetResult.value.appMeta.get(PREFS_META_KEY);
    if (!record) {
      return ok(null);
    }
    return ok(parseShellPreferences(record.value, record.updatedAt));
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB read failure";
    return err(
      makeError(
        "STORAGE_READ_FAILED",
        `Failed to load shell preferences: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function saveShellPreferences(
  prefs: Pick<ShellPreferences, "theme" | "weightUnit">,
  db?: LiftLabDb,
): Promise<Result<ShellPreferences, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  const updatedAt = Date.now();
  const payload: ShellPreferences = {
    theme: prefs.theme,
    weightUnit: prefs.weightUnit,
    updatedAt,
  };

  try {
    await targetResult.value.appMeta.put({
      key: PREFS_META_KEY,
      value: JSON.stringify(payload),
      updatedAt,
    });
    return ok(payload);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB write failure";
    return err(
      makeError(
        "STORAGE_WRITE_FAILED",
        `Failed to save shell preferences: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function loadCachedUiConfig(
  db?: LiftLabDb,
): Promise<Result<CachedConfigRecord | null, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  try {
    const record = await targetResult.value.cachedConfigs.get(UI_CONFIG_CACHE_ID);
    if (!record) {
      return ok(null);
    }
    const validated = validateUiRuntimeConfig(record.config);
    if (!validated.ok) {
      return ok(null);
    }
    return ok({
      id: record.id,
      config: validated.value,
      cachedAt: record.cachedAt,
    });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB read failure";
    return err(
      makeError(
        "STORAGE_READ_FAILED",
        `Failed to read cached /config/ui: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function saveCachedUiConfig(
  config: UiRuntimeConfig,
  db?: LiftLabDb,
): Promise<Result<CachedConfigRecord, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  const record: CachedConfigRecord = {
    id: UI_CONFIG_CACHE_ID,
    config,
    cachedAt: Date.now(),
  };

  try {
    await targetResult.value.cachedConfigs.put(record);
    return ok(record);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB write failure";
    return err(
      makeError("STORAGE_WRITE_FAILED", `Failed to cache /config/ui: ${detail}`, STORAGE_SOURCE),
    );
  }
}

/** Finished workouts, skipped days, and metadata changes that still wait for upload. */
async function countPending(db: LiftLabDb): Promise<number> {
  const counts = await Promise.all(
    [db.workouts, db.scheduleAdjustments, db.metadataDeltas].map((table) =>
      table.where("status").equals("pending").count(),
    ),
  );
  return counts.reduce((sum, count) => sum + count, 0);
}

export async function getStorageSummary(
  db?: LiftLabDb,
): Promise<Result<StorageSummary, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok && targetResult.error.code !== "STORAGE_UNAVAILABLE") {
    return targetResult;
  }
  if (!targetResult.ok) {
    return ok({
      dbName: LIFT_LAB_DB_NAME,
      schemaVersion: LIFT_LAB_DB_SCHEMA_VERSION,
      available: false,
      metaCount: 0,
      cachedConfigCount: 0,
      pendingQueueCount: 0,
    });
  }

  try {
    const [metaCount, cachedConfigCount, pendingQueueCount] = await Promise.all([
      targetResult.value.appMeta.count(),
      targetResult.value.cachedConfigs.count(),
      countPending(targetResult.value),
    ]);
    return ok({
      dbName: targetResult.value.name,
      schemaVersion: LIFT_LAB_DB_SCHEMA_VERSION,
      available: true,
      metaCount,
      cachedConfigCount,
      pendingQueueCount,
    });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB count failure";
    return err(
      makeError(
        "STORAGE_READ_FAILED",
        `Failed to inspect storage summary: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringField(record: Record<string, unknown>, key: string): boolean {
  return typeof record[key] === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isValidMuscleGroupEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isStringField(value, "id") &&
    isStringField(value, "name") &&
    isStringField(value, "region") &&
    isFiniteNumber(value["defaultRecoveryHours"]) &&
    isFiniteNumber(value["defaultMinFreqPerWeek"]) &&
    isFiniteNumber(value["defaultMaxFreqPerWeek"])
  );
}

function isValidMasterExerciseEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isStringField(value, "id") &&
    isStringField(value, "canonicalName") &&
    isStringField(value, "movementPattern") &&
    isStringField(value, "equipmentCategory") &&
    isStringField(value, "primaryMuscleGroupId") &&
    Array.isArray(value["secondaryMuscles"]) &&
    typeof value["isBenchmarkEligible"] === "boolean" &&
    isStringField(value, "biomechanicalProfile") &&
    isFiniteNumber(value["createdAtEpochMs"])
  );
}

function isValidOverlayEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isStringField(value, "exerciseRefId") &&
    isStringField(value, "userId") &&
    typeof value["isCustom"] === "boolean" &&
    Array.isArray(value["customSecondaryMuscles"]) &&
    typeof value["isArchived"] === "boolean" &&
    isFiniteNumber(value["updatedAtEpochMs"]) &&
    isFiniteNumber(value["version"])
  );
}

function isValidEquipmentProfileEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isStringField(value, "id") &&
    isStringField(value, "userId") &&
    isStringField(value, "exerciseRefId") &&
    isStringField(value, "profileName") &&
    typeof value["isDefault"] === "boolean" &&
    isPlainRecord(value["attributes"]) &&
    isPlainRecord(value["attributes"]["customKv"]) &&
    isFiniteNumber(value["loadIncrementKg"]) &&
    isFiniteNumber(value["updatedAtEpochMs"]) &&
    isFiniteNumber(value["version"])
  );
}

function isValidPinnedNoteEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isStringField(value, "id") &&
    isStringField(value, "userId") &&
    isStringField(value, "exerciseRefId") &&
    isStringField(value, "content") &&
    isStringField(value, "status") &&
    isFiniteNumber(value["updatedAtEpochMs"]) &&
    isFiniteNumber(value["version"])
  );
}

function isValidProgramEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isStringField(value, "id") &&
    isStringField(value, "userId") &&
    isStringField(value, "name") &&
    isStringField(value, "goal") &&
    isStringField(value, "status") &&
    isFiniteNumber(value["historyWindowX"]) &&
    isFiniteNumber(value["createdAtEpochMs"]) &&
    isFiniteNumber(value["updatedAtEpochMs"]) &&
    Array.isArray(value["splitDays"])
  );
}

function isValidMesocycleEntry(value: unknown): boolean {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isStringField(value, "id") &&
    isStringField(value, "programId") &&
    isStringField(value, "currentPhase") &&
    isPlainRecord(value["phaseWeekPlan"]) &&
    isFiniteNumber(value["cycleNumber"]) &&
    isFiniteNumber(value["startDateEpochMs"])
  );
}

/** Snapshots written before versions existed read as "unknown", never as 0 (create). */
function withCachedVersion(program: Program): Program {
  const version: unknown = program.version;
  const known = typeof version === "number" && Number.isSafeInteger(version) && version > 0;
  return { ...program, version: known ? version : undefined };
}

export function parseCachedProgramDetail(rawJson: string): CachedProgramDetail | null {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (
      !isPlainRecord(parsed) ||
      !isValidProgramEntry(parsed["program"]) ||
      !Array.isArray(parsed["mesocycles"]) ||
      !parsed["mesocycles"].every(isValidMesocycleEntry)
    ) {
      return null;
    }
    return {
      program: withCachedVersion(parsed["program"] as Program),
      mesocycles: parsed["mesocycles"] as CachedProgramDetail["mesocycles"],
    };
  } catch {
    return null;
  }
}

export function parseCachedCatalogSnapshot(
  rawJson: string,
  fallbackCachedAt: number,
): CatalogSnapshot | null {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!isPlainRecord(parsed)) {
      return null;
    }
    const muscleGroups = parsed["muscleGroups"];
    const masterExercises = parsed["masterExercises"];
    const overlays = parsed["overlays"];
    const equipmentProfiles = parsed["equipmentProfiles"];
    const pinnedNotes = parsed["pinnedNotes"];
    if (
      !Array.isArray(muscleGroups) ||
      !Array.isArray(masterExercises) ||
      !Array.isArray(overlays) ||
      !Array.isArray(equipmentProfiles) ||
      !Array.isArray(pinnedNotes)
    ) {
      return null;
    }
    if (
      !muscleGroups.every(isValidMuscleGroupEntry) ||
      !masterExercises.every(isValidMasterExerciseEntry) ||
      !overlays.every(isValidOverlayEntry) ||
      !equipmentProfiles.every(isValidEquipmentProfileEntry) ||
      !pinnedNotes.every(isValidPinnedNoteEntry)
    ) {
      return null;
    }
    const cachedAtEpochMs = isFiniteNumber(parsed["cachedAtEpochMs"])
      ? parsed["cachedAtEpochMs"]
      : fallbackCachedAt;
    return {
      muscleGroups: muscleGroups as CatalogSnapshot["muscleGroups"],
      masterExercises: masterExercises as CatalogSnapshot["masterExercises"],
      overlays: overlays as CatalogSnapshot["overlays"],
      equipmentProfiles: equipmentProfiles as CatalogSnapshot["equipmentProfiles"],
      pinnedNotes: pinnedNotes as CatalogSnapshot["pinnedNotes"],
      cachedAtEpochMs,
    };
  } catch {
    return null;
  }
}

export function parseCachedProgramsSnapshot(rawJson: string): readonly Program[] | null {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const programsCandidate = Array.isArray(parsed)
      ? parsed
      : isPlainRecord(parsed) && Array.isArray(parsed["programs"])
        ? parsed["programs"]
        : null;
    if (programsCandidate === null || !programsCandidate.every(isValidProgramEntry)) {
      return null;
    }
    return (programsCandidate as readonly Program[]).map(withCachedVersion);
  } catch {
    return null;
  }
}

export async function loadCachedCatalogSnapshot(
  db?: LiftLabDb,
): Promise<Result<CatalogSnapshot | null, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  try {
    const record = await targetResult.value.appMeta.get(CATALOG_SNAPSHOT_META_KEY);
    if (!record) {
      return ok(null);
    }
    return ok(parseCachedCatalogSnapshot(record.value, record.updatedAt));
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB read failure";
    return err(
      makeError(
        "STORAGE_READ_FAILED",
        `Failed to load cached catalog snapshot: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function saveCachedCatalogSnapshot(
  snapshot: CatalogSnapshot,
  db?: LiftLabDb,
): Promise<Result<CatalogSnapshot, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  const updatedAt = isFiniteNumber(snapshot.cachedAtEpochMs)
    ? snapshot.cachedAtEpochMs
    : Date.now();
  const payload: CatalogSnapshot = {
    ...snapshot,
    cachedAtEpochMs: updatedAt,
  };

  try {
    await targetResult.value.appMeta.put({
      key: CATALOG_SNAPSHOT_META_KEY,
      value: JSON.stringify(payload),
      updatedAt,
    });
    return ok(payload);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB write failure";
    return err(
      makeError(
        "STORAGE_WRITE_FAILED",
        `Failed to save cached catalog snapshot: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function loadCachedProgramsSnapshot(
  db?: LiftLabDb,
): Promise<Result<readonly Program[] | null, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  try {
    const record = await targetResult.value.appMeta.get(PROGRAMS_SNAPSHOT_META_KEY);
    if (!record) {
      return ok(null);
    }
    return ok(parseCachedProgramsSnapshot(record.value));
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB read failure";
    return err(
      makeError(
        "STORAGE_READ_FAILED",
        `Failed to load cached programs snapshot: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function saveCachedProgramsSnapshot(
  programs: readonly Program[],
  db?: LiftLabDb,
): Promise<Result<readonly Program[], StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  const updatedAt = Date.now();
  try {
    await targetResult.value.appMeta.put({
      key: PROGRAMS_SNAPSHOT_META_KEY,
      value: JSON.stringify({
        programs,
        cachedAtEpochMs: updatedAt,
      }),
      updatedAt,
    });
    return ok(programs);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB write failure";
    return err(
      makeError(
        "STORAGE_WRITE_FAILED",
        `Failed to save cached programs snapshot: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function loadCachedProgramDetail(
  programId: string,
  db?: LiftLabDb,
): Promise<Result<CachedProgramDetail | null, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  try {
    const record = await targetResult.value.appMeta.get(
      `${PROGRAM_DETAIL_META_KEY_PREFIX}${programId}`,
    );
    return ok(record ? parseCachedProgramDetail(record.value) : null);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB read failure";
    return err(
      makeError(
        "STORAGE_READ_FAILED",
        `Failed to load cached program detail: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function deleteCachedProgramDetail(
  programId: string,
  db?: LiftLabDb,
): Promise<Result<string, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  try {
    await targetResult.value.appMeta.delete(`${PROGRAM_DETAIL_META_KEY_PREFIX}${programId}`);
    return ok(programId);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB write failure";
    return err(
      makeError(
        "STORAGE_WRITE_FAILED",
        `Failed to delete cached program detail: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}

export async function saveCachedProgramDetail(
  programDetail: CachedProgramDetail,
  db?: LiftLabDb,
): Promise<Result<CachedProgramDetail, StorageError>> {
  const targetResult = await openDb(db);
  if (!targetResult.ok) {
    return targetResult;
  }

  try {
    await targetResult.value.appMeta.put({
      key: `${PROGRAM_DETAIL_META_KEY_PREFIX}${programDetail.program.id}`,
      value: JSON.stringify(programDetail),
      updatedAt: Date.now(),
    });
    return ok(programDetail);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Unknown IndexedDB write failure";
    return err(
      makeError(
        "STORAGE_WRITE_FAILED",
        `Failed to save cached program detail: ${detail}`,
        STORAGE_SOURCE,
      ),
    );
  }
}
