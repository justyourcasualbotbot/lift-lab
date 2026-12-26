import type { CatalogApiError } from "@/api/errorMap";
import type { FieldValidationIssue } from "@/api/types";
import type { ErrorSummaryItem } from "@/components/forms/ErrorSummary";

export function issueFor(error: CatalogApiError | null, fieldPath: string): string | undefined {
  return error?.fieldErrors.find((issue) => issue.fieldPath === fieldPath)?.message;
}

/** Drops a control's error once the user edits it; null when no field error is left. */
export function withoutField(
  error: CatalogApiError | null,
  fieldPath: string,
): CatalogApiError | null {
  if (error === null || error.fieldErrors.every((issue) => issue.fieldPath !== fieldPath)) {
    return error;
  }
  const fieldErrors = error.fieldErrors.filter((issue) => issue.fieldPath !== fieldPath);
  return fieldErrors.length > 0 ? { ...error, fieldErrors } : null;
}

export function summaryItems(
  errors: readonly FieldValidationIssue[],
  controlIds: Readonly<Record<string, string>>,
): readonly ErrorSummaryItem[] {
  return errors.map((issue) => {
    const targetId = controlIds[issue.fieldPath];
    return { message: issue.message, ...(targetId !== undefined ? { targetId } : {}) };
  });
}
