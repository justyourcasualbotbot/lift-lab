import { type ReactElement, useEffect, useRef, useState } from "react";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type {
  EquipmentSetupAttributes,
  EquipmentSetupProfile,
  FieldValidationIssue,
  PinnedNote,
  ResolvedExercise,
  WeightUnit,
} from "@/api/types";
import { controlClass } from "@/components/forms/classes";
import { ErrorSummary } from "@/components/forms/ErrorSummary";
import { leaveFieldOnEnter } from "@/components/forms/enterKey";
import {
  BOUNDS,
  formatWeight,
  formatWeightLimit,
  MAX_LOAD_INCREMENT_KG,
  parseDecimal,
  toKg,
} from "@/components/forms/numbers";
import { describedBy, FieldError, TextField } from "@/components/forms/TextField";
import { askToDiscard } from "@/components/guard/discardPrompt";
import {
  CatalogErrorAlert,
  createClientId,
  formatLoadIncrement,
  useCatalogSelector,
} from "@/components/registry/formatters";
import { issueFor, summaryItems, withoutField } from "@/components/registry/registryForm";
import { useUnsavedSource } from "@/pwa/unsavedChanges";

export interface EquipmentProfileAccordionProps {
  readonly exercise: ResolvedExercise;
  readonly weightUnit: WeightUnit;
  readonly initialExpanded?: boolean | undefined;
  readonly initialProfileError?: CatalogApiError | null | undefined;
  readonly initialNoteError?: CatalogApiError | null | undefined;
}

interface ProfileFormDraft {
  readonly editingProfileId: string | null;
  readonly editingProfileUserId: string;
  readonly editingProfileVersion: number;
  readonly existingCustomKv: Readonly<Record<string, string>>;
  readonly profileName: string;
  /** What was typed, in the unit it was typed in; null while untouched. */
  readonly increment: { readonly text: string; readonly unit: WeightUnit } | null;
  /** The stored increment of the profile being edited. */
  readonly storedIncrementKg: number | null;
  readonly isDefault: boolean;
  readonly benchAngleDeg: string;
  readonly jHookHeight: string;
  readonly safetyPinSlot: string;
  readonly cablePulleyHeight: string;
  readonly seatSlot: string;
  readonly attachment: string;
  readonly gripWidth: string;
}

function createBlankProfileDraft(hasDefaultProfile: boolean): ProfileFormDraft {
  return {
    editingProfileId: null,
    editingProfileUserId: "",
    editingProfileVersion: 0,
    existingCustomKv: {},
    profileName: "",
    increment: null,
    storedIncrementKg: null,
    isDefault: !hasDefaultProfile,
    benchAngleDeg: "",
    jHookHeight: "",
    safetyPinSlot: "",
    cablePulleyHeight: "",
    seatSlot: "",
    attachment: "",
    gripWidth: "",
  };
}

function createDraftFromProfile(profile: EquipmentSetupProfile): ProfileFormDraft {
  return {
    editingProfileId: profile.id,
    editingProfileUserId: profile.userId,
    editingProfileVersion: profile.version,
    existingCustomKv: profile.attributes.customKv,
    profileName: profile.profileName,
    increment: null,
    storedIncrementKg: profile.loadIncrementKg,
    isDefault: profile.isDefault,
    benchAngleDeg:
      profile.attributes.benchAngleDeg !== undefined
        ? String(profile.attributes.benchAngleDeg)
        : "",
    jHookHeight: profile.attributes.jHookHeight ?? "",
    safetyPinSlot: profile.attributes.safetyPinSlot ?? "",
    cablePulleyHeight: profile.attributes.cablePulleyHeight ?? "",
    seatSlot: profile.attributes.seatSlot ?? "",
    attachment: profile.attributes.attachment ?? "",
    gripWidth: profile.attributes.gripWidth ?? "",
  };
}

interface SetupAttributeChip {
  readonly label: string;
  readonly value: string;
}

