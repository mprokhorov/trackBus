import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from 'react';

interface AnimatedSheetBodyProps {
  children: ReactNode;
  className?: string;
  /** Minimum body height in px so empty/short tabs stay visually balanced */
  minHeight?: number;
  /** Changing this key resets scrollTop smoothly to 0 (e.g. tab switch) */
  resetScrollKey?: string | number;
}

/**
 * Smoothly animates the height of a bottom sheet's scrollable body whenever its
 * content changes (switching tabs, skeletons -> data, day switch, search filtering),
 * clamped automatically to the parent .sheet's max-height so scrolling stays seamless.
 */
export function AnimatedSheetBody({
  children,
  className = '',
  minHeight = 140,
  resetScrollKey,
}: AnimatedSheetBodyProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [heightPx, setHeightPx] = useState<number | null>(null);
  const [animate, setAnimate] = useState(false);

  const measure = useCallback(() => {
    const scrollEl = scrollRef.current;
    const innerEl = innerRef.current;
    if (!scrollEl || !innerEl) return;

    const sheetEl = scrollEl.closest('.sheet') as HTMLElement | null;
    let maxBodyH = Math.round(window.innerHeight * 0.6);

    if (sheetEl) {
      const sheetStyle = getComputedStyle(sheetEl);
      const parsedMax = parseFloat(sheetStyle.maxHeight);
      const sheetMaxH = Number.isFinite(parsedMax) && parsedMax > 0
        ? parsedMax
        : window.innerHeight * 0.64;

      const padTop = parseFloat(sheetStyle.paddingTop) || 0;
      const padBottom = parseFloat(sheetStyle.paddingBottom) || 0;
      const borderTop = parseFloat(sheetStyle.borderTopWidth) || 0;
      const borderBottom = parseFloat(sheetStyle.borderBottomWidth) || 0;

      let siblingsH = 0;
      for (const child of Array.from(sheetEl.children)) {
        if (child === scrollEl) continue;
        const cEl = child as HTMLElement;
        const cStyle = getComputedStyle(cEl);
        siblingsH +=
          cEl.offsetHeight +
          (parseFloat(cStyle.marginTop) || 0) +
          (parseFloat(cStyle.marginBottom) || 0);
      }

      maxBodyH = Math.max(
        120,
        Math.floor(sheetMaxH - siblingsH - padTop - padBottom - borderTop - borderBottom)
      );
    }

    const contentH = Math.ceil(innerEl.scrollHeight);
    const clamped = Math.min(maxBodyH, Math.max(Math.min(minHeight, maxBodyH), contentH));
    setHeightPx((prev) => (prev === clamped ? prev : clamped));
  }, [minHeight]);

  // Measure immediately on mount (before first paint) without height transition,
  // then enable smooth transitions on the next animation frame.
  useLayoutEffect(() => {
    measure();
    const raf = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(raf);
  }, [measure]);

  useEffect(() => {
    const innerEl = innerRef.current;
    if (!innerEl) return;

    const ro = new ResizeObserver(() => {
      measure();
    });
    ro.observe(innerEl);

    const onResize = () => measure();
    window.addEventListener('resize', onResize);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [measure]);

  useEffect(() => {
    if (resetScrollKey === undefined) return;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    measure();
  }, [resetScrollKey, measure]);

  return (
    <div
      ref={scrollRef}
      className={`sheet-body ${animate ? 'is-height-animated' : ''}`}
      style={heightPx !== null ? { height: `${heightPx}px` } : undefined}
    >
      <div ref={innerRef} className={`sheet-body-inner ${className}`.trim()}>
        {children}
      </div>
    </div>
  );
}

/**
 * Adds tactile pull-down-to-close gesture on a sheet's handle & header area.
 */
export function useSheetDragClose(onClose: () => void) {
  const startYRef = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const onTouchStart = useCallback((e: TouchEvent) => {
    if (e.touches.length !== 1) return;
    startYRef.current = e.touches[0].clientY;
    setDragging(true);
  }, []);

  const onTouchMove = useCallback((e: TouchEvent) => {
    if (startYRef.current === null || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - startYRef.current;
    if (dy > 0) {
      // Gentle rubber-band damping past 160px
      const damped = dy > 160 ? 160 + (dy - 160) * 0.35 : dy;
      setDragY(damped);
    } else {
      setDragY(0);
    }
  }, []);

  const finishDrag = useCallback(() => {
    if (startYRef.current === null) return;
    startYRef.current = null;
    setDragging(false);
    if (dragY > 72) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  }, [dragY, onClose]);

  const sheetStyle =
    dragY > 0
      ? {
          transform: `translateY(${Math.round(dragY)}px)`,
          transition: dragging ? 'none' : 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
        }
      : undefined;

  const dragBind = {
    onTouchStart,
    onTouchMove,
    onTouchEnd: finishDrag,
    onTouchCancel: finishDrag,
  };

  return { sheetStyle, dragBind };
}
