import { create } from "zustand";
import {
  DEFAULT_UI_CONFIG,
  type ThemePreference,
  type UiConfigError,
  type UiConfigSource,
  type UiRuntimeConfig,
  type WeightUnit,
} from "@/config/uiConfig";
import type { SwStatus, SwUpdatePhase } from "@/pwa/registerSw";
import {
  getStorageSummary,
  type ShellPreferences,
  type StorageSummary,
  saveShellPreferences,
} from "@/storage/db";

export type ResolvedTheme = "dark" | "light";

export interface ShellState {
  readonly theme: ThemePreference;
  readonly resolvedTheme: ResolvedTheme;
  readonly weightUnit: WeightUnit;
  /** The device has some network. Says nothing about the server: see `selectConnection`. */
  readonly online: boolean;
  /** Whether the server answered last time; null until the first answer or failure. */
  readonly serverReachable: boolean | null;
  /** Grows with every check the server answers: a chance to retry what failed. */
  readonly serverAnswers: number;
  readonly swStatus: SwStatus;
  readonly swCacheVersion: string | null;
  readonly swCachedAssetCount: number;
  readonly swUpdate: SwUpdatePhase;
  /** True once the user picked or saved this preference; config defaults then keep off it. */
  readonly themeChosen: boolean;
  readonly weightUnitChosen: boolean;
  readonly uiConfig: UiRuntimeConfig;
  readonly configSource: UiConfigSource;
  readonly configError: UiConfigError | null;
  readonly hydrated: boolean;
  readonly storageSummary: StorageSummary | null;
}

export interface ShellActions {
  setTheme: (theme: ThemePreference, options?: { readonly persist?: boolean }) => void;
  toggleTheme: () => void;
  setWeightUnit: (unit: WeightUnit, options?: { readonly persist?: boolean }) => void;
  toggleWeightUnit: () => void;
  setOnline: (online: boolean) => void;
  setServerReachable: (serverReachable: boolean) => void;
  countServerAnswer: () => void;
  setSwState: (update: {
    readonly status: SwStatus;
    readonly cacheVersion?: string | null;
    readonly cachedAssetCount?: number;
    readonly update?: SwUpdatePhase;
  }) => void;
  applyConfigDefaults: (config: UiRuntimeConfig) => void;
  applyLiveConfig: (config: UiRuntimeConfig) => void;
  applyFallbackConfig: (config: UiRuntimeConfig, source: "cached" | "default") => void;
  setConfigError: (error: UiConfigError | null) => void;
  setStorageSummary: (summary: StorageSummary | null) => void;
  markHydrated: (prefs?: ShellPreferences | null) => void;
  reset: () => void;
}

export type ShellStore = ShellState & ShellActions;

const THEME_COLOR_BY_MODE: Record<ResolvedTheme, string> = {
  dark: "#090b0f",
  light: "#f6f7f9",
};

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "dark" || preference === "light") {
    return preference;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return "dark";
}

export function applyThemeToDocument(resolvedTheme: ResolvedTheme): void {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.dataset["theme"] = resolvedTheme;
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta !== null) {
    themeColorMeta.setAttribute("content", THEME_COLOR_BY_MODE[resolvedTheme]);
  }
}

function getInitialOnlineState(): boolean {
  if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
    return navigator.onLine;
  }
  return true;
}

export type ConnectionState = "connecting" | "online" | "no_network" | "no_server";

/** "online" only while the server answers, whatever the device says about its network. */
export function selectConnection(
  state: Pick<ShellState, "online" | "serverReachable">,
): ConnectionState {
  if (state.serverReachable === true) {
    return "online";
  }
  if (!state.online) {
    return "no_network";
  }
  return state.serverReachable === null ? "connecting" : "no_server";
}

export const OFFLINE_TEXT = {
  no_network: "Offline • No network",
  no_server: "Offline • Not connected to server",
} as const;

export const CONNECTION_DOT_CLASS: Readonly<Record<ConnectionState, string>> = {
  connecting: "bg-info",
  online: "bg-success",
  no_network: "bg-danger",
  no_server: "bg-danger",
};

