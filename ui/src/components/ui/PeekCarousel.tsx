import {
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { peekGap } from "@/components/ui/peekGap";

/** A mouse that moves less than this between press and release is a click. */
const DRAG_START_PX = 5;

const FADE_CLASS =
  "pointer-events-none absolute top-0 bottom-px w-7 from-app to-transparent transition-opacity duration-150";

export interface PeekCarouselProps {
  readonly label: string;
  readonly testId?: string | undefined;
  readonly children: ReactNode;
}

/**
 * A row of underlined tabs that scrolls sideways, flat so that it does not look like
 * buttons. The right edge always cuts through a tab to show that there is more, with a
 * fade on each side that goes on; there are no arrows and no scrollbar. Touch swipes it,
 * a mouse drags it, Shift and the wheel scroll it, and choosing a tab brings its
 * neighbours into view. The plain wheel keeps scrolling the page.
 */
export function PeekCarousel({ label, testId, children }: PeekCarouselProps): ReactElement {
  const scrollerRef = useRef<HTMLFieldSetElement>(null);
  const [more, setMore] = useState<boolean>(false);
  const [back, setBack] = useState<boolean>(false);
  const dragRef = useRef<{ readonly x: number; readonly left: number } | null>(null);
  const draggedRef = useRef<boolean>(false);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) {
      return;
    }
    const update = (): void => {
      setMore(scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft > 8);
      setBack(scroller.scrollLeft > 8);
    };
    const adjust = (): void => {
      const widths = [...scroller.children].map((item) => item.getBoundingClientRect().width);
      const inset = Number.parseFloat(getComputedStyle(scroller).paddingLeft) || 0;
      scroller.style.columnGap = `${peekGap(widths, scroller.clientWidth, inset)}px`;
      update();
    };
    adjust();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(adjust);
    observer?.observe(scroller);
    for (const item of scroller.children) {
      observer?.observe(item);
    }
    return () => {
      scroller.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  });

  // Touch and pen scroll by themselves; only a mouse needs help.
  const startDrag = (event: PointerEvent<HTMLFieldSetElement>): void => {
    draggedRef.current = false;
    if (event.pointerType === "mouse" && event.button === 0) {
      dragRef.current = { x: event.clientX, left: event.currentTarget.scrollLeft };
    }
  };

  const drag = (event: PointerEvent<HTMLFieldSetElement>): void => {
    const start = dragRef.current;
    if (start === null) {
      return;
    }
    const scroller = event.currentTarget;
    const distance = event.clientX - start.x;
    if (!draggedRef.current) {
      if (Math.abs(distance) < DRAG_START_PX) {
        return;
      }
      draggedRef.current = true;
      scroller.dataset["dragging"] = "";
      // Goes on when the pointer leaves the strip.
      scroller.setPointerCapture(event.pointerId);
    }
    scroller.scrollLeft = start.left - distance;
  };

  const endDrag = (event: PointerEvent<HTMLFieldSetElement>): void => {
    dragRef.current = null;
    delete event.currentTarget.dataset["dragging"];
  };

  /** Letting go after a drag must not choose the item under the pointer. */
  const swallowDragClick = (event: MouseEvent<HTMLFieldSetElement>): void => {
    if (draggedRef.current) {
      draggedRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div className="relative -mx-(--bleed)">
      <fieldset
        ref={scrollerRef}
        onPointerDown={startDrag}
        onPointerMove={drag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={swallowDragClick}
        data-testid={testId}
        aria-label={label}
        className="peek-scroll m-0 min-w-0 border-0 border-b border-divider py-0"
      >
        {children}
      </fieldset>
      <div
        aria-hidden="true"
        className={`${FADE_CLASS} left-0 bg-linear-to-r ${back ? "opacity-100" : "opacity-0"}`}
      />
      <div
        aria-hidden="true"
        className={`${FADE_CLASS} right-0 bg-linear-to-l ${more ? "opacity-100" : "opacity-0"}`}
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
