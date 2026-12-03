import { create } from "zustand";
import {
  DEFAULT_UI_CONFIG,
  type ThemePreference,
  type UiConfigError,
  type UiConfigSource,
  type UiRuntimeConfig,
  type WeightUnit,
} from "@/config/uiConfig";
import type { SwStatus } from "@/pwa/registerSw";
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
  readonly online: boolean;
  readonly swStatus: SwStatus;
  readonly swCacheVersion: string | null;
  readonly swCachedAssetCount: number;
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
  setSwState: (update: {
    readonly status: SwStatus;
    readonly cacheVersion?: string | null;
    readonly cachedAssetCount?: number;
  }) => void;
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

function createInitialState(): ShellState {
  const defaultTheme = DEFAULT_UI_CONFIG.default_theme;
  return {
    theme: defaultTheme,
    resolvedTheme: resolveTheme(defaultTheme),
    weightUnit: DEFAULT_UI_CONFIG.default_weight_unit,
    online: getInitialOnlineState(),
    swStatus: "registering",
    swCacheVersion: null,
    swCachedAssetCount: 0,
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
      persistPreferencesAsync(get().theme, weightUnit);
    }
  },

  toggleWeightUnit: () => {
    const nextUnit: WeightUnit = get().weightUnit === "kg" ? "lb" : "kg";
    get().setWeightUnit(nextUnit);
  },

  setOnline: (online) => {
    set({ online });
  },

  setSwState: (update) => {
    set((state) => ({
      swStatus: update.status,
      swCacheVersion:
        update.cacheVersion !== undefined ? update.cacheVersion : state.swCacheVersion,
      swCachedAssetCount:
        update.cachedAssetCount !== undefined ? update.cachedAssetCount : state.swCachedAssetCount,
    }));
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
    if (prefs) {
      const resolvedTheme = resolveTheme(prefs.theme);
      applyThemeToDocument(resolvedTheme);
      set({
        theme: prefs.theme,
        resolvedTheme,
        weightUnit: prefs.weightUnit,
        hydrated: true,
      });
      return;
    }
    set({ hydrated: true });
  },

  reset: () => {
    const initial = createInitialState();
    applyThemeToDocument(initial.resolvedTheme);
    set(initial);
  },
}));
