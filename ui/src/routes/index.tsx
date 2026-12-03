import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { LIFT_LAB_DB_NAME, LIFT_LAB_DB_SCHEMA_VERSION } from "@/storage/db";
import { useShellStore } from "@/stores/shellStore";

interface PlaceholderModuleProps {
  readonly phaseLabel: string;
  readonly title: string;
  readonly summary: string;
  readonly deliverables: readonly string[];
}

function ModulePlaceholderView({
  phaseLabel,
  title,
  summary,
  deliverables,
}: PlaceholderModuleProps): ReactElement {
  const online = useShellStore((state) => state.online);
  const weightUnit = useShellStore((state) => state.weightUnit);

  return (
    <section className="flex flex-col gap-5" data-testid="module-placeholder">
      <div className="rounded-lg border border-border bg-surface p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">{phaseLabel}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-text">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm text-text-muted">{summary}</p>

        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <span className="rounded-md border border-border bg-surface-elevated px-2.5 py-1 text-text">
            Shell Status: {online ? "Online" : "Offline"}
          </span>
          <span className="rounded-md border border-border bg-surface-elevated px-2.5 py-1 text-text tabular-nums-metric">
            Active Unit: {weightUnit}
          </span>
        </div>

        <ul className="mt-5 grid gap-2 text-sm text-text-muted sm:grid-cols-2">
          {deliverables.map((item) => (
            <li
              key={item}
              className="flex items-start gap-2 rounded-md border border-border/70 bg-surface-elevated/60 px-3 py-2"
            >
              <span
                className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                aria-hidden="true"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>

        <div className="mt-5">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-md border border-border bg-surface-elevated px-4 text-sm font-semibold text-text transition-colors hover:border-accent hover:text-accent"
          >
            Back to Phase 0 Shell Overview
          </Link>
        </div>
      </div>
    </section>
  );
}

export function DashboardRouteView(): ReactElement {
  const uiConfig = useShellStore((state) => state.uiConfig);
  const configSource = useShellStore((state) => state.configSource);
  const theme = useShellStore((state) => state.theme);
  const resolvedTheme = useShellStore((state) => state.resolvedTheme);
  const weightUnit = useShellStore((state) => state.weightUnit);
  const online = useShellStore((state) => state.online);
  const swStatus = useShellStore((state) => state.swStatus);
  const swCacheVersion = useShellStore((state) => state.swCacheVersion);
  const swCachedAssetCount = useShellStore((state) => state.swCachedAssetCount);
  const hydrated = useShellStore((state) => state.hydrated);
  const storageSummary = useShellStore((state) => state.storageSummary);

  const activeCacheVersion = swCacheVersion ?? uiConfig.offline_cache_version;

  return (
    <div className="flex flex-col gap-5" data-testid="shell-dashboard">
      <section className="rounded-lg border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">
              Phase 0 Offline-First PWA Shell
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-text sm:text-3xl">
              {uiConfig.app_name} Control Deck
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-text-muted">
              Installable standalone shell backed by custom Service Worker caching, Dexie v1 local
              persistence, strict <code className="font-mono text-text">/config/ui</code> schema
              validation, and high-contrast Light/Dark gym themes.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <span
              data-testid="network-state-pill"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-3 py-1.5 text-xs font-semibold text-text"
            >
              <span
                className={`h-2 w-2 rounded-full ${online ? "bg-success" : "bg-warning"}`}
                aria-hidden="true"
              />
              {online ? "Network Online" : "Offline Mode"}
            </span>
            <span
              data-testid="active-preferences-pill"
              className="inline-flex items-center rounded-md border border-border bg-surface-elevated px-3 py-1.5 text-xs font-semibold uppercase text-text tabular-nums-metric"
            >
              {resolvedTheme} • {weightUnit}
            </span>
          </div>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        <article
          data-testid="pwa-readiness-card"
          className="rounded-lg border border-border bg-surface p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-text-muted">
              PWA Service Worker
            </h2>
            <span
              data-testid="sw-status-value"
              className="rounded bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-accent"
            >
              {swStatus}
            </span>
          </div>
          <dl className="mt-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">Cache Key</dt>
              <dd className="font-mono text-xs font-medium text-text">{activeCacheVersion}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">Cached Shell Entries</dt>
              <dd className="font-semibold text-text tabular-nums-metric">{swCachedAssetCount}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">Offline Feature Flag</dt>
              <dd className="font-mono text-xs text-text">
                {uiConfig.features.offline_pwa ? "enabled" : "disabled"}
              </dd>
            </div>
          </dl>
        </article>

        <article
          data-testid="dexie-storage-card"
          className="rounded-lg border border-border bg-surface p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-text-muted">
              Dexie v{LIFT_LAB_DB_SCHEMA_VERSION} Local Store
            </h2>
            <span className="rounded bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-success">
              {hydrated ? "hydrated" : "loading"}
            </span>
          </div>
          <dl className="mt-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">Database</dt>
              <dd className="font-mono text-xs font-medium text-text">
                {storageSummary?.dbName ?? LIFT_LAB_DB_NAME}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">Tables (meta / cfg / queue)</dt>
              <dd className="font-semibold text-text tabular-nums-metric">
                {storageSummary?.metaCount ?? 0} / {storageSummary?.cachedConfigCount ?? 0} /{" "}
                {storageSummary?.pendingQueueCount ?? 0}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">Saved Preferences</dt>
              <dd
                data-testid="persisted-preferences-value"
                className="font-mono text-xs font-medium text-text"
              >
                {theme} / {weightUnit}
              </dd>
            </div>
          </dl>
        </article>

        <article
          data-testid="runtime-config-card"
          className="rounded-lg border border-border bg-surface p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-text-muted">
              Runtime /config/ui
            </h2>
            <span
              data-testid="config-source-badge"
              className="rounded bg-surface-elevated px-2 py-0.5 font-mono text-xs font-semibold text-info"
            >
              {configSource}
            </span>
          </div>
          <dl className="mt-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">Schema / History Window</dt>
              <dd className="font-semibold text-text tabular-nums-metric">
                v{uiConfig.schema_version} • {uiConfig.history_window_x} sessions
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">API / WS Paths</dt>
              <dd className="font-mono text-xs text-text">
                {uiConfig.api_base_path} • {uiConfig.ws_path}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-text-muted">WS Sync / Micro Policy</dt>
              <dd className="font-mono text-xs text-text">
                {String(uiConfig.features.live_ws_sync)} /{" "}
                {String(uiConfig.features.adaptive_micro_policy)}
              </dd>
            </div>
          </dl>
        </article>
      </div>

      <section className="rounded-lg border border-border bg-surface p-5 sm:p-6">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-text-muted">
          Application Routes (Phase 1–3 Workspace Map)
        </h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            {
              to: "/workout/today" as const,
              title: "Today's Workout",
              phase: "Phase 2",
              desc: "One-handed gym logger, rest timer & live set progression.",
            },
            {
              to: "/programs" as const,
              title: "Programs",
              phase: "Phase 1–2",
              desc: "Mesocycle templates, splits & volume targets.",
            },
            {
              to: "/registry" as const,
              title: "Exercise Registry",
              phase: "Phase 1",
              desc: "Canonical lifts, equipment & primary/secondary muscles.",
            },
            {
              to: "/analytics" as const,
              title: "Analytics",
              phase: "Phase 3",
              desc: "uPlot e1RM trajectories, volume & WASM engine parity.",
            },
            {
              to: "/sync" as const,
              title: "Sync & Export",
              phase: "Phase 2–3",
              desc: "Pending IndexedDB queue, WebSocket sync & backup export.",
            },
          ].map((route) => (
            <Link
              key={route.to}
              to={route.to}
              className="flex min-h-24 flex-col justify-between rounded-md border border-border bg-surface-elevated/60 p-3.5 transition-colors hover:border-accent"
            >
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                  {route.phase}
                </span>
                <h3 className="mt-0.5 text-sm font-semibold text-text">{route.title}</h3>
                <p className="mt-1 text-xs text-text-muted">{route.desc}</p>
              </div>
              <span className="mt-3 font-mono text-[11px] text-text-muted">{route.to} →</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

export function TodayWorkoutRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      phaseLabel="Phase 2 — Active Session Module"
      title="Today's Workout"
      summary="Offline-first active training session logger designed for one-handed phone operation in zero-signal gyms."
      deliverables={[
        "Instant set logging backed by Dexie pendingQueue",
        "Rest timers and last-session comparison targets",
        "Plate calculator & kg/lb instant unit conversion",
        "Automatic background sync upon reconnect",
      ]}
    />
  );
}

export function ProgramsRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      phaseLabel="Phase 1–2 — Programming Module"
      title="Training Programs & Mesocycles"
      summary="Structured multi-week mesocycle templates, progression rules, and weekly split scheduling."
      deliverables={[
        "Mesocycle & workout day template authoring",
        "Prescribed rep ranges, RIR targets, and progression bands",
        "Schedule binding to Today's Workout queue",
        "Deterministic export and versioned snapshots",
      ]}
    />
  );
}

export function RegistryRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      phaseLabel="Phase 1 — Domain Catalog Module"
      title="Exercise Registry"
      summary="Canonical exercise definitions, movement patterns, equipment profiles, and muscle volume weighting."
      deliverables={[
        "Searchable exercise catalog with custom lift creation",
        "Primary and secondary muscle contribution weights",
        "Equipment and bilateral/unilateral load rules",
        "Protobuf-backed server synchronization",
      ]}
    />
  );
}

