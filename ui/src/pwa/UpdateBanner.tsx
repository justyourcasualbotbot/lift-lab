import { type ReactElement, useState } from "react";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { activateSwUpdate } from "@/pwa/registerSw";
import { useHasUnsavedChanges } from "@/pwa/unsavedChanges";
import { useShellStore } from "@/stores/shellStore";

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
      className="tile mx-4 mt-4 text-text sm:mx-5 lg:mx-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <p className={`text-xs font-medium ${confirming ? "text-warning-text" : ""}`}>{message}</p>
        {confirming ? (
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <button
              type="button"
              data-testid="update-cancel-btn"
              className={SECONDARY_BUTTON_CLASS}
              onClick={() => setConfirmRequested(false)}
            >
              Keep editing
            </button>
            <button
              type="button"
              data-testid="update-discard-btn"
              className={PRIMARY_BUTTON_CLASS}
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
            className={`ml-auto ${PRIMARY_BUTTON_CLASS}`}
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
