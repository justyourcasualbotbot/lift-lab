import { describe, expect, it } from "vitest";
import {
  type AccordionEvent,
  type AccordionState,
  type CardState,
  createAccordion,
  reduceAccordion,
  type SlotState,
  selectNextPendingCardId,
} from "@/fsm/accordionFsm";
import {
  createHistoryLookback,
  type HistoryLookbackEvent,
  type HistoryLookbackState,
  reduceHistoryLookback,
  selectCanEdit,
} from "@/fsm/historyLookbackFsm";
import {
  avgRepTimeSec,
  createTimer,
  readTimer,
  reduceTimer,
  selectElapsedMs,
  selectNextSetId,
  type TimerEvent,
  type TimerState,
} from "@/fsm/timerFsm";

/** Seeded generator (mulberry32), so that a failing sequence can be repeated. */
function random(seed: number) {
  let a = seed;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)] as T;
  return { int, pick };
}

/** Freezes a state, so that a reducer that writes into it throws. */
function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

const slot = (slotId: string, plannedSets = 3, doneSets = 0): SlotState => ({
  slotId,
  plannedSets,
  doneSets,
});

// ---------------------------------------------------------------- accordion

const workout = () =>
  createAccordion([
    { cardId: "squat", slots: [slot("s", 2)] },
    { cardId: "superset", slots: [slot("A", 3), slot("B", 2)] },
    { cardId: "curl", slots: [slot("c", 1)] },
  ]);

/** An event, or one that depends on the state it meets. */
type Step = AccordionEvent | ((state: AccordionState) => AccordionEvent);

const run = (state: AccordionState, ...steps: readonly Step[]): AccordionState =>
  steps.reduce<AccordionState>(
    (current, step) =>
      reduceAccordion(freeze(current), typeof step === "function" ? step(current) : step),
    state,
  );

const card = (state: AccordionState, cardId: string): CardState => {
  const found = state.cards.find((candidate) => candidate.cardId === cardId);
  if (found === undefined) {
    throw new Error(`no card ${cardId}`);
  }
  return found;
};

const statuses = (state: AccordionState) => state.cards.map((c) => c.status);
const open = (cardId: string): AccordionEvent => ({ type: "open", cardId });
const FIRST_SLOT: Readonly<Record<string, string>> = { squat: "s", superset: "A", curl: "c" };
/** Changes the counts of a slot by these steps. */
const change =
  (cardId: string, slotId: string, planned: number, done: number) =>
  (state: AccordionState): AccordionEvent => {
    const found = state.cards
      .find((c) => c.cardId === cardId)
      ?.slots.find((s) => s.slotId === slotId);
    const plannedSets = (found?.plannedSets ?? 0) + planned;
    return {
      type: "set_counts",
      cardId,
      slotId,
      plannedSets,
      doneSets: (found?.doneSets ?? 0) + done,
    };
  };
const log = (cardId: string, slotId = FIRST_SLOT[cardId] ?? "") => change(cardId, slotId, 0, 1);
const undo = (cardId: string, slotId: string) => change(cardId, slotId, 0, -1);
const complete = (cardId: string): AccordionEvent => ({ type: "complete", cardId });