export function AnalyticsRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      phaseLabel="Phase 3 — Performance Analytics Module"
      title="Strength & Volume Analytics"
      summary="High-density desktop analytics powered by C++23 WebAssembly parity kernels and uPlot canvas charts."
      deliverables={[
        "Estimated 1RM and top-set progression curves",
        "Weekly effective sets per muscle group",
        "Rolling history window analysis",
        "Bit-exact C++23 native vs WASM analytics parity",
      ]}
    />
  );
}

export function SyncRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      phaseLabel="Phase 2–3 — Local-First Sync Module"
      title="Offline Queue & Sync"
      summary="Inspect local IndexedDB mutation queues, WebSocket sync health, and full local backup/restore."
      deliverables={[
        "Pending mutation queue visibility & retry controls",
        "Incremental WebSocket synchronization status",
        "JSON/Protobuf full data export and import",
        "Deterministic conflict resolution log",
      ]}
    />
  );
}

export function NotFoundView(): ReactElement {
  return (
    <section
      data-testid="not-found-view"
      className="mx-auto max-w-xl rounded-lg border border-border bg-surface p-6 text-center"
    >
      <p className="font-mono text-xs font-semibold uppercase tracking-wider text-warning">404</p>
      <h1 className="mt-1 text-2xl font-bold text-text">Route Not Found</h1>
      <p className="mt-2 text-sm text-text-muted">
        That path does not match an active Lift Lab view. Return to the main shell overview.
      </p>
      <div className="mt-5">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-semibold text-text-inverse transition-colors hover:bg-accent-hover"
        >
          Return to Overview
        </Link>
      </div>
    </section>
  );
}