function createInitialState(): ShellState {
  const defaultTheme = DEFAULT_UI_CONFIG.default_theme;
  return {
    theme: defaultTheme,
    resolvedTheme: resolveTheme(defaultTheme),
    weightUnit: DEFAULT_UI_CONFIG.default_weight_unit,
    online: getInitialOnlineState(),
    serverReachable: null,
    serverAnswers: 0,
    swStatus: "registering",
    swCacheVersion: null,
    swCachedAssetCount: 0,
    swUpdate: "none",
    themeChosen: false,
    weightUnitChosen: false,
    uiConfig: DEFAULT_UI_CONFIG,
    configSource: "default",
    configError: null,
    hydrated: false,
    storageSummary: null,
  };
}

function persistPreferencesAsync(theme: ThemePreference, weightUnit: WeightUnit): void {
  void saveShellPreferences({ theme, weightUnit }).then((saveResult) => {
    if (!saveResult.ok) {
      return;
    }
    void getStorageSummary().then((summaryResult) => {
      if (summaryResult.ok) {
        useShellStore.getState().setStorageSummary(summaryResult.value);
      }
    });
  });
}

export const useShellStore = create<ShellStore>((set, get) => ({
  ...createInitialState(),

  setTheme: (theme, options) => {
    const resolvedTheme = resolveTheme(theme);
    applyThemeToDocument(resolvedTheme);
    set({ theme, resolvedTheme });
    if (options?.persist !== false) {
      set({ themeChosen: true });
      persistPreferencesAsync(theme, get().weightUnit);
    }
  },

  toggleTheme: () => {
    const nextTheme: ResolvedTheme = get().resolvedTheme === "dark" ? "light" : "dark";
    get().setTheme(nextTheme);
  },

  setWeightUnit: (weightUnit, options) => {
    set({ weightUnit });
    if (options?.persist !== false) {
      set({ weightUnitChosen: true });
      persistPreferencesAsync(get().theme, weightUnit);
    }
  },

  toggleWeightUnit: () => {
    const nextUnit: WeightUnit = get().weightUnit === "kg" ? "lb" : "kg";
    get().setWeightUnit(nextUnit);
  },

  setOnline: (online) => {
    set(online ? { online } : { online, serverReachable: false });
  },

  setServerReachable: (serverReachable) => {
    set({ serverReachable });
  },

  countServerAnswer: () => {
    set((state) => ({ serverAnswers: state.serverAnswers + 1 }));
  },

  setSwState: (update) => {
    set((state) => ({
      swStatus: update.status,
      swCacheVersion:
        update.cacheVersion !== undefined ? update.cacheVersion : state.swCacheVersion,
      swCachedAssetCount:
        update.cachedAssetCount !== undefined ? update.cachedAssetCount : state.swCachedAssetCount,
      swUpdate: update.update ?? state.swUpdate,
    }));
  },

  applyConfigDefaults: (config) => {
    const { themeChosen, weightUnitChosen } = get();
    if (!themeChosen) {
      get().setTheme(config.default_theme, { persist: false });
    }
    if (!weightUnitChosen) {
      get().setWeightUnit(config.default_weight_unit, { persist: false });
    }
    // A choice made before the config arrived was saved with the built-in value
    // of the other preference; save again with the server default.
    if (themeChosen !== weightUnitChosen) {
      persistPreferencesAsync(get().theme, get().weightUnit);
    }
  },

  applyLiveConfig: (uiConfig) => {
    set({
      uiConfig,
      configSource: "live",
      configError: null,
    });
  },

  applyFallbackConfig: (uiConfig, source) => {
    set({
      uiConfig,
      configSource: source,
      configError: null,
    });
  },

  setConfigError: (configError) => {
    set({ configError });
  },

  setStorageSummary: (storageSummary) => {
    set({ storageSummary });
  },

  markHydrated: (prefs) => {
    if (!prefs) {
      set({ hydrated: true });
      return;
    }
    // A choice made while the saved preferences were loading wins over them.
    const { themeChosen, weightUnitChosen } = get();
    const theme = themeChosen ? get().theme : prefs.theme;
    const weightUnit = weightUnitChosen ? get().weightUnit : prefs.weightUnit;
    const resolvedTheme = resolveTheme(theme);
    applyThemeToDocument(resolvedTheme);
    set({
      theme,
      resolvedTheme,
      weightUnit,
      themeChosen: true,
      weightUnitChosen: true,
      hydrated: true,
    });
    if (themeChosen || weightUnitChosen) {
      persistPreferencesAsync(theme, weightUnit);
    }
  },

  reset: () => {
    const initial = createInitialState();
    applyThemeToDocument(initial.resolvedTheme);
    set(initial);
  },
}));
