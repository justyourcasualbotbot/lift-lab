import { Link } from "@tanstack/react-router";
import { type ReactElement, useEffect, useRef, useState } from "react";
import type { Result } from "ws-error-typescript";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type { Program, ProgramStatus, ProgramWithBalance } from "@/api/types";
import { DANGER_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { askToDiscard, confirmDiscard } from "@/components/guard/discardPrompt";
import { PROGRAM_BUILDER_SOURCE, ProgramBuilder } from "@/components/programs/ProgramBuilder";
import { peekJustSavedProgram, setJustSavedProgram } from "@/components/programs/savedProgram";
import {
  CatalogErrorAlert,
  formatEnumLabel,
  useCatalogSelector,
} from "@/components/registry/formatters";
import { useCatalogStore } from "@/stores/catalogStore";

export interface ProgramsViewProps {
  readonly initialShowBuilder?: boolean | undefined;
  readonly renderProgramLink?:
    | ((programId: string, label: string, testId: string) => ReactElement)
    | undefined;
}

const PROGRAM_LINK_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover";

function defaultProgramLink(programId: string, label: string, testId: string): ReactElement {
  return (
    <a href={`/programs/${programId}`} data-testid={testId} className={PROGRAM_LINK_CLASS}>
      {label}
    </a>
  );
}

function statusBadgeClass(status: ProgramStatus): string {
  switch (status) {
    case "active":
      return "border-success text-success bg-surface-elevated";
    case "draft":
      return "border-info text-info bg-surface-elevated";
    case "completed":
      return "border-accent text-accent bg-surface-elevated";
    case "archived":
      return "border-warning text-warning bg-surface-elevated";
    case "unspecified":
      return "border-border text-text-muted bg-surface-elevated";
  }
}

function countProgramSlots(program: Program): number {
  let total = 0;
  for (const day of program.splitDays) {
    total += day.slots.length;
  }
  return total;
}

export function ProgramsView({
  initialShowBuilder = false,
  renderProgramLink = defaultProgramLink,
}: ProgramsViewProps): ReactElement {
  const catalogStatus = useCatalogSelector((state) => state.catalogStatus);
  const programsStatus = useCatalogSelector((state) => state.programsStatus);
  const programsError = useCatalogSelector((state) => state.programsError);
  const programsSource = useCatalogSelector((state) => state.programsSource);
  const programs = useCatalogSelector((state) => state.programs);
  const loadCatalog = useCatalogSelector((state) => state.loadCatalog);
  const loadPrograms = useCatalogSelector((state) => state.loadPrograms);

  const mutating = useCatalogSelector((state) => state.mutating);
  const setProgramArchived = useCatalogSelector((state) => state.setProgramArchived);
  const deleteProgram = useCatalogSelector((state) => state.deleteProgram);
  const clearMutationError = useCatalogSelector((state) => state.clearMutationError);

  const [showArchived, setShowArchived] = useState<boolean>(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<CatalogApiError | null>(null);
  const actionResultRef = useRef<HTMLDivElement>(null);
  const actionRunningRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [showBuilder, setShowBuilder] = useState<boolean>(initialShowBuilder);
  const [recentlySaved, setRecentlySaved] = useState<Program | null>(peekJustSavedProgram);
  const savedBannerRef = useRef<HTMLOutputElement>(null);

  // Saving happens at the bottom of a long form, so bring the result into view.
  useEffect(() => {
    setJustSavedProgram(null);
    if (recentlySaved !== null) {
      savedBannerRef.current?.focus();
      savedBannerRef.current?.scrollIntoView?.({ block: "center" });
    }
  }, [recentlySaved]);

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

  const handleRefresh = (): void => {
    void loadCatalog({ includeArchived: true });
    void loadPrograms({ includeArchived: true });
  };

  const handleToggleBuilder = async (): Promise<void> => {
    if (!showBuilder) {
      setShowBuilder(true);
    } else if (await confirmDiscard(PROGRAM_BUILDER_SOURCE)) {
      setShowBuilder(false);
    }
  };

  const handleProgramSaved = (saved: ProgramWithBalance): void => {
    setRecentlySaved(saved.program);
    setShowBuilder(false);
  };

  const archivedCount = programs.filter((program) => program.status === "archived").length;
  const visiblePrograms = showArchived
    ? programs
    : programs.filter((program) => program.status !== "archived");
  // A saved copy on this device cannot be changed.
  const readOnly = programsSource !== "live";

  // The button that was pressed may be gone with its card, so focus goes to the result.
  useEffect(() => {
    if (actionNotice !== null || actionError !== null) {
      actionResultRef.current?.focus();
    }
  }, [actionNotice, actionError]);

  /** Runs one action at a time, also between a click and the render that disables the buttons. */
  const runAction = async (
    action: () => Promise<Result<unknown, CatalogApiError>>,
    notice: string,
  ): Promise<void> => {
    if (actionRunningRef.current) {
      return;
    }
    actionRunningRef.current = true;
    setActionNotice(null);
    setActionError(null);
    setRecentlySaved(null);
    try {
      const res = await action();
      // After leaving the page, the next page shows a failure.
      if (!mountedRef.current) {
        return;
      }
      clearMutationError();
      if (res.ok) {
        setActionNotice(notice);
        return;
      }
      if (res.error.code !== "VERSION_CONFLICT" && res.error.code !== "NOT_FOUND") {
        setActionError(res.error);
        return;
      }
      const reloaded = await loadPrograms({ includeArchived: true });
      const current = reloaded.ok && useCatalogStore.getState().programsSource === "live";
      setActionError({
        ...res.error,
        message: `This program was changed or deleted somewhere else. ${
          current ? "The list is up to date now." : "Refresh the list, then try again."
        }`,
      });
    } finally {
      actionRunningRef.current = false;
    }
  };

  const handleArchive = (program: Program, archived: boolean): Promise<void> =>
    runAction(
      () => setProgramArchived(program, archived),
      !archived
        ? `Restored: ${program.name}`
        : showArchived
          ? `Archived: ${program.name}`
          : `Archived: ${program.name}. Tick "Show archived" to see it.`,
    );

  const handleDelete = async (program: Program): Promise<void> => {
    const confirmed = await askToDiscard({
      title: `Delete "${program.name}"?`,
      body: "This deletes the program with its split days and cycles, for good. You cannot undo it.",
      confirmLabel: "Delete program",
      cancelLabel: "Keep it",
    });
    if (confirmed) {
      await runAction(() => deleteProgram(program), `Deleted: ${program.name}`);
    }
  };

  const sourceLabel =
    programsSource === "live"
      ? "Live Programs"
      : programsSource === "cache"
        ? "Cached Snapshot"
        : programsStatus === "loading" || programsStatus === "idle"
          ? "Loading…"
          : "Unavailable";

  const sourceDotClass =
    programsSource === "live"
      ? "bg-success"
      : programsSource === "cache"
        ? "bg-warning"
        : programsStatus === "error"
          ? "bg-danger"
          : "bg-info";

  return (
    <div className="flex flex-col gap-5" data-testid="programs-view">
      {/* Header Bar */}
      <section className="rounded-lg border border-border bg-surface p-4 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-text">
                Training Programs &amp; Mesocycles
              </h1>
              <span
                data-testid="programs-source-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-xs font-semibold text-text"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${sourceDotClass}`}
                  aria-hidden="true"
                />
                <span>{sourceLabel}</span>
              </span>
            </div>
            <p className="mt-1.5 max-w-2xl text-sm text-text-muted">
              Author multi-week mesocycle plans, split days, and muscle-group-first exercise slots
              with live planned frequency and effective-set guardrails.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="programs-refresh-btn"
              onClick={handleRefresh}
              disabled={programsStatus === "loading"}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
            >
              {programsStatus === "loading" ? "Refreshing…" : "Refresh"}
            </button>

            <button
              type="button"
              data-testid="toggle-new-program-builder"
              aria-expanded={showBuilder}
              onClick={() => {
                void handleToggleBuilder();
              }}
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover"
            >
              {showBuilder ? "Hide Program Builder" : "+ New Program"}
            </button>
          </div>
        </div>
      </section>

      {/* Recently Saved Banner */}
      {recentlySaved !== null && !showBuilder ? (
        <output
          ref={savedBannerRef}
          tabIndex={-1}
          data-testid="program-created-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success bg-surface px-4 py-3 text-sm text-text"
        >
          <div>
            <strong className="font-semibold text-success">Saved:</strong>{" "}
            <span>{recentlySaved.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {renderProgramLink(
              recentlySaved.id,
              "Open Saved Program →",
              "open-created-program-link",
            )}
            <button
              type="button"
              onClick={() => setRecentlySaved(null)}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text hover:border-accent hover:text-accent"
            >
              Dismiss
            </button>
          </div>
        </output>
      ) : null}

      {actionNotice !== null ? (
        <div ref={actionResultRef} tabIndex={-1}>
          <output
            data-testid="program-action-notice"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success bg-surface px-4 py-3 text-sm font-semibold text-text"
          >
            <span className="min-w-0 break-words">{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className={`ml-auto ${SECONDARY_BUTTON_CLASS}`}
            >
              Dismiss
            </button>
          </output>
        </div>
      ) : actionError !== null ? (
        <div ref={actionResultRef} tabIndex={-1}>
          <CatalogErrorAlert
            error={actionError}
            testId="program-action-error"
            onDismiss={() => setActionError(null)}
          />
        </div>
      ) : null}

      {/* Inline New Program Builder */}
      {showBuilder ? (
        <ProgramBuilder
          mode="create"
          onSaved={handleProgramSaved}
          onCancel={() => setShowBuilder(false)}
          renderProgramLink={renderProgramLink}
        />
      ) : null}

      {programsStatus === "ready" && (archivedCount > 0 || showArchived) ? (
        <label
          htmlFor="programs-show-archived"
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 self-end rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text"
        >
          <input
            id="programs-show-archived"
            data-testid="programs-show-archived"
            type="checkbox"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
            className="h-4 w-4 accent-accent"
          />
          <span>Show archived ({archivedCount})</span>
        </label>
      ) : null}

      {/* UX states: loading, error, empty, all archived, populated */}
      {programsStatus === "loading" || programsStatus === "idle" ? (
        <section
          data-testid="programs-loading"
          aria-busy="true"
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-6"
        >
          <p className="text-sm font-semibold text-text">Loading training programs…</p>
          <p className="text-xs text-text-muted">
            Fetching saved programs, split schedules, and active mesocycles.
          </p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {[1, 2].map((item) => (
              <div
                key={item}
                className="h-28 animate-pulse rounded-md border border-border bg-surface-elevated"
                aria-hidden="true"
              />
            ))}
          </div>
        </section>
      ) : programsStatus === "error" ? (
        <section data-testid="programs-error">
          <CatalogErrorAlert
            error={
              programsError ??
              makeCatalogApiError({
                code: "UNKNOWN_ERROR",
                message: "Unable to load training programs.",
                source: "ui.ProgramsView",
              })
            }
            onRetry={handleRefresh}
            retryLabel="Retry"
          />
        </section>
      ) : programs.length === 0 ? (
        <section
          data-testid="programs-empty"
          className="rounded-lg border border-border bg-surface p-6 text-center"
        >
          <h2 className="text-base font-bold text-text">No training programs yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-text-muted">
            Create your first structured program with mesocycle phases, split days, and live
            muscle-group volume guardrails.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              data-testid="empty-new-program-btn"
              onClick={() => setShowBuilder(true)}
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover"
            >
              + New Program
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-4 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent"
            >
              Refresh
            </button>
          </div>
        </section>
      ) : visiblePrograms.length === 0 ? (
        <p
          data-testid="programs-all-archived"
          className="rounded-lg border border-border bg-surface p-6 text-center text-sm text-text-muted"
        >
          All your programs are archived. Tick &ldquo;Show archived&rdquo; to see them.
        </p>
      ) : (
        <ul data-testid="programs-list" className="grid gap-4 md:grid-cols-2">
          {visiblePrograms.map((program) => {
            const archived = program.status === "archived";
            const actionsDisabled = readOnly || mutating || program.version === undefined;
            const slotCount = countProgramSlots(program);
            const activePhase = program.activeMesocycle?.currentPhase;
            return (
              <li
                key={program.id}
                data-testid={`program-card-${program.id}`}
                className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-surface p-4 sm:p-5"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="text-base font-bold text-text">{program.name}</h2>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(program.status)}`}
                      >
                        {formatEnumLabel(program.status)}
                      </span>
                      {activePhase !== undefined && activePhase !== "unspecified" ? (
                        <span
                          data-testid={`program-phase-badge-${program.id}`}
                          className="rounded-full border border-accent bg-surface-elevated px-2 py-0.5 text-[11px] font-semibold text-accent"
                        >
                          Phase: {formatEnumLabel(activePhase)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {program.goal.length > 0 ? (
                    <p className="text-sm text-text-muted">{program.goal}</p>
                  ) : (
                    <p className="text-xs text-text-muted">No goal description provided.</p>
                  )}

                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                    <span className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-text tabular-nums-metric">
                      {program.splitDays.length}{" "}
                      {program.splitDays.length === 1 ? "split day" : "split days"}
                    </span>
                    <span className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-text tabular-nums-metric">
                      {slotCount} {slotCount === 1 ? "exercise slot" : "exercise slots"}
                    </span>
                    <span className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-text tabular-nums-metric">
                      Window: {program.historyWindowX} sessions
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                  {readOnly || program.version === undefined ? (
                    <p className="mr-auto text-xs text-text-muted">
                      {readOnly
                        ? "Saved copy. Connect to the server to archive or delete."
                        : "This copy may be out of date. Refresh to archive or delete."}
                    </p>
                  ) : null}
                  {archived ? (
                    <button
                      type="button"
                      data-testid={`delete-program-${program.id}`}
                      aria-label={`Delete ${program.name}`}
                      disabled={actionsDisabled}
                      onClick={() => {
                        void handleDelete(program);
                      }}
                      className={DANGER_BUTTON_CLASS}
                    >
                      Delete
                    </button>
                  ) : null}
                  <button
                    type="button"
                    data-testid={`archive-program-${program.id}`}
                    aria-label={`${archived ? "Restore" : "Archive"} ${program.name}`}
                    disabled={actionsDisabled}
                    onClick={() => {
                      void handleArchive(program, !archived);
                    }}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    {archived ? "Restore" : "Archive"}
                  </button>
                  {renderProgramLink(program.id, "Open Builder", `open-program-${program.id}`)}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ProgramsRouteView(): ReactElement {
  return (
    <ProgramsView
      renderProgramLink={(programId, label, testId) => (
        <Link
          to="/programs/$programId"
          params={{ programId }}
          data-testid={testId}
          className={PROGRAM_LINK_CLASS}
        >
          {label}
        </Link>
      )}
    />
  );
}
