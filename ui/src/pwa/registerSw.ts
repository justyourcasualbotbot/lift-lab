import { err, makeError, ok, type Result, type WsError } from "ws-error-typescript";
import { DEFAULT_UI_CONFIG } from "@/config/uiConfig";

export type SwStatus = "unsupported" | "registering" | "ready" | "update_available" | "error";

export type SwErrorCode = "SW_UNSUPPORTED" | "SW_REGISTRATION_FAILED" | "SW_MESSAGE_FAILED";

export type SwError = WsError<SwErrorCode>;

export interface SwCacheStatus {
  readonly cacheVersion: string;
  readonly cachedUrls: readonly string[];
}

export interface SwRegistrationState {
  readonly status: SwStatus;
  readonly cacheVersion: string | null;
  readonly cachedAssetCount: number;
  readonly error: SwError | null;
}

const SW_SOURCE = "pwa.registerSw";
const SW_SCRIPT_URL = "/sw.js";
const SW_MESSAGE_TIMEOUT_MS = 1500;

export function requestSwSkipWaiting(registration: ServiceWorkerRegistration): boolean {
  if (registration.waiting === null) {
    return false;
  }
  registration.waiting.postMessage({ type: "SKIP_WAITING" });
  return true;
}

export async function querySwCacheStatus(
  worker: ServiceWorker,
): Promise<Result<SwCacheStatus, SwError>> {
  if (typeof MessageChannel === "undefined") {
    return err(
      makeError(
        "SW_MESSAGE_FAILED",
        "MessageChannel is unavailable to query Service Worker cache status.",
        SW_SOURCE,
      ),
    );
  }

  return new Promise<Result<SwCacheStatus, SwError>>((resolve) => {
    const channel = new MessageChannel();
    const timer = globalThis.setTimeout(() => {
      channel.port1.onmessage = null;
      resolve(
        err(
          makeError(
            "SW_MESSAGE_FAILED",
            "Timed out waiting for Service Worker GET_CACHE_STATUS reply.",
            SW_SOURCE,
          ),
        ),
      );
    }, SW_MESSAGE_TIMEOUT_MS);

    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      globalThis.clearTimeout(timer);
      const payload = event.data;
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        resolve(
          err(makeError("SW_MESSAGE_FAILED", "Invalid Service Worker status reply.", SW_SOURCE)),
        );
        return;
      }

      const record = payload as Record<string, unknown>;
      const cacheVersion = record["cacheVersion"];
      const cachedUrls = record["cachedUrls"];
      if (typeof cacheVersion !== "string" || !Array.isArray(cachedUrls)) {
        resolve(
          err(
            makeError(
              "SW_MESSAGE_FAILED",
              "Service Worker status reply missing cacheVersion or cachedUrls.",
              SW_SOURCE,
            ),
          ),
        );
        return;
      }

      const validUrls = cachedUrls.filter((item): item is string => typeof item === "string");
      resolve(
        ok({
          cacheVersion,
          cachedUrls: validUrls,
        }),
      );
    };

    try {
      worker.postMessage({ type: "GET_CACHE_STATUS" }, [channel.port2]);
    } catch (cause) {
      globalThis.clearTimeout(timer);
      const detail = cause instanceof Error ? cause.message : "postMessage failed";
      resolve(
        err(
          makeError("SW_MESSAGE_FAILED", `Service Worker postMessage failed: ${detail}`, SW_SOURCE),
        ),
      );
    }
  });
}

export async function registerServiceWorker(
  onStatusChange?: (state: SwRegistrationState) => void,
): Promise<Result<SwRegistrationState, SwError>> {
  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator)
  ) {
    const unsupported: SwRegistrationState = {
      status: "unsupported",
      cacheVersion: null,
      cachedAssetCount: 0,
      error: null,
    };
    onStatusChange?.(unsupported);
    return ok(unsupported);
  }

  onStatusChange?.({
    status: "registering",
    cacheVersion: null,
    cachedAssetCount: 0,
    error: null,
  });

  try {
    const registration = await navigator.serviceWorker.register(SW_SCRIPT_URL, { scope: "/" });

    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      if (installing === null) {
        return;
      }
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller !== null) {
          onStatusChange?.({
            status: "update_available",
            cacheVersion: DEFAULT_UI_CONFIG.offline_cache_version,
            cachedAssetCount: 0,
            error: null,
          });
        }
      });
    });

    const readyRegistration = await navigator.serviceWorker.ready;
    const activeWorker = readyRegistration.active ?? navigator.serviceWorker.controller;

    let cacheVersion = DEFAULT_UI_CONFIG.offline_cache_version;
    let cachedAssetCount = 0;

    if (activeWorker !== null) {
      const statusResult = await querySwCacheStatus(activeWorker);
      if (statusResult.ok) {
        cacheVersion = statusResult.value.cacheVersion;
        cachedAssetCount = statusResult.value.cachedUrls.length;
      }
    }

    const readyState: SwRegistrationState = {
      status: "ready",
      cacheVersion,
      cachedAssetCount,
      error: null,
    };
    onStatusChange?.(readyState);
    return ok(readyState);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Service Worker registration failed";
    const swError = makeError("SW_REGISTRATION_FAILED", detail, SW_SOURCE);
    const errorState: SwRegistrationState = {
      status: "error",
      cacheVersion: null,
      cachedAssetCount: 0,
      error: swError,
    };
    onStatusChange?.(errorState);
    return err(swError);
  }
}
