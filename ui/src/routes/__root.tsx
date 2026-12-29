import { Outlet, useLocation } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { LeaveGuard } from "@/components/guard/LeaveGuard";
import { BottomNav, Sidebar, TopBar } from "@/components/shell/ShellNav";
import { useViewportClass } from "@/components/shell/viewportClass";
import { Notice } from "@/components/ui/Notice";
import { uiConfigErrorDisplayMap } from "@/config/uiConfig";
import { UpdateBanner } from "@/pwa/UpdateBanner";
import { useShellStore } from "@/stores/shellStore";

export function RootShellLayout(): ReactElement {
  const configError = useShellStore((state) => state.configError);
  const viewport = useViewportClass();
  const pathname = useLocation({ select: (location) => location.pathname });

  const configErrorText =
    configError !== null ? uiConfigErrorDisplayMap.resolve(configError) : null;

  // The navigation changes with the width; <main> keeps its place in the tree, so
  // resizing or rotating never resets the page.
  return (
    <div
      data-testid="app-shell"
      data-layout={viewport}
      className="flex min-h-dvh w-full flex-col overflow-x-clip bg-app text-text lg:flex-row"
    >
      {viewport === "desktop" ? (
        <Sidebar pathname={pathname} />
      ) : (
        <TopBar pathname={pathname} withTabs={viewport === "split"} />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <UpdateBanner />

        {configError !== null && configErrorText !== null ? (
          <div className="px-4 pt-4 sm:px-5 lg:px-8">
            <Notice tone="danger" role="alert" testId="config-error-banner">
              <p className="font-semibold text-danger-text">
                {configErrorText.title}{" "}
                <code className="font-mono font-medium text-text-muted">{configError.code}</code>
              </p>
              <p className="mt-0.5">{configErrorText.message}</p>
              {configError.source ? (
                <p className="mt-0.5 font-mono text-text-muted">Source: {configError.source}</p>
              ) : null}
            </Notice>
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-[85rem] flex-1 px-4 pt-5 pb-[calc(var(--bottom-nav)+1.5rem)] sm:px-5 lg:p-8">
          <Outlet />
        </main>
      </div>

      <LeaveGuard />

      {viewport === "mobile" ? <BottomNav pathname={pathname} /> : null}
    </div>
  );
}