describe("accordionFsm", () => {
  it("starts collapsed and names the first pending card", () => {
    expect(statuses(workout())).toEqual(["pending", "pending", "pending"]);
    expect(selectNextPendingCardId(workout())).toBe("squat");
  });

  it("keeps at most one card open, and puts the left one back to pending", () => {
    const state = run(workout(), open("squat"), open("curl"));
    expect(statuses(state)).toEqual(["pending", "pending", "active"]);
    expect(run(state, open("curl"))).toBe(state);
    expect(run(state, open("nothing"))).toBe(state);
  });

  it("never collapses a card by logging, not even with the last set", () => {
    const state = run(workout(), open("squat"), log("squat"), log("squat"));
    expect(card(state, "squat")).toMatchObject({ status: "active", slots: [slot("s", 2, 2)] });
    expect(run(state, log("squat"))).toBe(state);
  });

  it("counts a set of a card that was closed while it ran, without opening it", () => {
    const state = run(workout(), open("superset"), open("squat"), log("superset", "A"));
    expect(card(state, "superset")).toMatchObject({
      status: "pending",
      activeSlotId: "B",
      slots: [slot("A", 3, 1), slot("B", 2)],
    });
    expect(card(state, "squat").status).toBe("active");
  });

  it("does not change when the same counts are sent again", () => {
    const state = run(workout(), log("squat"));
    expect(run(state, change("squat", "s", 0, 0))).toBe(state);
  });

  it("completes only the open card and opens nothing by itself", () => {
    const state = run(workout(), open("squat"));
    expect(run(state, complete("curl"))).toBe(state);
    const done = run(state, complete("squat"));
    expect(statuses(done)).toEqual(["completed", "pending", "pending"]);
    expect(selectNextPendingCardId(done)).toBe("superset");
    expect(run(done, complete("squat"))).toBe(done);
  });

  it("completes a re-opened card again when the lifter leaves it", () => {
    const done = run(workout(), open("squat"), complete("squat"));
    const reopened = run(done, open("squat"));
    expect(card(reopened, "squat").status).toBe("active");
    expect(card(run(reopened, open("curl")), "squat").status).toBe("completed");
  });

  it("alternates a superset and skips the slot that has all its sets", () => {
    let state = run(workout(), open("superset"));
    const order: string[] = [];
    for (let i = 0; i < 5; i++) {
      const slotId = card(state, "superset").activeSlotId;
      order.push(slotId);
      state = run(state, log("superset", slotId));
    }
    expect(order).toEqual(["A", "B", "A", "B", "A"]);
    expect(card(state, "superset").status).toBe("active");
  });

  it("takes a done set back and points to its slot again", () => {
    const state = run(workout(), open("superset"), log("superset"));
    expect(card(state, "superset").activeSlotId).toBe("B");
    const undone = run(state, undo("superset", "A"));
    expect(card(undone, "superset")).toMatchObject({
      activeSlotId: "A",
      status: "active",
      slots: [slot("A", 3), slot("B", 2)],
    });
    expect(run(undone, undo("superset", "A"))).toBe(undone);
    expect(run(undone, undo("superset", "x"))).toBe(undone);
    // Also on a collapsed card, which stays collapsed.
    const collapsed = run(state, complete("superset"), undo("superset", "A"));
    expect(card(collapsed, "superset")).toMatchObject({
      status: "completed",
      slots: [slot("A", 3), slot("B", 2)],
    });
  });

  it("finds the right turn again after sets in another order or a correction", () => {
    const start = run(workout(), open("superset"));
    expect(card(run(start, log("superset", "B")), "superset").activeSlotId).toBe("A");
    const swapped = run(start, log("superset", "B"), log("superset", "A"));
    expect(card(swapped, "superset").activeSlotId).toBe("A");
    const third = run(swapped, log("superset", "A"), undo("superset", "B"), log("superset", "B"));
    expect(card(third, "superset").activeSlotId).toBe("B");
  });

  it("gives a picked slot its turn back to the one that is behind", () => {
    const pickB: AccordionEvent = { type: "pick_slot", cardId: "superset", slotId: "B" };
    const state = run(workout(), open("superset"), log("superset", "B"), pickB);
    // B has 1 done and is picked; A gets its first one and is still the earlier of the two.
    expect(card(run(state, log("superset", "A")), "superset").activeSlotId).toBe("A");
  });

  it("offers a card with sets left before one that only waits to be completed", () => {
    const squatDone = run(workout(), open("squat"), log("squat"), log("squat"), open("curl"));
    expect(selectNextPendingCardId(squatDone)).toBe("superset");
    const rest = run(squatDone, { type: "remove_card", cardId: "superset" }, complete("curl"));
    expect(selectNextPendingCardId(rest)).toBe("squat");
  });

  it("lets the lifter pick a slot", () => {
    const pick: AccordionEvent = { type: "pick_slot", cardId: "superset", slotId: "B" };
    const state = run(workout(), open("superset"), pick);
    expect(run(state, pick)).toBe(state);
    expect(run(state, { ...pick, slotId: "x" })).toBe(state);
    const logged = run(state, log("superset", "B"));
    expect(card(logged, "superset").slots).toEqual([slot("A", 3), slot("B", 2, 1)]);
    expect(card(logged, "superset").activeSlotId).toBe("A");
    // Also one that has all its sets, to look at them.
    const full = run(workout(), open("superset"), log("superset", "B"), log("superset", "B"), pick);
    expect(card(full, "superset").activeSlotId).toBe("B");
  });

  it("adds and removes cards, and refuses ones it cannot hold", () => {
    const state = workout();
    const add = (cardId: string, ...slots: SlotState[]) =>
      run(state, { type: "add_card", card: { cardId, slots } });
    expect(add("row", slot("r")).cards.at(-1)).toMatchObject({
      cardId: "row",
      status: "pending",
      activeSlotId: "r",
    });
    expect(add("squat", slot("r"))).toBe(state);
    expect(add("row")).toBe(state);
    expect(add("row", slot("r"), slot("r"))).toBe(state);
    expect(add("row", slot("r", 1, 2))).toBe(state);
    expect(add("row", slot("r", 1.5))).toBe(state);
    expect(add("row", slot("r", 1, -1))).toBe(state);
    expect(run(state, { type: "remove_card", cardId: "curl" }).cards).toHaveLength(2);
    expect(run(state, { type: "remove_card", cardId: "nothing" })).toBe(state);
  });

  it("adds, removes, and swaps slots without losing the pointer", () => {
    const state = run(workout(), open("superset"));
    const cardId = "superset";
    const added = run(state, { type: "add_slot", cardId, slot: slot("C") });
    expect(card(added, cardId).slots.map((s) => s.slotId)).toEqual(["A", "B", "C"]);
    expect(run(state, { type: "add_slot", cardId, slot: slot("A") })).toBe(state);

    const removed = run(state, { type: "remove_slot", cardId, slotId: "A" });
    expect(card(removed, cardId).activeSlotId).toBe("B");
    expect(run(removed, { type: "remove_slot", cardId, slotId: "B" })).toBe(removed);
    expect(run(state, { type: "remove_slot", cardId, slotId: "x" })).toBe(state);

    const pickB: AccordionEvent = { type: "pick_slot", cardId, slotId: "B" };
    const withoutB = run(added, pickB, { type: "remove_slot", cardId, slotId: "B" });
    expect(card(withoutB, cardId).activeSlotId).toBe("C");
    // The pointer stays where it is while its slot has sets left.
    expect(
      card(run(state, pickB, { type: "add_slot", cardId, slot: slot("D") }), cardId),
    ).toMatchObject({ activeSlotId: "B" });

    const swapped = run(state, { type: "swap_slot", cardId, slotId: "A", slot: slot("Z") });
    expect(card(swapped, cardId).activeSlotId).toBe("Z");
    expect(card(swapped, cardId).slots).toEqual([slot("Z"), slot("B", 2)]);
    expect(run(state, { type: "swap_slot", cardId, slotId: "A", slot: slot("B") })).toBe(state);
    expect(run(state, { type: "swap_slot", cardId, slotId: "x", slot: slot("Z") })).toBe(state);
  });

  it("adds and removes sets, and moves the pointer off a finished slot", () => {
    const cardId = "superset";
    const state = run(workout(), open(cardId), log(cardId));
    const more = run(state, change(cardId, "A", 1, 0));
    expect(card(more, cardId).slots[0]).toEqual(slot("A", 4, 1));
    const fewer = run(state, change(cardId, "B", -2, 0));
    expect(card(fewer, cardId).activeSlotId).toBe("A");
    // Removing a done set does not call the lifter back to its slot.
    const removed = run(state, change(cardId, "A", -1, -1));
    expect(card(removed, cardId).slots[0]).toEqual(slot("A", 2, 0));
    expect(card(removed, cardId).activeSlotId).toBe("B");
    expect(run(state, change(cardId, "B", 0, -1))).toBe(state);
    expect(run(state, change(cardId, "x", 1, 0))).toBe(state);
  });

  it("holds its invariants under random events", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 100; seed++) {
      const r = random(seed);
      const cardIds = ["squat", "superset", "curl", "x", "y"];
      const slotIds = ["s", "A", "B", "c", "n", "m"];
      const newSlot = () => slot(r.pick(slotIds), r.int(0, 3), r.int(0, 1));
      let state = workout();
      for (let turn = 0; turn < 300; turn++) {
        const cardId = r.pick(cardIds);
        const slotId = r.pick(slotIds);
        // Opening and logging are what a workout mostly does.
        const step = r.pick<Step>([
          open(cardId),
          open(cardId),
          log(cardId, slotId),
          log(cardId, slotId),
          log(cardId, r.pick(["s", "A", "B", "c"])),
          complete(cardId),
          undo(cardId, slotId),
          { type: "pick_slot", cardId, slotId },
          { type: "add_card", card: { cardId, slots: [newSlot(), newSlot()] } },
          { type: "remove_card", cardId },
          { type: "add_slot", cardId, slot: newSlot() },
          { type: "remove_slot", cardId, slotId },
          { type: "swap_slot", cardId, slotId, slot: newSlot() },
          change(cardId, slotId, 1, 0),
          change(cardId, slotId, -1, 0),
          change(cardId, slotId, -1, -1),
        ]);
        const before = state;
        const event = typeof step === "function" ? step(state) : step;
        state = reduceAccordion(freeze(state), event);
        if (state !== before) {
          seen.add(event.type);
        }
        const where = `seed ${seed}, step ${turn}, ${JSON.stringify(event)}`;

        expect(statuses(state).filter((s) => s === "active").length, where).toBeLessThanOrEqual(1);
        expect(new Set(state.cards.map((c) => c.cardId)).size, where).toBe(state.cards.length);
        for (const current of state.cards) {
          const ids = current.slots.map((s) => s.slotId);
          expect(new Set(ids).size, where).toBe(ids.length);
          expect(ids, where).toContain(current.activeSlotId);
          for (const s of current.slots) {
            expect(Number.isInteger(s.plannedSets) && Number.isInteger(s.doneSets)).toBe(true);
            expect(s.doneSets, where).toBeGreaterThanOrEqual(0);
            expect(s.doneSets, where).toBeLessThanOrEqual(s.plannedSets);
          }
          if (current.status !== "active") {
            expect(current.completedBefore, where).toBe(current.status === "completed");
          }
          const old = before.cards.find((c) => c.cardId === current.cardId);
          if (old !== undefined && !["open", "complete"].includes(event.type)) {
            expect(current.status, where).toBe(old.status);
          }
          // After its slots changed, the pointer is not left on a finished slot.
          if (old !== undefined && old.slots !== current.slots) {
            const pointed = current.slots.find((s) => s.slotId === current.activeSlotId);
            const left = (s: SlotState) => s.doneSets < s.plannedSets;
            expect(pointed && left(pointed), where).toBe(current.slots.some(left));
          }
        }
        expect(JSON.parse(JSON.stringify(state)), where).toStrictEqual(state);
      }
    }
    expect(seen.size).toBe(9);
  });
});

