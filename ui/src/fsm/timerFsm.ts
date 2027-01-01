// Single-button set and rest timer. The state is the list of what happened; phase and
// timings are read from it. So an undo only takes an entry away, and everything after it
// is right again. Measured values come only from two taps: whatever is in doubt (a late
// log, a log without a tap, a changed clock) is left unknown.
//
// There is no clock in here: events that measure time say when they happened.

/** An entry of the list. `start` and `end` are taps. */
export type TimerMark =
  | { readonly type: "start"; readonly setId: string; readonly atEpochMs: number }
  | { readonly type: "end"; readonly atEpochMs: number }
  /** A set got its reps; listed once per set, also when it was timed. */
  | { readonly type: "log"; readonly setId: string; readonly atEpochMs: number }
  | { readonly type: "pause"; readonly atEpochMs: number }
  | { readonly type: "resume"; readonly atEpochMs: number }
  | { readonly type: "off" }
  | { readonly type: "on" };

export interface TimerState {
  readonly marks: readonly TimerMark[];
}

export type TimerEvent =
  /** `setId` is the next set (`selectNextSetId`), if any; only a tap that starts a set uses it. */
  | { readonly type: "tap"; readonly setId: string | undefined; readonly atEpochMs: number }
  /** Takes back the last tap, whether it started or ended a set. */
  | { readonly type: "undo_tap" }
  | { readonly type: "pause"; readonly atEpochMs: number }
  | { readonly type: "resume"; readonly atEpochMs: number }
  /** The set got its reps. Sent again for the same set, it changes nothing. */
  | { readonly type: "set_logged"; readonly setId: string; readonly atEpochMs: number }
  /** The log was a mistake. Not for a field that is empty while it is corrected. */
  | { readonly type: "set_unlogged"; readonly setId: string }
  /** The set was removed or swapped; stops it if it is running. */
  | { readonly type: "set_removed"; readonly setId: string }
  | { readonly type: "turn_off" }
  | { readonly type: "turn_on" };

/** A running or paused measurement. */
export interface Stopwatch {
  /** When it was started, paused, or resumed last. */
  readonly sinceEpochMs: number;
  /** Time counted before `sinceEpochMs`; `null` once the clock went backwards. */
  readonly countedMs: number | null;
  readonly paused: boolean;
}

export type TimerPhase =
  | { readonly mode: "off" }
  | { readonly mode: "idle" }
  | { readonly mode: "set_active"; readonly setId: string; readonly watch: Stopwatch }
  /** `measured`: began with a tap. After a mere log it is a guess, for the display only. */
  | { readonly mode: "resting"; readonly watch: Stopwatch; readonly measured: boolean };

/** What is known about one set. A missing value is unknown. */
export interface TimedSet {
  readonly restBeforeSec?: number;
  readonly setDurationSec?: number;
  /** Ended by a tap, or logged. Such a set cannot be started again. */
  readonly done: boolean;
}

export interface TimerView {
  readonly phase: TimerPhase;
  readonly sets: Readonly<Record<string, TimedSet>>;
}

/** A second tap this soon is the same touch. */
const BOUNCE_MS = 1500;

const startWatch = (atEpochMs: number): Stopwatch => ({
  sinceEpochMs: atEpochMs,
  countedMs: 0,
  paused: false,
});

function countedAt(watch: Stopwatch, atEpochMs: number): number | null {
  if (watch.countedMs === null || atEpochMs < watch.sinceEpochMs) {
    return null;
  }
  return watch.countedMs + (watch.paused ? 0 : atEpochMs - watch.sinceEpochMs);
}

/** Whole seconds, or `undefined` if the time is unknown or rounds to 0. */
function wholeSeconds(watch: Stopwatch, atEpochMs: number): number | undefined {
  const sec = Math.round((countedAt(watch, atEpochMs) ?? 0) / 1000);
  return sec > 0 ? sec : undefined;
}

/** The same phase if it cannot be paused or resumed. */
function withPause(phase: TimerPhase, paused: boolean, atEpochMs: number): TimerPhase {
  if ((phase.mode !== "set_active" && phase.mode !== "resting") || phase.watch.paused === paused) {
    return phase;
  }
  const countedMs = countedAt(phase.watch, atEpochMs);
  return { ...phase, watch: { sinceEpochMs: atEpochMs, countedMs, paused } };
}

/** For a clock that was set back. */
const withUnknownTime = (phase: TimerPhase): TimerPhase =>
  phase.mode === "set_active" || phase.mode === "resting"
    ? { ...phase, watch: { ...phase.watch, countedMs: null } }
    : phase;

