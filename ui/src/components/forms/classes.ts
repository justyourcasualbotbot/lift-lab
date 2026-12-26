// 16 px text on phones and touch screens stops iOS from zooming into a focused field.
export const CONTROL_CLASS =
  "min-h-11 w-full min-w-0 rounded-md border px-3 text-sm max-sm:text-base pointer-coarse:text-base text-text placeholder:text-text-muted disabled:opacity-60";

export function controlClass(
  invalid: boolean,
  background: "bg-bg" | "bg-surface" = "bg-bg",
): string {
  return `${CONTROL_CLASS} ${background} ${invalid ? "border-2 border-danger" : "border-border"}`;
}

export const SECONDARY_BUTTON_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-3.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent disabled:opacity-60";

export const DANGER_BUTTON_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-danger bg-surface-elevated px-3.5 text-xs font-semibold text-danger transition-colors hover:bg-danger hover:text-text-inverse";

export const PRIMARY_BUTTON_CLASS =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md bg-accent px-4 text-xs font-semibold text-text-inverse transition-colors hover:bg-accent-hover disabled:opacity-60";
