import { type FormEvent, type ReactElement, useState } from "react";
import { type CatalogApiError, makeCatalogApiError } from "@/api/errorMap";
import type {
  EquipmentSetupAttributes,
  EquipmentSetupProfile,
  FieldValidationIssue,
  PinnedNote,
  ResolvedExercise,
  WeightUnit,
} from "@/api/types";
import {
  CatalogErrorAlert,
  createClientId,
  formatLoadIncrement,
  useCatalogSelector,
} from "@/components/registry/formatters";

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
  readonly loadIncrementKg: string;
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
    loadIncrementKg: "2.5",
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
    loadIncrementKg: String(profile.loadIncrementKg),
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

export function EquipmentProfileAccordion({
  exercise,
  weightUnit,
  initialExpanded = false,
  initialProfileError = null,
  initialNoteError = null,
}: EquipmentProfileAccordionProps): ReactElement {
  const saveEquipmentSetupProfile = useCatalogSelector((state) => state.saveEquipmentSetupProfile);
  const upsertPinnedNote = useCatalogSelector((state) => state.upsertPinnedNote);
  const dismissPinnedNote = useCatalogSelector((state) => state.dismissPinnedNote);
  const storeMutating = useCatalogSelector((state) => state.mutating);

  const [expanded, setExpanded] = useState<boolean>(initialExpanded);
  const [draft, setDraft] = useState<ProfileFormDraft>(() =>
    createBlankProfileDraft(exercise.defaultEquipmentProfile !== undefined),
  );
  const [savingProfile, setSavingProfile] = useState<boolean>(false);
  const [profileError, setProfileError] = useState<CatalogApiError | null>(initialProfileError);

  const [noteContent, setNoteContent] = useState<string>("");
  const [savingNote, setSavingNote] = useState<boolean>(false);
  const [dismissingNoteId, setDismissingNoteId] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<CatalogApiError | null>(initialNoteError);

  const safeId = exercise.exerciseRefId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const panelId = `equipment-panel-${safeId}`;

  const defaultProfile = exercise.defaultEquipmentProfile;
  const activeNotes = exercise.activePinnedNotes;

  const summaryText =
    defaultProfile !== undefined
      ? `Default: ${defaultProfile.profileName} · ${formatLoadIncrement(defaultProfile.loadIncrementKg, weightUnit)}`
      : exercise.equipmentProfiles.length > 0
        ? `${exercise.equipmentProfiles.length} setup ${exercise.equipmentProfiles.length === 1 ? "profile" : "profiles"} (no default)`
        : "No setup profile";

  const handleEditProfile = (profile: EquipmentSetupProfile): void => {
    setDraft(createDraftFromProfile(profile));
    setProfileError(null);
  };

  const handleResetProfileDraft = (): void => {
    setDraft(createBlankProfileDraft(exercise.defaultEquipmentProfile !== undefined));
    setProfileError(null);
  };

  const handleSubmitProfile = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const fieldErrors: FieldValidationIssue[] = [];

    const trimmedName = draft.profileName.trim();
    if (trimmedName.length === 0) {
      fieldErrors.push({
        fieldPath: "equipment_setup_profile.profile_name",
        code: "invalid_field",
        message: "Profile name is required.",
      });
    }

    const parsedIncrement = Number(draft.loadIncrementKg);
    if (!Number.isFinite(parsedIncrement) || parsedIncrement <= 0) {
      fieldErrors.push({
        fieldPath: "equipment_setup_profile.load_increment_kg",
        code: "invalid_field",
        message: "Load increment (kg) must be a positive number.",
      });
    }

    let parsedBenchAngle: number | undefined;
    const trimmedAngle = draft.benchAngleDeg.trim();
    if (trimmedAngle.length > 0) {
      const candidate = Number(trimmedAngle);
      if (!Number.isFinite(candidate) || candidate < -90 || candidate > 90) {
        fieldErrors.push({
          fieldPath: "equipment_setup_profile.attributes.bench_angle_deg",
          code: "invalid_field",
          message: "Bench angle must be between -90 and 90 degrees.",
        });
      } else {
        parsedBenchAngle = candidate;
      }
    }

    if (fieldErrors.length > 0) {
      setProfileError(
        makeCatalogApiError({
          code: "INVALID_ARGUMENT",
          message: fieldErrors[0]?.message ?? "Review the equipment profile fields and retry.",
          source: "ui.EquipmentProfileAccordion",
          fieldErrors,
        }),
      );
      return;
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
      customKv: draft.existingCustomKv,
    };

    const payload: EquipmentSetupProfile = {
      id: draft.editingProfileId ?? createClientId("profile"),
      userId: draft.editingProfileUserId,
      exerciseRefId: exercise.exerciseRefId,
      profileName: trimmedName,
      isDefault: draft.isDefault,
      attributes,
      loadIncrementKg: parsedIncrement,
      updatedAtEpochMs: Date.now(),
      version: draft.editingProfileVersion + 1,
    };

    setSavingProfile(true);
    setProfileError(null);
    try {
      const result = await saveEquipmentSetupProfile(payload);
      if (!result.ok) {
        setProfileError(result.error);
        return;
      }
      setDraft(
        createBlankProfileDraft(
          exercise.defaultEquipmentProfile !== undefined || payload.isDefault,
        ),
      );
      setProfileError(null);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSubmitNote = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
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
    try {
      const result = await upsertPinnedNote(payload);
      if (!result.ok) {
        setNoteError(result.error);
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
                  onClick={handleResetProfileDraft}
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
                          onClick={() => handleEditProfile(profile)}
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
                void handleSubmitProfile(event);
              }}
              data-testid={`equipment-profile-form-${exercise.exerciseRefId}`}
              className="mt-3 rounded-md border border-border bg-surface p-3.5"
              noValidate
            >
              <h4 className="text-xs font-semibold uppercase tracking-wider text-text">
                {draft.editingProfileId !== null ? "Edit Setup Profile" : "Add Setup Profile"}
              </h4>

              {profileError !== null ? (
                <div className="mt-2.5">
                  <CatalogErrorAlert
                    error={profileError}
                    testId={`equipment-profile-error-${exercise.exerciseRefId}`}
                    onDismiss={() => setProfileError(null)}
                  />
                </div>
              ) : null}

              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-name-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Profile Name
                  </label>
                  <input
                    id={`profile-name-${safeId}`}
                    data-testid={`profile-name-input-${exercise.exerciseRefId}`}
                    type="text"
                    required
                    value={draft.profileName}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, profileName: event.target.value }))
                    }
                    placeholder="e.g. Home Rack"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-load-increment-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Load Increment (kg)
                  </label>
                  <input
                    id={`profile-load-increment-${safeId}`}
                    data-testid={`profile-increment-input-${exercise.exerciseRefId}`}
                    type="number"
                    step="0.25"
                    min="0.01"
                    required
                    value={draft.loadIncrementKg}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, loadIncrementKg: event.target.value }))
                    }
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text tabular-nums-metric disabled:opacity-60"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`profile-bench-angle-${safeId}`}
                    className="text-xs font-semibold text-text"
                  >
                    Bench Angle (°)
                  </label>
                  <input
                    id={`profile-bench-angle-${safeId}`}
                    data-testid={`profile-bench-angle-input-${exercise.exerciseRefId}`}
                    type="number"
                    step="1"
                    min="-90"
                    max="90"
                    value={draft.benchAngleDeg}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, benchAngleDeg: event.target.value }))
                    }
                    placeholder="e.g. 30"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted tabular-nums-metric disabled:opacity-60"
                  />
                </div>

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
                    value={draft.jHookHeight}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, jHookHeight: event.target.value }))
                    }
                    placeholder="e.g. Hole 14"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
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
                    value={draft.safetyPinSlot}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, safetyPinSlot: event.target.value }))
                    }
                    placeholder="e.g. Hole 7"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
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
                    value={draft.cablePulleyHeight}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, cablePulleyHeight: event.target.value }))
                    }
                    placeholder="e.g. Notch 12"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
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
                    value={draft.seatSlot}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, seatSlot: event.target.value }))
                    }
                    placeholder="e.g. Slot 3"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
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
                    value={draft.attachment}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, attachment: event.target.value }))
                    }
                    placeholder="e.g. MAG Medium"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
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
                    value={draft.gripWidth}
                    disabled={profileDisabled}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, gripWidth: event.target.value }))
                    }
                    placeholder="e.g. Pinky on rings"
                    className="min-h-11 w-full rounded-md border border-border bg-bg px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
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
                  className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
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

            {noteError !== null ? (
              <div className="mt-2.5">
                <CatalogErrorAlert
                  error={noteError}
                  testId={`pinned-note-error-${exercise.exerciseRefId}`}
                  onDismiss={() => setNoteError(null)}
                />
              </div>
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
                void handleSubmitNote(event);
              }}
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
                  value={noteContent}
                  disabled={noteDisabled}
                  onChange={(event) => setNoteContent(event.target.value)}
                  placeholder="e.g. Pause 1s on chest, feet flat"
                  className="min-h-11 w-full rounded-md border border-border bg-surface px-3 text-sm text-text placeholder:text-text-muted disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                data-testid={`submit-note-btn-${exercise.exerciseRefId}`}
                disabled={noteDisabled}
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60"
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
