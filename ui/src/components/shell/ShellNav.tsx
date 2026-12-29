// The three navigation patterns of the UI guidelines. The active tab fills its whole surface.
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { SECONDARY_BUTTON_CLASS } from "@/components/forms/classes";
import { NavIcon, type NavIconName } from "@/components/shell/NavIcon";
import { CONNECTION_TONE, StatusDot } from "@/components/ui/Badge";
import { OFFLINE_TEXT, selectConnection, useShellStore } from "@/stores/shellStore";

interface NavItem {
  readonly to: "/" | "/workout/today" | "/programs" | "/programs/new" | "/registry" | "/analytics";
  readonly label: string;
  readonly icon: NavIconName;
  /** Active only on this very path: another tab owns a path below it. */
  readonly exact?: boolean | undefined;
}

const SIDEBAR_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Overview", icon: "home", exact: true },
  { to: "/workout/today", label: "Today", icon: "workout" },
  { to: "/programs", label: "Programs & Splits", icon: "programs" },
  { to: "/registry", label: "Exercise Registry", icon: "registry" },
  { to: "/programs/new", label: "Create Program", icon: "create" },
  { to: "/analytics", label: "Analytics", icon: "analytics" },
];

const TOP_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Overview", icon: "home", exact: true },
  { to: "/programs", label: "Programs", icon: "programs" },
  { to: "/registry", label: "Registry", icon: "registry" },
  { to: "/programs/new", label: "Create", icon: "create" },
  { to: "/analytics", label: "Analytics", icon: "analytics" },
];

const BOTTOM_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Home", icon: "home", exact: true },
  { to: "/workout/today", label: "Today", icon: "workout" },
  { to: "/programs", label: "Plans", icon: "programs" },
  { to: "/registry", label: "Lifts", icon: "registry" },
  { to: "/analytics", label: "Stats", icon: "analytics" },
];

function NavTabs({
  items,
  pathname,
  className,
}: {
  readonly items: readonly NavItem[];
  readonly pathname: string;
  readonly className: string;
}): ReactElement {
  const matches = (item: NavItem): boolean =>
    pathname === item.to || (item.exact !== true && pathname.startsWith(`${item.to}/`));
  // The longest match owns the page: "/programs/new" is Create, not Programs.
  const active = items
    .filter(matches)
    .reduce<NavItem | undefined>(
      (best, item) => (best === undefined || item.to.length > best.to.length ? item : best),
      undefined,
    );
  return (
    <>
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          // The router would also mark "/programs" on "/programs/new".
          activeOptions={{ exact: true }}
          aria-current={item === active ? "page" : undefined}
          className={`${className} transition-colors duration-150 -outline-offset-2 ${
            item === active
              ? "bg-accent font-semibold text-accent-fg focus-visible:outline-accent-fg"
              : "font-medium text-text-muted hover:bg-surface-2 hover:text-text"
          }`}
        >
          <NavIcon name={item.icon} />
          <span className="truncate">{item.label}</span>
        </Link>
      ))}
    </>
  );
}

function Brand(): ReactElement {
  const appName = useShellStore((state) => state.uiConfig.app_name);
  const connection = useShellStore(selectConnection);
  const swStatus = useShellStore((state) => state.swStatus);

  const statusText =
    connection === "connecting"
      ? "Connecting…"
      : connection !== "online"
        ? OFFLINE_TEXT[connection]
        : swStatus === "ready"
          ? "Online • Offline Ready"
          : swStatus === "update_available"
            ? "Online • Update Ready"
            : swStatus === "registering"
              ? "Online • Preparing Offline"
              : "Online";

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Link
        to="/"
        aria-label={`${appName} overview`}
        className="-mx-1 flex h-11 w-11 shrink-0 items-center justify-center"
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-tile bg-accent-soft text-xs font-bold text-text">
          LL
        </span>
      </Link>
      <div className="min-w-0">
        <p className="truncate text-sm font-bold leading-tight text-text">{appName}</p>
        <p
          data-testid="connection-status-badge"
          className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-text-muted"
        >
          <StatusDot tone={CONNECTION_TONE[connection]} />
          <span>{statusText}</span>
        </p>
      </div>
    </div>
  );
}

