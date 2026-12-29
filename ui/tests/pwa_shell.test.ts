import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { isErr, isOk, makeError } from "ws-error-typescript";
import {
  DEFAULT_UI_CONFIG,
  fetchUiRuntimeConfig,
  uiConfigErrorDisplayMap,
  validateUiRuntimeConfig,
} from "@/config/uiConfig";
import { registerServiceWorker } from "@/pwa/registerSw";
import {
  getStorageSummary,
  LIFT_LAB_DB_NAME,
  LIFT_LAB_DB_SCHEMA_VERSION,
  loadShellPreferences,
} from "@/storage/db";
import { useShellStore } from "@/stores/shellStore";

const testsDir = dirname(fileURLToPath(import.meta.url));
const uiRoot = resolve(testsDir, "..");

interface WebManifestShape {
  readonly name?: string;
  readonly short_name?: string;
  readonly start_url?: string;
  readonly scope?: string;
  readonly display?: string;
  readonly background_color?: string;
  readonly theme_color?: string;
  readonly icons?: readonly {
    readonly src?: string;
    readonly sizes?: string;
    readonly type?: string;
    readonly purpose?: string;
  }[];
}

describe("strict /config/ui contract validator", () => {
  it("accepts the exact canonical /config/ui payload", () => {
    const result = validateUiRuntimeConfig({
      schema_version: 1,
      app_name: "Lift Lab",
      default_theme: "dark",
      default_weight_unit: "kg",
      offline_cache_version: "lift-lab-shell-v1",
      api_base_path: "/api",
      ws_path: "/ws",
      history_window_x: 6,
      features: {
        offline_pwa: true,
        live_ws_sync: false,
        adaptive_micro_policy: false,
      },
    });

    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value).toEqual(DEFAULT_UI_CONFIG);
    }
  });

  it("rejects unknown top-level keys with typed UnknownConfigKey naming the key", () => {
    const result = validateUiRuntimeConfig({
      ...DEFAULT_UI_CONFIG,
      rogue_key: true,
    });

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.code).toBe("UnknownConfigKey");
      expect(result.error.message).toContain("rogue_key");
    }
  });

  it("rejects unknown nested features keys with typed UnknownConfigKey naming features.<key>", () => {
    const result = validateUiRuntimeConfig({
      ...DEFAULT_UI_CONFIG,
      features: {
        ...DEFAULT_UI_CONFIG.features,
        extra_flag: true,
      },
    });

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error.code).toBe("UnknownConfigKey");
      expect(result.error.message).toContain("features.extra_flag");
    }
  });

  it("rejects invalid types, enums, paths, and out-of-range values", () => {
    const invalidPayloads: readonly { readonly label: string; readonly payload: unknown }[] = [
      { label: "null payload", payload: null },
      { label: "array payload", payload: [] },
      { label: "wrong schema_version", payload: { ...DEFAULT_UI_CONFIG, schema_version: 2 } },
      { label: "empty app_name", payload: { ...DEFAULT_UI_CONFIG, app_name: "   " } },
      { label: "invalid default_theme", payload: { ...DEFAULT_UI_CONFIG, default_theme: "neon" } },
      {
        label: "invalid default_weight_unit",
        payload: { ...DEFAULT_UI_CONFIG, default_weight_unit: "stone" },
      },
      {
        label: "empty offline_cache_version",
        payload: { ...DEFAULT_UI_CONFIG, offline_cache_version: "" },
      },
      {
        label: "relative api_base_path",
        payload: { ...DEFAULT_UI_CONFIG, api_base_path: "api" },
      },
      { label: "relative ws_path", payload: { ...DEFAULT_UI_CONFIG, ws_path: "ws" } },
      { label: "history_window_x < 1", payload: { ...DEFAULT_UI_CONFIG, history_window_x: 0 } },
      { label: "history_window_x > 20", payload: { ...DEFAULT_UI_CONFIG, history_window_x: 21 } },
      {
        label: "non-integer history_window_x",
        payload: { ...DEFAULT_UI_CONFIG, history_window_x: 4.5 },
      },
      {
        label: "non-boolean feature flag",
        payload: {
          ...DEFAULT_UI_CONFIG,
          features: { ...DEFAULT_UI_CONFIG.features, offline_pwa: "yes" },
        },
      },
    ];

    for (const item of invalidPayloads) {
      const result = validateUiRuntimeConfig(item.payload);
      expect(isErr(result), `${item.label} must be rejected`).toBe(true);
    }
  });

  it("resolves known codes and mandatory fallback in uiConfigErrorDisplayMap", () => {
    expect(uiConfigErrorDisplayMap.has("UnknownConfigKey")).toBe(true);
    expect(uiConfigErrorDisplayMap.has("ConfigNetworkError")).toBe(true);
    expect(uiConfigErrorDisplayMap.has("UNMAPPED_FUTURE_CODE")).toBe(false);

    const known = uiConfigErrorDisplayMap.resolve(
      makeError("UnknownConfigKey", 'Unknown configuration key "rogue_key" in /config/ui payload.'),
    );
    expect(known.title).toContain("UnknownConfigKey");
    expect(known.message).toContain("rogue_key");

    const fallback = uiConfigErrorDisplayMap.resolve(
      makeError("UNMAPPED_FUTURE_CODE", "backend schema drift"),
    );
    expect(fallback.title).toContain("UNMAPPED_FUTURE_CODE");
    expect(fallback.message).toContain("backend schema drift");
  });

  it("handles fetchUiRuntimeConfig success, unknown key, invalid JSON, HTTP error, and network error", async () => {
    const okResult = await fetchUiRuntimeConfig("/config/ui", async () => {
      return new Response(JSON.stringify(DEFAULT_UI_CONFIG), { status: 200 });
    });
    expect(isOk(okResult)).toBe(true);

    const unknownKeyResult = await fetchUiRuntimeConfig("/config/ui", async () => {
      return new Response(JSON.stringify({ ...DEFAULT_UI_CONFIG, rogue_key: 1 }), { status: 200 });
    });
    expect(isErr(unknownKeyResult)).toBe(true);
    if (isErr(unknownKeyResult)) {
      expect(unknownKeyResult.error.code).toBe("UnknownConfigKey");
    }

    const badJsonResult = await fetchUiRuntimeConfig("/config/ui", async () => {
      return new Response("{not-json", { status: 200 });
    });
    expect(isErr(badJsonResult)).toBe(true);
    if (isErr(badJsonResult)) {
      expect(badJsonResult.error.code).toBe("InvalidConfigJson");
    }

    const httpErrorResult = await fetchUiRuntimeConfig("/config/ui", async () => {
      return new Response("Internal Server Error", { status: 500, statusText: "Server Error" });
    });
    expect(isErr(httpErrorResult)).toBe(true);
    if (isErr(httpErrorResult)) {
      expect(httpErrorResult.error.code).toBe("ConfigHttpError");
    }

    // Caddy answers for a stopped server; the app must treat that as unreachable.
    for (const status of [502, 503, 504]) {
      const gatewayResult = await fetchUiRuntimeConfig("/config/ui", async () => {
        return new Response("", { status });
      });
      expect(isErr(gatewayResult) && gatewayResult.error.code).toBe("ConfigNetworkError");
    }

    const networkErrorResult = await fetchUiRuntimeConfig("/config/ui", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(isErr(networkErrorResult)).toBe(true);
    if (isErr(networkErrorResult)) {
      expect(networkErrorResult.error.code).toBe("ConfigNetworkError");
    }
  });
});

