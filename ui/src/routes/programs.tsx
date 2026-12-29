import { Link } from "@tanstack/react-router";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Result } from "ws-error-typescript";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type { Program } from "@/api/types";
import {
  CHECK_LABEL_CLASS,
  CHECKBOX_CLASS,
  DESTRUCTIVE_BUTTON_CLASS,
  EYEBROW_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "@/components/forms/classes";
import { askToDiscard } from "@/components/guard/discardPrompt";
import { ProgramPreview } from "@/components/programs/ProgramPreview";
import { featuredProgram, plural } from "@/components/programs/planSummary";
import { peekJustSavedProgram, setJustSavedProgram } from "@/components/programs/savedProgram";
import {
  CatalogErrorAlert,
  formatEnumLabel,
  useCatalogSelector,
} from "@/components/registry/formatters";
import { Badge } from "@/components/ui/Badge";
import { Notice, noticeClass } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useCatalogStore } from "@/stores/catalogStore";

/** A link to one program. The router provides it; tests use a plain anchor. */
export type RenderProgramLink = (
  programId: string,
  label: string,
  testId: string,
  className: string,
) => ReactElement;

export interface ProgramsViewProps {
  readonly renderProgramLink?: RenderProgramLink | undefined;
  readonly renderCreateLink?:
    | ((label: string, testId: string, className: string) => ReactElement)
    | undefined;
}

function defaultProgramLink(
  programId: string,
  label: string,
  testId: string,
  className: string,
): ReactElement {
  return (
    <a href={`/programs/${programId}`} data-testid={testId} className={className}>
      {label}
    </a>
  );
}

function defaultCreateLink(label: string, testId: string, className: string): ReactElement {
  return (
    <a href="/programs/new" data-testid={testId} className={className}>
      {label}
    </a>
  );
}

function countProgramSlots(program: Program): number {
  let total = 0;
  for (const day of program.splitDays) {
    total += day.slots.length;
  }
  return total;
}

