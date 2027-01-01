// Focus-lock accordion of a running workout: at most one card is expanded, and only
// the lifter collapses it. A superset is one card with several slots; `activeSlotId`
// says which slot gets the next set. A set is done when it was timed or logged,
// whichever comes first.

export interface SlotState {
  readonly slotId: string;
  readonly plannedSets: number;
  readonly doneSets: number;
}

export type CardStatus = "pending" | "active" | "completed";

export interface CardState {
  readonly cardId: string;
  readonly slots: readonly SlotState[];
  readonly activeSlotId: string;
  readonly status: CardStatus;
  /** Stays set when a completed card is opened again, so that leaving it completes it. */
  readonly completedBefore: boolean;
}

export interface AccordionState {
  readonly cards: readonly CardState[];
}

export interface NewCard {
  readonly cardId: string;
  readonly slots: readonly SlotState[];
}

export type AccordionEvent =
  | { readonly type: "open"; readonly cardId: string }
  | { readonly type: "complete"; readonly cardId: string }
  | { readonly type: "pick_slot"; readonly cardId: string; readonly slotId: string }
  | { readonly type: "add_card"; readonly card: NewCard }
  | { readonly type: "remove_card"; readonly cardId: string }
  | { readonly type: "add_slot"; readonly cardId: string; readonly slot: SlotState }
  | { readonly type: "remove_slot"; readonly cardId: string; readonly slotId: string }
  | {
      readonly type: "swap_slot";
      readonly cardId: string;
      readonly slotId: string;
      readonly slot: SlotState;
    }
  /**
   * The counts of a slot as they are now, after any change of its sets. Counts and not steps, so
   * that they cannot drift away from the timer, which knows the sets that are done.
   */
  | {
      readonly type: "set_counts";
      readonly cardId: string;
      readonly slotId: string;
      readonly plannedSets: number;
      readonly doneSets: number;
    };

const hasSetsLeft = (slot: SlotState): boolean => slot.doneSets < slot.plannedSets;

const isValidSlot = ({ plannedSets, doneSets }: SlotState): boolean =>
  Number.isInteger(plannedSets) &&
  Number.isInteger(doneSets) &&
  doneSets >= 0 &&
  doneSets <= plannedSets;

const areValidSlots = (slots: readonly SlotState[]): boolean =>
  slots.length > 0 &&
  slots.every(isValidSlot) &&
  new Set(slots.map((slot) => slot.slotId)).size === slots.length;

/** The open slot with the fewest done sets, the earlier one on a tie: A1 B1 A2 B2 A3. */
function nextOpenSlot(slots: readonly SlotState[]): SlotState | undefined {
  return slots
    .filter(hasSetsLeft)
    .reduce<SlotState | undefined>(
      (best, slot) => (best === undefined || slot.doneSets < best.doneSets ? slot : best),
      undefined,
    );
}

/** New slots for a card. The pointer leaves a slot without sets left if another has some. */
function withSlots(card: CardState, slots: readonly SlotState[], pointerId: string): CardState {
  const pointed = slots.find((slot) => slot.slotId === pointerId);
  const stays = pointed !== undefined && hasSetsLeft(pointed);
  const activeSlotId = stays ? pointerId : (nextOpenSlot(slots)?.slotId ?? pointerId);
  return { ...card, slots, activeSlotId };
}

function updateCard(
  state: AccordionState,
  cardId: string,
  update: (card: CardState) => CardState,
): AccordionState {
  const card = state.cards.find((candidate) => candidate.cardId === cardId);
  if (card === undefined) {
    return state;
  }
  const next = update(card);
  return next === card
    ? state
    : { cards: state.cards.map((other) => (other === card ? next : other)) };
}

function openCard(state: AccordionState, cardId: string): AccordionState {
  const target = state.cards.find((card) => card.cardId === cardId);
  if (target === undefined || target.status === "active") {
    return state;
  }
  return {
    cards: state.cards.map((card): CardState => {
      if (card === target) {
        return { ...card, status: "active" };
      }
      if (card.status === "active") {
        return { ...card, status: card.completedBefore ? "completed" : "pending" };
      }
      return card;
    }),
  };
}

