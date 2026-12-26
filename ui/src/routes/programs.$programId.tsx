import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { makeCatalogApiError } from "@/api/errorMap";
import type { Program, ProgramWithBalance } from "@/api/types";
import { ProgramBuilder } from "@/components/programs/ProgramBuilder";
import { setJustSavedProgram } from "@/components/programs/savedProgram";
import {
  CatalogErrorAlert,
  formatEnumLabel,
  useCatalogSelector,
} from "@/components/registry/formatters";
import { isCacheFallbackEligible, useCatalogStore } from "@/stores/catalogStore";
import { useShellStore } from "@/stores/shellStore";

const BACK_LINK_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent";

function defaultBackLink(): ReactElement {
  return (
    <a href="/programs" data-testid="back-to-programs-link" className={BACK_LINK_CLASS}>
      ← Back to Programs
    </a>
  );
}

interface OpenedProgram {
  readonly detail: ProgramWithBalance;
  readonly cached: boolean;
  /** Bumped on reload, which starts a fresh builder. */
  readonly generation: number;
}

export interface ProgramDetailViewProps {
  readonly programId: string;
  readonly renderBackLink?: (() => ReactElement) | undefined;
  readonly onSaved?: ((program: Program) => void) | undefined;
}

export function ProgramDetailView({
  programId,
  renderBackLink = defaultBackLink,
  onSaved,
}: ProgramDetailViewProps): ReactElement {
  const catalogStatus = useCatalogSelector((state) => state.catalogStatus);
  const programDetailStatus = useCatalogSelector((state) => state.programDetailStatus);
  const programDetailError = useCatalogSelector((state) => state.programDetailError);
  const activeProgramDetail = useCatalogSelector((state) => state.activeProgramDetail);
  const loadCatalog = useCatalogSelector((state) => state.loadCatalog);
  const loadProgram = useCatalogSelector((state) => state.loadProgram);

  useEffect(() => {
    if (catalogStatus === "idle") {
      void loadCatalog({ includeArchived: true });
    }
  }, [catalogStatus, loadCatalog]);

  /** What the builder started from. A later load replaces it only on request. */
  const [opened, setOpened] = useState<OpenedProgram | null>(null);

  const latestOpen = useRef(0);

  const open = useCallback(
    async (mustBeLive: boolean): Promise<boolean> => {
      latestOpen.current += 1;
      const mine = latestOpen.current;
      const result = await loadProgram(programId);
      if (mine !== latestOpen.current) {
        return false;
      }
      const source = useCatalogStore.getState().programDetailSource;
      if (!result.ok || (mustBeLive && source !== "live")) {
        return false;
      }
      setOpened((prev) => ({
        detail: result.value,
        cached: source === "cache",
        generation: (prev?.generation ?? 0) + 1,
      }));
      // The server answers again, so a cached exercise list can be replaced too.
      if (mustBeLive && useCatalogStore.getState().catalogSource === "cache") {
        void loadCatalog({ includeArchived: true });
      }
      return true;
    },
    [loadCatalog, loadProgram, programId],
  );

  useEffect(() => {
    if (programId.trim().length > 0) {
      void open(false);
    }
  }, [open, programId]);

  const handleRetry = (): void => {
    if (catalogStatus !== "ready") {
      void loadCatalog({ includeArchived: true });
    }
    if (programId.trim().length > 0) {
      void open(false);
    }
  };

  const builderProgram = opened?.detail.program.id === programId ? opened : null;

  // Each time the server answers, retry what could not be loaded. A live program is
  // never touched: it may hold unsaved changes. A saved copy is view-only.
  const serverAnswers = useShellStore((state) => state.serverAnswers);
  const handledAnswers = useRef(serverAnswers);
  const retryKind =
    builderProgram === null ? "error" : builderProgram.cached ? "saved copy" : "none";
  useEffect(() => {
    if (handledAnswers.current === serverAnswers) {
      return;
    }
    handledAnswers.current = serverAnswers;
    const { programDetailError, programDetailStatus } = useCatalogStore.getState();
    if (retryKind === "saved copy") {
      void open(true);
    } else if (
      retryKind === "error" &&
      programDetailStatus === "error" &&
      programDetailError !== null &&
      isCacheFallbackEligible(programDetailError)
    ) {
      void open(false);
    }
  }, [open, retryKind, serverAnswers]);

  // The store follows saves and advances made here.
  const current =
    activeProgramDetail?.program.id === programId ? activeProgramDetail : builderProgram?.detail;

  return (
    <div className="flex flex-col gap-5" data-testid="program-detail-route">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {renderBackLink()}
        {builderProgram !== null && current !== undefined ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {builderProgram.cached ? (
              <span
                data-testid="detail-cached-badge"
                className="rounded-full border border-warning bg-surface-elevated px-2.5 py-1 text-xs font-semibold text-warning"
              >
                Cached Snapshot
              </span>
            ) : null}
            <span className="min-w-0 break-all rounded-full border border-border bg-surface-elevated px-2.5 py-1 font-mono text-xs text-text-muted">
              {current.program.id}
            </span>
            {current.program.activeMesocycle !== undefined ? (
              <span
                data-testid="detail-header-phase-badge"
                className="rounded-full border border-accent bg-surface-elevated px-2.5 py-1 text-xs font-semibold text-accent"
              >
                Phase: {formatEnumLabel(current.program.activeMesocycle.currentPhase)}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {builderProgram !== null && current !== undefined ? (
        <div className="flex flex-col gap-5" data-testid="program-detail-view">
          <section className="rounded-lg border border-border bg-surface p-4 sm:p-6">
            <h1 className="break-words text-2xl font-bold tracking-tight text-text">
              {current.program.name}
            </h1>
            {current.program.goal.length > 0 ? (
              <p className="mt-1 break-words text-sm text-text-muted">{current.program.goal}</p>
            ) : null}
          </section>

          <ProgramBuilder
            key={`${programId}:${builderProgram.generation}`}
            mode="edit"
            initialProgram={builderProgram.detail.program}
            initialPlannedBalance={builderProgram.detail.plannedBalance}
            mesocycles={current.mesocycles}
            cached={builderProgram.cached}
            onLoadLatest={() => open(true)}
            onSaved={(saved) => onSaved?.(saved.program)}
          />
        </div>
      ) : programDetailStatus === "error" && programDetailError?.code === "NOT_FOUND" ? (
        <section
          data-testid="program-detail-not-found"
          className="rounded-lg border border-border bg-surface p-6 text-center"
        >
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-warning">
            Not Found
          </p>
          <h1 className="mt-1 text-xl font-bold text-text">Program Not Found</h1>
          <p className="mx-auto mt-1.5 max-w-md break-words text-sm text-text-muted">
            No program matching <code className="font-mono text-text">{programId}</code> was found.
            It may have been removed or belongs to a different account.
          </p>
          <div className="mt-4 flex justify-center">{renderBackLink()}</div>
        </section>
      ) : programDetailStatus === "error" ? (
        <section data-testid="program-detail-error">
          <CatalogErrorAlert
            error={
              programDetailError ??
              makeCatalogApiError({
                code: "UNKNOWN_ERROR",
                message: "Unable to load this training program.",
                source: "ui.ProgramDetailView",
              })
            }
            onRetry={handleRetry}
            retryLabel="Retry"
          />
        </section>
      ) : (
        <section
          data-testid="program-detail-loading"
          aria-busy="true"
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-6"
        >
          <p className="text-sm font-semibold text-text">Loading program builder…</p>
          <p className="text-xs text-text-muted">
            Fetching split days, exercise slots, active mesocycle, and planned muscle-group balance.
          </p>
          <div className="mt-2 grid gap-3">
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-24 animate-pulse rounded-md border border-border bg-surface-elevated"
                aria-hidden="true"
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function ProgramDetailRouteView(): ReactElement {
  const params = useParams({ strict: false }) as { readonly programId?: string | undefined };
  const programId = params.programId ?? "";
  const navigate = useNavigate();

  return (
    <ProgramDetailView
      programId={programId}
      onSaved={(program) => {
        setJustSavedProgram(program);
        void navigate({ to: "/programs" });
      }}
      renderBackLink={() => (
        <Link to="/programs" data-testid="back-to-programs-link" className={BACK_LINK_CLASS}>
          ← Back to Programs
        </Link>
      )}
    />
  );
}