// ---------------------------------------------------------------- timer

const tap = (atSec: number, setId = "1"): TimerEvent => ({
  type: "tap",
  setId,
  atEpochMs: atSec * 1000,
});
const pause = (atSec: number): TimerEvent => ({ type: "pause", atEpochMs: atSec * 1000 });
const resume = (atSec: number): TimerEvent => ({ type: "resume", atEpochMs: atSec * 1000 });
const logged = (atSec: number, setId = "1"): TimerEvent => ({
  type: "set_logged",
  setId,
  atEpochMs: atSec * 1000,
});
const unlogged = (setId: string): TimerEvent => ({ type: "set_unlogged", setId });
const removed = (setId: string): TimerEvent => ({ type: "set_removed", setId });
const undoTap: TimerEvent = { type: "undo_tap" };
const off: TimerEvent = { type: "turn_off" };
const on: TimerEvent = { type: "turn_on" };

const next = (state: TimerState, ...events: readonly TimerEvent[]): TimerState =>
  events.reduce((current, event) => reduceTimer(freeze(current), event), state);
const timer = (...events: readonly TimerEvent[]): TimerState => next(createTimer(true), ...events);
const view = (...events: readonly TimerEvent[]) => readTimer(timer(...events));

const running = (atSec: number) => ({ sinceEpochMs: atSec * 1000, countedMs: 0, paused: false });