function setCounts(card: CardState, slotId: string, counts: Omit<SlotState, "slotId">): CardState {
  const index = card.slots.findIndex((slot) => slot.slotId === slotId);
  const slot = card.slots[index];
  const next = { slotId, ...counts };
  if (
    slot === undefined ||
    !isValidSlot(next) ||
    (slot.plannedSets === next.plannedSets && slot.doneSets === next.doneSets)
  ) {
    return card;
  }
  const slots = card.slots.with(index, next);
  if (next.doneSets > slot.doneSets) {
    return { ...card, slots, activeSlotId: nextOpenSlot(slots)?.slotId ?? slotId };
  }
  // A set that was taken back is the next one to do; a removed set is just gone.
  const takenBack = next.doneSets < slot.doneSets && next.plannedSets === slot.plannedSets;
  return withSlots(card, slots, takenBack ? slotId : card.activeSlotId);
}

function addCard(state: AccordionState, { cardId, slots }: NewCard): AccordionState {
  const [first] = slots;
  const taken = state.cards.some((card) => card.cardId === cardId);
  if (first === undefined || taken || !areValidSlots(slots)) {
    return state;
  }
  const activeSlotId = nextOpenSlot(slots)?.slotId ?? first.slotId;
  const card: CardState = {
    cardId,
    slots,
    activeSlotId,
    status: "pending",
    completedBefore: false,
  };
  return { cards: [...state.cards, card] };
}

function removeSlot(card: CardState, slotId: string): CardState {
  const index = card.slots.findIndex((slot) => slot.slotId === slotId);
  const slots = card.slots.filter((slot) => slot.slotId !== slotId);
  // A card keeps at least one slot; `remove_card` takes the whole card away.
  const heir = slots[index % slots.length];
  if (index < 0 || heir === undefined) {
    return card;
  }
  return withSlots(card, slots, card.activeSlotId === slotId ? heir.slotId : card.activeSlotId);
}

function swapSlot(card: CardState, slotId: string, replacement: SlotState): CardState {
  const slots = card.slots.map((slot) => (slot.slotId === slotId ? replacement : slot));
  if (!card.slots.some((slot) => slot.slotId === slotId) || !areValidSlots(slots)) {
    return card;
  }
  const pointerId = card.activeSlotId === slotId ? replacement.slotId : card.activeSlotId;
  return withSlots(card, slots, pointerId);
}

export function reduceAccordion(state: AccordionState, event: AccordionEvent): AccordionState {
  switch (event.type) {
    case "open":
      return openCard(state, event.cardId);
    case "complete":
      return updateCard(state, event.cardId, (card) =>
        card.status === "active" ? { ...card, status: "completed", completedBefore: true } : card,
      );
    case "pick_slot":
      return updateCard(state, event.cardId, (card) =>
        card.activeSlotId !== event.slotId && card.slots.some((s) => s.slotId === event.slotId)
          ? { ...card, activeSlotId: event.slotId }
          : card,
      );
    case "add_card":
      return addCard(state, event.card);
    case "remove_card": {
      const cards = state.cards.filter((card) => card.cardId !== event.cardId);
      return cards.length === state.cards.length ? state : { cards };
    }
    case "add_slot":
      return updateCard(state, event.cardId, (card) => {
        const slots = [...card.slots, event.slot];
        return areValidSlots(slots) ? withSlots(card, slots, card.activeSlotId) : card;
      });
    case "remove_slot":
      return updateCard(state, event.cardId, (card) => removeSlot(card, event.slotId));
    case "swap_slot":
      return updateCard(state, event.cardId, (card) => swapSlot(card, event.slotId, event.slot));
    case "set_counts":
      return updateCard(state, event.cardId, (card) =>
        setCounts(card, event.slotId, {
          plannedSets: event.plannedSets,
          doneSets: event.doneSets,
        }),
      );
  }
}

/** All cards start collapsed. A card that `add_card` would refuse is left out. */
export function createAccordion(cards: readonly NewCard[]): AccordionState {
  return cards.reduce<AccordionState>((state, card) => addCard(state, card), { cards: [] });
}

/** The card to offer next: a pending one with sets left, else any pending one. */
export function selectNextPendingCardId(state: AccordionState): string | undefined {
  const pending = state.cards.filter((card) => card.status === "pending");
  return (pending.find((card) => card.slots.some(hasSetsLeft)) ?? pending[0])?.cardId;
}
