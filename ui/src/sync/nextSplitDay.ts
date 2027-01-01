import type { WorkoutSplitDay } from "@/api/types";
import type { HydrationBundle, ScheduleAdjustment, WorkoutSession } from "@/api/workoutTypes";
import type { LocalRecords } from "@/storage/workoutDb";

export type SessionMark = Pick<WorkoutSession, "splitDayId" | "startedAtEpochMs">;
export type SkipMark = Pick<
  ScheduleAdjustment,
  "plannedSplitDayId" | "createdAtEpochMs" | "resolutionMode"
>;

/** The server leaves out records dated further ahead: they come from a wrong clock. */
const CLOCK_TOLERANCE_MS = 24 * 60 * 60 * 1000;

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The day after the newest record. Same rules as `next_split_day_id` of the server. */
export function nextSplitDayId(
  days: readonly WorkoutSplitDay[],
  session?: SessionMark,
  skip?: SkipMark,
): string | undefined {
  const ordered = [...days].sort((a, b) => a.dayIndex - b.dayIndex || compareText(a.id, b.id));
  const first = ordered[0]?.id;
  const newestSkip =
    skip !== undefined &&
    (session === undefined || skip.createdAtEpochMs > session.startedAtEpochMs)
      ? skip
      : undefined;
  const lastId = newestSkip?.plannedSplitDayId ?? session?.splitDayId;
  const index = ordered.findIndex((day) => day.id === lastId);
  if (index < 0) {
    return first;
  }
  return newestSkip?.resolutionMode === "shift_schedule"
    ? ordered[index]?.id
    : (ordered[index + 1]?.id ?? first);
}

function newest<T>(rows: readonly T[], time: (row: T) => number): T | undefined {
  return rows.reduce<T | undefined>(
    (best, row) => (best === undefined || time(row) >= time(best) ? row : best),
    undefined,
  );
}

/** The next day on the phone: that of the bundle, moved by own records it does not contain yet. */
export function phoneNextSplitDayId(
  bundle: HydrationBundle,
  records: Pick<LocalRecords, "sessions" | "adjustments">,
  nowEpochMs: number,
): string | undefined {
  const { program, nextSplitDayId: downloaded } = bundle;
  const mesocycleId = program?.activeMesocycle?.id;
  if (program === undefined || mesocycleId === undefined) {
    return downloaded;
  }
  const latest = Math.max(nowEpochMs, bundle.hydrationEpochMs) + CLOCK_TOLERANCE_MS;
  const known = [
    ...bundle.recentSessions,
    ...bundle.exerciseHistory.flatMap((history) => history.entries),
  ];
  const knownIds = new Set(known.map((entry) => entry.sessionId));
  const since = known
    .filter((entry) => entry.mesocycleId === mesocycleId && entry.startedAtEpochMs <= latest)
    .reduce((max, entry) => Math.max(max, entry.startedAtEpochMs), 0);
  const counts = (time: number): boolean => time >= since && time <= latest;

  const session = newest(
    records.sessions
      .filter((record) => record.status !== "rejected" && !knownIds.has(record.id))
      .map((record) => record.session)
      .filter((own) => own.mesocycleId === mesocycleId && counts(own.startedAtEpochMs)),
    (own) => own.startedAtEpochMs,
  );
  const skip = newest(
    records.adjustments
      .filter((record) => record.status !== "rejected")
      .map((record) => record.adjustment)
      .filter(
        (own) =>
          own.kind === "skipped_day" &&
          own.mesocycleId === mesocycleId &&
          counts(own.createdAtEpochMs),
      ),
    (own) => own.createdAtEpochMs,
  );
  return session === undefined && skip === undefined
    ? downloaded
    : nextSplitDayId(program.splitDays, session, skip);
}