export function ProgramsView({
  renderProgramLink = defaultProgramLink,
  renderCreateLink = defaultCreateLink,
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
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

  const archivedCount = programs.filter((program) => program.status === "archived").length;
  const visiblePrograms = showArchived
    ? programs
    : programs.filter((program) => program.status !== "archived");
  const selected =
    visiblePrograms.find((program) => program.id === selectedId) ??
    featuredProgram(visiblePrograms) ??
    visiblePrograms[0];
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

  /** The button that was pressed goes away, so focus moves to what it opened. */
  const handleView = (programId: string): void => {
    flushSync(() => setSelectedId(programId));
    previewRef.current?.querySelector("h2")?.focus({ preventScroll: true });
    previewRef.current?.scrollIntoView?.({ block: "start" });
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

  const sourceTone =
    programsSource === "live"
      ? "success"
      : programsSource === "cache"
        ? "warning"
        : programsStatus === "error"
          ? "danger"
          : "neutral";

  return (
    <div className="flex flex-col gap-5 lg:gap-6" data-testid="programs-view">
      <PageHeader
        title="Programs & Splits"
        badges={
          <Badge testId="programs-source-badge" dot={sourceTone}>
            {sourceLabel}
          </Badge>
        }
        actions={
          <>
            <button
              type="button"
              data-testid="programs-refresh-btn"
              onClick={handleRefresh}
              disabled={programsStatus === "loading"}
              className={SECONDARY_BUTTON_CLASS}
            >
              {programsStatus === "loading" ? "Refreshing…" : "Refresh"}
            </button>
            {renderCreateLink(
              "+ New Program",
              "toggle-new-program-builder",
              SECONDARY_BUTTON_CLASS,
            )}
          </>
        }
      />

      {recentlySaved !== null ? (
        <output
          ref={savedBannerRef}
          tabIndex={-1}
          data-testid="program-created-banner"
          className={`flex flex-wrap items-center justify-between gap-3 ${noticeClass("success")}`}
        >
          <span className="min-w-0 break-words">
            <strong className="font-semibold text-success-text">Saved:</strong> {recentlySaved.name}
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {renderProgramLink(
              recentlySaved.id,
              "Open Saved Program",
              "open-created-program-link",
              PRIMARY_BUTTON_CLASS,
            )}
            <button
              type="button"
              onClick={() => setRecentlySaved(null)}
              className={SECONDARY_BUTTON_CLASS}
            >
              Dismiss
            </button>
          </span>
        </output>
      ) : null}

      {actionNotice !== null ? (
        <div ref={actionResultRef} tabIndex={-1}>
          <Notice
            tone="success"
            testId="program-action-notice"
            className="flex flex-wrap items-center justify-between gap-3 font-semibold"
          >
            <span className="min-w-0 break-words">{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className={`ml-auto ${SECONDARY_BUTTON_CLASS}`}
            >
              Dismiss
            </button>
          </Notice>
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

      {/* UX states: loading, error, empty, all archived, populated */}
      {programsStatus === "loading" || programsStatus === "idle" ? (
        <section
          data-testid="programs-loading"
          aria-busy="true"
          className="card flex flex-col gap-3 p-4 lg:p-5"
        >
          <p className="text-xs font-semibold">Loading training programs…</p>
          {[1, 2].map((item) => (
            <div key={item} className="tile h-20 animate-pulse" aria-hidden="true" />
          ))}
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
        <section data-testid="programs-empty" className="card p-6 text-center">
          <h2 className="text-sm font-bold">No training programs yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-text-muted">
            Plan your training cycle, your split days, and the exercises of each day.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {renderCreateLink("Create Program", "empty-new-program-btn", PRIMARY_BUTTON_CLASS)}
          </div>
        </section>
      ) : (
        <>
          {selected !== undefined ? (
            <div ref={previewRef} className="scroll-mt-32 lg:scroll-mt-8">
              <ProgramPreview
                key={selected.id}
                program={selected}
                action={renderProgramLink(
                  selected.id,
                  "Edit Program",
                  "edit-selected-program",
                  PRIMARY_BUTTON_CLASS,
                )}
              />
            </div>
          ) : null}

          <section aria-labelledby="programs-list-heading" className="card">
            <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-divider px-4 py-1.5 lg:px-5">
              <h2 id="programs-list-heading" className={EYEBROW_CLASS}>
                All Programs
              </h2>
              {archivedCount > 0 || showArchived ? (
                <label
                  htmlFor="programs-show-archived"
                  className={`${CHECK_LABEL_CLASS} -mr-3 text-text-muted`}
                >
                  <input
                    id="programs-show-archived"
                    data-testid="programs-show-archived"
                    type="checkbox"
                    checked={showArchived}
                    onChange={(event) => setShowArchived(event.target.checked)}
                    className={CHECKBOX_CLASS}
                  />
                  <span>Show archived ({archivedCount})</span>
                </label>
              ) : null}
            </div>
            {visiblePrograms.length === 0 ? (
              <p
                data-testid="programs-all-archived"
                className="p-6 text-center text-xs text-text-muted"
              >
                All your programs are archived. Tick &ldquo;Show archived&rdquo; to see them.
              </p>
            ) : (
              <ul data-testid="programs-list" className="divide-y divide-divider">
                {visiblePrograms.map((program) => {
                  const archived = program.status === "archived";
                  const actionsDisabled = readOnly || mutating || program.version === undefined;
                  const activePhase = program.activeMesocycle?.currentPhase;
                  const isSelected = program.id === selected?.id;
                  return (
                    <li
                      key={program.id}
                      data-testid={`program-card-${program.id}`}
                      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3.5 last:rounded-b-card lg:px-5 ${isSelected ? "bg-surface-2 [--tonal:var(--surface-3)]" : ""}`}
                    >
                      <div className="min-w-0 flex-1 basis-60">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="break-words text-sm font-semibold">{program.name}</h3>
                          <Badge tone={program.status === "active" ? "success" : "neutral"}>
                            {formatEnumLabel(program.status)}
                          </Badge>
                          {activePhase !== undefined && activePhase !== "unspecified" ? (
                            <Badge testId={`program-phase-badge-${program.id}`}>
                              Phase: {formatEnumLabel(activePhase)}
                            </Badge>
                          ) : null}
                        </div>
                        {program.goal.length > 0 ? (
                          <p className="mt-1 break-words text-xs">{program.goal}</p>
                        ) : null}
                        <p className="mt-1 text-[11px] text-text-muted tabular-nums">
                          {plural(program.splitDays.length, "split day")} ·{" "}
                          {plural(countProgramSlots(program), "exercise slot")} · History{" "}
                          {plural(program.historyWindowX, "session")}
                        </p>
                        {readOnly || program.version === undefined ? (
                          <p className="mt-1 text-[11px] text-text-muted">
                            {readOnly
                              ? "Saved copy. Connect to the server to archive or delete."
                              : "This copy may be out of date. Refresh to archive or delete."}
                          </p>
                        ) : null}
                      </div>

                      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                        {archived ? (
                          <button
                            type="button"
                            data-testid={`delete-program-${program.id}`}
                            aria-label={`Delete ${program.name}`}
                            disabled={actionsDisabled}
                            onClick={() => {
                              void handleDelete(program);
                            }}
                            className={DESTRUCTIVE_BUTTON_CLASS}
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
                        {!isSelected ? (
                          <button
                            type="button"
                            data-testid={`view-program-${program.id}`}
                            aria-label={`View ${program.name}`}
                            onClick={() => handleView(program.id)}
                            className={SECONDARY_BUTTON_CLASS}
                          >
                            View
                          </button>
                        ) : null}
                        {renderProgramLink(
                          program.id,
                          "Edit",
                          `open-program-${program.id}`,
                          SECONDARY_BUTTON_CLASS,
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function ProgramsRouteView(): ReactElement {
  return (
    <ProgramsView
      renderProgramLink={programLink}
      renderCreateLink={(label, testId, className) => (
        <Link to="/programs/new" data-testid={testId} className={className}>
          {label}
        </Link>
      )}
    />
  );
}

export function programLink(
  programId: string,
  label: string,
  testId: string,
  className: string,
): ReactElement {
  return (
    <Link
      to="/programs/$programId"
      params={{ programId }}
      data-testid={testId}
      className={className}
    >
      {label}
    </Link>
  );
}
