import type { ReactElement } from "react";
import { controlClass, LABEL_CLASS, SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";

export function FieldError({
  id,
  message,
}: {
  readonly id: string;
  readonly message: string | undefined;
}): ReactElement | null {
  return message === undefined ? null : (
    <p id={id} className="text-xs font-semibold text-danger-text">
      <span aria-hidden="true">⚠ </span>
      {message}
    </p>
  );
}

/** `aria-describedby` for a control: its error, then its hint. */
export function describedBy(
  id: string,
  error: string | undefined,
  hint?: string | undefined,
): string | undefined {
  const ids = [
    error !== undefined ? `${id}-error` : "",
    hint !== undefined ? `${id}-hint` : "",
  ].filter((value) => value.length > 0);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

export interface TextFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBlur?: (() => void) | undefined;
  readonly error?: string | undefined;
  readonly hint?: string | undefined;
  readonly testId?: string | undefined;
  readonly inputMode?: "text" | "numeric" | "decimal" | undefined;
  readonly placeholder?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly required?: boolean | undefined;
  /** A unit shown inside the field at the right. */
  readonly suffix?: string | undefined;
  /** Adds − and + buttons beside the field. */
  readonly onStep?: ((direction: -1 | 1) => void) | undefined;
  readonly className?: string | undefined;
}

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: string;
}): ReactElement {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`shrink-0 ${SECONDARY_BUTTON_CLASS} text-sm font-bold`}
    >
      {children}
    </button>
  );
}

/** A labelled input that keeps exactly what was typed; the owner validates it. */
export function TextField({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  testId,
  inputMode = "text",
  placeholder,
  disabled = false,
  required = false,
  suffix,
  onStep,
  className = "",
}: TextFieldProps): ReactElement {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      <div className="flex items-center gap-1.5">
        {onStep !== undefined ? (
          <StepButton label={`Less: ${label}`} disabled={disabled} onClick={() => onStep(-1)}>
            −
          </StepButton>
        ) : null}
        <div className="relative min-w-0 flex-1">
          <input
            id={id}
            data-testid={testId}
            type="text"
            inputMode={inputMode}
            autoComplete="off"
            enterKeyHint="done"
            value={value}
            disabled={disabled}
            required={required}
            placeholder={placeholder}
            aria-invalid={error !== undefined}
            aria-describedby={describedBy(id, error, hint)}
            onChange={(event) => onChange(event.target.value)}
            onBlur={onBlur}
            className={`${controlClass(error !== undefined)} tabular-nums ${suffix !== undefined ? "pr-11" : ""} ${onStep !== undefined ? "text-center" : ""}`}
          />
          {suffix !== undefined ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[11px] text-text-muted"
            >
              {suffix}
            </span>
          ) : null}
        </div>
        {onStep !== undefined ? (
          <StepButton label={`More: ${label}`} disabled={disabled} onClick={() => onStep(1)}>
            +
          </StepButton>
        ) : null}
      </div>
      <FieldError id={`${id}-error`} message={error} />
      {hint !== undefined ? (
        <span id={`${id}-hint`} className="text-[11px] text-text-muted">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