function UnitToggle(): ReactElement {
  const weightUnit = useShellStore((state) => state.weightUnit);
  const toggleWeightUnit = useShellStore((state) => state.toggleWeightUnit);
  return (
    <button
      type="button"
      data-testid="unit-toggle"
      onClick={toggleWeightUnit}
      aria-label={`Switch weight unit (currently ${weightUnit})`}
      className={`${SECONDARY_BUTTON_CLASS} uppercase tabular-nums-metric`}
    >
      {weightUnit}
    </button>
  );
}

function ThemeToggle(): ReactElement {
  const resolvedTheme = useShellStore((state) => state.resolvedTheme);
  const toggleTheme = useShellStore((state) => state.toggleTheme);
  return (
    <button
      type="button"
      data-testid="theme-toggle"
      onClick={toggleTheme}
      aria-label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} theme`}
      className={SECONDARY_BUTTON_CLASS}
    >
      <NavIcon name={resolvedTheme === "dark" ? "moon" : "sun"} />
    </button>
  );
}

function SyncLink({ compact }: { readonly compact: boolean }): ReactElement {
  const pending = useShellStore((state) => state.storageSummary?.pendingQueueCount ?? 0);
  return (
    <Link
      to="/sync"
      data-testid="sync-link"
      aria-label={`Sync queue: ${pending} pending`}
      className={`${SECONDARY_BUTTON_CLASS} tabular-nums`}
    >
      {compact ? (
        <>
          <NavIcon name="sync" />
          <span>{pending}</span>
        </>
      ) : (
        `${pending} pending`
      )}
    </Link>
  );
}

/** Desktop: persistent left sidebar with the local settings at the bottom. */
export function Sidebar({ pathname }: { readonly pathname: string }): ReactElement {
  return (
    <header
      data-testid="shell-nav"
      className="sticky top-0 z-30 flex h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-divider bg-sidebar"
    >
      <div className="px-5 py-5">
        <Brand />
      </div>
      <nav aria-label="Primary" className="flex flex-1 flex-col gap-0.5 py-2">
        <NavTabs
          items={SIDEBAR_ITEMS}
          pathname={pathname}
          className="flex min-h-11 w-full items-center gap-3 px-5 text-xs"
        />
      </nav>
      <div className="flex flex-col gap-2 border-t border-divider p-4 text-xs text-text-muted">
        <div className="flex items-center justify-between">
          <span>Units</span>
          <UnitToggle />
        </div>
        <div className="flex items-center justify-between">
          <span>Theme</span>
          <ThemeToggle />
        </div>
        <div className="flex items-center justify-between">
          <span>Sync Queue</span>
          <SyncLink compact={false} />
        </div>
      </div>
    </header>
  );
}

/** Phone and split screen: brand and settings; the split screen has its tabs below them. */
export function TopBar({
  pathname,
  withTabs,
}: {
  readonly pathname: string;
  readonly withTabs: boolean;
}): ReactElement {
  return (
    <header
      data-testid="shell-nav"
      className="sticky top-0 z-30 border-b border-divider bg-sidebar pt-[env(safe-area-inset-top)] short:static"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-2 sm:px-5">
        <Brand />
        <div className="flex shrink-0 items-center gap-1.5">
          <UnitToggle />
          <ThemeToggle />
          <SyncLink compact />
        </div>
      </div>
      {withTabs ? (
        <nav aria-label="Primary" className="grid grid-cols-5 border-t border-divider">
          <NavTabs
            items={TOP_ITEMS}
            pathname={pathname}
            className="flex min-h-11 min-w-0 items-center justify-center gap-2 px-2 text-xs"
          />
        </nav>
      ) : null}
    </header>
  );
}

/** Phone: fixed bottom tab bar. */
export function BottomNav({ pathname }: { readonly pathname: string }): ReactElement {
  return (
    <nav
      aria-label="Primary"
      data-testid="mobile-bottom-nav"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-divider bg-sidebar pb-[env(safe-area-inset-bottom)]"
    >
      <NavTabs
        items={BOTTOM_ITEMS}
        pathname={pathname}
        className="flex min-h-14 min-w-11 flex-col items-center justify-center gap-1 px-1 text-[11px] leading-none"
      />
    </nav>
  );
}
