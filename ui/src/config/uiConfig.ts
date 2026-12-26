import {
  createErrorDisplayMap,
  err,
  makeError,
  ok,
  type Result,
  type WsError,
} from "ws-error-typescript";

export type ThemePreference = "dark" | "light" | "system";
export type WeightUnit = "kg" | "lb";
export type UiConfigSource = "live" | "cached" | "default";

export interface UiFeatureFlags {
  readonly offline_pwa: boolean;
  readonly live_ws_sync: boolean;
  readonly adaptive_micro_policy: boolean;
}

export interface UiRuntimeConfig {
  readonly schema_version: 1;
  readonly app_name: string;
  readonly default_theme: ThemePreference;
  readonly default_weight_unit: WeightUnit;
  readonly offline_cache_version: string;
  readonly api_base_path: string;
  readonly ws_path: string;
  readonly history_window_x: number;
  readonly features: UiFeatureFlags;
}

export const DEFAULT_UI_CONFIG: UiRuntimeConfig = {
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
};

export type UiConfigErrorCode =
  | "UnknownConfigKey"
  | "InvalidConfigPayload"
  | "InvalidConfigField"
  | "InvalidConfigJson"
  | "ConfigHttpError"
  | "ConfigNetworkError";

export type UiConfigError = WsError<UiConfigErrorCode>;

const CONFIG_SOURCE = "config.uiConfig";

const ALLOWED_TOP_LEVEL_KEYS = new Set<string>([
  "schema_version",
  "app_name",
  "default_theme",
  "default_weight_unit",
  "offline_cache_version",
  "api_base_path",
  "ws_path",
  "history_window_x",
  "features",
]);

const ALLOWED_FEATURE_KEYS = new Set<string>([
  "offline_pwa",
  "live_ws_sync",
  "adaptive_micro_policy",
]);

const VALID_THEMES = new Set<ThemePreference>(["dark", "light", "system"]);
const VALID_WEIGHT_UNITS = new Set<WeightUnit>(["kg", "lb"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSlashPath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/");
}

function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && VALID_THEMES.has(value as ThemePreference);
}

function isWeightUnit(value: unknown): value is WeightUnit {
  return typeof value === "string" && VALID_WEIGHT_UNITS.has(value as WeightUnit);
}

export function validateUiRuntimeConfig(raw: unknown): Result<UiRuntimeConfig, UiConfigError> {
  if (!isPlainRecord(raw)) {
    return err(
      makeError(
        "InvalidConfigPayload",
        "Expected /config/ui response payload to be a JSON object.",
        CONFIG_SOURCE,
      ),
    );
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      return err(
        makeError(
          "UnknownConfigKey",
          `Unknown configuration key "${key}" in /config/ui payload.`,
          CONFIG_SOURCE,
        ),
      );
    }
  }

  const schemaVersion = raw["schema_version"];
  if (schemaVersion !== 1) {
    return err(
      makeError(
        "InvalidConfigField",
        `Field "schema_version" must equal 1 (received ${String(schemaVersion)}).`,
        CONFIG_SOURCE,
      ),
    );
  }

  const appName = raw["app_name"];
  if (!isNonEmptyString(appName)) {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "app_name" must be a non-empty string.',
        CONFIG_SOURCE,
      ),
    );
  }

  const defaultTheme = raw["default_theme"];
  if (!isThemePreference(defaultTheme)) {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "default_theme" must be one of "dark", "light", or "system".',
        CONFIG_SOURCE,
      ),
    );
  }

  const defaultWeightUnit = raw["default_weight_unit"];
  if (!isWeightUnit(defaultWeightUnit)) {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "default_weight_unit" must be "kg" or "lb".',
        CONFIG_SOURCE,
      ),
    );
  }

  const offlineCacheVersion = raw["offline_cache_version"];
  if (!isNonEmptyString(offlineCacheVersion)) {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "offline_cache_version" must be a non-empty string.',
        CONFIG_SOURCE,
      ),
    );
  }

  const apiBasePath = raw["api_base_path"];
  if (!isSlashPath(apiBasePath)) {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "api_base_path" must be a string starting with "/".',
        CONFIG_SOURCE,
      ),
    );
  }

  const wsPath = raw["ws_path"];
  if (!isSlashPath(wsPath)) {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "ws_path" must be a string starting with "/".',
        CONFIG_SOURCE,
      ),
    );
  }

  const historyWindowX = raw["history_window_x"];
  if (
    typeof historyWindowX !== "number" ||
    !Number.isInteger(historyWindowX) ||
    historyWindowX < 1 ||
    historyWindowX > 20
  ) {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "history_window_x" must be an integer between 1 and 20.',
        CONFIG_SOURCE,
      ),
    );
  }

  const rawFeatures = raw["features"];
  if (!isPlainRecord(rawFeatures)) {
    return err(
      makeError("InvalidConfigField", 'Field "features" must be a JSON object.', CONFIG_SOURCE),
    );
  }

  for (const featureKey of Object.keys(rawFeatures)) {
    if (!ALLOWED_FEATURE_KEYS.has(featureKey)) {
      return err(
        makeError(
          "UnknownConfigKey",
          `Unknown configuration key "features.${featureKey}" in /config/ui payload.`,
          CONFIG_SOURCE,
        ),
      );
    }
  }

  const offlinePwa = rawFeatures["offline_pwa"];
  if (typeof offlinePwa !== "boolean") {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "features.offline_pwa" must be a boolean.',
        CONFIG_SOURCE,
      ),
    );
  }

  const liveWsSync = rawFeatures["live_ws_sync"];
  if (typeof liveWsSync !== "boolean") {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "features.live_ws_sync" must be a boolean.',
        CONFIG_SOURCE,
      ),
    );
  }

  const adaptiveMicroPolicy = rawFeatures["adaptive_micro_policy"];
  if (typeof adaptiveMicroPolicy !== "boolean") {
    return err(
      makeError(
        "InvalidConfigField",
        'Field "features.adaptive_micro_policy" must be a boolean.',
        CONFIG_SOURCE,
      ),
    );
  }

  return ok({
    schema_version: 1,
    app_name: appName,
    default_theme: defaultTheme,
    default_weight_unit: defaultWeightUnit,
    offline_cache_version: offlineCacheVersion,
    api_base_path: apiBasePath,
    ws_path: wsPath,
    history_window_x: historyWindowX,
    features: {
      offline_pwa: offlinePwa,
      live_ws_sync: liveWsSync,
      adaptive_micro_policy: adaptiveMicroPolicy,
    },
  });
}

