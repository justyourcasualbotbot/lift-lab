import { type KeyboardEvent, type ReactElement, useEffect, useRef } from "react";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import {
  answerDiscardPrompt,
  type DiscardPrompt,
  useDiscardPrompt,
} from "@/components/guard/discardPrompt";

function Dialog({ prompt }: { readonly prompt: DiscardPrompt }): ReactElement {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  // Focus starts on the safe choice and goes back where it was on close.
  useEffect(() => {
    const previous = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      answerDiscardPrompt(false);
      return;
    }
    if (event.key === "Tab") {
      // Two controls, so Tab and Shift+Tab both move to the other one.
      event.preventDefault();
      const next =
        document.activeElement === cancelRef.current ? confirmRef.current : cancelRef.current;
      next?.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="discard-dialog-title"
        aria-describedby="discard-dialog-body"
        data-testid="discard-dialog"
        onKeyDown={handleKeyDown}
        // A click on the text must not move focus out of the dialog.
        onMouseDown={(event) => {
          if (!(event.target instanceof HTMLButtonElement)) {
            event.preventDefault();
          }
        }}
        className="w-full max-w-sm rounded-lg border border-border bg-surface p-5 text-text shadow-lg"
      >
        <h2 id="discard-dialog-title" className="text-base font-bold">
          {prompt.title}
        </h2>
        <p id="discard-dialog-body" className="mt-2 text-sm text-text-muted">
          {prompt.body}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            data-testid="discard-cancel-btn"
            onClick={() => answerDiscardPrompt(false)}
            className={SECONDARY_BUTTON_CLASS}
          >
            {prompt.cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            data-testid="discard-confirm-btn"
            onClick={() => answerDiscardPrompt(true)}
            className={PRIMARY_BUTTON_CLASS}
          >
            {prompt.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function DiscardDialog(): ReactElement | null {
  const prompt = useDiscardPrompt();
  return prompt === null ? null : <Dialog prompt={prompt} />;
}
