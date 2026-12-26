import { type ReactElement, useState } from "react";
import { activateSwUpdate } from "@/pwa/registerSw";
import { useHasUnsavedChanges } from "@/pwa/unsavedChanges";
import { useShellStore } from "@/stores/shellStore";

const PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-semibold text-text-inverse hover:bg-accent-hover disabled:opacity-60";
const SECONDARY_BUTTON =
  "inline-flex min-h-11 items-center rounded-md border border-border bg-surface px-4 text-sm font-semibold text-text hover:border-accent";

export function UpdateBanner(): ReactElement | null {
  const update = useShellStore((state) => state.swUpdate);
  const unsaved = useHasUnsavedChanges();
  const [confirmRequested, setConfirmRequested] = useState(false);

  if (update === "none") {
    return null;
  }

  const confirming = confirmRequested && unsaved;
  const message = confirming
    ? "You have unsaved changes. Reloading now discards them."
    : update === "reload_required"
      ? "Lift Lab was updated. Reload to use the new version."
      : "Update ready.";

  return (
    <div
      role="status"
      data-testid="update-banner"
      className="border-t border-border bg-surface-elevated text-text"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
        <p className={`text-sm font-medium ${confirming ? "text-warning" : ""}`}>{message}</p>
        {confirming ? (
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <button
              type="button"
              data-testid="update-cancel-btn"
              className={SECONDARY_BUTTON}
              onClick={() => setConfirmRequested(false)}
            >
              Keep editing
            </button>
            <button
              type="button"
              data-testid="update-discard-btn"
              className={PRIMARY_BUTTON}
              onClick={() => {
                setConfirmRequested(false);
                activateSwUpdate({ discardUnsaved: true });
              }}
            >
              Discard and reload
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-testid="update-apply-btn"
            className={`ml-auto ${PRIMARY_BUTTON}`}
            disabled={update === "applying"}
            onClick={() => {
              if (activateSwUpdate() === "blocked_unsaved") {
                setConfirmRequested(true);
              }
            }}
          >
            {update === "reload_required" ? "Reload" : "Update now"}
          </button>
        )}
      </div>
    </div>
  );
}
