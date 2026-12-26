import type { ReactElement, Ref } from "react";
import { SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";

export interface ErrorSummaryItem {
  readonly message: string;
  /** The id of the control to go to; absent when no control matches. */
  readonly targetId?: string | undefined;
}

export interface ErrorSummaryProps {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly items: readonly ErrorSummaryItem[];
  readonly requestId?: string | undefined;
  readonly testId?: string | undefined;
  readonly onDismiss?: (() => void) | undefined;
}

export function focusControl(targetId: string): boolean {
  const target = document.getElementById(targetId);
  if (target === null) {
    return false;
  }
  target.focus();
  target.scrollIntoView?.({ block: "center" });
  return true;
}

/** Announced when it appears, focusable, and links each error to its control. */
export function ErrorSummary({
  ref,
  title,
  detail,
  items,
  requestId,
  testId,
  onDismiss,
}: ErrorSummaryProps): ReactElement {
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      data-testid={testId}
      className="rounded-lg border-2 border-danger bg-surface p-3.5 text-sm text-text"
    >
      <p className="font-bold text-danger">{title}</p>
      {detail !== undefined ? <p className="mt-1 break-words">{detail}</p> : null}
      {items.length > 0 ? (
        <ul className="mt-1.5 flex flex-col">
          {items.map((item) => (
            <li key={`${item.targetId ?? ""}-${item.message}`}>
              {item.targetId !== undefined ? (
                <a
                  href={`#${item.targetId}`}
                  onClick={(event) => {
                    event.preventDefault();
                    if (item.targetId !== undefined) {
                      focusControl(item.targetId);
                    }
                  }}
                  className="inline-flex min-h-11 items-center break-words text-danger underline"
                >
                  {item.message}
                </a>
              ) : (
                <span className="inline-flex min-h-11 items-center break-words">
                  {item.message}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {requestId !== undefined ? (
        <p className="mt-1.5 font-mono text-[11px] text-text-muted">Request ID: {requestId}</p>
      ) : null}
      {onDismiss !== undefined ? (
        <button type="button" onClick={onDismiss} className={`mt-2 ${SECONDARY_BUTTON_CLASS}`}>
          Dismiss
        </button>
      ) : null}
    </div>
  );
}
