import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";

export interface PeekCarouselProps {
  readonly label: string;
  readonly testId?: string | undefined;
  readonly children: ReactNode;
}

/**
 * A row of underlined tabs that scrolls sideways, flat so that it does not look like
 * buttons. The next item peeks in from the right under
 * a fade; there are no arrows and no scrollbar. Touch swipes it, Shift and the wheel
 * scroll it, and choosing a peeking item brings the next ones into view. The plain
 * wheel keeps scrolling the page.
 */
export function PeekCarousel({ label, testId, children }: PeekCarouselProps): ReactElement {
  const scrollerRef = useRef<HTMLFieldSetElement>(null);
  const [more, setMore] = useState<boolean>(false);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) {
      return;
    }
    const update = (): void =>
      setMore(scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 8);
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(scroller);
    for (const item of scroller.children) {
      observer?.observe(item);
    }
    return () => {
      scroller.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  });

  return (
    <div className="relative -mx-(--bleed)">
      <fieldset
        ref={scrollerRef}
        data-testid={testId}
        aria-label={label}
        className="peek-scroll m-0 min-w-0 border-0 border-b border-divider py-0"
      >
        {children}
      </fieldset>
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute top-0 right-0 bottom-px w-10 bg-linear-to-l from-app to-transparent transition-opacity duration-150 ${more ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}

export interface PeekItemProps {
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly title: string;
  readonly sub: string;
  /** Marks an item that needs attention, with words for screen readers. */
  readonly problem?: string | undefined;
  readonly testId?: string | undefined;
}

export function PeekItem({
  active,
  onSelect,
  title,
  sub,
  problem,
  testId,
}: PeekItemProps): ReactElement {
  const itemRef = useRef<HTMLButtonElement>(null);

  // Also when it was chosen elsewhere, such as a new day or a jump to an error.
  // Moves the strip only: scrollIntoView would move the page too.
  useEffect(() => {
    const item = itemRef.current;
    const scroller = item?.parentElement;
    if (active && item !== null && scroller) {
      scroller.scrollLeft = item.offsetLeft - (scroller.clientWidth - item.offsetWidth) / 2;
    }
  }, [active]);

  return (
    <button
      ref={itemRef}
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onSelect}
      className="peek-item min-h-11 min-w-20 max-w-48 px-3.5 pt-2 pb-2.5 -outline-offset-2"
    >
      <span className="flex items-center gap-1.5 text-sm font-bold leading-tight">
        <span className="min-w-0 truncate">{title}</span>
        {problem !== undefined ? (
          <>
            <span className="text-danger-text" aria-hidden="true">
              !
            </span>
            <span className="sr-only">{problem}</span>
          </>
        ) : null}
      </span>
      <span className="mt-1 block truncate text-[11px] text-text-muted tabular-nums-metric">
        {sub}
      </span>
    </button>
  );
}
