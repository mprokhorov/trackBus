import {
  useEffect,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';

interface HorizontalScrollUXOptions {
  wrapRef?: RefObject<HTMLElement | null>;
  wheelHorizontal?: boolean;
  active?: boolean;
}

/**
 * Lightweight native-scroll helper for horizontal containers:
 * - Updates subtle left/right edge-fade attributes on the wrapper
 * - Converts vertical mouse-wheel deltas to horizontal scroll on desktop
 * Uses native OS scrollbars everywhere.
 */
export function useHorizontalScrollUX(
  scrollRef: RefObject<HTMLElement | null>,
  options: HorizontalScrollUXOptions = {}
) {
  const { wrapRef, wheelHorizontal = true, active = true } = options;

  useEffect(() => {
    const el = scrollRef.current;
    const wrap = wrapRef?.current ?? null;
    if (!el || !active) {
      wrap?.removeAttribute('data-fade-start');
      wrap?.removeAttribute('data-fade-end');
      return;
    }

    let rafId: number | null = null;

    const update = () => {
      rafId = null;
      const client = el.clientWidth;
      const total = el.scrollWidth;
      const maxScroll = Math.max(0, total - client);
      const hasOverflow = maxScroll > 2;

      if (wrap) {
        if (!hasOverflow) {
          wrap.removeAttribute('data-fade-start');
          wrap.removeAttribute('data-fade-end');
        } else {
          const pos = el.scrollLeft;
          wrap.dataset.fadeStart = pos > 4 ? '1' : '0';
          wrap.dataset.fadeEnd = pos < maxScroll - 4 ? '1' : '0';
        }
      }
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(update);
    };

    const onWheel = (e: WheelEvent) => {
      if (!wheelHorizontal) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 2) return;
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      const dy = e.deltaY * scale;

      if (!e.shiftKey) {
        const body = el.closest('.sheet-body') as HTMLElement | null;
        if (body && body.scrollHeight > body.clientHeight + 2) {
          const canScrollVert =
            (dy > 0 && body.scrollTop + body.clientHeight < body.scrollHeight - 1) ||
            (dy < 0 && body.scrollTop > 1);
          if (canScrollVert) return;
        }
      }

      const next = el.scrollLeft + dy;
      if ((dy > 0 && el.scrollLeft < maxScroll - 1) || (dy < 0 && el.scrollLeft > 1)) {
        e.preventDefault();
        el.scrollLeft = Math.max(0, Math.min(maxScroll, next));
      }
    };

    update();
    el.addEventListener('scroll', schedule, { passive: true });
    if (wheelHorizontal) {
      el.addEventListener('wheel', onWheel, { passive: false });
    }

    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);

    const mo = new MutationObserver(schedule);
    mo.observe(el, { childList: true, subtree: true });

    return () => {
      el.removeEventListener('scroll', schedule);
      if (wheelHorizontal) {
        el.removeEventListener('wheel', onWheel);
      }
      ro.disconnect();
      mo.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [scrollRef, wrapRef, wheelHorizontal, active]);
}

interface InAppScrollXProps {
  children: ReactNode;
  className?: string;
  scrollerClassName?: string;
  style?: CSSProperties;
  scrollerRef?: RefObject<HTMLDivElement | null>;
  onPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

/**
 * Horizontal native-scroll container with subtle edge fades.
 */
export function InAppScrollX({
  children,
  className = '',
  scrollerClassName = '',
  style,
  scrollerRef,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: InAppScrollXProps) {
  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const activeScrollRef = scrollerRef ?? internalScrollRef;
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useHorizontalScrollUX(activeScrollRef, { wrapRef });

  return (
    <div
      ref={wrapRef}
      className={`inapp-scroll-x-wrap ${className}`.trim()}
      style={style}
    >
      <div
        ref={activeScrollRef}
        className={`inapp-scroll-x ${scrollerClassName}`.trim()}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {children}
      </div>
    </div>
  );
}

interface InAppScrollYProps {
  children: ReactNode;
  className?: string;
  scrollerClassName?: string;
  style?: CSSProperties;
}

/**
 * Vertical native-scroll container.
 */
export function InAppScrollY({
  children,
  className = '',
  scrollerClassName = '',
  style,
}: InAppScrollYProps) {
  return (
    <div className={`inapp-scroll-y-wrap ${className}`.trim()} style={style}>
      <div className={`inapp-scroll-y ${scrollerClassName}`.trim()}>
        {children}
      </div>
    </div>
  );
}
