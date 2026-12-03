import Dexie, { type EntityTable } from "dexie";
import { err, makeError, ok, type Result, type WsError } from "ws-error-typescript";
import {
  type ThemePreference,
  type UiRuntimeConfig,
  validateUiRuntimeConfig,
  type WeightUnit,
} from "@/config/uiConfig";

export const LIFT_LAB_DB_NAME = "lift-lab-db";
export const LIFT_LAB_DB_SCHEMA_VERSION = 1;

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

export type PendingQueueStatus = "pending" | "syncing" | "failed";

export interface PendingQueueRecord {
  readonly seq: number;
  readonly id: string;
  readonly kind: string;
  readonly status: PendingQueueStatus;
  readonly payloadJson: string;
  readonly createdAt: number;
}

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
  | "STORAGE_WRITE_FAILED";

export type StorageError = WsError<StorageErrorCode>;

const STORAGE_SOURCE = "storage.db";
const PREFS_META_KEY = "shell_preferences";
const UI_CONFIG_CACHE_ID = "ui_runtime_config";

export class LiftLabDb extends Dexie {
  appMeta!: EntityTable<AppMetaRecord, "key">;
  cachedConfigs!: EntityTable<CachedConfigRecord, "id">;
  pendingQueue!: EntityTable<PendingQueueRecord, "seq">;

  constructor(dbName = LIFT_LAB_DB_NAME) {
    super(dbName);
    this.version(LIFT_LAB_DB_SCHEMA_VERSION).stores({
      appMeta: "key",
      cachedConfigs: "id",
      pendingQueue: "++seq, id, kind, status, createdAt",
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

function resolveDb(db?: LiftLabDb): Result<LiftLabDb, StorageError> {
  const target = db ?? getLiftLabDb();
  if (target === null) {
    return err(
      makeError(
        "STORAGE_UNAVAILABLE",
        "IndexedDB is not available in this runtime environment.",
        STORAGE_SOURCE,
      ),
    );
  }
  return ok(target);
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
  const targetResult = resolveDb(db);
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
  const targetResult = resolveDb(db);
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
  const targetResult = resolveDb(db);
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
  const targetResult = resolveDb(db);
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

export async function getStorageSummary(
  db?: LiftLabDb,
): Promise<Result<StorageSummary, StorageError>> {
  const targetResult = resolveDb(db);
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
      targetResult.value.pendingQueue.count(),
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
