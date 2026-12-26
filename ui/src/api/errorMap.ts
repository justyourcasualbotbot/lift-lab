import { createErrorDisplayMap, makeError, type WsError } from "ws-error-typescript";
import type { FieldValidationIssue } from "@/api/types";

export type CatalogApiErrorCode =
  | "INVALID_ARGUMENT"
  | "BENCHMARK_ELIGIBILITY_VIOLATION"
  | "NOT_FOUND"
  | "ALREADY_EXISTS"
  | "CONFLICT"
  | "VERSION_CONFLICT"
  | "VERSION_UNKNOWN"
  | "PROGRAM_HAS_HISTORY"
  | "IMMUTABLE_VIOLATION"
  | "PERMISSION_DENIED"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "UNAVAILABLE"
  | "INTERNAL"
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "DECODE_ERROR"
  | "ENCODE_ERROR"
  | "UNKNOWN_ERROR";

export interface CatalogApiError extends WsError<CatalogApiErrorCode> {
  readonly httpStatus?: number | undefined;
  readonly requestId?: string | undefined;
  readonly catalogErrorCode?: string | undefined;
  readonly fieldErrors: readonly FieldValidationIssue[];
  readonly details: Readonly<Record<string, string>>;
}

export interface MakeCatalogApiErrorParams {
  readonly code: CatalogApiErrorCode;
  readonly message?: string | undefined;
  readonly source?: string | undefined;
  readonly httpStatus?: number | undefined;
  readonly requestId?: string | undefined;
  readonly catalogErrorCode?: string | undefined;
  readonly fieldErrors?: readonly FieldValidationIssue[] | undefined;
  readonly details?: Readonly<Record<string, string>> | undefined;
}

export interface FormattedCatalogError {
  readonly title: string;
  readonly detail: string;
  readonly retryable: boolean;
  readonly fieldErrors: readonly FieldValidationIssue[];
  readonly requestId?: string | undefined;
}

const DEFAULT_ERROR_SOURCE = "api.catalogClient";

const RETRYABLE_ERROR_CODES = new Set<string>([
  "NETWORK_ERROR",
  "TIMEOUT",
  "UNAVAILABLE",
  "INTERNAL",
]);

export function makeCatalogApiError(params: MakeCatalogApiErrorParams): CatalogApiError {
  const base = makeError(params.code, params.message, params.source ?? DEFAULT_ERROR_SOURCE);
  return {
    ...base,
    ...(params.httpStatus !== undefined ? { httpStatus: params.httpStatus } : {}),
    ...(params.requestId !== undefined ? { requestId: params.requestId } : {}),
    ...(params.catalogErrorCode !== undefined ? { catalogErrorCode: params.catalogErrorCode } : {}),
    fieldErrors: params.fieldErrors ?? [],
    details: params.details ?? {},
  };
}

/** Refusal to write a program whose server version is not known. */
export function makeVersionUnknownError(): CatalogApiError {
  return makeCatalogApiError({
    code: "VERSION_UNKNOWN",
    message: "This copy of the program is view-only. Reload it from the server before changing it.",
  });
}

export function isCatalogApiError(error: WsError): error is CatalogApiError {
  return (
    "fieldErrors" in error &&
    Array.isArray((error as { readonly fieldErrors?: unknown }).fieldErrors) &&
    "details" in error &&
    typeof (error as { readonly details?: unknown }).details === "object" &&
    (error as { readonly details?: unknown }).details !== null
  );
}

