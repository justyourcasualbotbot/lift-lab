// 16 px text on phones and touch screens stops iOS from zooming into a focused field.
const CONTROL_CLASS =
  "min-h-control w-full min-w-0 rounded-btn border bg-input px-3 text-xs max-sm:text-base pointer-coarse:text-base text-text transition-colors duration-150 placeholder:text-text-muted disabled:opacity-60";

export function controlClass(invalid: boolean): string {
  return `${CONTROL_CLASS} ${invalid ? "border-danger" : "border-input-border"}`;
}

const BUTTON_CLASS =
  "inline-flex min-h-control min-w-control items-center justify-center gap-1.5 rounded-btn text-xs font-semibold transition-colors duration-150";

export const PRIMARY_BUTTON_CLASS = `${BUTTON_CLASS} bg-accent px-4 text-accent-fg hover:bg-accent/90`;

export const SECONDARY_BUTTON_CLASS = `${BUTTON_CLASS} bg-tonal px-3.5 text-text hover:bg-tonal/75`;

/** For actions that delete something for good: outlined, so it stands apart without colour. */
export const DESTRUCTIVE_BUTTON_CLASS = `${BUTTON_CLASS} border border-text-subtle px-3.5 text-text hover:bg-tonal`;

export const LABEL_CLASS = "text-xs font-semibold text-text";

/** A checkbox with its text, as one large target. */
export const CHECK_LABEL_CLASS =
  "inline-flex min-h-control cursor-pointer items-center gap-2 rounded-btn px-3 text-xs font-semibold transition-colors duration-150";

export const CHECKBOX_CLASS = "h-4 w-4 shrink-0 accent-accent";

/** Small caps heading of a group. */
export const EYEBROW_CLASS = "text-[11px] font-semibold uppercase tracking-wider text-text-muted";
