// @vitest-environment jsdom
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { answerDiscardPrompt, askToDiscard } from "@/components/guard/discardPrompt";
import { LeaveGuard } from "@/components/guard/LeaveGuard";
import { allowUnload, useUnsavedSource } from "@/pwa/unsavedChanges";

function Editor(): ReactElement {
  const [text, setText] = useState("");
  useUnsavedSource("test-editor", text.length > 0);
  return (
    <>
      <input aria-label="Draft" value={text} onChange={(event) => setText(event.target.value)} />
      <Link to="/registry">Leave</Link>
      <Link to="/">Stay here</Link>
    </>
  );
}

function Root(): ReactElement {
  return (
    <>
      <Outlet />
      <LeaveGuard />
    </>
  );
}

async function start() {
  window.history.replaceState(null, "", "/");
  const rootRoute = createRootRoute({ component: Root });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: Editor }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/registry",
      component: () => <p>Other</p>,
    }),
  ]);
  const router = createRouter({ routeTree });
  const user = userEvent.setup();
  render(<RouterProvider router={router} />);
  const draft = await screen.findByLabelText("Draft");
  return { user, router, draft };
}

/** True when the browser would warn before reload or tab close. */
function unloadWarns(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  act(() => answerDiscardPrompt(false));
});

describe("leave guard", () => {
  it("asks on a link while dirty; Escape stays, Discard leaves", async () => {
    const { user, draft } = await start();
    await user.type(draft, "x");
    await user.click(screen.getByText("Leave"));
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(window.location.pathname).toBe("/");

    // A link to the page already shown drops nothing.
    await user.click(screen.getByText("Stay here"));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await user.click(screen.getByText("Leave"));
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await screen.findByText("Other");
    expect(unloadWarns()).toBe(false);
  });

  it("asks on the Back button", async () => {
    const { user, router } = await start();
    await act(() => router.navigate({ to: "/registry" }));
    await screen.findByText("Other");
    await act(() => router.navigate({ to: "/" }));
    await user.type(await screen.findByLabelText("Draft"), "x");

    act(() => window.history.back());
    await user.click(await screen.findByTestId("discard-cancel-btn"));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(screen.getByLabelText("Draft")).toBeTruthy();

    act(() => window.history.back());
    await user.click(await screen.findByTestId("discard-confirm-btn"));
    await screen.findByText("Other");
  });

  it("closes an open question on Back, and stays, even with nothing unsaved", async () => {
    const { user, router } = await start();
    await act(() => router.navigate({ to: "/registry" }));
    await screen.findByText("Other");
    await act(() => router.navigate({ to: "/" }));
    await screen.findByLabelText("Draft");

    let answer: Promise<boolean> = Promise.resolve(true);
    act(() => {
      answer = askToDiscard();
    });
    await screen.findByRole("alertdialog");
    await act(async () => {
      window.history.back();
      expect(await answer).toBe(false);
    });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByLabelText("Draft")).toBeTruthy();

    await user.click(screen.getByText("Leave"));
    await screen.findByText("Other");
  });

  it("warns before unload only while dirty, and not after an agreed reload", async () => {
    const { user, draft } = await start();
    expect(unloadWarns()).toBe(false);
    await user.type(draft, "x");
    expect(unloadWarns()).toBe(true);
    await user.clear(draft);
    expect(unloadWarns()).toBe(false);
    await user.type(draft, "y");
    allowUnload();
    expect(unloadWarns()).toBe(false);
  });
});