function listConfiguredAttributes(
  attributes: EquipmentSetupAttributes,
): readonly SetupAttributeChip[] {
  const chips: SetupAttributeChip[] = [];
  if (attributes.benchAngleDeg !== undefined) {
    chips.push({ label: "Bench Angle", value: `${attributes.benchAngleDeg}°` });
  }
  if (attributes.jHookHeight !== undefined && attributes.jHookHeight.length > 0) {
    chips.push({ label: "J-Hook", value: attributes.jHookHeight });
  }
  if (attributes.safetyPinSlot !== undefined && attributes.safetyPinSlot.length > 0) {
    chips.push({ label: "Safety Pin", value: attributes.safetyPinSlot });
  }
  if (attributes.cablePulleyHeight !== undefined && attributes.cablePulleyHeight.length > 0) {
    chips.push({ label: "Cable Pulley", value: attributes.cablePulleyHeight });
  }
  if (attributes.seatSlot !== undefined && attributes.seatSlot.length > 0) {
    chips.push({ label: "Seat Slot", value: attributes.seatSlot });
  }
  if (attributes.attachment !== undefined && attributes.attachment.length > 0) {
    chips.push({ label: "Attachment", value: attributes.attachment });
  }
  if (attributes.gripWidth !== undefined && attributes.gripWidth.length > 0) {
    chips.push({ label: "Grip Width", value: attributes.gripWidth });
  }
  return chips;
}

