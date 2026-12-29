import { type ReactElement, useSyncExternalStore } from "react";
import { type CatalogApiError, formatCatalogError } from "@/api/errorMap";
import type { WeightUnit } from "@/api/types";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { fromKg } from "@/components/forms/numbers";
import { Notice } from "@/components/ui/Notice";
import { type CatalogStore, useCatalogStore } from "@/stores/catalogStore";
import { type ShellStore, useShellStore } from "@/stores/shellStore";

export function useCatalogSelector<T>(selector: (state: CatalogStore) => T): T {
  return useSyncExternalStore(
    useCatalogStore.subscribe,
    () => selector(useCatalogStore.getState()),
    () => selector(useCatalogStore.getState()),
  );
}

export function useShellSelector<T>(selector: (state: ShellStore) => T): T {
  return useSyncExternalStore(
    useShellStore.subscribe,
    () => selector(useShellStore.getState()),
    () => selector(useShellStore.getState()),
  );
}

let clientIdSequence = 0;

export function formatEnumLabel(value: string): string {
  if (value.length === 0 || value === "unspecified") {
    return "Unspecified";
  }
  return value
    .split("_")
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(" ");
}

export function formatLoadIncrement(loadIncrementKg: number, weightUnit: WeightUnit): string {
  if (!Number.isFinite(loadIncrementKg) || loadIncrementKg <= 0) {
    return `0 ${weightUnit}`;
  }
  if (weightUnit === "lb") {
    const lbValue = Math.round(fromKg(loadIncrementKg, "lb") * 10) / 10;
    return `${lbValue} lb`;
  }
  const kgValue = Math.round(loadIncrementKg * 100) / 100;
  return `${kgValue} kg`;
}

export function createClientId(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-z0-9_-]/gi, "-").toLowerCase();
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return `${safePrefix}-${globalThis.crypto.randomUUID()}`;
  }
  clientIdSequence += 1;
  return `${safePrefix}-${Date.now()}-${clientIdSequence}`;
}

export interface CatalogErrorAlertProps {
  readonly error: CatalogApiError;
  readonly testId?: string | undefined;
  readonly onDismiss?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly retryLabel?: string | undefined;
}

export function CatalogErrorAlert({
  error,
  testId,
  onDismiss,
  onRetry,
  retryLabel = "Retry",
}: CatalogErrorAlertProps): ReactElement {
  const formatted = formatCatalogError(error);

  return (
    <Notice role="alert" tone="danger" testId={testId}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold text-danger-text">{formatted.title}</p>
          <p className="mt-0.5 break-words">{formatted.detail}</p>
          {formatted.fieldErrors.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {formatted.fieldErrors.map((issue) => (
                <li key={`${issue.fieldPath}-${issue.code}-${issue.message}`}>
                  {issue.fieldPath.length > 0 ? (
                    <code className="mr-1 font-mono text-[11px] text-text-muted">
                      {issue.fieldPath}
                    </code>
                  ) : null}
                  <span>{issue.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {formatted.requestId !== undefined ? (
            <p className="mt-1.5 font-mono text-[11px] text-text-muted">
              Request ID: {formatted.requestId}
            </p>
          ) : null}
        </div>

        {onRetry !== undefined || onDismiss !== undefined ? (
          <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
            {onRetry !== undefined ? (
              <button type="button" onClick={onRetry} className={PRIMARY_BUTTON_CLASS}>
                {retryLabel}
              </button>
            ) : null}
            {onDismiss !== undefined ? (
              <button type="button" onClick={onDismiss} className={SECONDARY_BUTTON_CLASS}>
                Dismiss
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Notice>
  );
}
