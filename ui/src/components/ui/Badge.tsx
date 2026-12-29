import type { ReactElement, ReactNode } from "react";
import type { ConnectionState } from "@/stores/shellStore";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const BADGE_TONE: Readonly<Record<Tone, string>> = {
  neutral: "bg-tonal text-tonal-text",
  info: "bg-info-soft text-info-text",
  success: "bg-success-soft text-success-text",
  warning: "bg-warning-soft text-warning-text",
  danger: "bg-danger-soft text-danger-text",
};

const DOT_TONE: Readonly<Record<Tone, string>> = {
  neutral: "bg-text-subtle",
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

export const CONNECTION_TONE: Readonly<Record<ConnectionState, Tone>> = {
  connecting: "neutral",
  online: "success",
  no_network: "danger",
  no_server: "danger",
};

export function StatusDot({ tone }: { readonly tone: Tone }): ReactElement {
  return <span className={`h-2 w-2 shrink-0 rounded-full ${DOT_TONE[tone]}`} aria-hidden="true" />;
}

export interface BadgeProps {
  /** Colour means status. Labels that are not a status stay neutral. */
  readonly tone?: Tone | undefined;
  readonly dot?: Tone | undefined;
  readonly testId?: string | undefined;
  /** For dense lists. */
  readonly small?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

export function Badge({
  tone = "neutral",
  dot,
  small = false,
  testId,
  className = "",
  children,
}: BadgeProps): ReactElement {
  return (
    <span
      data-testid={testId}
      className={`inline-flex min-w-0 items-center gap-1.5 rounded-full py-0.5 font-semibold tabular-nums ${small ? "px-2 text-[10px]" : "px-2.5 text-[11px]"} ${BADGE_TONE[tone]} ${className}`}
    >
      {dot !== undefined ? <StatusDot tone={dot} /> : null}
      {children}
    </span>
  );
}