describe("shellStore transitions & Node-safe PWA/Dexie helpers", () => {
  beforeEach(() => {
    useShellStore.getState().reset();
  });

  it("toggles theme, weight unit, online/offline status, and config states cleanly", () => {
    const store = useShellStore.getState();
    expect(store.theme).toBe("dark");
    expect(store.resolvedTheme).toBe("dark");
    expect(store.weightUnit).toBe("kg");

    store.toggleTheme();
    expect(useShellStore.getState().resolvedTheme).toBe("light");
    expect(useShellStore.getState().theme).toBe("light");

    store.toggleTheme();
    expect(useShellStore.getState().resolvedTheme).toBe("dark");

    store.setTheme("system", { persist: false });
    expect(useShellStore.getState().theme).toBe("system");
    expect(useShellStore.getState().resolvedTheme).toBe("dark");

    store.toggleWeightUnit();
    expect(useShellStore.getState().weightUnit).toBe("lb");
    store.toggleWeightUnit();
    expect(useShellStore.getState().weightUnit).toBe("kg");

    store.setOnline(false);
    expect(useShellStore.getState().online).toBe(false);
    store.setOnline(true);
    expect(useShellStore.getState().online).toBe(true);

    const errValue = makeError("UnknownConfigKey", 'Unknown configuration key "rogue_key"');
    store.setConfigError(errValue);
    expect(useShellStore.getState().configError?.code).toBe("UnknownConfigKey");

    store.applyLiveConfig(DEFAULT_UI_CONFIG);
    expect(useShellStore.getState().configError).toBeNull();
    expect(useShellStore.getState().configSource).toBe("live");

    store.applyFallbackConfig(DEFAULT_UI_CONFIG, "cached");
    expect(useShellStore.getState().configSource).toBe("cached");
    expect(useShellStore.getState().configError).toBeNull();
  });

  it("handles missing browser APIs gracefully in Node (registerServiceWorker & Dexie v1 helpers)", async () => {
    const swResult = await registerServiceWorker();
    expect(isOk(swResult)).toBe(true);
    if (isOk(swResult)) {
      expect(swResult.value.status).toBe("unsupported");
    }

    expect(LIFT_LAB_DB_NAME).toBe("lift-lab-db");
    expect(LIFT_LAB_DB_SCHEMA_VERSION).toBe(1);

    const prefsResult = await loadShellPreferences();
    expect(isErr(prefsResult)).toBe(true);
    if (isErr(prefsResult)) {
      expect(prefsResult.error.code).toBe("STORAGE_UNAVAILABLE");
    }

    const summaryResult = await getStorageSummary();
    expect(isOk(summaryResult)).toBe(true);
    if (isOk(summaryResult)) {
      expect(summaryResult.value.available).toBe(false);
      expect(summaryResult.value.schemaVersion).toBe(1);
    }
  });
});