describe("timerFsm", () => {
  it("cycles idle, set, rest, set with one button", () => {
    expect(view().phase).toStrictEqual({ mode: "idle" });
    expect(view(tap(10)).phase).toStrictEqual({
      mode: "set_active",
      setId: "1",
      watch: running(10),
    });
    expect(view(tap(10), tap(50))).toStrictEqual({
      phase: { mode: "resting", watch: running(50), measured: true },
      sets: { "1": { setDurationSec: 40, done: true } },
    });
    expect(view(tap(10), tap(50), tap(170, "2"), tap(200, "3")).sets).toStrictEqual({
      "1": { setDurationSec: 40, done: true },
      "2": { restBeforeSec: 120, setDurationSec: 30, done: true },
    });
  });

  it("changes no time when a timed set is logged, however late", () => {
    const sets = { "1": { setDurationSec: 40, done: true } };
    expect(view(tap(10), tap(50), logged(60)).sets).toStrictEqual(sets);
    const state = timer(tap(10), tap(50), tap(170, "2"), logged(180), tap(200), logged(300, "2"));
    expect(next(state, logged(310, "2"))).toBe(state);
    expect(readTimer(next(state, tap(320, "3"))).sets).toMatchObject({
      "1": { setDurationSec: 40 },
      "2": { restBeforeSec: 120, setDurationSec: 30 },
      "3": { restBeforeSec: 120 },
    });
  });

  it("does not guess a duration or a rest from a log without an end tap", () => {
    const state = timer(tap(10), tap(50), tap(100, "2"), logged(200, "2"));
    expect(readTimer(state)).toStrictEqual({
      phase: { mode: "resting", watch: running(200), measured: false },
      sets: { "1": { setDurationSec: 40, done: true }, "2": { restBeforeSec: 50, done: true } },
    });
    expect(readTimer(next(state, tap(300, "3"))).sets["3"]).toStrictEqual({ done: false });
  });

  it("shows a new rest after a set that was not started, and measures nothing from it", () => {
    expect(view(logged(5))).toStrictEqual({
      phase: { mode: "resting", watch: running(5), measured: false },
      sets: { "1": { done: true } },
    });
    // Nobody knows whether set 2 was lifted before or after the tap at 40.
    const sets = view(tap(0), tap(40), logged(240, "2"), logged(245), tap(360, "3")).sets;
    expect(sets).toStrictEqual({
      "1": { setDurationSec: 40, done: true },
      "2": { done: true },
      "3": { done: false },
    });
    // It runs, also when the old one was paused.
    expect(view(tap(0), tap(40), pause(50), logged(90, "2")).phase).toMatchObject({
      watch: running(90),
    });
  });

  it("doubts the rest before a timed set when an untimed one is logged after it", () => {
    const { sets } = view(tap(0, "A1"), tap(40), tap(360, "A2"), tap(400), logged(410, "B1"));
    expect(sets).toStrictEqual({
      A1: { setDurationSec: 40, done: true },
      A2: { setDurationSec: 40, done: true },
      B1: { done: true },
    });
  });

  it("leaves a running set unknown when another one is logged meanwhile", () => {
    const state = timer(tap(0, "A1"), tap(40), tap(200, "A2"), logged(210, "B1"));
    expect(readTimer(state).phase).toMatchObject({ mode: "set_active", setId: "A2" });
    const later = next(state, tap(250, "x"), tap(360, "B2"), tap(400));
    expect(readTimer(later).sets).toStrictEqual({
      A1: { setDurationSec: 40, done: true },
      A2: { done: true },
      B1: { done: true },
      // From the two taps after it.
      B2: { restBeforeSec: 110, setDurationSec: 40, done: true },
    });
  });

  it("names the next set to start, counting timed sets that are not logged", () => {
    const ids = ["1", "2", "3"];
    expect(selectNextSetId(view(), ids)).toBe("1");
    expect(selectNextSetId(view(tap(0), tap(40)), ids)).toBe("2");
    expect(selectNextSetId(view(tap(0), tap(40), logged(90, "2")), ids)).toBe("3");
    expect(selectNextSetId(view(logged(1), logged(2, "2"), logged(3, "3")), ids)).toBeUndefined();
  });

  it("never starts a finished set again", () => {
    const state = timer(tap(0), tap(40));
    expect(next(state, tap(100, "1"))).toBe(state);
  });

  it("ends a running set also when there is no next one, and starts nothing then", () => {
    const end: TimerEvent = { type: "tap", setId: undefined, atEpochMs: 40_000 };
    const state = next(timer(tap(0)), end);
    expect(readTimer(state).sets["1"]).toStrictEqual({ setDurationSec: 40, done: true });
    expect(next(state, { ...end, atEpochMs: 90_000 })).toBe(state);
  });

  it("takes two quick taps for one", () => {
    const started = timer(tap(0), tap(40), tap(160, "2"));
    expect(next(started, tap(161.4, "3"))).toBe(started);
    const ended = next(started, tap(200, "3"));
    expect(next(ended, tap(200.2, "3"))).toBe(ended);
    expect(next(ended, tap(201.5, "3"))).not.toBe(ended);
    expect(readTimer(next(ended, tap(320, "3"))).sets).toMatchObject({
      "2": { restBeforeSec: 120, setDurationSec: 40 },
      "3": { restBeforeSec: 120 },
    });
    // Also with a log between them.
    const loggedBetween = next(ended, logged(200.5, "2"));
    expect(next(loggedBetween, tap(201, "3"))).toBe(loggedBetween);
    // A clock that was set back does not block the button.
    expect(next(ended, tap(100, "3"))).not.toBe(ended);
  });

  it("takes back a start or an end, as if it had not happened", () => {
    const resting = timer(tap(0), tap(40));
    expect(next(resting, tap(160, "2"), undoTap)).toStrictEqual(resting);
    const active = next(resting, tap(160, "2"));
    expect(next(active, tap(170), undoTap)).toStrictEqual(active);
    expect(next(timer(), undoTap)).toStrictEqual(timer());
    expect(next(active, undoTap, undoTap, undoTap, undoTap)).toStrictEqual(timer());
    // What was measured before the timer was turned off stays.
    const again = next(resting, off, on);
    expect(next(again, undoTap)).toBe(again);
  });

  it("stops a running set that was removed", () => {
    const resting = timer(tap(0), tap(40));
    const state = next(resting, tap(160, "2"), removed("2"));
    expect(state).toStrictEqual(resting);
    expect(readTimer(next(state, tap(300, "x"), tap(340, "y"))).sets["x"]).toStrictEqual({
      restBeforeSec: 260,
      setDurationSec: 40,
      done: true,
    });
    expect(next(resting, removed("1"))).toBe(resting);
    const other = timer(tap(0));
    expect(next(other, removed("2"))).toBe(other);
  });

  it("takes a log back together with everything that followed from it", () => {
    const sets = (...events: readonly TimerEvent[]) => view(tap(0), tap(40), ...events).sets;
    expect(sets(logged(100, "2"), unlogged("2"), tap(160, "2"))["2"]).toStrictEqual({
      restBeforeSec: 120,
      done: false,
    });
    // Noticed only after the next start, and several logs in another order.
    expect(sets(logged(100, "2"), tap(160, "3"), unlogged("2"))["3"]?.restBeforeSec).toBe(120);
    expect(
      sets(logged(100, "2"), logged(110, "3"), unlogged("2"), unlogged("3"), tap(160, "3"))["3"]
        ?.restBeforeSec,
    ).toBe(120);
    // The set was still running.
    expect(view(tap(0), logged(10), unlogged("1"), tap(40)).sets["1"]).toStrictEqual({
      setDurationSec: 40,
      done: true,
    });
    // A timed set was lifted, whatever its reps were.
    expect(sets(logged(50), unlogged("1"))["1"]).toStrictEqual({ setDurationSec: 40, done: true });
    // Its log counts when the tap is taken back.
    expect(sets(logged(50), undoTap)["1"]).toStrictEqual({ done: true });
    const resting = timer(tap(0), tap(40));
    expect(next(resting, unlogged("9"))).toBe(resting);
  });

  it("leaves paused time out of every duration", () => {
    expect(view(tap(0), pause(10), resume(100), tap(105)).sets["1"]?.setDurationSec).toBe(15);
    expect(
      view(tap(0), tap(10), pause(20), resume(80), tap(90, "2")).sets["2"]?.restBeforeSec,
    ).toBe(20);
    // A tap while paused ends the set at the time counted so far.
    const stopped = view(tap(0), pause(10), tap(100));
    expect(stopped.sets["1"]?.setDurationSec).toBe(10);
    expect(stopped.phase).toMatchObject({ watch: running(100) });
    expect(view(tap(0), tap(10), pause(20), logged(30)).phase).toMatchObject({
      watch: { paused: true, countedMs: 10_000 },
    });
  });

  it("leaves paused time out also after an undo", () => {
    const rest = (...events: readonly TimerEvent[]) =>
      view(tap(0), tap(40), ...events, tap(240, "2")).sets["2"]?.restBeforeSec;
    expect(rest(logged(100, "2"), pause(110), resume(210), unlogged("2"))).toBe(100);
    expect(rest(tap(100, "2"), pause(110), resume(210), removed("2"))).toBe(100);
    expect(
      view(tap(0), logged(10), pause(15), resume(115), unlogged("1"), tap(140)).sets["1"],
    ).toStrictEqual({ setDurationSec: 40, done: true });
    // The mistaken log made the clock run again.
    expect(rest(pause(50), logged(60, "2"), unlogged("2"))).toBe(190);
    expect(view(tap(0), pause(10), logged(20), unlogged("1"), tap(60)).sets["1"]).toStrictEqual({
      setDurationSec: 50,
      done: true,
    });
    expect(view(tap(0), tap(40), tap(100, "2"), pause(110), undoTap).phase).toMatchObject({
      watch: { paused: true, countedMs: 70_000 },
    });
  });

  it("ignores events that do not apply", () => {
    const idle = timer();
    const active = timer(tap(0));
    const paused = timer(tap(0), pause(1));
    const disabled = timer(off);
    expect(readTimer(createTimer(false)).phase).toStrictEqual({ mode: "off" });
    for (const event of [pause(1), resume(1), on, undoTap]) {
      expect(next(idle, event)).toBe(idle);
    }
    expect(next(active, resume(1))).toBe(active);
    expect(next(active, on)).toBe(active);
    expect(next(paused, pause(2))).toBe(paused);
    for (const event of [tap(1), pause(1), resume(1), removed("1"), undoTap, off]) {
      expect(next(disabled, event)).toBe(disabled);
    }
  });

  it("keeps what was measured when turned off, and measures nothing while off", () => {
    const state = timer(tap(0), tap(40), tap(100, "2"), off);
    expect(readTimer(state)).toStrictEqual({
      phase: { mode: "off" },
      sets: {
        "1": { setDurationSec: 40, done: true },
        "2": { restBeforeSec: 60, done: false },
      },
    });
    const later = next(state, logged(130, "2"), logged(200, "3"));
    expect(readTimer(later)).toMatchObject({
      phase: { mode: "off" },
      sets: { "2": { restBeforeSec: 60, done: true }, "3": { done: true } },
    });
    expect(readTimer(next(later, on, tap(300, "4"))).sets["4"]).toStrictEqual({ done: false });
  });

  it("rounds to whole seconds", () => {
    expect(view(tap(0), tap(10.6)).sets["1"]?.setDurationSec).toBe(11);
    // Almost all of it paused: unknown, never 0.
    expect(view(tap(0), pause(0.2), tap(60)).sets["1"]).toStrictEqual({ done: true });
  });

  it("knows nothing after the clock went backwards, but the set is done", () => {
    const unknown = { "1": { done: true } };
    expect(view(tap(100), tap(50)).sets).toStrictEqual(unknown);
    expect(view(tap(0), tap(100), tap(50, "2")).sets["2"]).toStrictEqual({ done: false });
    // Only a log shows it.
    expect(view(tap(0), tap(100), logged(50), tap(200, "2")).sets["2"]).toStrictEqual({
      done: false,
    });
    // Backwards during a pause, although the end lies after the start again.
    expect(view(tap(100), pause(110), resume(105), tap(200)).sets).toStrictEqual(unknown);
    expect(view(tap(100), pause(90), resume(120), tap(200)).sets).toStrictEqual(unknown);
    expect(view(tap(100), pause(110), tap(105)).sets).toStrictEqual(unknown);
  });

  it("shows the elapsed time of a set or a rest", () => {
    const resting = timer(tap(0), tap(40));
    expect(selectElapsedMs(readTimer(resting), 65_000)).toBe(25_000);
    expect(selectElapsedMs(readTimer(next(resting, pause(50))), 65_000)).toBe(10_000);
    expect(selectElapsedMs(readTimer(resting), 39_000)).toBeUndefined();
    expect(selectElapsedMs(view(), 1)).toBeUndefined();
  });

  it("averages the rep time only when it is known", () => {
    expect(avgRepTimeSec(30, 8)).toBe(3.75);
    expect(avgRepTimeSec(undefined, 8)).toBeUndefined();
    expect(avgRepTimeSec(0, 8)).toBeUndefined();
    expect(avgRepTimeSec(30, 0)).toBeUndefined();
  });

  it("only ever reports the unpaused time between two taps, in random workouts", () => {
    const seen = new Set<string>();
    let measured = 0;
    /** Unpaused milliseconds between two marks, with a pause flag of its own. */
    const between = (marks: TimerState["marks"], from: number, to: number): number => {
      let total = 0;
      let paused = false;
      for (let i = from; i < to; i++) {
        const mark = marks[i];
        if (mark?.type === "pause") {
          paused = true;
        } else if (mark?.type === "resume") {
          paused = false;
        }
        const at = (m: typeof mark) => (m !== undefined && "atEpochMs" in m ? m.atEpochMs : 0);
        total += paused ? 0 : at(marks[i + 1]) - at(mark);
      }
      return total;
    };
    const ids = ["1", "2", "3", "4", "5", "6"];
    for (let seed = 1; seed <= 400; seed++) {
      const r = random(seed);
      let state = createTimer(true);
      let now = 1_000_000;
      for (let step = 0; step < 40; step++) {
        now += r.int(0, 90_000);
        const atEpochMs = now;
        const setId = r.pick(ids);
        const proper = selectNextSetId(readTimer(state), ids) ?? "7";
        const event = r.pick<TimerEvent>([
          { type: "tap", setId: proper, atEpochMs },
          { type: "tap", setId: proper, atEpochMs },
          { type: "tap", setId: proper, atEpochMs },
          { type: "tap", setId, atEpochMs },
          { type: "pause", atEpochMs },
          { type: "resume", atEpochMs },
          { type: "set_logged", setId, atEpochMs },
          { type: "set_unlogged", setId },
          r.int(0, 2) === 0 ? undoTap : { type: "set_removed", setId },
          r.int(0, 3) === 0 ? off : on,
        ]);
        const before = state;
        state = reduceTimer(freeze(state), event);
        if (state !== before) {
          seen.add(event.type);
        }
        const where = `seed ${seed}, step ${step}, ${JSON.stringify(event)}`;
        const { marks } = state;
        const { sets } = readTimer(state);

        for (const [id, set] of Object.entries(sets)) {
          const start = marks.findLastIndex((m) => m.type === "start" && m.setId === id);
          const end = marks.findIndex((m, i) => i > start && m.type === "end");
          const isLogged = marks.some((m) => m.type === "log" && m.setId === id);
          const isTimed =
            start >= 0 &&
            end >= 0 &&
            !marks.slice(start + 1, end).some((m) => ["start", "off"].includes(m.type));
          // Without a tap or a log, a set is never done.
          expect(set.done && !isLogged && !isTimed, where).toBe(false);
          expect(isLogged && !set.done, where).toBe(false);
          if (set.setDurationSec !== undefined) {
            measured += 1;
            expect(isTimed, where).toBe(true);
            expect(set.setDurationSec, where).toBe(Math.round(between(marks, start, end) / 1000));
          }
          if (set.restBeforeSec !== undefined) {
            measured += 1;
            const from = marks.findLastIndex((m, i) => i < start && m.type === "end");
            expect(from, where).toBeGreaterThanOrEqual(0);
            expect(set.restBeforeSec, where).toBe(Math.round(between(marks, from, start) / 1000));
            // No other set was lifted in between, as far as anybody knows.
            const inRest = marks.slice(from + 1, start);
            expect(
              inRest.every((m) => ["pause", "resume", "log"].includes(m.type)),
              where,
            ).toBe(true);
          }
        }
        expect(JSON.parse(JSON.stringify(state)), where).toStrictEqual(state);
      }
    }
    expect(seen.size).toBe(9);
    expect(measured).toBeGreaterThan(5000);
  });
});

