import { type DescMessage, fromBinary, type MessageShape } from "@bufbuild/protobuf";
import { err, ok, type Result } from "ws-error-typescript";
import {
  type CatalogApiError,
  type CatalogApiErrorCode,
  makeCatalogApiError,
} from "@/api/errorMap";
import type { FieldValidationIssue } from "@/api/types";
import { DEFAULT_UI_CONFIG } from "@/config/uiConfig";
import { CatalogApiErrorResponseSchema } from "@/generated/proto/catalog_api_pb";
import { ErrorCode as PbErrorCode } from "@/generated/proto/common_pb";

const PROTOBUF_MIME = "application/x-protobuf";
const DEFAULT_TIMEOUT_MS = 10_000;

let fallbackCorrelationSeq = 0;

export type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface ProtoRequesterOptions {
  /** Origin (and optional prefix) placed before the API base path. */
  readonly baseUrl?: string | undefined;
  /** api_base_path of the UI config; a function is read on every request. */
  readonly apiBasePath?: string | (() => string) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetchFn?: FetchFn | undefined;
  readonly correlationIdFactory?: (() => string) | undefined;
}

export interface ProtoRequest {
  readonly method: "GET" | "POST" | "PUT";
  /** Path below the API base path. */
  readonly path: string;
  readonly encodeBody?: (() => Uint8Array) | undefined;
  /** HTTP statuses that are decided without reading the body. */
  readonly statusOnly?: readonly number[] | undefined;
}

export interface ProtoResponseBytes {
  readonly bytes: Uint8Array;
  /** Path including the API base path, for error texts. */
  readonly path: string;
  readonly httpStatus: number;
  readonly requestId: string;
}

function defaultCorrelationId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  fallbackCorrelationSeq += 1;
  return `ll-${Date.now().toString(36)}-${fallbackCorrelationSeq.toString(36)}`;
}

// =============================================================================
// Error Classification & Decoding
// =============================================================================

function mapCatalogDetailCode(detailCode: string): CatalogApiErrorCode {
  switch (detailCode.trim().toLowerCase()) {
    case "benchmark_eligibility_violation":
      return "BENCHMARK_ELIGIBILITY_VIOLATION";
    case "version_conflict":
      return "VERSION_CONFLICT";
    case "program_has_history":
      return "PROGRAM_HAS_HISTORY";
    case "immutable_violation":
      return "IMMUTABLE_VIOLATION";
    case "already_exists":
      return "ALREADY_EXISTS";
    case "not_found":
      return "NOT_FOUND";
    case "validation_failed":
    case "invalid_argument":
      return "INVALID_ARGUMENT";
    case "not_running":
      return "UNAVAILABLE";
    case "persistence_error":
      return "INTERNAL";
    default:
      return "UNKNOWN_ERROR";
  }
}

function mapProtoErrorCode(code: PbErrorCode, httpStatus: number): CatalogApiErrorCode {
  if (httpStatus === 413) {
    return "PAYLOAD_TOO_LARGE";
  }
  if (httpStatus === 415) {
    return "UNSUPPORTED_MEDIA_TYPE";
  }
  switch (code) {
    case PbErrorCode.INVALID_ARGUMENT:
      return "INVALID_ARGUMENT";
    case PbErrorCode.NOT_FOUND:
      return "NOT_FOUND";
    case PbErrorCode.ALREADY_EXISTS:
      return "ALREADY_EXISTS";
    case PbErrorCode.CONFLICT:
      return "CONFLICT";
    case PbErrorCode.UNAUTHENTICATED:
    case PbErrorCode.PERMISSION_DENIED:
      return "PERMISSION_DENIED";
    case PbErrorCode.PRECONDITION_FAILED:
      return "INVALID_ARGUMENT";
    case PbErrorCode.INTERNAL:
      return "INTERNAL";
    case PbErrorCode.UNAVAILABLE:
      return "UNAVAILABLE";
    case PbErrorCode.RATE_LIMITED:
    case PbErrorCode.UNSPECIFIED:
      return "UNKNOWN_ERROR";
    default:
      return "UNKNOWN_ERROR";
  }
}

