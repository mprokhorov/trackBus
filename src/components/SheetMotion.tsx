import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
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
 * Tactile two-stage bottom-sheet drag & detent controller:
 * - Swipe down from expanded -> snaps into compact peek bar (header stays visible so user can inspect the map)
 * - Swipe up or tap header/handle while collapsed -> expands back smoothly
 * - Swipe down again while collapsed -> closes the sheet
 * - Tap the handle pill while expanded -> toggles peek mode
 */
export function useSheetDragClose(onClose: () => void, expandSignal?: number) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const dragZoneRef = useRef<HTMLDivElement | null>(null);

  const [isCollapsed, setIsCollapsed] = useState(false);
  const [peekOffset, setPeekOffset] = useState(0);
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const [animateTransform, setAnimateTransform] = useState(false);

  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startTime: number;
    startOffset: number;
    peekMax: number;
    startedCollapsed: boolean;
    startedOnHandle: boolean;
    lastY: number;
  } | null>(null);

  const computePeekOffset = useCallback((): number => {
    const sheetEl = sheetRef.current;
    const zoneEl = dragZoneRef.current;
    if (!sheetEl || !zoneEl) return 0;
    const style = getComputedStyle(sheetEl);
    const padBottom = parseFloat(style.paddingBottom) || 0;
    return Math.max(0, Math.round(sheetEl.offsetHeight - zoneEl.offsetHeight - padBottom));
  }, []);

  // Re-expand automatically when the user taps the same stop/route again on the map
  const prevExpandSignalRef = useRef(expandSignal);
  useEffect(() => {
    if (expandSignal !== undefined && expandSignal !== prevExpandSignalRef.current) {
      prevExpandSignalRef.current = expandSignal;
      setAnimateTransform(true);
      setIsCollapsed(false);
      setDragOffset(null);
    }
  }, [expandSignal]);

  // Keep collapsed peek header pinned steadily even when background data updates sheet body height
  useEffect(() => {
    const sheetEl = sheetRef.current;
    const zoneEl = dragZoneRef.current;
    if (!sheetEl || !zoneEl) return;

    const syncPeek = () => {
      const nextPeek = computePeekOffset();
      setPeekOffset((prev) => {
        if (prev === nextPeek) return prev;
        setAnimateTransform(false);
        return nextPeek;
      });
    };

    syncPeek();
    const ro = new ResizeObserver(syncPeek);
    ro.observe(sheetEl);
    ro.observe(zoneEl);
    window.addEventListener('resize', syncPeek);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncPeek);
    };
  }, [computePeekOffset]);

  const expand = useCallback(() => {
    setAnimateTransform(true);
    setIsCollapsed(false);
    setDragOffset(null);
  }, []);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, a, select, textarea, label')) return;

      const peekMax = computePeekOffset();
      setPeekOffset(peekMax);
      const startOffset = isCollapsed ? peekMax : 0;

      dragStateRef.current = {
        pointerId: e.pointerId,
        startY: e.clientY,
        lastY: e.clientY,
        startTime: performance.now(),
        startOffset,
        peekMax,
        startedCollapsed: isCollapsed,
        startedOnHandle: Boolean(target?.closest('.sheet-handle')),
      };

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      setAnimateTransform(false);
      setDragOffset(startOffset);
    },
    [computePeekOffset, isCollapsed]
  );

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    st.lastY = e.clientY;
    const raw = st.startOffset + (e.clientY - st.startY);

    let clamped: number;
    if (raw < 0) {
      // Gentle rubber-band resistance above expanded position
      clamped = Math.max(-24, raw * 0.22);
    } else if (raw > st.peekMax) {
      // Tactile resistance past the collapsed peek detent
      clamped = st.peekMax + (raw - st.peekMax) * 0.45;
    } else {
      clamped = raw;
    }
    setDragOffset(clamped);
  }, []);

  const finishPointer = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, canceled = false) => {
      const st = dragStateRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      dragStateRef.current = null;

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }

      const dy = (canceled ? st.lastY : e.clientY) - st.startY;
      const dt = Math.max(16, performance.now() - st.startTime);
      const velocity = dy / dt; // px/ms, positive = downward

      setAnimateTransform(true);
      setDragOffset(null);

      if (canceled) return;

      // Tap gesture (minimal vertical travel)
      if (Math.abs(dy) < 8) {
        if (st.startedCollapsed) {
          setIsCollapsed(false);
        } else if (st.startedOnHandle && st.peekMax > 32) {
          setPeekOffset(st.peekMax);
          setIsCollapsed(true);
        }
        return;
      }

      if (!st.startedCollapsed) {
        // Swiping down from expanded -> snap into peek (collapsed) if possible, else close
        if (dy > 42 || (velocity > 0.35 && dy > 18)) {
          if (st.peekMax > 32) {
            setPeekOffset(st.peekMax);
            setIsCollapsed(true);
          } else {
            onClose();
          }
        }
      } else {
        // From peek (collapsed): swipe up -> expand, swipe down -> close
        if (dy < -30 || (velocity < -0.3 && dy < -14)) {
          setIsCollapsed(false);
        } else if (dy > 46 || (velocity > 0.35 && dy > 18)) {
          onClose();
        }
      }
    },
    [onClose]
  );

  const isDragging = dragOffset !== null;
  const activeY = isDragging ? dragOffset : isCollapsed ? peekOffset : 0;

  const sheetStyle: CSSProperties = {
    ['--sheet-y' as string]: `${Math.round(activeY)}px`,
    ...(activeY !== 0 || isDragging || animateTransform
      ? {
          transform: `translate3d(0, ${Math.round(activeY)}px, 0)`,
          transition: isDragging
            ? 'none'
            : animateTransform
            ? 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)'
            : 'none',
        }
      : {}),
  };

  const dragBind = {
    ref: dragZoneRef,
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => finishPointer(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => finishPointer(e, true),
  };

  return { sheetRef, isCollapsed, isDragging, expand, sheetStyle, dragBind };
}