describe("PWA manifest and icon", () => {
  it("provides a valid installable manifest.webmanifest and SVG icon", () => {
    const manifestRaw = readFileSync(resolve(uiRoot, "public/manifest.webmanifest"), "utf8");
    const manifest = JSON.parse(manifestRaw) as WebManifestShape;

    expect(manifest.name).toBe("Lift Lab");
    expect(manifest.short_name).toBe("Lift Lab");
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(manifest.theme_color).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(manifest.icons?.length).toBeGreaterThanOrEqual(1);
    expect(manifest.icons?.some((icon) => icon.src === "/icon.svg")).toBe(true);

    const iconSvg = readFileSync(resolve(uiRoot, "public/icon.svg"), "utf8");
    expect(iconSvg).toContain("<svg");
    expect(iconSvg).toContain("</svg>");
  });
});

function relativeLuminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The colour that a translucent one makes on an opaque one. */
function blend(rgba: string, below: string): string {
  const [r = 0, g = 0, b = 0, alpha = 1] = (rgba.match(/[\d.]+/g) ?? []).map(Number);
  const channels = [r, g, b].map((value, index) => {
    const under = Number.parseInt(below.slice(1 + 2 * index, 3 + 2 * index), 16);
    return Math.round(value * alpha + under * (1 - alpha))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

describe("theme contrast", () => {
  const css = readFileSync(resolve(uiRoot, "src/styles/tokens.css"), "utf8");
  const themes = {
    dark: css.slice(css.indexOf("\n:root {"), css.indexOf('[data-theme="light"]')),
    light: css.slice(
      css.indexOf('[data-theme="light"]'),
      css.indexOf("@media", css.indexOf('[data-theme="light"]')),
    ),
  } as const;
  const token = (theme: keyof typeof themes, name: string): string => {
    const value = new RegExp(`--${name}: ([^;]+);`).exec(themes[theme])?.[1];
    expect(value, `${theme} ${name}`).toBeDefined();
    return value ?? "#000000";
  };
  const contrast = (one: string, other: string): number => {
    const [low = 0, high = 0] = [relativeLuminance(one), relativeLuminance(other)].sort(
      (a, b) => a - b,
    );
    return (high + 0.05) / (low + 0.05);
  };

  it.each(["dark", "light"] as const)("reaches 4.5:1 for text in the %s theme", (theme) => {
    for (const status of ["success", "warning", "danger", "info"]) {
      const card = token(theme, "surface-1");
      const text = token(theme, `${status}-text`);
      const badge = blend(token(theme, `${status}-soft`), card);
      expect(contrast(text, card), `${status} on a card`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, badge), `${status} on its badge`).toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of ["app-bg", "surface-1", "surface-2", "sidebar-bg", "input-bg"]) {
      expect(
        contrast(token(theme, "text-muted"), token(theme, surface)),
        `muted on ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    // Badges on a tile: --tonal is surface-3 there, and their text the main colour.
    expect(contrast(token(theme, "text-main"), token(theme, "surface-3"))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrast(token(theme, "accent-fg"), token(theme, "accent"))).toBeGreaterThanOrEqual(4.5);
  });

  it("never uses pure black or white", () => {
    expect(css).not.toMatch(/#(000|fff)(000|fff)?\b/i);
  });
});
