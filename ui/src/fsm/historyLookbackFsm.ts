// Looking back at earlier sessions of one exercise. Offset 0 is today; -1 is the
// newest downloaded entry. Everything before today is read-only.

export interface HistoryLookbackState {
  readonly exerciseId: string;
  /** Number of downloaded entries. */
  readonly entryCount: number;
  readonly offset: number;
}

export type HistoryLookbackEvent =
  | { readonly type: "older" }
  | { readonly type: "newer" }
  | { readonly type: "go_to"; readonly offset: number }
  | { readonly type: "today" }
  /** The shown exercise, or its number of entries, may have changed. */
  | { readonly type: "show"; readonly exerciseId: string; readonly entryCount: number };

export function createHistoryLookback(
  exerciseId: string,
  entryCount: number,
): HistoryLookbackState {
  return { exerciseId, entryCount, offset: 0 };
}

function goTo(state: HistoryLookbackState, offset: number): HistoryLookbackState {
  const inRange = Number.isInteger(offset) && offset <= 0 && offset >= -state.entryCount;
  // `|| 0` turns -0 into 0.
  return inRange && offset !== state.offset ? { ...state, offset: offset || 0 } : state;
}

function show(
  state: HistoryLookbackState,
  exerciseId: string,
  entryCount: number,
): HistoryLookbackState {
  if (!Number.isInteger(entryCount) || entryCount < 0) {
    return state;
  }
  if (exerciseId !== state.exerciseId) {
    return createHistoryLookback(exerciseId, entryCount);
  }
  if (entryCount === state.entryCount) {
    return state;
  }
  return { exerciseId, entryCount, offset: Math.max(state.offset, -entryCount) || 0 };
}

export function reduceHistoryLookback(
  state: HistoryLookbackState,
  event: HistoryLookbackEvent,
): HistoryLookbackState {
  switch (event.type) {
    case "older":
      return goTo(state, state.offset - 1);
    case "newer":
      return goTo(state, state.offset + 1);
    case "go_to":
      return goTo(state, event.offset);
    case "today":
      return goTo(state, 0);
    case "show":
      return show(state, event.exerciseId, event.entryCount);
  }
}

export function selectCanEdit(state: HistoryLookbackState): boolean {
  return state.offset === 0;
}
