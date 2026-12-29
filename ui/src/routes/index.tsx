import { Link } from "@tanstack/react-router";
import { type ReactElement, type ReactNode, useEffect } from "react";
import type { Program, WorkoutSplitDay } from "@/api/types";
import {
  EYEBROW_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "@/components/forms/classes";
import {
  countSets,
  featuredProgram,
  formatSetTarget,
  formatStartingWeight,
  plural,
} from "@/components/programs/planSummary";
import { formatEnumLabel, useCatalogSelector } from "@/components/registry/formatters";
import { useViewportClass } from "@/components/shell/viewportClass";
import { Badge, CONNECTION_TONE, StatusDot } from "@/components/ui/Badge";
import { PageHeader } from "@/components/ui/PageHeader";
import { LIFT_LAB_DB_NAME, LIFT_LAB_DB_SCHEMA_VERSION } from "@/storage/db";
import { selectResolvedExercises } from "@/stores/catalogStore";
import {
  type ConnectionState,
  OFFLINE_TEXT,
  selectConnection,
  useShellStore,
} from "@/stores/shellStore";

function connectionLabel(connection: ConnectionState): string {
  return connection === "online"
    ? "Online"
    : connection === "connecting"
      ? "Connecting…"
      : OFFLINE_TEXT[connection];
}

// -----------------------------------------------------------------------------
// Overview
// -----------------------------------------------------------------------------

const PREVIEW_SLOTS = 4;

/** Without a logged workout the next training day is the first one (plan, decision D-E). */
function firstDay(program: Program): WorkoutSplitDay | undefined {
  return [...program.splitDays].sort((a, b) => a.dayIndex - b.dayIndex)[0];
}

function NextSessionCard({ program }: { readonly program: Program | undefined }): ReactElement {
  const programsStatus = useCatalogSelector((state) => state.programsStatus);
  const masterExercises = useCatalogSelector((state) => state.masterExercises);
  const overlays = useCatalogSelector((state) => state.overlays);
  const equipmentProfiles = useCatalogSelector((state) => state.equipmentProfiles);
  const pinnedNotes = useCatalogSelector((state) => state.pinnedNotes);
  const weightUnit = useShellStore((state) => state.weightUnit);
  const viewport = useViewportClass();

  if (program === undefined) {
    const loading = programsStatus === "idle" || programsStatus === "loading";
    return (
      <section
        data-testid="next-session-card"
        aria-busy={loading}
        className="card flex flex-col items-start gap-3 p-4 sm:p-5 lg:p-6"
      >
        <div>
          <p className={EYEBROW_CLASS}>Up next</p>
          <h2 className="mt-1 text-xl font-bold tracking-tight">
            {loading
              ? "Loading your program…"
              : programsStatus === "error"
                ? "Your programs could not be loaded"
                : "No active program yet"}
          </h2>
          <p className="mt-1 text-xs text-text-muted">
            {loading
              ? "Reading your training plan."
              : programsStatus === "error"
                ? "Open the programs page to see why and try again."
                : "Create a program and set it to active. Its next training day then shows here."}
          </p>
        </div>
        {loading ? (
          <div className="tile h-16 w-full animate-pulse" aria-hidden="true" />
        ) : programsStatus === "error" ? (
          <Link to="/programs" className={PRIMARY_BUTTON_CLASS}>
            Open programs
          </Link>
        ) : (
          <Link to="/programs/new" className={PRIMARY_BUTTON_CLASS}>
            Create Program
          </Link>
        )}
      </section>
    );
  }

  const day = firstDay(program);
  const slots = day?.slots ?? [];
  const nameById = new Map(
    selectResolvedExercises(
      { masterExercises, overlays, equipmentProfiles, pinnedNotes },
      { includeArchived: true },
    ).map((exercise) => [exercise.exerciseRefId, exercise.displayName]),
  );
  const shown = slots.slice(0, PREVIEW_SLOTS);
  const hidden = slots.length - shown.length;

  const actions = (
    <div className="flex w-full items-center gap-2 sm:w-auto">
      <Link
        to="/programs/$programId"
        params={{ programId: program.id }}
        className={SECONDARY_BUTTON_CLASS}
      >
        Edit Split
      </Link>
      <Link to="/workout/today" className={`${PRIMARY_BUTTON_CLASS} max-sm:flex-1`}>
        Start Session
      </Link>
    </div>
  );

  return (
    <section data-testid="next-session-card" className="card p-4 sm:p-5 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className={EYEBROW_CLASS}>
            Up next{day !== undefined ? ` · Split day ${day.dayIndex + 1}` : ""}
          </p>
          <h2 className="mt-1 break-words text-xl font-bold tracking-tight">
            {day?.name ?? "No split days yet"}
          </h2>
          <p className="mt-1 break-words text-xs text-text-muted tabular-nums">
            {program.name} · {plural(slots.length, "exercise")} ·{" "}
            {plural(countSets(slots), "working set")}
          </p>
        </div>
        {viewport !== "mobile" ? actions : null}
      </div>

      {shown.length === 0 ? null : viewport === "mobile" ? (
        <ul className="mt-4 flex flex-wrap gap-1.5">
          {shown.map((slot) => (
            <li key={slot.id} className="max-w-full">
              <Badge className="max-w-full">
                <span className="truncate">{nameById.get(slot.exerciseRefId) ?? "Exercise"}</span>
              </Badge>
            </li>
          ))}
          {hidden > 0 ? (
            <li>
              <Badge>+{hidden} more</Badge>
            </li>
          ) : null}
        </ul>
      ) : (
        <>
          <ul className="mt-5 grid grid-cols-2 gap-2.5 xl:grid-cols-4">
            {shown.map((slot) => {
              const weight = formatStartingWeight(slot, weightUnit);
              return (
                <li key={slot.id} className="tile min-w-0 px-3.5 py-3">
                  <p className="truncate text-xs font-semibold">
                    {nameById.get(slot.exerciseRefId) ?? "Exercise"}
                  </p>
                  <p className="mt-1 text-[11px] text-text-muted tabular-nums-metric">
                    {formatSetTarget(slot)}
                    {weight.length > 0 ? ` · ${weight}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
          {hidden > 0 ? <p className="mt-2.5 text-[11px] text-text-muted">+{hidden} more</p> : null}
        </>
      )}

      {viewport === "mobile" ? <div className="mt-4">{actions}</div> : null}
    </section>
  );
}

/** Working sets per day of the last seven days. Workout logging fills it (Stage 2.3). */
const LOGGED_SETS: readonly number[] = [0, 0, 0, 0, 0, 0, 0];

function WeeklySetsCard({ planned }: { readonly planned: number }): ReactElement {
  const logged = LOGGED_SETS.reduce((sum, sets) => sum + sets, 0);
  const percent = planned > 0 ? Math.min(100, Math.round((logged / planned) * 100)) : 0;
  const highest = Math.max(1, ...LOGGED_SETS);
  return (
    <section data-testid="weekly-sets-card" className="card flex flex-col gap-3 p-4 lg:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-medium text-text-muted">Weekly Working Sets</h2>
        <Badge tone="info">{percent}%</Badge>
      </div>
      <p className="flex items-baseline gap-2 tabular-nums-metric">
        <span className="text-3xl font-bold">{logged}</span>
        <span className="text-xs text-text-muted">/ {planned} planned</span>
      </p>
      <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
        <div className="h-full rounded-full bg-metric" style={{ width: `${percent}%` }} />
      </div>
      <div className="flex h-10 items-end gap-1.5" aria-hidden="true">
        {LOGGED_SETS.map((sets, index) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: always the same seven days
            key={index}
            className={`flex-1 rounded-t ${sets > 0 ? "bg-metric" : "bg-surface-3"}`}
            style={{ height: `${sets > 0 ? Math.max(15, (sets / highest) * 100) : 15}%` }}
          />
        ))}
      </div>
      <p className="text-[11px] text-text-muted">
        {logged > 0 ? "Sets per day, last 7 days" : "No sets logged in the last 7 days"}
      </p>
    </section>
  );
}

function EngineRow({
  label,
  testId,
  children,
}: {
  readonly label: string;
  readonly testId?: string | undefined;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="shrink-0 text-text-muted">{label}</dt>
      <dd
        data-testid={testId}
        className="min-w-0 truncate text-right font-medium tabular-nums-metric"
      >
        {children}
      </dd>
    </div>
  );
}

function LocalFirstEngineCard(): ReactElement {
  const uiConfig = useShellStore((state) => state.uiConfig);
  const configSource = useShellStore((state) => state.configSource);
  const theme = useShellStore((state) => state.theme);
  const weightUnit = useShellStore((state) => state.weightUnit);
  const connection = useShellStore(selectConnection);
  const swStatus = useShellStore((state) => state.swStatus);
  const swCacheVersion = useShellStore((state) => state.swCacheVersion);
  const swCachedAssetCount = useShellStore((state) => state.swCachedAssetCount);
  const hydrated = useShellStore((state) => state.hydrated);
  const storage = useShellStore((state) => state.storageSummary);

  return (
    <section className="card flex flex-col gap-3 p-4 lg:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold">Local-First Engine</h2>
        <Badge tone={hydrated ? "success" : "neutral"}>{hydrated ? "Hydrated" : "Loading"}</Badge>
      </div>
      <div className="flex flex-col divide-y divide-divider text-xs">
        <dl className="flex flex-col gap-2 pb-3">
          <EngineRow label="Server">
            <span
              data-testid="network-state-pill"
              className="inline-flex items-center gap-1.5 font-sans"
            >
              <StatusDot tone={CONNECTION_TONE[connection]} />
              {connectionLabel(connection)}
            </span>
          </EngineRow>
        </dl>
        <dl data-testid="pwa-readiness-card" className="flex flex-col gap-2 py-3">
          <EngineRow label="Service Worker" testId="sw-status-value">
            {swStatus}
          </EngineRow>
          <EngineRow label="Offline files">{swCachedAssetCount} cached</EngineRow>
          <EngineRow label="App version">
            {swCacheVersion ?? uiConfig.offline_cache_version}
          </EngineRow>
        </dl>
        <dl data-testid="dexie-storage-card" className="flex flex-col gap-2 py-3">
          <EngineRow label={`Dexie v${LIFT_LAB_DB_SCHEMA_VERSION} Store`}>
            {storage?.dbName ?? LIFT_LAB_DB_NAME}
          </EngineRow>
          <EngineRow label="Settings / config / queue">
            {storage?.metaCount ?? 0} / {storage?.cachedConfigCount ?? 0} /{" "}
            {storage?.pendingQueueCount ?? 0}
          </EngineRow>
          <EngineRow label="Saved preferences" testId="persisted-preferences-value">
            {theme} / {weightUnit}
          </EngineRow>
        </dl>
        <dl data-testid="runtime-config-card" className="flex flex-col gap-2 pt-3">
          <EngineRow label="Configuration">
            v{uiConfig.schema_version} ·{" "}
            <span data-testid="config-source-badge">{configSource}</span>
          </EngineRow>
          <EngineRow label="WASM Micro-Policy">
            {uiConfig.features.adaptive_micro_policy ? "on" : "off"}
          </EngineRow>
        </dl>
      </div>
    </section>
  );
}

function RecentSessionsCard(): ReactElement {
  return (
    <section data-testid="recent-sessions-card" className="card">
      <div className="flex items-center justify-between gap-2 border-b border-divider px-4 py-3.5 lg:px-5">
        <h2 className={EYEBROW_CLASS}>Recent Sessions</h2>
        <span className="text-[11px] text-text-muted">Last 7 days</span>
      </div>
      <p className="px-4 py-6 text-center text-xs text-text-muted lg:px-5">
        No workouts logged yet. Finished workouts will be listed here.
      </p>
    </section>
  );
}

export function DashboardRouteView(): ReactElement {
  const programs = useCatalogSelector((state) => state.programs);
  const programsStatus = useCatalogSelector((state) => state.programsStatus);
  const catalogStatus = useCatalogSelector((state) => state.catalogStatus);
  const loadCatalog = useCatalogSelector((state) => state.loadCatalog);
  const loadPrograms = useCatalogSelector((state) => state.loadPrograms);

  useEffect(() => {
    if (catalogStatus === "idle") {
      void loadCatalog({ includeArchived: true });
    }
  }, [catalogStatus, loadCatalog]);

  useEffect(() => {
    if (programsStatus === "idle") {
      void loadPrograms({ includeArchived: true });
    }
  }, [programsStatus, loadPrograms]);

  const program = featuredProgram(programs);
  const phase = program?.activeMesocycle?.currentPhase;
  const planned = program?.splitDays.reduce((sum, day) => sum + countSets(day.slots), 0) ?? 0;

  return (
    <div className="flex flex-col gap-5 lg:gap-6" data-testid="shell-dashboard">
      <PageHeader
        title="Overview"
        subtitle={
          program === undefined
            ? "Your training at a glance"
            : `${program.name}${phase !== undefined && phase !== "unspecified" ? ` · ${formatEnumLabel(phase)} phase` : ""}`
        }
        actions={
          <Link to="/programs/new" className={SECONDARY_BUTTON_CLASS}>
            + New Program
          </Link>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-12 lg:grid-rows-[auto_1fr] lg:items-start lg:gap-6">
        <div className="sm:col-span-2 lg:col-span-8">
          <NextSessionCard program={program} />
        </div>
        <div className="contents lg:col-span-4 lg:row-span-2 lg:flex lg:flex-col lg:gap-5">
          <WeeklySetsCard planned={planned} />
          <LocalFirstEngineCard />
        </div>
        <div className="sm:col-span-2 lg:col-span-8">
          <RecentSessionsCard />
        </div>
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Pages that later stages build
// -----------------------------------------------------------------------------

interface PlaceholderModuleProps {
  readonly title: string;
  readonly summary: string;
  readonly planned: readonly string[];
}

function ModulePlaceholderView({ title, summary, planned }: PlaceholderModuleProps): ReactElement {
  return (
    <div className="flex flex-col gap-5" data-testid="module-placeholder">
      <PageHeader title={title} subtitle={summary} />
      <section className="card">
        <div className="flex items-center justify-between gap-2 border-b border-divider px-4 py-3.5 sm:px-5">
          <h2 className={EYEBROW_CLASS}>Planned for this page</h2>
          <Badge>Not built yet</Badge>
        </div>
        <ul className="divide-y divide-divider text-xs">
          {planned.map((item) => (
            <li key={item} className="px-4 py-3.5 sm:px-5">
              {item}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function TodayWorkoutRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      title="Today's Workout"
      summary="Log your training with one hand, also without a signal."
      planned={[
        "Log every set in one row, saved on this phone at once",
        "Rest timer and last session's numbers to compare with",
        "Swap an exercise or skip a day",
        "Upload by itself when the server is back",
      ]}
    />
  );
}

export function AnalyticsRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      title="Analytics"
      summary="See how your strength and training volume develop."
      planned={[
        "Estimated one-rep max and top sets over time",
        "Weekly effective sets per muscle group",
        "Comparison between training cycles",
      ]}
    />
  );
}

export function SyncRouteView(): ReactElement {
  return (
    <ModulePlaceholderView
      title="Offline Queue & Sync"
      summary="What waits on this device, and when it last reached the server."
      planned={[
        "Workouts and skipped days waiting for upload",
        "Items the server refused, with the reason",
        "Sync now, and the time of the last sync",
      ]}
    />
  );
}

export function NotFoundView(): ReactElement {
  return (
    <section data-testid="not-found-view" className="card mx-auto max-w-xl p-6 text-center">
      <p className={EYEBROW_CLASS}>404</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">Page not found</h1>
      <p className="mt-2 text-xs text-text-muted">There is no page at this address.</p>
      <Link to="/" className={`mt-5 ${PRIMARY_BUTTON_CLASS}`}>
        Return to Overview
      </Link>
    </section>
  );
}
