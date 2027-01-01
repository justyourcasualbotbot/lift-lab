// Pinned notes and setup profiles as the phone shows them: the bundle with the lifter's own
// changes on top.
import type { EquipmentSetupProfile, PinnedNote } from "@/api/types";
import type { HydrationBundle } from "@/api/workoutTypes";
import type { MetadataDeltaRecord } from "@/storage/db";

interface Versioned {
  readonly id: string;
  readonly version: number;
  readonly updatedAtEpochMs: number;
}

const isNewer = (a: Versioned, b: Versioned): boolean =>
  a.version > b.version || (a.version === b.version && a.updatedAtEpochMs >= b.updatedAtEpochMs);

function overlay<T extends Versioned>(downloaded: readonly T[], own: readonly T[]): readonly T[] {
  const rows = new Map(downloaded.map((row) => [row.id, row]));
  for (const row of own) {
    const current = rows.get(row.id);
    if (current === undefined || isNewer(row, current)) {
      rows.set(row.id, row);
    }
  }
  return [...rows.values()];
}

/** Active notes. Refused changes do not count. */
export function mergePinnedNotes(
  bundle: HydrationBundle | null,
  records: readonly MetadataDeltaRecord[],
): readonly PinnedNote[] {
  const own = records.flatMap((record) =>
    record.kind === "pinned_note" && record.status !== "rejected" ? [record.value] : [],
  );
  return overlay(bundle?.pinnedNotes ?? [], own).filter((note) => note.status !== "dismissed");
}

export function mergeEquipmentProfiles(
  bundle: HydrationBundle | null,
  records: readonly MetadataDeltaRecord[],
): readonly EquipmentSetupProfile[] {
  const own = records.flatMap((record) =>
    record.kind === "equipment_profile" && record.status !== "rejected" ? [record.value] : [],
  );
  const merged = overlay(bundle?.equipmentProfiles ?? [], own);
  // As on the server: the default that was set last takes it from the others.
  return merged.map((profile) => {
    const replaced =
      profile.isDefault &&
      own.some(
        (other) =>
          other.isDefault &&
          other.id !== profile.id &&
          other.exerciseRefId === profile.exerciseRefId &&
          other.updatedAtEpochMs > profile.updatedAtEpochMs,
      );
    return replaced ? { ...profile, isDefault: false } : profile;
  });
}

/** The highest version known here, also of a refused change; 0 for a new row. */
export function highestVersion(
  id: string,
  downloaded: readonly Versioned[],
  records: readonly MetadataDeltaRecord[],
): number {
  return [...downloaded, ...records.map((record) => record.value)]
    .filter((row) => row.id === id)
    .reduce((max, row) => Math.max(max, row.version), 0);
}