export const uiConfigErrorDisplayMap = createErrorDisplayMap<UiConfigErrorCode>({
  entries: {
    UnknownConfigKey: (error) => ({
      title: "Strict /config/ui Rejection (UnknownConfigKey)",
      message:
        error.message ??
        "An unknown key was detected in /config/ui. Remove unrecognized keys from config/ui.json.",
    }),
    InvalidConfigPayload: (error) => ({
      title: "Invalid /config/ui Payload",
      message: error.message ?? "Server returned a malformed /config/ui payload.",
    }),
    InvalidConfigField: (error) => ({
      title: "Invalid /config/ui Field",
      message: error.message ?? "One or more /config/ui fields failed schema validation.",
    }),
    InvalidConfigJson: (error) => ({
      title: "Malformed /config/ui JSON",
      message: error.message ?? "Could not parse /config/ui response as JSON.",
    }),
    ConfigHttpError: (error) => ({
      title: "Failed to Load /config/ui",
      message: error.message ?? "Server rejected the /config/ui request.",
    }),
    ConfigNetworkError: (error) => ({
      title: "Network Unavailable for /config/ui",
      message: error.message ?? "Unable to reach /config/ui; offline fallback active.",
    }),
  },
  fallback: (error) => ({
    title: `Configuration Error (${error.code})`,
    message: error.message ?? "Unexpected configuration validation failure.",
  }),
});

export async function fetchUiRuntimeConfig(
  endpoint = "/config/ui",
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Result<UiRuntimeConfig, UiConfigError>> {
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      headers: { Accept: "application/json" },
      cache: "no-cache",
    });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Network request failed";
    return err(
      makeError(
        "ConfigNetworkError",
        `Network fetch to ${endpoint} failed: ${detail}`,
        CONFIG_SOURCE,
      ),
    );
  }

  // The proxy answers for a stopped server: that is "unreachable", not a bad config.
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return err(
      makeError(
        "ConfigNetworkError",
        `${endpoint} is unreachable: the gateway returned HTTP ${response.status}.`,
        CONFIG_SOURCE,
      ),
    );
  }

  if (!response.ok) {
    return err(
      makeError(
        "ConfigHttpError",
        `GET ${endpoint} returned HTTP ${response.status} ${response.statusText}.`,
        CONFIG_SOURCE,
      ),
    );
  }

  let bodyText: string;
  try {
    bodyText = await response.text();
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Body read failed";
    return err(
      makeError(
        "ConfigNetworkError",
        `Unable to read ${endpoint} response: ${detail}`,
        CONFIG_SOURCE,
      ),
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText) as unknown;
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Syntax error";
    return err(
      makeError(
        "InvalidConfigJson",
        `Invalid JSON in ${endpoint} response: ${detail}`,
        CONFIG_SOURCE,
      ),
    );
  }

  return validateUiRuntimeConfig(parsed);
}
