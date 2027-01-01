import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { err, ok, type Result } from "ws-error-typescript";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import {
  fromProtoHydrationBundle,
  toProtoEquipmentProfile,
  toProtoPinnedNote,
  toProtoScheduleAdjustment,
  toProtoWorkoutSession,
} from "@/api/protoMapping";
import { createProtoRequester, type ProtoRequesterOptions } from "@/api/protoRequest";
import type { EquipmentSetupProfile, PinnedNote } from "@/api/types";
import type { HydrationBundle, ScheduleAdjustment, WorkoutSession } from "@/api/workoutTypes";
import {
  HydrationBundleSchema,
  HydrationRequestSchema,
  IngestSessionBundleRequestSchema,
  IngestSessionBundleResponseSchema,
  MetadataDeltaBatchSchema,
  type IngestItemResult as PbIngestItemResult,
  IngestItemStatus as PbIngestItemStatus,
} from "@/generated/proto/sync_api_pb";

const CLIENT_SOURCE = "api.syncClient";
export const SYNC_TIMEOUT_MS = 30_000;
/** The server answers 413 above this body size. */
export const SYNC_MAX_BODY_BYTES = 1_048_576;
/** Most items the server takes in one upload. Notes and profiles count together. */
export const SYNC_MAX_SESSIONS = 20;
export const SYNC_MAX_ADJUSTMENTS = 100;
export const SYNC_MAX_METADATA = 100;

const HYDRATE_PATH = "/v1/sync/hydrate";
const UPLOAD_PATH = "/v1/sync/upload";

/** Same shape as the catalog errors; `httpStatus` is absent when no answer arrived. */
export type SyncApiError = CatalogApiError;

/** "unknown": a status this build does not know. The item must stay queued. */
export type UploadStatus = "stored" | "already_stored" | "kept_newer" | "rejected" | "unknown";

export interface UploadItemResult {
  readonly id: string;
  readonly status: UploadStatus;
  /** Empty unless rejected. */
  readonly code: string;
  readonly message: string;
}

export interface UploadRequest {
  readonly deviceId: string;
  readonly sessions?: readonly WorkoutSession[] | undefined;
  readonly adjustments?: readonly ScheduleAdjustment[] | undefined;
  readonly notes?: readonly PinnedNote[] | undefined;
  readonly profiles?: readonly EquipmentSetupProfile[] | undefined;
}

/** Each list is in request order. */
export interface UploadResults {
  readonly sessions: readonly UploadItemResult[];
  readonly adjustments: readonly UploadItemResult[];
  readonly notes: readonly UploadItemResult[];
  readonly profiles: readonly UploadItemResult[];
}

export interface HydrationResponse {
  /** The raw answer, for storing it. */
  readonly bytes: Uint8Array;
  readonly bundle: HydrationBundle;
}

export interface SyncApiClient {
  hydrate(programId?: string): Promise<Result<HydrationResponse, SyncApiError>>;
  upload(request: UploadRequest): Promise<Result<UploadResults, SyncApiError>>;
}

export type SyncApiClientOptions = ProtoRequesterOptions;

function decodeError(message: string, requestId?: string): SyncApiError {
  return makeCatalogApiError({
    code: "DECODE_ERROR",
    message,
    source: CLIENT_SOURCE,
    ...(requestId !== undefined ? { requestId } : {}),
  });
}

export function decodeHydrationBundle(bytes: Uint8Array): Result<HydrationBundle, SyncApiError> {
  try {
    const message = fromBinary(HydrationBundleSchema, bytes);
    // An empty or foreign body decodes to an empty bundle; the server always sets the time.
    if (message.hydrationEpoch === undefined || message.hydrationEpoch.epochMs <= 0n) {
      return err(decodeError("The hydration bundle has no hydration time."));
    }
    return ok(fromProtoHydrationBundle(message));
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Malformed Protobuf payload";
    return err(decodeError(`Failed to decode the hydration bundle: ${detail}`));
  }
}

function encodeUpload(request: UploadRequest): Uint8Array {
  return toBinary(
    IngestSessionBundleRequestSchema,
    create(IngestSessionBundleRequestSchema, {
      userId: "",
      deviceId: request.deviceId,
      sessions: (request.sessions ?? []).map(toProtoWorkoutSession),
      scheduleAdjustments: (request.adjustments ?? []).map(toProtoScheduleAdjustment),
      metadataDeltas: create(MetadataDeltaBatchSchema, {
        pinnedNotes: (request.notes ?? []).map(toProtoPinnedNote),
        equipmentProfiles: (request.profiles ?? []).map(toProtoEquipmentProfile),
      }),
    }),
  );
}

/**
 * The first time or version that is not a whole number, by its path. The encoder would turn it
 * into 0, and a note with version 0 loses to the stored one without a word.
 */