export const catalogErrorDisplayMap = createErrorDisplayMap<CatalogApiErrorCode>({
  entries: {
    INVALID_ARGUMENT: (error) => ({
      title: "Invalid Input",
      message: error.message ?? "One or more fields failed validation. Review the form and retry.",
    }),
    BENCHMARK_ELIGIBILITY_VIOLATION: (error) => ({
      title: "Exercise Not Eligible for Benchmark",
      message:
        error.message ??
        "Only benchmark-eligible exercises can be marked as benchmark slots in a program.",
    }),
    NOT_FOUND: (error) => ({
      title: "Resource Not Found",
      message: error.message ?? "The requested exercise, profile, note, or program was not found.",
    }),
    ALREADY_EXISTS: (error) => ({
      title: "Duplicate Entry",
      message: error.message ?? "An entry with this identifier already exists.",
    }),
    CONFLICT: (error) => ({
      title: "Update Conflict",
      message: error.message ?? "The requested change conflicts with current server state.",
    }),
    VERSION_CONFLICT: (error) => ({
      title: "Program Changed Elsewhere",
      message:
        error.message ?? "The program was changed since it was loaded. Reload it, then retry.",
    }),
    VERSION_UNKNOWN: (error) => ({
      title: "Program Is View-Only",
      message: error.message ?? "Reload the program from the server before changing it.",
    }),
    PROGRAM_HAS_HISTORY: (error) => ({
      title: "Program Cannot Be Deleted",
      message: error.message ?? "This program has logged workouts. Archive it instead.",
    }),
    IMMUTABLE_VIOLATION: (error) => ({
      title: "Immutable Record",
      message:
        error.message ??
        "Global master exercises are append-only and cannot be mutated once published.",
    }),
    PERMISSION_DENIED: (error) => ({
      title: "Access Denied",
      message: error.message ?? "You do not have permission to access or modify this resource.",
    }),
    PAYLOAD_TOO_LARGE: (error) => ({
      title: "Request Too Large",
      message: error.message ?? "The submitted payload exceeded the server size limit.",
    }),
    UNSUPPORTED_MEDIA_TYPE: (error) => ({
      title: "Unsupported Media Type",
      message: error.message ?? "The server rejected the request wire format.",
    }),
    UNAVAILABLE: (error) => ({
      title: "Service Temporarily Unavailable",
      message: error.message ?? "The Lift Lab service is temporarily unavailable. Try again soon.",
    }),
    INTERNAL: (error) => ({
      title: "Server Error",
      message: error.message ?? "An internal server error occurred while processing the request.",
    }),
    NETWORK_ERROR: (error) => ({
      title: "Connection Unavailable",
      message:
        error.message ??
        "Unable to reach the Lift Lab backend. Check your connection and try again.",
    }),
    TIMEOUT: (error) => ({
      title: "Request Timed Out",
      message: error.message ?? "The Lift Lab backend did not respond in time. Try again.",
    }),
    DECODE_ERROR: (error) => ({
      title: "Response Decode Error",
      message: error.message ?? "Could not decode the Protobuf payload returned by the backend.",
    }),
    ENCODE_ERROR: (error) => ({
      title: "Value Out of Range",
      message: error.message ?? "A value could not be encoded. Review the form and retry.",
    }),
    UNKNOWN_ERROR: (error) => ({
      title: "Unexpected Catalog Error",
      message: error.message ?? "An unexpected error occurred while talking to the catalog API.",
    }),
  },
  fallback: (error) => ({
    title: `Unexpected Catalog Error (${error.code})`,
    message: error.message ?? "An unrecognized backend error occurred.",
  }),
});

export function formatCatalogError(error: CatalogApiError | WsError): FormattedCatalogError {
  const apiError = isCatalogApiError(error) ? error : null;
  const resolvedEntry =
    apiError !== null &&
    apiError.code === "UNKNOWN_ERROR" &&
    apiError.catalogErrorCode !== undefined &&
    apiError.catalogErrorCode.length > 0 &&
    !catalogErrorDisplayMap.has(apiError.catalogErrorCode)
      ? catalogErrorDisplayMap.resolve(
          makeError(apiError.catalogErrorCode, apiError.message, apiError.source),
        )
      : catalogErrorDisplayMap.resolve(error);

  return {
    title: resolvedEntry.title,
    detail: resolvedEntry.message,
    retryable: RETRYABLE_ERROR_CODES.has(error.code),
    fieldErrors: apiError?.fieldErrors ?? [],
    ...(apiError?.requestId !== undefined ? { requestId: apiError.requestId } : {}),
  };
}
