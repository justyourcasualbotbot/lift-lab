import { useBlocker } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { DiscardDialog } from "@/components/guard/DiscardDialog";
import {
  answerDiscardPrompt,
  askToDiscard,
  isDiscardPromptOpen,
} from "@/components/guard/discardPrompt";
import { hasUnsavedChanges, shouldWarnBeforeUnload } from "@/pwa/unsavedChanges";

interface BlockedLocations {
  readonly current: { readonly pathname: string };
  readonly next: { readonly pathname: string };
}

// The same page keeps its editors, so nothing would be lost there.
async function shouldBlockFn({ current, next }: BlockedLocations): Promise<boolean> {
  // Back closes an open question, which must not outlive the page that asked it.
  if (isDiscardPromptOpen()) {
    answerDiscardPrompt(false);
    return true;
  }
  if (current.pathname === next.pathname || !hasUnsavedChanges()) {
    return false;
  }
  return !(await askToDiscard());
}

/** Asks before links, Back, reload or tab close would drop unsaved changes. */
export function LeaveGuard(): ReactElement {
  useBlocker({ shouldBlockFn, enableBeforeUnload: shouldWarnBeforeUnload });
  return <DiscardDialog />;
}