function mapHttpStatusErrorCode(httpStatus: number): CatalogApiErrorCode {
  switch (httpStatus) {
    case 400:
    case 405:
    case 422:
      return "INVALID_ARGUMENT";
    case 401:
    case 403:
      return "PERMISSION_DENIED";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    case 500:
      return "INTERNAL";
    case 502:
    case 503:
    case 504:
      return "UNAVAILABLE";
    default:
      return "UNKNOWN_ERROR";
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractJsonFieldErrors(raw: unknown): readonly FieldValidationIssue[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const issues: FieldValidationIssue[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) {
      continue;
    }
    const fieldPath =
      typeof item["fieldPath"] === "string"
        ? item["fieldPath"]
        : typeof item["field_path"] === "string"
          ? item["field_path"]
          : "";
    const code = typeof item["code"] === "string" ? item["code"] : "";
    const message = typeof item["message"] === "string" ? item["message"] : "";
    if (fieldPath.length > 0 || message.length > 0) {
      issues.push({ fieldPath, code, message });
    }
  }
  return issues;
}

function extractStringMap(raw: unknown): Record<string, string> {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === "string") {
      out[key] = val;
    }
  }
  return out;
}

function isProtobufContentType(contentType: string): boolean {
  const lowered = contentType.toLowerCase();
  return (
    lowered.includes("application/x-protobuf") ||
    lowered.includes("application/protobuf") ||
    lowered.includes("application/octet-stream")
  );
}

function decodeErrorResponse(
  httpStatus: number,
  statusText: string,
  contentType: string,
  bodyBytes: Uint8Array,
  headerRequestId: string,
  source: string,
): CatalogApiError {
  if (bodyBytes.byteLength > 0 && isProtobufContentType(contentType)) {
    try {
      const envelope = fromBinary(CatalogApiErrorResponseSchema, bodyBytes);
      const payload = envelope.error;
      const details: Readonly<Record<string, string>> =
        payload !== undefined ? { ...payload.details } : {};
      const catalogErrorCode = details["catalog_error_code"];
      const code =
        catalogErrorCode !== undefined && catalogErrorCode.length > 0
          ? mapCatalogDetailCode(catalogErrorCode)
          : payload !== undefined
            ? mapProtoErrorCode(payload.code, httpStatus)
            : mapHttpStatusErrorCode(httpStatus);
      const fieldErrors: readonly FieldValidationIssue[] = envelope.fieldErrors.map((issue) => ({
        fieldPath: issue.fieldPath,
        code: issue.code,
        message: issue.message,
      }));
      const requestId =
        payload !== undefined && payload.requestId.length > 0 ? payload.requestId : headerRequestId;
      const message =
        payload !== undefined && payload.message.length > 0
          ? payload.message
          : `HTTP ${httpStatus} ${statusText}`.trim();

      return makeCatalogApiError({
        code,
        message,
        source,
        httpStatus,
        requestId,
        ...(catalogErrorCode !== undefined ? { catalogErrorCode } : {}),
        fieldErrors,
        details,
      });
    } catch {
      // Fall through to text/JSON fallback when error envelope is non-Protobuf.
    }
  }

  const text = bodyBytes.byteLength > 0 ? new TextDecoder().decode(bodyBytes).trim() : "";

  if (text.length > 0) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (isPlainRecord(parsed)) {
        const nestedError = isPlainRecord(parsed["error"]) ? parsed["error"] : null;
        const details = extractStringMap(nestedError?.["details"] ?? parsed["details"]);
        const catalogErrorCode =
          details["catalog_error_code"] ??
          (typeof parsed["catalog_error_code"] === "string"
            ? parsed["catalog_error_code"]
            : typeof parsed["code"] === "string"
              ? parsed["code"]
              : undefined);
        const messageCandidate =
          typeof nestedError?.["message"] === "string"
            ? nestedError["message"]
            : typeof parsed["message"] === "string"
              ? parsed["message"]
              : typeof parsed["error"] === "string"
                ? parsed["error"]
                : `HTTP ${httpStatus} ${statusText}`.trim();
        const requestIdCandidate =
          typeof nestedError?.["requestId"] === "string" && nestedError["requestId"].length > 0
            ? nestedError["requestId"]
            : typeof nestedError?.["request_id"] === "string" &&
                nestedError["request_id"].length > 0
              ? nestedError["request_id"]
              : typeof parsed["request_id"] === "string" && parsed["request_id"].length > 0
                ? parsed["request_id"]
                : headerRequestId;
        const fieldErrors = extractJsonFieldErrors(parsed["fieldErrors"] ?? parsed["field_errors"]);
        const mappedFromDetail =
          catalogErrorCode !== undefined && catalogErrorCode.length > 0
            ? mapCatalogDetailCode(catalogErrorCode)
            : null;
        const code =
          httpStatus === 413
            ? "PAYLOAD_TOO_LARGE"
            : httpStatus === 415
              ? "UNSUPPORTED_MEDIA_TYPE"
              : mappedFromDetail !== null && mappedFromDetail !== "UNKNOWN_ERROR"
                ? mappedFromDetail
                : mapHttpStatusErrorCode(httpStatus);

        return makeCatalogApiError({
          code,
          message: messageCandidate,
          source,
          httpStatus,
          requestId: requestIdCandidate,
          ...(catalogErrorCode !== undefined ? { catalogErrorCode } : {}),
          fieldErrors,
          details,
        });
      }
    } catch {
      // Plain text body fallback below.
    }
  }

  return makeCatalogApiError({
    code: mapHttpStatusErrorCode(httpStatus),
    message: text.length > 0 ? text : `HTTP ${httpStatus} ${statusText}`.trim(),
    source,
    httpStatus,
    requestId: headerRequestId,
  });
}

