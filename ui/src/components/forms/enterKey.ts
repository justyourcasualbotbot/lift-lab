import type { KeyboardEvent } from "react";

/** For a form's onKeyDown: Enter leaves the field. Only the form's button saves. */
export function leaveFieldOnEnter(event: KeyboardEvent<HTMLFormElement>): void {
  if (
    event.key !== "Enter" ||
    event.nativeEvent.isComposing ||
    !(event.target instanceof HTMLInputElement)
  ) {
    return;
  }
  event.preventDefault();
  if (event.target.type !== "checkbox") {
    event.target.blur();
  }
}
