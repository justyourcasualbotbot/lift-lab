import type { ReactElement, ReactNode } from "react";

export interface PageHeaderProps {
  readonly title: string;
  readonly subtitle?: ReactNode | undefined;
  /** Next to the title: source or status badges. */
  readonly badges?: ReactNode | undefined;
  readonly actions?: ReactNode | undefined;
}

export function PageHeader({ title, subtitle, badges, actions }: PageHeaderProps): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="break-words text-xl font-bold tracking-tight text-text lg:text-2xl">
            {title}
          </h1>
          {badges}
        </div>
        {subtitle !== undefined ? (
          <p className="mt-1 break-words text-xs text-text-muted">{subtitle}</p>
        ) : null}
      </div>
      {actions !== undefined ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