// ---------------------------------------------------------------- history lookback

const look = (
  state: HistoryLookbackState,
  ...events: readonly HistoryLookbackEvent[]
): HistoryLookbackState =>
  events.reduce((current, event) => reduceHistoryLookback(freeze(current), event), state);

describe("historyLookbackFsm", () => {
  const today = createHistoryLookback("squat", 2);
  const older: HistoryLookbackEvent = { type: "older" };

  it("goes back as far as there are entries, and forward to today", () => {
    const oldest = look(today, older, older);
    expect(oldest.offset).toBe(-2);
    expect(look(oldest, older)).toBe(oldest);
    expect(look(oldest, { type: "newer" }).offset).toBe(-1);
    expect(look(today, { type: "newer" })).toBe(today);
    expect(look(oldest, { type: "today" })).toStrictEqual(today);
    expect(look(today, { type: "today" })).toBe(today);
  });

  it("goes to a page in range only", () => {
    expect(look(today, { type: "go_to", offset: -2 }).offset).toBe(-2);
    for (const offset of [-3, 1, -0.5, Number.NaN]) {
      expect(look(today, { type: "go_to", offset })).toBe(today);
    }
  });

  it("allows editing today only", () => {
    expect(selectCanEdit(today)).toBe(true);
    expect(selectCanEdit(look(today, older))).toBe(false);
  });

  it("clamps to fewer entries and returns to today for another exercise", () => {
    const oldest = look(today, older, older);
    const show = (exerciseId: string, entryCount: number) =>
      look(oldest, { type: "show", exerciseId, entryCount });
    expect(show("squat", 1).offset).toBe(-1);
    expect(show("squat", 0).offset).toBe(0);
    expect(show("squat", 5).offset).toBe(-2);
    expect(show("squat", 2)).toBe(oldest);
    expect(show("squat", -1)).toBe(oldest);
    expect(show("bench", 4)).toStrictEqual(createHistoryLookback("bench", 4));
  });

  it("stays in range under random events", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = random(seed);
      let state = today;
      for (let step = 0; step < 200; step++) {
        const event = r.pick<HistoryLookbackEvent>([
          older,
          older,
          { type: "newer" },
          { type: "today" },
          { type: "go_to", offset: r.int(-6, 2) },
          { type: "show", exerciseId: r.pick(["squat", "bench"]), entryCount: r.int(-1, 5) },
        ]);
        const before = state;
        state = reduceHistoryLookback(freeze(state), event);
        const where = `seed ${seed}, step ${step}, ${JSON.stringify(event)}`;

        expect(Number.isInteger(state.offset), where).toBe(true);
        expect(Object.is(state.offset, -0), where).toBe(false);
        expect(state.offset, where).toBeLessThanOrEqual(0);
        expect(state.offset, where).toBeGreaterThanOrEqual(-state.entryCount);
        expect(selectCanEdit(state), where).toBe(state.offset === 0);
        if (state.exerciseId !== before.exerciseId) {
          expect(state.offset, where).toBe(0);
        }
      }
    }
  });
});
