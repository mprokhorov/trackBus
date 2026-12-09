import {
  useEffect,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';

/**
 * Attaches a sleek, zero-rerender in-app overlay scrollbar (vertical or horizontal)
 * directly to a scrollable DOM element. Native OS scrollbars are hidden via CSS.
 */
export function useInAppScrollbar(
  scrollRef: RefObject<HTMLElement | null>,
  thumbRef: RefObject<HTMLDivElement | null>,
  trackRef: RefObject<HTMLDivElement | null>,
  axis: 'x' | 'y',
  opts?: {
    /** Optional wrapper element to receive data-fade-start / data-fade-end attributes */
    wrapRef?: RefObject<HTMLElement | null>;
    /** Convert vertical mouse wheel to horizontal scroll when axis === 'x' */
    wheelHorizontal?: boolean;
    /** Toggle scrollbar attachment dynamically without unmounting scroll DOM */
    active?: boolean;
  }
) {
  const wrapRef = opts?.wrapRef;
  const wheelHorizontal = opts?.wheelHorizontal ?? axis === 'x';
  const active = opts?.active ?? true;

  useEffect(() => {
    const el = scrollRef.current;
    const thumb = thumbRef.current;
    const track = trackRef.current;
    const wrap = wrapRef?.current ?? track?.parentElement ?? null;

    if (!active) {
      track?.classList.remove('has-overflow', 'is-visible');
      if (wrap) {
        wrap.dataset.fadeStart = '0';
        wrap.dataset.fadeEnd = '0';
      }
      return;
    }

    if (!el || !thumb || !track) return;

    let hideTimer: number | null = null;
    let rafId: number | null = null;

    const update = (showActive: boolean) => {
      const client = axis === 'y' ? el.clientHeight : el.clientWidth;
      const total = axis === 'y' ? el.scrollHeight : el.scrollWidth;
      const pos = axis === 'y' ? el.scrollTop : el.scrollLeft;
      const maxScroll = Math.max(0, total - client);
      const hasOverflow = maxScroll > 2;

      track.classList.toggle('has-overflow', hasOverflow);

      if (wrap) {
        if (hasOverflow) {
          wrap.dataset.fadeStart = pos > 3 ? '1' : '0';
          wrap.dataset.fadeEnd = pos < maxScroll - 3 ? '1' : '0';
        } else {
          wrap.dataset.fadeStart = '0';
          wrap.dataset.fadeEnd = '0';
        }
      }

      if (!hasOverflow) {
        track.classList.remove('is-visible');
        return;
      }

      const trackLen = axis === 'y' ? track.clientHeight : track.clientWidth;
      if (trackLen <= 0) return;

      const ratio = client / total;
      const minThumb = axis === 'y' ? 26 : 30;
      const thumbLen = Math.max(minThumb, Math.min(trackLen * 0.72, trackLen * ratio));
      const travel = Math.max(0, trackLen - thumbLen);
      const progress = maxScroll > 0 ? Math.max(0, Math.min(1, pos / maxScroll)) : 0;
      const offset = travel * progress;

      if (axis === 'y') {
        thumb.style.height = `${thumbLen.toFixed(1)}px`;
        thumb.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
      } else {
        thumb.style.width = `${thumbLen.toFixed(1)}px`;
        thumb.style.transform = `translate3d(${offset.toFixed(1)}px, 0, 0)`;
      }

      if (showActive) {
        track.classList.add('is-visible');
        if (hideTimer !== null) window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => {
          hideTimer = null;
          track.classList.remove('is-visible');
        }, 900);
      }
    };

    const scheduleUpdate = (showActive: boolean) => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        update(showActive);
      });
    };

    const onScroll = () => scheduleUpdate(true);
    const onPointerEnter = () => scheduleUpdate(true);

    const onWheel = (e: WheelEvent) => {
      if (axis !== 'x' || !wheelHorizontal) return;
      if (el.scrollWidth <= el.clientWidth + 2) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && Math.abs(e.deltaY) > 0) {
        const next = el.scrollLeft + e.deltaY;
        const max = el.scrollWidth - el.clientWidth;
        if ((e.deltaY > 0 && el.scrollLeft < max - 1) || (e.deltaY < 0 && el.scrollLeft > 1)) {
          e.preventDefault();
          el.scrollLeft = Math.max(0, Math.min(max, next));
          scheduleUpdate(true);
        }
      }
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('pointerenter', onPointerEnter, { passive: true });
    if (axis === 'x' && wheelHorizontal) {
      el.addEventListener('wheel', onWheel, { passive: false });
    }

    const ro = new ResizeObserver(() => scheduleUpdate(false));
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }

    const mo = new MutationObserver(() => scheduleUpdate(false));
    mo.observe(el, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });

    scheduleUpdate(false);

    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointerenter', onPointerEnter);
      if (axis === 'x' && wheelHorizontal) {
        el.removeEventListener('wheel', onWheel);
      }
      ro.disconnect();
      mo.disconnect();
      if (hideTimer !== null) window.clearTimeout(hideTimer);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [scrollRef, thumbRef, trackRef, wrapRef, axis, wheelHorizontal, active]);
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
  /** Keep scrollbar subtly visible when overflow exists (useful for mini-scoreboard cue) */
  alwaysShowTrack?: boolean;
}

/**
 * Horizontal in-app scroll container with subtle edge fades and a floating Liquid Glass
 * bottom pill thumb (zero native OS scrollbar).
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
  alwaysShowTrack = false,
}: InAppScrollXProps) {
  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const activeScrollRef = scrollerRef ?? internalScrollRef;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  useInAppScrollbar(activeScrollRef, thumbRef, trackRef, 'x', { wrapRef });

  return (
    <div
      ref={wrapRef}
      className={`inapp-scroll-x-wrap ${alwaysShowTrack ? 'is-persistent-bar' : ''} ${className}`.trim()}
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
      <div ref={trackRef} className="inapp-scroll-track-x" aria-hidden="true">
        <div ref={thumbRef} className="inapp-scroll-thumb-x" />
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
 * Vertical in-app scroll container with a floating Liquid Glass right-edge pill thumb
 * (zero native OS scrollbar).
 */
export function InAppScrollY({
  children,
  className = '',
  scrollerClassName = '',
  style,
}: InAppScrollYProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  useInAppScrollbar(scrollRef, thumbRef, trackRef, 'y', { wrapRef });

  return (
    <div ref={wrapRef} className={`inapp-scroll-y-wrap ${className}`.trim()} style={style}>
      <div ref={scrollRef} className={`inapp-scroll-y ${scrollerClassName}`.trim()}>
        {children}
      </div>
      <div ref={trackRef} className="inapp-scroll-track-y" aria-hidden="true">
        <div ref={thumbRef} className="inapp-scroll-thumb-y" />
      </div>
    </div>
  );
}