export function findInvalidNumber(request: Omit<UploadRequest, "deviceId">): string | undefined {
  const numbers: readonly (readonly [string, number | undefined])[] = [
    ...(request.sessions ?? []).flatMap((session) => [
      ["session.startedAtEpochMs", session.startedAtEpochMs] as const,
      ["session.completedAtEpochMs", session.completedAtEpochMs] as const,
      ...session.notes.map((n) => ["session.notes.createdAtEpochMs", n.createdAtEpochMs] as const),
    ]),
    ...(request.adjustments ?? []).map(
      (adjustment) => ["adjustment.createdAtEpochMs", adjustment.createdAtEpochMs] as const,
    ),
    ...[...(request.notes ?? []), ...(request.profiles ?? [])].flatMap((row) => [
      ["updatedAtEpochMs", row.updatedAtEpochMs] as const,
      ["version", row.version] as const,
    ]),
  ];
  return numbers.find(([, n]) => n !== undefined && !Number.isSafeInteger(n))?.[0];
}

/**
 * Size in bytes of an upload of this one item (or batch), or ENCODE_ERROR when a value cannot
 * be encoded. Compare with SYNC_MAX_BODY_BYTES.
 */
export function measureUpload(request: UploadRequest): Result<number, SyncApiError> {
  const failed = (detail: string) =>
    err(
      makeCatalogApiError({
        code: "ENCODE_ERROR",
        message: `Could not encode the upload: ${detail}`,
        source: CLIENT_SOURCE,
      }),
    );
  const invalid = findInvalidNumber(request);
  if (invalid !== undefined) {
    return failed(`${invalid} is not a whole number`);
  }
  try {
    return ok(encodeUpload(request).byteLength);
  } catch (cause) {
    return failed(cause instanceof Error ? cause.message : "Unencodable value");
  }
}

function fromProtoUploadStatus(status: PbIngestItemStatus): UploadStatus {
  switch (status) {
    case PbIngestItemStatus.STORED:
      return "stored";
    case PbIngestItemStatus.ALREADY_STORED:
      return "already_stored";
    case PbIngestItemStatus.KEPT_NEWER:
      return "kept_newer";
    case PbIngestItemStatus.REJECTED:
      return "rejected";
    case PbIngestItemStatus.UNSPECIFIED:
      return "unknown";
    default:
      return "unknown";
  }
}

/** undefined when the results do not match the sent items one to one. */
function matchResults(
  sent: readonly { readonly id: string }[],
  results: readonly PbIngestItemResult[],
): readonly UploadItemResult[] | undefined {
  if (sent.length !== results.length || results.some((r, i) => r.id !== sent[i]?.id)) {
    return undefined;
  }
  return results.map((r) => ({
    id: r.id,
    status: fromProtoUploadStatus(r.status),
    code: r.code,
    message: r.message,
  }));
}

export function createSyncApiClient(options: SyncApiClientOptions = {}): SyncApiClient {
  const { requestBytes, requestProto } = createProtoRequester(CLIENT_SOURCE, {
    ...options,
    timeoutMs: options.timeoutMs ?? SYNC_TIMEOUT_MS,
  });

  return {
    async hydrate(programId) {
      const res = await requestBytes({
        method: "POST",
        path: HYDRATE_PATH,
        encodeBody: () =>
          toBinary(
            HydrationRequestSchema,
            create(HydrationRequestSchema, {
              userId: "",
              ...(programId !== undefined && programId.length > 0 ? { programId } : {}),
            }),
          ),
        // A 413 comes from the transport and is decided by the status alone.
        statusOnly: [413],
      });
      if (!res.ok) {
        return res;
      }
      const bundle = decodeHydrationBundle(res.value.bytes);
      return bundle.ok ? ok({ bytes: res.value.bytes, bundle: bundle.value }) : bundle;
    },

    async upload(request) {
      const res = await requestProto({
        method: "POST",
        path: UPLOAD_PATH,
        encodeBody: () => encodeUpload(request),
        responseSchema: IngestSessionBundleResponseSchema,
        statusOnly: [413],
      });
      if (!res.ok) {
        return res;
      }
      const sessions = matchResults(request.sessions ?? [], res.value.sessionResults);
      const adjustments = matchResults(
        request.adjustments ?? [],
        res.value.scheduleAdjustmentResults,
      );
      const notes = matchResults(request.notes ?? [], res.value.pinnedNoteResults);
      const profiles = matchResults(request.profiles ?? [], res.value.equipmentProfileResults);
      if (
        sessions === undefined ||
        adjustments === undefined ||
        notes === undefined ||
        profiles === undefined
      ) {
        return err(decodeError(`POST ${UPLOAD_PATH} results do not match the uploaded items.`));
      }
      return ok({ sessions, adjustments, notes, profiles });
    },
  };
}
