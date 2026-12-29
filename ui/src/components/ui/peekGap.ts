/** Space between two items while nothing has to be adjusted. */
const BASE_GAP_PX = 4;
/** The widest the items may be spread. */
const MAX_GAP_PX = 32;
/** Inner space at the left and right of an item's text (`px-3.5`). */
const ITEM_PADDING_PX = 14;
/** At least this much of the cut item shows, so that its text can be seen to go on. */
const MIN_SHOWN_PX = ITEM_PADDING_PX + 26;
/** At least this much of its text is hidden. */
const MIN_TEXT_CUT_PX = 8;

/**
 * The gap at which the right edge cuts through the text of an item. Without it the edge
 * can fall between two items, and nothing tells that the strip goes on.
 *
 * @param widths item widths, from left to right
 * @param visible width of the strip
 * @param inset space before the first and after the last item
 */
export function peekGap(widths: readonly number[], visible: number, inset: number): number {
  const total = (gap: number): number =>
    2 * inset + widths.reduce((sum, width) => sum + width, 0) + gap * (widths.length - 1);
  if (total(BASE_GAP_PX) <= visible) {
    return BASE_GAP_PX;
  }

  let best = BASE_GAP_PX;
  let bestMiss = Number.POSITIVE_INFINITY;
  // Closer together only by the base gap, since that is barely seen; then apart.
  const gaps = Array.from({ length: MAX_GAP_PX + 1 }, (_, gap) => gap).sort(
    (a, b) => Math.abs(a - BASE_GAP_PX) - Math.abs(b - BASE_GAP_PX),
  );
  for (const gap of gaps) {
    let start = inset;
    for (const width of widths) {
      const shown = visible - start;
      const most = width - ITEM_PADDING_PX - MIN_TEXT_CUT_PX;
      const miss = Math.max(0, MIN_SHOWN_PX - shown, shown - most);
      if (miss < bestMiss) {
        best = gap;
        bestMiss = miss;
      }
      start += width + gap;
    }
    if (bestMiss === 0) {
      break;
    }
  }
  return best;
}