// =============================================================================
// Requester
// =============================================================================

/** `source` names the client in the errors. */
export function createProtoRequester(source: string, options: ProtoRequesterOptions = {}) {
  const normalizedBaseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl: FetchFn = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const nextCorrelationId = options.correlationIdFactory ?? defaultCorrelationId;
  const apiBasePath = options.apiBasePath ?? DEFAULT_UI_CONFIG.api_base_path;

  async function requestBytes(
    params: ProtoRequest,
  ): Promise<Result<ProtoResponseBytes, CatalogApiError>> {
    const correlationId = nextCorrelationId();
    const basePath = typeof apiBasePath === "function" ? apiBasePath() : apiBasePath;
    const path = `${basePath.replace(/\/+$/, "")}${params.path}`;
    const url = `${normalizedBaseUrl}${path}`;
    let bodyBytes: Uint8Array | undefined;
    try {
      bodyBytes = params.encodeBody?.();
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "Unencodable value";
      return err(
        makeCatalogApiError({
          code: "ENCODE_ERROR",
          message: `Could not encode ${params.method} ${path}: ${detail}`,
          source,
          requestId: correlationId,
        }),
      );
    }
    const headers: Record<string, string> = {
      Accept: PROTOBUF_MIME,
      "X-Correlation-Id": correlationId,
    };
    if (bodyBytes !== undefined) {
      headers["Content-Type"] = PROTOBUF_MIME;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    let response: Response;
    let rawBytes: Uint8Array;
    try {
      const init: RequestInit = {
        method: params.method,
        headers,
        signal: controller.signal,
        ...(bodyBytes !== undefined ? { body: bodyBytes.slice() } : {}),
      };
      response = await fetchImpl(url, init);
      // A status that says it all: a body that breaks off must not hide it.
      rawBytes = params.statusOnly?.includes(response.status)
        ? new Uint8Array()
        : new Uint8Array(await response.arrayBuffer());
    } catch (cause) {
      const isAbort =
        timedOut ||
        controller.signal.aborted ||
        (cause instanceof Error && cause.name === "AbortError");
      if (isAbort) {
        return err(
          makeCatalogApiError({
            code: "TIMEOUT",
            message: `${params.method} ${path} timed out after ${timeoutMs}ms.`,
            source,
            requestId: correlationId,
          }),
        );
      }
      const detail = cause instanceof Error ? cause.message : "Network request failed";
      return err(
        makeCatalogApiError({
          code: "NETWORK_ERROR",
          message: `${params.method} ${path} failed: ${detail}`,
          source,
          requestId: correlationId,
        }),
      );
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }

    const responseRequestId = response.headers.get("X-Correlation-Id") ?? correlationId;
    const contentType = response.headers.get("Content-Type") ?? "";

    if (!response.ok) {
      return err(
        decodeErrorResponse(
          response.status,
          response.statusText,
          contentType,
          rawBytes,
          responseRequestId,
          source,
        ),
      );
    }

    return ok({ bytes: rawBytes, path, httpStatus: response.status, requestId: responseRequestId });
  }

  async function requestProto<TResSchema extends DescMessage>(
    params: ProtoRequest & { readonly responseSchema: TResSchema },
  ): Promise<Result<MessageShape<TResSchema>, CatalogApiError>> {
    const res = await requestBytes(params);
    if (!res.ok) {
      return res;
    }
    try {
      return ok(fromBinary(params.responseSchema, res.value.bytes));
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "Malformed Protobuf payload";
      return err(
        makeCatalogApiError({
          code: "DECODE_ERROR",
          message: `Failed to decode ${params.method} ${res.value.path} response: ${detail}`,
          source,
          httpStatus: res.value.httpStatus,
          requestId: res.value.requestId,
        }),
      );
    }
  }

  function missingFieldError(endpoint: string, fieldName: string): CatalogApiError {
    return makeCatalogApiError({
      code: "DECODE_ERROR",
      message: `${endpoint} response is missing required field "${fieldName}".`,
      source,
    });
  }

  return { requestBytes, requestProto, missingFieldError };
}
