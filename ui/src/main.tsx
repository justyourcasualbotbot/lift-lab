import { createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_UI_CONFIG, fetchUiRuntimeConfig } from "@/config/uiConfig";
import { registerServiceWorker } from "@/pwa/registerSw";
import {
  SERVER_CHECK_TIMEOUT_MS,
  serverFetch,
  watchServerConnection,
} from "@/pwa/serverConnection";
import { allowUnload } from "@/pwa/unsavedChanges";
import { RootShellLayout } from "@/routes/__root";
import {
  AnalyticsRouteView,
  DashboardRouteView,
  NotFoundView,
  SyncRouteView,
  TodayWorkoutRouteView,
} from "@/routes/index";
import { ProgramsRouteView } from "@/routes/programs";
import { ProgramDetailRouteView } from "@/routes/programs.$programId";
import { CreateProgramRouteView } from "@/routes/programs.new";
import { RegistryRouteView } from "@/routes/registry";
import {
  getLiftLabDb,
  getStorageSummary,
  loadCachedUiConfig,
  loadShellPreferences,
  saveCachedUiConfig,
} from "@/storage/db";
import { reloadAfterReconnect } from "@/stores/catalogStore";
import { applyThemeToDocument, useShellStore } from "@/stores/shellStore";
import { retryStorage, watchStorage } from "@/stores/storageRecovery";
import { useSyncStore } from "@/stores/syncStore";
import { useWorkoutStore } from "@/stores/workoutStore";
import "./styles/tokens.css";

const rootRoute = createRootRoute({
  component: RootShellLayout,
  notFoundComponent: NotFoundView,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: DashboardRouteView,
});

const todayWorkoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workout/today",
  component: TodayWorkoutRouteView,
});

const programsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/programs",
  component: ProgramsRouteView,
});

const createProgramRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/programs/new",
  component: CreateProgramRouteView,
});

const programDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/programs/$programId",
  component: ProgramDetailRouteView,
});

const registryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/registry",
  component: RegistryRouteView,
});

const analyticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/analytics",
  component: AnalyticsRouteView,
});

const syncRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sync",
  component: SyncRouteView,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  todayWorkoutRoute,
  programsRoute,
  createProgramRoute,
  programDetailRoute,
  registryRoute,
  analyticsRoute,
  syncRoute,
]);

export const router = createRouter({
  routeTree,
  defaultNotFoundComponent: NotFoundView,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

function onServerAnswer(): void {
  reloadAfterReconnect();
  void useSyncStore.getState().onServerAnswer();
  retryStorage();
}

export async function bootstrapShell(): Promise<void> {
  const store = useShellStore.getState();
  applyThemeToDocument(store.resolvedTheme);

  watchServerConnection(onServerAnswer);

  watchStorage(getLiftLabDb(), document);
  // Not awaited: the shell also starts while an old tab blocks the storage.
  void useWorkoutStore.getState().load();
  void useSyncStore.getState().refresh();

  // 1. Hydrate local user preferences and last known validated /config/ui from Dexie v1.
  const [prefsResult, cachedConfigResult] = await Promise.all([
    loadShellPreferences(),
    loadCachedUiConfig(),
  ]);

  const savedPrefs = prefsResult.ok ? prefsResult.value : null;
  useShellStore.getState().markHydrated(savedPrefs);

  const cachedConfig = cachedConfigResult.ok ? (cachedConfigResult.value?.config ?? null) : null;
  if (cachedConfig !== null) {
    useShellStore.getState().applyFallbackConfig(cachedConfig, "cached");
  }

  // 2. Fetch live /config/ui when online; fall back cleanly to Dexie/default when offline.
  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (isOffline) {
    if (cachedConfig !== null) {
      useShellStore.getState().applyFallbackConfig(cachedConfig, "cached");
    } else {
      useShellStore.getState().applyFallbackConfig(DEFAULT_UI_CONFIG, "default");
    }
  } else {
    const liveConfigResult = await fetchUiRuntimeConfig("/config/ui", (input, init) =>
      serverFetch(input, { ...init, signal: AbortSignal.timeout(SERVER_CHECK_TIMEOUT_MS) }),
    );
    if (liveConfigResult.ok) {
      const liveConfig = liveConfigResult.value;
      useShellStore.getState().applyLiveConfig(liveConfig);

      // Server defaults only fill preferences the user has not chosen, including
      // one picked while this request was in flight.
      useShellStore.getState().applyConfigDefaults(liveConfig);

      await saveCachedUiConfig(liveConfig);
    } else if (liveConfigResult.error.code === "ConfigNetworkError") {
      if (cachedConfig !== null) {
        useShellStore.getState().applyFallbackConfig(cachedConfig, "cached");
      } else {
        useShellStore.getState().applyFallbackConfig(DEFAULT_UI_CONFIG, "default");
      }
    } else {
      // Dev Fail-Loud rule: surface schema/unknown-key/JSON/HTTP errors immediately.
      useShellStore.getState().setConfigError(liveConfigResult.error);
    }
  }

  // 3. Publish Dexie v1 table summary into the shell store.
  const summaryResult = await getStorageSummary();
  if (summaryResult.ok) {
    useShellStore.getState().setStorageSummary(summaryResult.value);
  }

  // 4. Register custom Service Worker for offline Airplane-Mode shell caching.
  void registerServiceWorker(
    (swState) => {
      useShellStore.getState().setSwState({
        status: swState.status,
        cacheVersion: swState.cacheVersion,
        cachedAssetCount: swState.cachedAssetCount,
        update: swState.update,
      });
    },
    // The worker reloads only a clean tab, or after "Discard and reload".
    () => {
      allowUnload();
      window.location.reload();
    },
  );
}

const rootElement = document.getElementById("root");
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
  void bootstrapShell();
}
