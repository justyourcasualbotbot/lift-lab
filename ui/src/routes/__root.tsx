import { Link, Outlet } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { LeaveGuard } from "@/components/guard/LeaveGuard";
import { uiConfigErrorDisplayMap } from "@/config/uiConfig";
import { UpdateBanner } from "@/pwa/UpdateBanner";
import { useShellStore } from "@/stores/shellStore";

interface NavItem {
  readonly to: "/" | "/workout/today" | "/programs" | "/registry" | "/analytics" | "/sync";
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: "home" | "workout" | "programs" | "registry" | "analytics" | "sync";
}

const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Overview", shortLabel: "Home", icon: "home" },
  { to: "/workout/today", label: "Today", shortLabel: "Today", icon: "workout" },
  { to: "/programs", label: "Programs", shortLabel: "Plans", icon: "programs" },
  { to: "/registry", label: "Registry", shortLabel: "Lifts", icon: "registry" },
  { to: "/analytics", label: "Analytics", shortLabel: "Stats", icon: "analytics" },
  { to: "/sync", label: "Sync", shortLabel: "Sync", icon: "sync" },
];

function NavIcon({ icon }: { readonly icon: NavItem["icon"] }): ReactElement {
  switch (icon) {
    case "home":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1z"
          />
        </svg>
      );
    case "workout":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12"
          />
        </svg>
      );
    case "programs":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path strokeLinecap="round" d="M8 9h8M8 13h8M8 17h5" />
        </svg>
      );
    case "registry":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h10" />
        </svg>
      );
    case "analytics":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 19h16M7 15l3.5-4 3 2.5L18 7" />
        </svg>
      );
    case "sync":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5"
          />
        </svg>
      );
  }
}

export function RootShellLayout(): ReactElement {
  const appName = useShellStore((state) => state.uiConfig.app_name);
  const resolvedTheme = useShellStore((state) => state.resolvedTheme);
  const weightUnit = useShellStore((state) => state.weightUnit);
  const online = useShellStore((state) => state.online);
  const swStatus = useShellStore((state) => state.swStatus);
  const configSource = useShellStore((state) => state.configSource);
  const configError = useShellStore((state) => state.configError);
  const toggleTheme = useShellStore((state) => state.toggleTheme);
  const toggleWeightUnit = useShellStore((state) => state.toggleWeightUnit);

  const statusText = !online
    ? configSource === "cached"
      ? "Offline • Cached Config"
      : "Offline • Default Shell Config"
    : swStatus === "ready"
      ? "Online • Offline Ready"
      : swStatus === "update_available"
        ? "Online • Update Ready"
        : swStatus === "registering"
          ? "Online • Preparing Offline"
          : "Online";

  const statusDotClass = !online
    ? "bg-warning"
    : swStatus === "ready" || swStatus === "update_available"
      ? "bg-success"
      : "bg-info";

  const resolvedErrorDisplay =
    configError !== null ? uiConfigErrorDisplayMap.resolve(configError) : null;

  return (
    <div className="flex min-h-dvh w-full flex-col overflow-x-clip bg-bg text-text">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 px-3 py-2 sm:flex sm:items-center sm:justify-between sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to="/"
              className="flex min-h-11 items-center gap-2 rounded-md px-1 font-bold tracking-tight text-text hover:text-accent"
            >
              <img
                src="/icon.svg"
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 shrink-0 rounded-md"
              />
              <span className="truncate text-base sm:text-lg">{appName}</span>
            </Link>

            <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  activeOptions={{ exact: item.to === "/" }}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-text-muted transition-colors hover:bg-surface-elevated hover:text-text"
                  activeProps={{
                    className:
                      "inline-flex min-h-11 items-center gap-1.5 rounded-md bg-surface-elevated px-3 text-sm font-semibold text-accent",
                  }}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:order-3 sm:gap-2">
            <button
              type="button"
              data-testid="unit-toggle"
              onClick={toggleWeightUnit}
              aria-label={`Switch weight unit (currently ${weightUnit})`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface-elevated px-2.5 text-xs font-semibold uppercase tracking-wide text-text transition-colors hover:border-accent hover:text-accent tabular-nums-metric"
            >
              {weightUnit}
            </button>

            <button
              type="button"
              data-testid="theme-toggle"
              onClick={toggleTheme}
              aria-label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} theme`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md border border-border bg-surface-elevated px-2.5 text-xs font-semibold text-text transition-colors hover:border-accent hover:text-accent"
            >
              <span aria-hidden="true">{resolvedTheme === "dark" ? "☀" : "☾"}</span>
              <span className="hidden sm:inline">
                {resolvedTheme === "dark" ? "Light" : "Dark"}
              </span>
            </button>
          </div>

          <div className="col-span-2 flex items-center justify-between gap-2 sm:order-2 sm:col-span-1 sm:ml-auto sm:mr-2">
            <span
              data-testid="connection-status-badge"
              className="inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-surface-elevated px-3 py-1 text-xs font-medium text-text"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`}
                aria-hidden="true"
              />
              <span className="truncate">{statusText}</span>
            </span>
            <span className="shrink-0 text-xs font-medium uppercase tracking-wider text-text-muted tabular-nums-metric sm:hidden">
              {resolvedTheme} • {weightUnit}
            </span>
          </div>
        </div>
        <UpdateBanner />
      </header>

      {configError !== null && resolvedErrorDisplay !== null ? (
        <section
          role="alert"
          data-testid="config-error-banner"
          className="border-b-2 border-danger bg-surface px-4 py-3 text-text"
        >
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 border-l-4 border-danger pl-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-danger px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-text-inverse">
                Config Error
              </span>
              <strong className="text-sm font-bold text-danger">
                {resolvedErrorDisplay.title}
              </strong>
              <code className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-xs text-text">
                {configError.code}
              </code>
            </div>
            <p className="text-sm text-text">{resolvedErrorDisplay.message}</p>
            {configError.source ? (
              <p className="font-mono text-xs text-text-muted">Source: {configError.source}</p>
            ) : null}
          </div>
        </section>
      ) : null}

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 sm:px-6 md:pb-10">
        <Outlet />
      </main>

      <LeaveGuard />

      <nav
        aria-label="Mobile Navigation"
        data-testid="mobile-bottom-nav"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <div className="grid w-full grid-cols-6">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.to === "/" }}
              className="flex min-h-14 min-w-11 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium text-text-muted transition-colors hover:text-text"
              activeProps={{
                className:
                  "flex min-h-14 min-w-11 flex-col items-center justify-center gap-0.5 border-t-2 border-accent px-1 py-1.5 text-[11px] font-semibold text-accent",
              }}
            >
              <NavIcon icon={item.icon} />
              <span className="truncate">{item.shortLabel}</span>
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}
