import { err, makeError, ok, type Result, type WsError } from "ws-error-typescript";
import { hasUnsavedChanges } from "@/pwa/unsavedChanges";

export type SwStatus = "unsupported" | "registering" | "ready" | "update_available" | "error";

export type SwErrorCode = "SW_UNSUPPORTED" | "SW_REGISTRATION_FAILED" | "SW_MESSAGE_FAILED";

export type SwError = WsError<SwErrorCode>;

/**
 * - `ready`: a new worker is installed and waits for the user.
 * - `applying`: this tab asked it to take over.
 * - `reload_required`: a new worker already controls this tab (activated from
 *   another tab, or unsaved changes blocked the reload).
 */
export type SwUpdatePhase = "none" | "ready" | "applying" | "reload_required";

export type SwActivationResult = "activating" | "reloading" | "blocked_unsaved" | "no_update";

export interface SwCacheStatus {
  readonly cacheVersion: string;
  readonly cachedUrls: readonly string[];
  /** False for the dev-server worker, which caches nothing. */
  readonly offlineCapable: boolean;
}

export interface SwRegistrationState {
  readonly status: SwStatus;
  readonly cacheVersion: string | null;
  readonly cachedAssetCount: number;
  readonly update: SwUpdatePhase;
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
          offlineCapable: record["offlineCapable"] !== false,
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

interface SwSession {
  activate(discardUnsaved: boolean): SwActivationResult;
}

let session: SwSession | null = null;

/**
 * Switches this tab to the new build and reloads it once. While there are
 * unsaved changes it does nothing unless `discardUnsaved` carries the user's
 * explicit confirmation.
 */
export function activateSwUpdate(
  options: { readonly discardUnsaved?: boolean } = {},
): SwActivationResult {
  return session?.activate(options.discardUnsaved === true) ?? "no_update";
}

export async function registerServiceWorker(
  onStatusChange?: (state: SwRegistrationState) => void,
  reloadPage: () => void = () => window.location.reload(),
): Promise<Result<SwRegistrationState, SwError>> {
  let state: SwRegistrationState = {
    status: "registering",
    cacheVersion: null,
    cachedAssetCount: 0,
    update: "none",
    error: null,
  };
  const emit = (patch: Partial<SwRegistrationState>): void => {
    state = { ...state, ...patch };
    onStatusChange?.(state);
  };

  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator)
  ) {
    emit({ status: "unsupported" });
    return ok(state);
  }

  const container = navigator.serviceWorker;
  let registration: ServiceWorkerRegistration | null = null;
  // A first install also fires controllerchange (clients.claim), but is no update.
  let hadWorker = container.controller !== null;
  let requested = false;
  let discardConfirmed = false;
  let reloaded = false;

  const reloadOnce = (): void => {
    if (!reloaded) {
      reloaded = true;
      reloadPage();
    }
  };

  const refreshCacheStatus = async (): Promise<void> => {
    const worker = container.controller ?? registration?.active ?? null;
    if (worker === null) {
      return;
    }
    const result = await querySwCacheStatus(worker);
    if (!result.ok) {
      return;
    }
    emit({
      cacheVersion: result.value.cacheVersion,
      cachedAssetCount: result.value.cachedUrls.length,
      ...(result.value.offlineCapable ? {} : { status: "unsupported" }),
    });
  };

  session = {
    activate(discardUnsaved) {
      if (state.update === "none") {
        return "no_update";
      }
      if (hasUnsavedChanges() && !discardUnsaved) {
        return "blocked_unsaved";
      }
      discardConfirmed = discardUnsaved;
      if (state.update === "applying") {
        return "activating";
      }
      if (registration !== null && requestSwSkipWaiting(registration)) {
        requested = true;
        emit({ update: "applying" });
        return "activating";
      }
      reloadOnce();
      return "reloading";
    },
  };

  container.addEventListener("controllerchange", () => {
    const isUpdate = hadWorker || requested;
    hadWorker = true;
    if (!isUpdate) {
      void refreshCacheStatus();
      return;
    }
    // Only the tab whose button was pressed reloads, and never over changes
    // made after the press.
    if (requested && (discardConfirmed || !hasUnsavedChanges())) {
      reloadOnce();
      return;
    }
    requested = false;
    emit({ status: "update_available", update: "reload_required" });
    void refreshCacheStatus();
  });

  emit({});

  try {
    const current = await container.register(SW_SCRIPT_URL, {
      scope: "/",
      updateViaCache: "none",
    });
    registration = current;
    hadWorker = hadWorker || current.active !== null;

    let failFirstInstall: (error: Error) => void = () => {};
    const firstInstallFailed = new Promise<never>((_resolve, reject) => {
      failFirstInstall = reject;
    });

    const watch = (worker: ServiceWorker): void => {
      const check = (): void => {
        if (worker.state === "installed" && current.active !== null && current.active !== worker) {
          emit({ status: "update_available", update: "ready" });
        } else if (
          worker.state === "redundant" &&
          current.active === null &&
          current.waiting === null
        ) {
          failFirstInstall(new Error("Offline install failed; the app shell was not cached."));
        }
      };
      worker.addEventListener("statechange", check);
      check();
    };

    current.addEventListener("updatefound", () => {
      if (current.installing !== null) {
        watch(current.installing);
      }
    });
    for (const worker of [current.waiting, current.installing]) {
      if (worker !== null) {
        watch(worker);
      }
    }

    await Promise.race([container.ready, firstInstallFailed]);
    if (state.update === "none") {
      emit({ status: "ready" });
    }
    await refreshCacheStatus();
    return ok(state);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Service Worker registration failed";
    const swError = makeError("SW_REGISTRATION_FAILED", detail, SW_SOURCE);
    emit({ status: "error", error: swError });
    return err(swError);
  }
}