function optionalTrimmed(raw: string): string | undefined {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** A new profile starts at a usual plate step of the shown unit. */
function defaultIncrementKg(unit: WeightUnit): number {
  return toKg(unit === "lb" ? 5 : 2.5, unit);
}

/** The increment to save, or null when the typed text is not a number. */
function readIncrementKg(draft: ProfileFormDraft, unit: WeightUnit): number | null {
  const base = draft.storedIncrementKg ?? defaultIncrementKg(draft.increment?.unit ?? unit);
  // Retyping what was shown keeps the stored value exactly.
  if (
    draft.increment === null ||
    draft.increment.text.trim() === formatWeight(base, draft.increment.unit)
  ) {
    return base;
  }
  const value = parseDecimal(draft.increment.text);
  return value === null ? null : toKg(value, draft.increment.unit);
}

function incrementText(draft: ProfileFormDraft, unit: WeightUnit): string {
  const typed = draft.increment;
  // A readable value typed in the other unit is shown converted.
  if (typed !== null && (typed.unit === unit || parseDecimal(typed.text) === null)) {
    return typed.text;
  }
  const kg = readIncrementKg(draft, unit) ?? defaultIncrementKg(unit);
  return formatWeight(kg, unit);
}

function incrementError(draft: ProfileFormDraft, unit: WeightUnit): string | undefined {
  const kg = readIncrementKg(draft, unit);
  return kg === null || !(kg > 0 && kg <= MAX_LOAD_INCREMENT_KG)
    ? `Enter a number above 0, up to ${formatWeightLimit(MAX_LOAD_INCREMENT_KG, unit)} ${unit}.`
    : undefined;
}

function benchAngleError(text: string): string | undefined {
  const [min, max] = BOUNDS.benchAngleDeg;
  const value = parseDecimal(text);
  return text.trim().length > 0 && (value === null || value < min || value > max)
    ? `Enter an angle from ${min} to ${max}, or leave it empty.`
    : undefined;
}

/** What a save would store, without the parts the server sets. */
function profileContent(draft: ProfileFormDraft, unit: WeightUnit): string {
  return JSON.stringify([
    draft.profileName.trim(),
    readIncrementKg(draft, unit) ?? draft.increment?.text,
    draft.isDefault,
    draft.benchAngleDeg.trim(),
    draft.jHookHeight.trim(),
    draft.safetyPinSlot.trim(),
    draft.cablePulleyHeight.trim(),
    draft.seatSlot.trim(),
    draft.attachment.trim(),
    draft.gripWidth.trim(),
  ]);
}

export function EquipmentProfileAccordion({
  exercise,
  weightUnit,
  initialExpanded = false,
  initialProfileError = null,
  initialNoteError = null,
}: EquipmentProfileAccordionProps): ReactElement {
  const saveEquipmentSetupProfile = useCatalogSelector((state) => state.saveEquipmentSetupProfile);
  const latestEquipmentProfile = useCatalogSelector((state) => state.latestEquipmentProfile);
  const upsertPinnedNote = useCatalogSelector((state) => state.upsertPinnedNote);
  const dismissPinnedNote = useCatalogSelector((state) => state.dismissPinnedNote);
  const clearMutationError = useCatalogSelector((state) => state.clearMutationError);
  const storeMutating = useCatalogSelector((state) => state.mutating);

  const [expanded, setExpanded] = useState<boolean>(initialExpanded);
  const [draft, setDraft] = useState<ProfileFormDraft>(() =>
    createBlankProfileDraft(exercise.defaultEquipmentProfile !== undefined),
  );
  /** The draft as it was opened, to tell whether anything changed. */
  const [baseline, setBaseline] = useState<ProfileFormDraft>(draft);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [keptNewer, setKeptNewer] = useState<"profile" | "note" | null>(null);
  const [profileFailures, setProfileFailures] = useState<number>(0);
  const profileSummaryRef = useRef<HTMLDivElement>(null);
  const [savingProfile, setSavingProfile] = useState<boolean>(false);
  const [profileError, setProfileError] = useState<CatalogApiError | null>(initialProfileError);

  const [noteContent, setNoteContent] = useState<string>("");
  const [savingNote, setSavingNote] = useState<boolean>(false);
  const [dismissingNoteId, setDismissingNoteId] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<CatalogApiError | null>(initialNoteError);
  const noteFieldError = issueFor(noteError, "pinned_note.content");
  const noteInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef<boolean>(false);

  const safeId = exercise.exerciseRefId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const panelId = `equipment-panel-${safeId}`;

  const defaultProfile = exercise.defaultEquipmentProfile;
  const activeNotes = exercise.activePinnedNotes;

  const profileSource = `registry-profile:${exercise.exerciseRefId}`;
  const profileDirty = profileContent(draft, weightUnit) !== profileContent(baseline, weightUnit);
  const noteDirty = noteContent.trim().length > 0;
  useUnsavedSource(profileSource, profileDirty);
  useUnsavedSource(`registry-note:${exercise.exerciseRefId}`, noteDirty);

  const nameId = `profile-name-${safeId}`;
  const incrementId = `profile-load-increment-${safeId}`;
  const angleId = `profile-bench-angle-${safeId}`;
  const profileFieldIds: Readonly<Record<string, string>> = {
    "equipment_setup_profile.profile_name": nameId,
    "equipment_setup_profile.load_increment_kg": incrementId,
    "equipment_setup_profile.attributes.bench_angle_deg": angleId,
  };
  const touch = (field: string): void => setTouched((prev) => new Set(prev).add(field));
  const editProfile = (patch: Partial<ProfileFormDraft>, fieldPath?: string): void => {
    setDraft((prev) => ({ ...prev, ...patch }));
    if (fieldPath !== undefined) {
      setProfileError((prev) => withoutField(prev, fieldPath));
    }
  };
  const nameError =
    issueFor(profileError, "equipment_setup_profile.profile_name") ??
    (touched.has("name") && draft.profileName.trim().length === 0 ? "Enter a name." : undefined);
  const loadIncrementError =
    issueFor(profileError, "equipment_setup_profile.load_increment_kg") ??
    (touched.has("increment") ? incrementError(draft, weightUnit) : undefined);
  const angleError =
    issueFor(profileError, "equipment_setup_profile.attributes.bench_angle_deg") ??
    (touched.has("angle") ? benchAngleError(draft.benchAngleDeg) : undefined);

  useEffect(() => {
    if (profileFailures === 0) {
      return;
    }
    const invalid = document
      .getElementById(panelId)
      ?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (invalid ?? profileSummaryRef.current)?.focus();
  }, [profileFailures, panelId]);

  const summaryText =
    defaultProfile !== undefined
      ? `Default: ${defaultProfile.profileName} · ${formatLoadIncrement(defaultProfile.loadIncrementKg, weightUnit)}`
      : exercise.equipmentProfiles.length > 0
        ? `${exercise.equipmentProfiles.length} setup ${exercise.equipmentProfiles.length === 1 ? "profile" : "profiles"} (no default)`
        : "No setup profile";

  const openDraft = (next: ProfileFormDraft): void => {
    setDraft(next);
    setBaseline(next);
    setTouched(new Set());
    setProfileError(null);
  };

  /** Replacing the form with another profile drops unsaved edits, so ask first. */
  const switchDraft = async (next: ProfileFormDraft): Promise<void> => {
    if (profileDirty && !(await askToDiscard())) {
      return;
    }
    setKeptNewer(null);
    openDraft(next);
  };

  /** One save at a time, also between a click and the render that disables the button. */
  const runOnce = async (work: () => Promise<void>): Promise<void> => {
    if (submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    try {
      await work();
    } finally {
      submittingRef.current = false;
    }
  };

  const submitProfile = async (): Promise<void> => {
    const fieldErrors: FieldValidationIssue[] = [];
    const invalid = (field: string, message: string | undefined): void => {
      if (message !== undefined) {
        fieldErrors.push({
          fieldPath: `equipment_setup_profile.${field}`,
          code: "invalid_field",
          message,
        });
      }
    };

    const trimmedName = draft.profileName.trim();
    invalid("profile_name", trimmedName.length === 0 ? "Enter a name." : undefined);
    const incrementKg = readIncrementKg(draft, weightUnit);
    invalid("load_increment_kg", incrementError(draft, weightUnit));
    invalid("attributes.bench_angle_deg", benchAngleError(draft.benchAngleDeg));
    const parsedBenchAngle = parseDecimal(draft.benchAngleDeg) ?? undefined;

    if (fieldErrors.length > 0 || incrementKg === null) {
      setProfileError(
        makeCatalogApiError({
          code: "INVALID_ARGUMENT",
          message: "Check the fields below.",
          source: "ui.EquipmentProfileAccordion",
          fieldErrors,
        }),
      );
      setProfileFailures((value) => value + 1);
      return;
    }

    // Another tab or device may have saved this profile since it was opened.
    let latest: EquipmentSetupProfile | undefined;
    if (draft.editingProfileId !== null) {
      setSavingProfile(true);
      const checked = await latestEquipmentProfile(draft.editingProfileId);
      // Off while asking, so that focus can go back to the button.
      setSavingProfile(false);
      if (!checked.ok) {
        // Saving unchecked could replace a change without a word.
        setProfileError(checked.error);
        setProfileFailures((value) => value + 1);
        return;
      }
      latest = checked.value;
      const changedElsewhere =
        latest !== undefined &&
        profileContent(createDraftFromProfile(latest), weightUnit) !==
          profileContent(baseline, weightUnit);
      if (
        latest !== undefined &&
        changedElsewhere &&
        !(await askToDiscard({
          title: "This profile was changed somewhere else",
          body: `It was saved as "${latest.profileName}" after you opened it here. Saving now replaces that version with yours.`,
          confirmLabel: "Replace it",
          cancelLabel: "Do not save",
        }))
      ) {
        return;
      }
    }

    const jHookHeight = optionalTrimmed(draft.jHookHeight);
    const safetyPinSlot = optionalTrimmed(draft.safetyPinSlot);
    const cablePulleyHeight = optionalTrimmed(draft.cablePulleyHeight);
    const seatSlot = optionalTrimmed(draft.seatSlot);
    const attachment = optionalTrimmed(draft.attachment);
    const gripWidth = optionalTrimmed(draft.gripWidth);

    const attributes: EquipmentSetupAttributes = {
      ...(parsedBenchAngle !== undefined ? { benchAngleDeg: parsedBenchAngle } : {}),
      ...(jHookHeight !== undefined ? { jHookHeight } : {}),
      ...(safetyPinSlot !== undefined ? { safetyPinSlot } : {}),
      ...(cablePulleyHeight !== undefined ? { cablePulleyHeight } : {}),
      ...(seatSlot !== undefined ? { seatSlot } : {}),
      ...(attachment !== undefined ? { attachment } : {}),
      ...(gripWidth !== undefined ? { gripWidth } : {}),
      customKv: latest?.attributes.customKv ?? draft.existingCustomKv,
    };

    const payload: EquipmentSetupProfile = {
      id: draft.editingProfileId ?? createClientId("profile"),
      userId: draft.editingProfileUserId,
      exerciseRefId: exercise.exerciseRefId,
      profileName: trimmedName,
      isDefault: draft.isDefault,
      attributes,
      loadIncrementKg: incrementKg,
      updatedAtEpochMs: Date.now(),
      version: Math.max(latest?.version ?? 0, draft.editingProfileVersion) + 1,
    };

    setSavingProfile(true);
    setProfileError(null);
    setKeptNewer(null);
    try {
      const result = await saveEquipmentSetupProfile(payload);
      // Shown here, not again in the page banner.
      clearMutationError();
      if (!result.ok) {
        setProfileError(result.error);
        setProfileFailures((value) => value + 1);
        return;
      }
      if (result.keptNewer === true) {
        setKeptNewer("profile");
        openDraft(createDraftFromProfile(result.value));
        return;
      }
      openDraft(
        createBlankProfileDraft(
          exercise.defaultEquipmentProfile !== undefined || payload.isDefault,
        ),
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const submitNote = async (): Promise<void> => {
    const trimmed = noteContent.trim();
    if (trimmed.length === 0) {
      setNoteError(
        makeCatalogApiError({
          code: "INVALID_ARGUMENT",
          message: "Pinned note content must not be empty.",
          source: "ui.EquipmentProfileAccordion",
          fieldErrors: [
            {
              fieldPath: "pinned_note.content",
              code: "invalid_field",
              message: "Enter a note before pinning.",
            },
          ],
        }),
      );
      noteInputRef.current?.focus();
      return;
    }

    const payload: PinnedNote = {
      id: createClientId("note"),
      userId: "",
      exerciseRefId: exercise.exerciseRefId,
      content: trimmed,
      status: "active",
      updatedAtEpochMs: Date.now(),
      version: 1,
    };

    setSavingNote(true);
    setNoteError(null);
    setKeptNewer(null);
    try {
      const result = await upsertPinnedNote(payload);
      clearMutationError();
      if (!result.ok) {
        setNoteError(result.error);
        return;
      }
      if (result.keptNewer === true) {
        // The typed text stays in the box; the list shows the newer note.
        setKeptNewer("note");
        return;
      }
      setNoteContent("");
      setNoteError(null);
    } finally {
      setSavingNote(false);
    }
  };

  const handleDismissNote = async (noteId: string): Promise<void> => {
    setDismissingNoteId(noteId);
    setNoteError(null);
    try {
      const result = await dismissPinnedNote(noteId);
      clearMutationError();
      if (!result.ok) {
        setNoteError(result.error);
      }
    } finally {
      setDismissingNoteId(null);
    }
  };

  const profileDisabled = savingProfile || storeMutating;
  const noteDisabled = savingNote || dismissingNoteId !== null || storeMutating;

  return (
    <div className="mt-3 border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        data-testid={`equipment-toggle-${exercise.exerciseRefId}`}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-elevated px-3 py-2 text-left text-xs font-medium text-text transition-colors hover:border-accent"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            data-testid={`default-profile-chip-${exercise.exerciseRefId}`}
            className="inline-flex items-center rounded border border-border bg-surface px-2 py-0.5 text-xs font-semibold text-text tabular-nums-metric"
          >
            {summaryText}
          </span>
          {profileDirty || noteDirty ? (
            <span className="inline-flex items-center rounded border border-warning bg-surface px-2 py-0.5 text-xs font-semibold text-warning">
              Unsaved changes
            </span>
          ) : null}
          {activeNotes.length > 0 ? (
            <span
              data-testid={`pinned-notes-count-${exercise.exerciseRefId}`}
              className="inline-flex items-center rounded border border-accent bg-surface px-2 py-0.5 text-xs font-semibold text-accent tabular-nums-metric"
            >
              {activeNotes.length} pinned {activeNotes.length === 1 ? "note" : "notes"}
            </span>
          ) : null}
        </span>

        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-accent">
          <span>{expanded ? "Hide Setup & Notes" : "Setup & Notes"}</span>
          <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
        </span>
      </button>

      {expanded ? (
        <div
          id={panelId}
          data-testid={`equipment-panel-${exercise.exerciseRefId}`}
          className="mt-3 flex flex-col gap-5 rounded-md border border-border bg-bg p-3.5 sm:p-4"
        >
          {/* Equipment Setup Profiles */}
          <section aria-label={`Equipment setup profiles for ${exercise.displayName}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                Equipment Setup Profiles ({exercise.equipmentProfiles.length})
              </h3>
              {draft.editingProfileId !== null ? (
                <button
                  type="button"
                  onClick={() => {
                    void switchDraft(
                      createBlankProfileDraft(exercise.defaultEquipmentProfile !== undefined),
                    );
                  }}
                  disabled={profileDisabled}
                  className="inline-flex min-h-11 items-center rounded-md border border-border bg-surface px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
                >
                  Cancel Edit
                </button>
              ) : null}
            </div>

            {exercise.equipmentProfiles.length === 0 ? (
              <p className="mt-2 text-xs text-text-muted">
                No setup profiles saved yet. Add a rack, bench, or cable preset below.
              </p>
            ) : (
              <ul className="mt-2.5 flex flex-col gap-2">
                {exercise.equipmentProfiles.map((profile) => {
                  const attrs = listConfiguredAttributes(profile.attributes);
                  const isEditingThis = draft.editingProfileId === profile.id;

                  return (
                    <li
                      key={profile.id}
                      data-testid={`equipment-profile-item-${profile.id}`}
                      className="rounded-md border border-border bg-surface p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-text">
                              {profile.profileName}
                            </span>
                            {profile.isDefault ? (
                              <span className="rounded bg-accent px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-text-inverse">
                                Default
                              </span>
                            ) : null}
                            <span className="rounded border border-border bg-surface-elevated px-2 py-0.5 text-xs font-medium text-text tabular-nums-metric">
                              {formatLoadIncrement(profile.loadIncrementKg, weightUnit)}
                            </span>
                          </div>

                          {attrs.length > 0 ? (
                            <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                              {attrs.map((attr) => (
                                <div key={attr.label} className="flex items-center gap-1">
                                  <dt className="text-text-muted">{attr.label}:</dt>
                                  <dd className="font-mono font-medium text-text">{attr.value}</dd>
                                </div>
                              ))}
                            </dl>
                          ) : (
                            <p className="mt-1.5 text-xs text-text-muted">
                              No rack, bench, or attachment attributes set.
                            </p>
                          )}
                        </div>

                        <button
                          type="button"
                          data-testid={`edit-profile-btn-${profile.id}`}
                          onClick={() => {
                            void switchDraft(createDraftFromProfile(profile));
                          }}
                          disabled={profileDisabled}
                          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60"
                        >
                          {isEditingThis ? "Editing" : "Edit"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void runOnce(submitProfile);
              }}
              onKeyDown={leaveFieldOnEnter}
              data-testid={`equipment-profile-form-${exercise.exerciseRefId}`}
              className="mt-3 rounded-md border border-border bg-surface p-3.5"
              noValidate
            >
              <h4 className="text-xs font-semibold uppercase tracking-wider text-text">
                {draft.editingProfileId !== null ? "Edit Setup Profile" : "Add Setup Profile"}
              </h4>

              {keptNewer === "profile" ? (
                <p
                  role="status"
                  data-testid={`profile-kept-newer-${exercise.exerciseRefId}`}
                  className="mt-2.5 rounded-md border-2 border-warning bg-bg px-3 py-2 text-sm text-text"
                >
                  A newer version was kept. Your change was not saved. The form now shows the newer
                  version.
                </p>
              ) : null}

              {profileError !== null ? (
                <div className="mt-2.5">
                  {profileError.fieldErrors.length > 0 ? (
                    <ErrorSummary
                      ref={profileSummaryRef}
                      testId={`equipment-profile-error-${exercise.exerciseRefId}`}
                      title="There is a problem"
                      items={summaryItems(profileError.fieldErrors, profileFieldIds)}
                      requestId={profileError.requestId}
                      onDismiss={() => setProfileError(null)}
                    />
                  ) : (
                    <CatalogErrorAlert
                      error={profileError}
                      testId={`equipment-profile-error-${exercise.exerciseRefId}`}
                      onDismiss={() => setProfileError(null)}
                    />
                  )}
                </div>
              ) : null}

              <div className="mt-3 grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <TextField
                  id={nameId}
                  testId={`profile-name-input-${exercise.exerciseRefId}`}
                  label="Profile Name"
                  required
                  value={draft.profileName}
                  disabled={profileDisabled}
                  error={nameError}
                  onBlur={() => touch("name")}
                  onChange={(profileName) =>
                    editProfile({ profileName }, "equipment_setup_profile.profile_name")
                  }
                  placeholder="e.g. Home Rack"
                />

                <TextField
                  id={incrementId}
                  testId={`profile-increment-input-${exercise.exerciseRefId}`}
                  label={`Load Increment (${weightUnit})`}
                  inputMode="decimal"
                  required
                  value={incrementText(draft, weightUnit)}
                  disabled={profileDisabled}
                  error={loadIncrementError}
                  onBlur={() => touch("increment")}
                  onChange={(text) =>
                    editProfile(
                      { increment: { text, unit: weightUnit } },
                      "equipment_setup_profile.load_increment_kg",
                    )
                  }
                />

                <TextField
                  id={angleId}
                  testId={`profile-bench-angle-input-${exercise.exerciseRefId}`}
                  label="Bench Angle (°)"
                  value={draft.benchAngleDeg}
                  disabled={profileDisabled}
                  error={angleError}
                  onBlur={() => touch("angle")}
                  onChange={(benchAngleDeg) =>
                    editProfile(
                      { benchAngleDeg },
                      "equipment_setup_profile.attributes.bench_angle_deg",
                    )
                  }
                  placeholder="e.g. 30"
                />

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-jhook-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    J-Hook Height
                  </label>
                  <input
                    id={`profile-jhook-${safeId}`}
                    data-testid={`profile-jhook-input-${exercise.exerciseRefId}`}
                    type="text"
                    enterKeyHint="done"
                    value={draft.jHookHeight}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, jHookHeight: event.target.value }))
                    }
                    placeholder="e.g. Hole 14"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-safety-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Safety Pin Slot
                  </label>
                  <input
                    id={`profile-safety-${safeId}`}
                    data-testid={`profile-safety-input-${exercise.exerciseRefId}`}
                    type="text"
                    enterKeyHint="done"
                    value={draft.safetyPinSlot}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, safetyPinSlot: event.target.value }))
                    }
                    placeholder="e.g. Hole 7"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-pulley-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Cable Pulley Height
                  </label>
                  <input
                    id={`profile-pulley-${safeId}`}
                    data-testid={`profile-pulley-input-${exercise.exerciseRefId}`}
                    type="text"
                    enterKeyHint="done"
                    value={draft.cablePulleyHeight}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, cablePulleyHeight: event.target.value }))
                    }
                    placeholder="e.g. Notch 12"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-seat-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Seat Slot
                  </label>
                  <input
                    id={`profile-seat-${safeId}`}
                    data-testid={`profile-seat-input-${exercise.exerciseRefId}`}
                    type="text"
                    enterKeyHint="done"
                    value={draft.seatSlot}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, seatSlot: event.target.value }))
                    }
                    placeholder="e.g. Slot 3"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-attachment-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Attachment
                  </label>
                  <input
                    id={`profile-attachment-${safeId}`}
                    data-testid={`profile-attachment-input-${exercise.exerciseRefId}`}
                    type="text"
                    enterKeyHint="done"
                    value={draft.attachment}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, attachment: event.target.value }))
                    }
                    placeholder="e.g. MAG Medium"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-grip-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Grip Width
                  </label>
                  <input
                    id={`profile-grip-${safeId}`}
                    data-testid={`profile-grip-input-${exercise.exerciseRefId}`}
                    type="text"
                    enterKeyHint="done"
                    value={draft.gripWidth}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, gripWidth: event.target.value }))
                    }
                    placeholder="e.g. Pinky on rings"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <label
                  htmlFor={`profile-default-${safeId}`}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-text"
                >
                  <input
                    id={`profile-default-${safeId}`}
                    data-testid={`profile-default-checkbox-${exercise.exerciseRefId}`}
                    type="checkbox"
                    checked={draft.isDefault}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, isDefault: event.target.checked }))
                    }
                    className="h-4 w-4 accent-accent"
                  />
                  <span>Set as default setup profile</span>
                </label>

                <button
                  type="submit"
                  data-testid={`save-profile-btn-${exercise.exerciseRefId}`}
                  disabled={profileDisabled}
                  className="ml-auto inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
                >
                  {savingProfile
                    ? "Saving…"
                    : draft.editingProfileId !== null
                      ? "Update Setup Profile"
                      : "Save Setup Profile"}
                </button>
              </div>
            </form>
          </section>

          {/* Pinned Exercise Notes */}
          <section
            aria-label={`Pinned exercise notes for ${exercise.displayName}`}
            className="border-t border-border pt-4"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted">
              Pinned Exercise Notes ({activeNotes.length})
            </h3>

            {noteError !== null && noteFieldError === undefined ? (
              <div className="mt-2.5">
                <CatalogErrorAlert
                  error={noteError}
                  testId={`pinned-note-error-${exercise.exerciseRefId}`}
                  onDismiss={() => setNoteError(null)}
                />
              </div>
            ) : null}

            {keptNewer === "note" ? (
              <p
                role="status"
                data-testid={`note-kept-newer-${exercise.exerciseRefId}`}
                className="mt-2.5 rounded-md border-2 border-warning bg-bg px-3 py-2 text-sm text-text"
              >
                A newer version was kept. Your change was not saved. The list shows the newer note.
              </p>
            ) : null}

            {activeNotes.length === 0 ? (
              <p className="mt-2 text-xs text-text-muted">
                No active pinned notes. Pin setup cues or form reminders below.
              </p>
            ) : (
              <ul className="mt-2.5 flex flex-col gap-2">
                {activeNotes.map((note) => {
                  const isDismissing = dismissingNoteId === note.id;
                  return (
                    <li
                      key={note.id}
                      data-testid={`pinned-note-item-${note.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm text-text"
                    >
                      <p className="min-w-0 flex-1 break-words text-sm text-text">{note.content}</p>
                      <button
                        type="button"
                        data-testid={`dismiss-note-btn-${note.id}`}
                        disabled={noteDisabled}
                        onClick={() => {
                          void handleDismissNote(note.id);
                        }}
                        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface-elevated px-3 text-xs font-semibold text-text transition-colors hover:border-danger hover:text-danger disabled:opacity-60"
                      >
                        {isDismissing ? "Dismissing…" : "Dismiss"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void runOnce(submitNote);
              }}
              onKeyDown={leaveFieldOnEnter}
              data-testid={`pinned-note-form-${exercise.exerciseRefId}`}
              className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
              noValidate
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label
                  htmlFor={`pinned-note-input-${safeId}`}
                  className="text-xs font-semibold text-text"
                >
                  Add Pinned Note
                </label>
                <input
                  id={`pinned-note-input-${safeId}`}
                  data-testid={`pinned-note-input-${exercise.exerciseRefId}`}
                  type="text"
                  enterKeyHint="done"
                  value={noteContent}
                  disabled={noteDisabled}
                  ref={noteInputRef}
                  aria-invalid={noteFieldError !== undefined}
                  aria-describedby={describedBy(`pinned-note-input-${safeId}`, noteFieldError)}
                  onChange={(event) => {
                    setNoteContent(event.target.value);
                    setNoteError((prev) => withoutField(prev, "pinned_note.content"));
                  }}
                  placeholder="e.g. Pause 1s on chest, feet flat"
                  className={controlClass(noteFieldError !== undefined, "bg-surface")}
                />
                <FieldError id={`pinned-note-input-${safeId}-error`} message={noteFieldError} />
              </div>
              <button
                type="submit"
                data-testid={`submit-note-btn-${exercise.exerciseRefId}`}
                disabled={noteDisabled}
                className="inline-flex min-h-11 shrink-0 items-center justify-center self-end rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {savingNote ? "Saving…" : "Add Pinned Note"}
              </button>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}