/** Phase and timings after everything in the list. */
export function readTimer(state: TimerState): TimerView {
  let phase: TimerPhase = { mode: "idle" };
  /** Another set was logged while this one ran, so it is not clear what was lifted when. */
  let doubtful = false;
  /** The set that the measured rest follows. */
  let lastEnded: string | undefined;
  let lastEpochMs = 0;
  const sets = new Map<string, TimedSet>();

  for (const mark of state.marks) {
    if ("atEpochMs" in mark) {
      if (mark.atEpochMs < lastEpochMs) {
        phase = withUnknownTime(phase);
      }
      lastEpochMs = mark.atEpochMs;
    }
    switch (mark.type) {
      case "start": {
        const rest =
          phase.mode === "resting" && phase.measured
            ? wholeSeconds(phase.watch, mark.atEpochMs)
            : undefined;
        const done = sets.get(mark.setId)?.done === true;
        sets.set(mark.setId, { ...(rest !== undefined ? { restBeforeSec: rest } : {}), done });
        phase = { mode: "set_active", setId: mark.setId, watch: startWatch(mark.atEpochMs) };
        doubtful = false;
        break;
      }
      case "end":
        if (phase.mode === "set_active") {
          const duration = doubtful ? undefined : wholeSeconds(phase.watch, mark.atEpochMs);
          sets.set(phase.setId, {
            ...sets.get(phase.setId),
            ...(duration !== undefined ? { setDurationSec: duration } : {}),
            done: true,
          });
          lastEnded = phase.setId;
          phase = { mode: "resting", watch: startWatch(mark.atEpochMs), measured: true };
        }
        break;
      case "log": {
        if (sets.get(mark.setId)?.done === true) {
          break; // Timed before; its reps came later.
        }
        const running = phase.mode === "set_active" ? phase.setId : undefined;
        if (running !== undefined && running !== mark.setId) {
          // The lifter started that one by a tap, so it goes on, but nothing is sure about it.
          doubtful = true;
          sets.set(running, { done: false });
        } else if (phase.mode !== "off") {
          const ended = lastEnded !== undefined ? sets.get(lastEnded) : undefined;
          if (phase.mode === "resting" && phase.measured && lastEnded !== undefined && ended) {
            // This one may have been lifted in the rest before that set.
            const { restBeforeSec: _, ...rest } = ended;
            sets.set(lastEnded, rest);
          }
          phase = { mode: "resting", watch: startWatch(mark.atEpochMs), measured: false };
        }
        sets.set(mark.setId, { ...sets.get(mark.setId), done: true });
        break;
      }
      case "pause":
      case "resume":
        phase = withPause(phase, mark.type === "pause", mark.atEpochMs);
        break;
      case "off":
        phase = { mode: "off" };
        break;
      case "on":
        phase = { mode: "idle" };
        break;
    }
  }
  return { phase, sets: Object.fromEntries(sets) };
}

const add = (state: TimerState, mark: TimerMark): TimerState => ({
  marks: [...state.marks, mark],
});

const without = (state: TimerState, index: number): TimerState =>
  index < 0 ? state : { marks: state.marks.filter((_, i) => i !== index) };

/** The last tap since the timer was turned on, or -1. */
function lastTapIndex({ marks }: TimerState): number {
  const index = marks.findLastIndex(({ type }) => ["start", "end", "off", "on"].includes(type));
  const type = marks[index]?.type;
  return type === "start" || type === "end" ? index : -1;
}

function tap(state: TimerState, setId: string | undefined, atEpochMs: number): TimerState {
  const last = state.marks[lastTapIndex(state)];
  const sinceLast = last !== undefined && "atEpochMs" in last ? atEpochMs - last.atEpochMs : -1;
  const { phase, sets } = readTimer(state);
  if (phase.mode === "off" || (sinceLast >= 0 && sinceLast < BOUNCE_MS)) {
    return state;
  }
  if (phase.mode === "set_active") {
    return add(state, { type: "end", atEpochMs });
  }
  return setId === undefined || sets[setId]?.done === true
    ? state
    : add(state, { type: "start", setId, atEpochMs });
}

const logIndex = (state: TimerState, setId: string): number =>
  state.marks.findIndex((mark) => mark.type === "log" && mark.setId === setId);

function setLogged(state: TimerState, setId: string, atEpochMs: number): TimerState {
  if (logIndex(state, setId) >= 0) {
    return state;
  }
  const logged = add(state, { type: "log", setId, atEpochMs });
  const before = readTimer(state).phase;
  const after = readTimer(logged).phase;
  // The log makes a paused clock run again. Said in the list, this is still so without the log.
  return "watch" in before && before.watch.paused && "watch" in after && !after.watch.paused
    ? add(add(state, { type: "resume", atEpochMs }), { type: "log", setId, atEpochMs })
    : logged;
}

export function createTimer(on: boolean): TimerState {
  return { marks: on ? [] : [{ type: "off" }] };
}

export function reduceTimer(state: TimerState, event: TimerEvent): TimerState {
  switch (event.type) {
    case "tap":
      return tap(state, event.setId, event.atEpochMs);
    case "undo_tap":
      return without(state, lastTapIndex(state));
    case "pause":
    case "resume": {
      const { phase } = readTimer(state);
      const applies = withPause(phase, event.type === "pause", event.atEpochMs) !== phase;
      return applies ? add(state, event) : state;
    }
    case "set_logged":
      return setLogged(state, event.setId, event.atEpochMs);
    case "set_unlogged":
      return without(state, logIndex(state, event.setId));
    case "set_removed": {
      const { phase } = readTimer(state);
      return phase.mode === "set_active" && phase.setId === event.setId
        ? without(state, lastTapIndex(state))
        : state;
    }
    case "turn_off":
      return readTimer(state).phase.mode === "off" ? state : add(state, { type: "off" });
    case "turn_on":
      return readTimer(state).phase.mode === "off" ? add(state, { type: "on" }) : state;
  }
}

/** The set that the next starting tap names: the first of these that is not done. */
export function selectNextSetId(view: TimerView, setIds: readonly string[]): string | undefined {
  return setIds.find((setId) => view.sets[setId]?.done !== true);
}

/** Time of the running set or rest, for display; `undefined` when nothing runs or is known. */
export function selectElapsedMs(view: TimerView, nowEpochMs: number): number | undefined {
  const { phase } = view;
  return phase.mode === "set_active" || phase.mode === "resting"
    ? (countedAt(phase.watch, nowEpochMs) ?? undefined)
    : undefined;
}

/**
 * For working sets only: a warm-up has no average, as in `lift_core`.
 * @param reps completed reps of all clusters of the set
 */
export function avgRepTimeSec(durationSec: number | undefined, reps: number): number | undefined {
  return durationSec !== undefined && durationSec > 0 && reps > 0 ? durationSec / reps : undefined;
}
