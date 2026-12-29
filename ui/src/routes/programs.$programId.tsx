import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { makeCatalogApiError } from "@/api/errorMap";
import type { Program, ProgramWithBalance } from "@/api/types";
import { SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { ProgramBuilder } from "@/components/programs/ProgramBuilder";
import { setJustSavedProgram } from "@/components/programs/savedProgram";
import {
  CatalogErrorAlert,
  formatEnumLabel,
  useCatalogSelector,
} from "@/components/registry/formatters";
import { Badge } from "@/components/ui/Badge";
import { PageHeader } from "@/components/ui/PageHeader";
import { isCacheFallbackEligible, useCatalogStore } from "@/stores/catalogStore";
import { useShellStore } from "@/stores/shellStore";

function defaultBackLink(): ReactElement {
  return (
    <a href="/programs" data-testid="back-to-programs-link" className={SECONDARY_BUTTON_CLASS}>
      ← Programs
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
      {builderProgram !== null && current !== undefined ? (
        <div className="flex flex-col gap-5" data-testid="program-detail-view">
          <PageHeader
            title={current.program.name}
            subtitle={current.program.goal.length > 0 ? current.program.goal : undefined}
            badges={
              <>
                <Badge tone={current.program.status === "active" ? "success" : "neutral"}>
                  {formatEnumLabel(current.program.status)}
                </Badge>
                {builderProgram.cached ? (
                  <Badge tone="warning" testId="detail-cached-badge">
                    Cached Snapshot
                  </Badge>
                ) : null}
                {current.program.activeMesocycle !== undefined ? (
                  <Badge testId="detail-header-phase-badge">
                    Phase: {formatEnumLabel(current.program.activeMesocycle.currentPhase)}
                  </Badge>
                ) : null}
              </>
            }
            actions={renderBackLink()}
          />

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
        <section data-testid="program-detail-not-found" className="card p-6 text-center">
          <h1 className="text-xl font-bold tracking-tight">Program Not Found</h1>
          <p className="mx-auto mt-1.5 max-w-md break-words text-xs text-text-muted">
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
          className="card flex flex-col gap-3 p-4 lg:p-5"
        >
          <p className="text-xs font-semibold">Loading program…</p>
          {[1, 2, 3].map((row) => (
            <div key={row} className="tile h-20 animate-pulse" aria-hidden="true" />
          ))}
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
        <Link to="/programs" data-testid="back-to-programs-link" className={SECONDARY_BUTTON_CLASS}>
          ← Programs
        </Link>
      )}
    />
  );
}
