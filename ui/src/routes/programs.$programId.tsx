import { Link, useParams } from "@tanstack/react-router";
import { type ReactElement, useEffect } from "react";
import { makeCatalogApiError } from "@/api/errorMap";
import { ProgramBuilder } from "@/components/programs/ProgramBuilder";
import {
  CatalogErrorAlert,
  formatEnumLabel,
  useCatalogSelector,
} from "@/components/registry/formatters";

const BACK_LINK_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent";

function defaultBackLink(): ReactElement {
  return (
    <a href="/programs" data-testid="back-to-programs-link" className={BACK_LINK_CLASS}>
      ← Back to Programs
    </a>
  );
}

export interface ProgramDetailViewProps {
  readonly programId: string;
  readonly renderBackLink?: (() => ReactElement) | undefined;
}

export function ProgramDetailView({
  programId,
  renderBackLink = defaultBackLink,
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

  useEffect(() => {
    if (programId.trim().length > 0) {
      void loadProgram(programId);
    }
  }, [loadProgram, programId]);

  const handleRetry = (): void => {
    if (catalogStatus !== "ready") {
      void loadCatalog({ includeArchived: true });
    }
    if (programId.trim().length > 0) {
      void loadProgram(programId);
    }
  };

  const isMatchingProgram =
    activeProgramDetail !== null && activeProgramDetail.program.id === programId;

  return (
    <div className="flex flex-col gap-5" data-testid="program-detail-route">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {renderBackLink()}
        {isMatchingProgram ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-1 font-mono text-xs text-text-muted">
              {activeProgramDetail.program.id}
            </span>
            {activeProgramDetail.program.activeMesocycle !== undefined ? (
              <span
                data-testid="detail-header-phase-badge"
                className="rounded-full border border-accent bg-surface-elevated px-2.5 py-1 text-xs font-semibold text-accent"
              >
                Phase: {formatEnumLabel(activeProgramDetail.program.activeMesocycle.currentPhase)}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {programDetailStatus === "loading" || programDetailStatus === "idle" ? (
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
      ) : programDetailStatus === "error" && programDetailError?.code === "NOT_FOUND" ? (
        <section
          data-testid="program-detail-not-found"
          className="rounded-lg border border-border bg-surface p-6 text-center"
        >
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-warning">
            Not Found
          </p>
          <h1 className="mt-1 text-xl font-bold text-text">Program Not Found</h1>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-text-muted">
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
      ) : !isMatchingProgram ? (
        <section
          data-testid="program-detail-not-found"
          className="rounded-lg border border-border bg-surface p-6 text-center"
        >
          <h1 className="text-xl font-bold text-text">Program Unavailable</h1>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-text-muted">
            Unable to locate program <code className="font-mono text-text">{programId}</code>.
          </p>
          <div className="mt-4 flex justify-center">{renderBackLink()}</div>
        </section>
      ) : (
        <div className="flex flex-col gap-5" data-testid="program-detail-view">
          <section className="rounded-lg border border-border bg-surface p-4 sm:p-6">
            <h1 className="text-2xl font-bold tracking-tight text-text">
              {activeProgramDetail.program.name}
            </h1>
            {activeProgramDetail.program.goal.length > 0 ? (
              <p className="mt-1 text-sm text-text-muted">{activeProgramDetail.program.goal}</p>
            ) : null}
          </section>

          <ProgramBuilder
            key={activeProgramDetail.program.id}
            mode="edit"
            initialProgram={activeProgramDetail.program}
            initialPlannedBalance={activeProgramDetail.plannedBalance}
          />
        </div>
      )}
    </div>
  );
}

export function ProgramDetailRouteView(): ReactElement {
  const params = useParams({ strict: false }) as { readonly programId?: string | undefined };
  const programId = params.programId ?? "";

  return (
    <ProgramDetailView
      programId={programId}
      renderBackLink={() => (
        <Link to="/programs" data-testid="back-to-programs-link" className={BACK_LINK_CLASS}>
          ← Back to Programs
        </Link>
      )}
    />
  );
}
