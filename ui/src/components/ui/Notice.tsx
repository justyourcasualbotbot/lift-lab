import type { ReactElement, ReactNode, Ref } from "react";

export type NoticeTone = "success" | "warning" | "danger";

const NOTICE_TONE: Readonly<Record<NoticeTone, string>> = {
  success: "bg-success-soft border-success",
  warning: "bg-warning-soft border-warning",
  danger: "bg-danger-soft border-danger",
};

/** A message on a soft tint with a coloured bar at the left. */
export function noticeClass(tone: NoticeTone): string {
  return `rounded-tile border-l-[3px] px-4 py-3 text-xs leading-relaxed text-text ${NOTICE_TONE[tone]}`;
}

export interface NoticeProps {
  readonly tone: NoticeTone;
  readonly role?: "status" | "alert" | undefined;
  readonly testId?: string | undefined;
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

export function Notice({
  tone,
  role = "status",
  testId,
  ref,
  className = "",
  children,
}: NoticeProps): ReactElement {
  return (
    <div
      ref={ref}
      role={role}
      tabIndex={ref === undefined ? undefined : -1}
      data-testid={testId}
      className={`${noticeClass(tone)} ${className}`}
    >
      {children}
    </div>
  );
}
