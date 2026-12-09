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
import { triggerHaptic } from '../utils/haptics';
import { useInAppScrollbar } from './InAppScroll';

export type SheetNavMode = 'open' | 'push' | 'pop';

// Tracks the settled body height while an overlay stack is open so navigating between
// sheets (e.g. Route -> Stop -> Back) holds height seamlessly without collapsing to skeletons.
let sharedOpenBodyHeight: number | null = null;

export function resetSharedSheetBodyHeight(): void {
  sharedOpenBodyHeight = null;
}

interface AnimatedSheetBodyProps {
  children: ReactNode;
  className?: string;
  /** Minimum body height in px so empty/short tabs stay visually balanced */
  minHeight?: number;
  /** Changing this key resets scrollTop smoothly to 0 (e.g. tab switch) */
  resetScrollKey?: string | number;
  /**
   * When true, holds the current sheet body height (never shrinks to a shorter skeleton).
   * Once loading completes, settles smoothly ONCE only if the final content height differs.
   */
  loading?: boolean;
  /**
   * When true (navigating between already-open sheets via push/pop), inherits the previous
   * sheet's settled body height on mount so the sheet frame never bounces during transitions.
   */
  preserveHeight?: boolean;
  /**
   * Optional expanded detent flag from useSheetDragClose; triggers smooth re-measure when toggled.
   */
  expanded?: boolean;
}

/**
 * Smoothly animates the height of a bottom sheet's scrollable body whenever its
 * content changes (switching tabs, skeletons -> data, day switch, search filtering),
 * holding height steady during async loads so the sheet never shrinks and rebounds.
 */
export function AnimatedSheetBody({
  children,
  className = '',
  minHeight = 140,
  resetScrollKey,
  loading = false,
  preserveHeight = false,
  expanded = false,
}: AnimatedSheetBodyProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const measureRafRef = useRef<number | null>(null);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const preserveHeightRef = useRef(preserveHeight);
  preserveHeightRef.current = preserveHeight;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const minHeightRef = useRef(minHeight);
  minHeightRef.current = minHeight;

  useInAppScrollbar(scrollRef, thumbRef, trackRef, 'y', { wrapRef: shellRef });

  const [heightPx, setHeightPx] = useState<number | null>(null);
  const [animate, setAnimate] = useState(false);

  const computeBounds = useCallback(() => {
    const shellEl = shellRef.current;
    const scrollEl = scrollRef.current;
    const innerEl = innerRef.current;
    if (!shellEl || !scrollEl || !innerEl) return null;

    const sheetEl = shellEl.closest('.sheet') as HTMLElement | null;
    if (
      sheetEl &&
      (sheetEl.classList.contains('is-closing') ||
        sheetEl.classList.contains('is-dragging'))
    ) {
      return null;
    }

    const vh = window.visualViewport?.height || window.innerHeight;
    const isDesktop = window.innerWidth >= 640;
    const isTallSheet = Boolean(sheetEl?.classList.contains('sheet-tall'));
    const isExp = expandedRef.current;

    // Compute exact target detent height directly (never read a mid-transition CSS max-height!)
    const sheetMaxH = isTallSheet
      ? isDesktop
        ? vh - 32
        : vh * 0.84
      : isExp
      ? isDesktop
        ? vh - 68
        : vh * 0.84
      : isDesktop
      ? Math.min(480, vh - 88)
      : vh * 0.46;

    let maxBodyH = Math.round(sheetMaxH);

    if (sheetEl) {
      const sheetStyle = getComputedStyle(sheetEl);
      const padTop = parseFloat(sheetStyle.paddingTop) || 0;
      const padBottom = parseFloat(sheetStyle.paddingBottom) || 0;
      const borderTop = parseFloat(sheetStyle.borderTopWidth) || 0;
      const borderBottom = parseFloat(sheetStyle.borderBottomWidth) || 0;

      let siblingsH = 0;
      for (const child of Array.from(sheetEl.children)) {
        if (child === shellEl) continue;
        const cEl = child as HTMLElement;
        const cStyle = getComputedStyle(cEl);
        siblingsH +=
          cEl.offsetHeight +
          (parseFloat(cStyle.marginTop) || 0) +
          (parseFloat(cStyle.marginBottom) || 0);
      }

      maxBodyH = Math.max(
        72,
        Math.floor(sheetMaxH - siblingsH - padTop - padBottom - borderTop - borderBottom)
      );
    }

    const contentH = Math.ceil(innerEl.offsetHeight);
    const floorH = Math.min(minHeightRef.current, maxBodyH);
    const clamped = Math.min(maxBodyH, Math.max(floorH, contentH));
    return { maxBodyH, floorH, clamped };
  }, []);

  const measureNow = useCallback(() => {
    const bounds = computeBounds();
    if (!bounds) return;
    const { clamped } = bounds;

    setHeightPx((prev) => {
      // Never shrink while new data is loading — avoid shrink-then-rebound bounce!
      if (loadingRef.current && prev !== null && clamped < prev) {
        return prev;
      }
      if (!loadingRef.current) {
        sharedOpenBodyHeight = clamped;
      }
      if (prev !== null && Math.abs(prev - clamped) <= 1) {
        return prev;
      }
      return clamped;
    });
  }, [computeBounds]);

  const scheduleMeasure = useCallback(() => {
    if (measureRafRef.current !== null) return;
    measureRafRef.current = requestAnimationFrame(() => {
      measureRafRef.current = null;
      measureNow();
    });
  }, [measureNow]);

  // Measure before first paint: if navigating from an already-open sheet, seed height
  // from sharedOpenBodyHeight so the sheet shell stays rock-steady instead of jumping.
  useLayoutEffect(() => {
    const bounds = computeBounds();
    if (bounds) {
      const { maxBodyH, floorH, clamped } = bounds;
      const inherited =
        preserveHeightRef.current && sharedOpenBodyHeight !== null
          ? Math.min(maxBodyH, Math.max(floorH, sharedOpenBodyHeight))
          : null;

      if (inherited !== null) {
        setHeightPx(inherited);
      } else {
        setHeightPx(clamped);
        if (!loadingRef.current) {
          sharedOpenBodyHeight = clamped;
        }
      }
    }

    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      setAnimate(true);
      // If inherited height differs from already-ready (cached) content, glide smoothly once
      if (!loadingRef.current) {
        raf2 = requestAnimationFrame(() => measureNow());
      }
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [computeBounds, measureNow]);

  // When loading finishes, measure once and settle only if final height genuinely changed
  useEffect(() => {
    if (!loading) {
      scheduleMeasure();
    }
  }, [loading, scheduleMeasure]);

  // Re-measure when sheet detent switches between compact and expanded
  useEffect(() => {
    scheduleMeasure();
  }, [expanded, minHeight, scheduleMeasure]);

  useEffect(() => {
    const innerEl = innerRef.current;
    if (!innerEl) return;

    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(innerEl);

    window.addEventListener('resize', scheduleMeasure);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      if (measureRafRef.current !== null) {
        cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
    };
  }, [scheduleMeasure]);

  useEffect(() => {
    if (resetScrollKey === undefined) return;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    scheduleMeasure();
  }, [resetScrollKey, scheduleMeasure]);

  return (
    <div ref={shellRef} className="sheet-body-shell">
      <div
        ref={scrollRef}
        className={`sheet-body ${animate ? 'is-height-animated' : ''}`}
        style={heightPx !== null ? { height: `${heightPx}px` } : undefined}
      >
        <div ref={innerRef} className={`sheet-body-inner ${className}`.trim()}>
          {children}
        </div>
      </div>
      <div ref={trackRef} className="inapp-scroll-track-y" aria-hidden="true">
        <div ref={thumbRef} className="inapp-scroll-thumb-y" />
      </div>
    </div>
  );
}

/** Asymptotic iOS-style rubber band resistance when pulling past a boundary */
function rubberBand(overshoot: number, limit = 44): number {
  const abs = Math.abs(overshoot);
  const damped = (1 - 1 / (abs * 0.012 + 1)) * limit;
  return overshoot < 0 ? -damped : damped;
}

/**
 * Native-grade 120Hz spring-physics bottom-sheet detent controller:
 * - Zero React re-renders during drag or spring settling (direct GPU transform updates)
 * - Real finger velocity inheritance into a sub-stepped harmonic spring integrator
 * - Continuous 1:1 opacity/depth scrubbing via --sheet-collapse CSS variable
 * - Compact default (46dvh): swipe up -> expand (78dvh), swipe down -> default -> peek -> dismiss
 */
export function useSheetDragClose(
  onClose: () => void,
  expandSignal?: number,
  closing = false,
  onBeforeExpandChange?: (nextExpanded: boolean) => void
) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const dragZoneRef = useRef<HTMLDivElement | null>(null);

  const [isCollapsed, setIsCollapsed] = useState(false);
  const isCollapsedRef = useRef(false);
  isCollapsedRef.current = isCollapsed;

  const [isExpanded, setIsExpanded] = useState(false);
  const isExpandedRef = useRef(false);
  isExpandedRef.current = isExpanded;

  const onBeforeExpandChangeRef = useRef(onBeforeExpandChange);
  onBeforeExpandChangeRef.current = onBeforeExpandChange;

  const commitExpanded = useCallback((next: boolean) => {
    if (next === isExpandedRef.current) return;
    onBeforeExpandChangeRef.current?.(next);
    isExpandedRef.current = next;
    setIsExpanded(next);
  }, []);

  const physicsRef = useRef({
    y: 0,
    v: 0,
    targetY: 0,
    peekMax: 0,
    mode: 'idle' as 'idle' | 'dragging' | 'spring',
    rafId: null as number | null,
    lastFrameMs: 0,
  });

  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    lastY: number;
    startOffset: number;
    peekMax: number;
    startedCollapsed: boolean;
    startedOnHandle: boolean;
    samples: Array<{ y: number; t: number }>;
  } | null>(null);

  const computePeekOffset = useCallback((): number => {
    const sheetEl = sheetRef.current;
    const zoneEl = dragZoneRef.current;
    if (!sheetEl || !zoneEl) return 0;
    const style = getComputedStyle(sheetEl);
    const padBottom = parseFloat(style.paddingBottom) || 0;
    return Math.max(0, Math.round(sheetEl.offsetHeight - zoneEl.offsetHeight - padBottom));
  }, []);

  const applyDomPosition = useCallback((y: number, peekMax: number, forceTransform: boolean) => {
    const sheetEl = sheetRef.current;
    if (!sheetEl) return;

    const collapse = peekMax > 1 ? Math.max(0, Math.min(1, y / peekMax)) : 0;
    sheetEl.style.setProperty('--sheet-y', `${y.toFixed(3)}px`);
    sheetEl.style.setProperty('--sheet-collapse', collapse.toFixed(4));

    if (forceTransform || Math.abs(y) > 0.02) {
      sheetEl.style.transform = `translate3d(0, ${y.toFixed(3)}px, 0)`;
    } else {
      sheetEl.style.transform = '';
    }
  }, []);

  const stopSpring = useCallback(() => {
    const p = physicsRef.current;
    if (p.rafId !== null) {
      cancelAnimationFrame(p.rafId);
      p.rafId = null;
    }
    if (p.mode === 'spring') {
      p.mode = 'idle';
    }
  }, []);

  const springTo = useCallback(
    (targetY: number, initialVelocityPxPerSec = 0) => {
      const sheetEl = sheetRef.current;
      const p = physicsRef.current;
      stopSpring();

      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      if (reduced || !sheetEl) {
        p.y = targetY;
        p.v = 0;
        p.targetY = targetY;
        p.mode = 'idle';
        applyDomPosition(targetY, p.peekMax, targetY > 0.02);
        return;
      }

      sheetEl.style.animation = 'none';
      p.targetY = targetY;
      p.v = Math.max(-2800, Math.min(2800, initialVelocityPxPerSec));
      p.mode = 'spring';
      p.lastFrameMs = performance.now();

      // Critically-near damped spring: instant authority, zero sluggishness, silky tail
      const stiffness = 360;
      const damping = Math.abs(p.v) > 950 ? 35 : 32.5;
      const subStepSec = 0.001;

      const step = (now: number) => {
        if (p.mode !== 'spring') return;
        const frameDt = Math.max(0.001, Math.min(0.04, (now - p.lastFrameMs) / 1000));
        p.lastFrameMs = now;

        let remaining = frameDt;
        while (remaining > 0) {
          const dt = remaining < subStepSec ? remaining : subStepSec;
          const force = -stiffness * (p.y - p.targetY) - damping * p.v;
          p.v += force * dt;
          p.y += p.v * dt;
          remaining -= dt;
        }

        if (Math.abs(p.y - p.targetY) < 0.12 && Math.abs(p.v) < 5) {
          p.y = p.targetY;
          p.v = 0;
          p.mode = 'idle';
          p.rafId = null;
          applyDomPosition(p.targetY, p.peekMax, p.targetY > 0.02);
          return;
        }

        applyDomPosition(p.y, p.peekMax, true);
        p.rafId = requestAnimationFrame(step);
      };

      p.rafId = requestAnimationFrame(step);
    },
    [applyDomPosition, stopSpring]
  );

  // Seamless handoff into CSS .is-closing dismiss animation from exact current subpixel y
  useLayoutEffect(() => {
    if (!closing) return;
    stopSpring();
    const sheetEl = sheetRef.current;
    if (!sheetEl) return;
    const p = physicsRef.current;
    sheetEl.classList.remove('is-dragging');
    sheetEl.style.setProperty('--sheet-y', `${p.y.toFixed(3)}px`);
    sheetEl.style.transform = '';
    sheetEl.style.animation = '';
  }, [closing, stopSpring]);

  // Re-expand smoothly when user taps the same stop/route again on the map
  const prevExpandSignalRef = useRef(expandSignal);
  useEffect(() => {
    if (expandSignal !== undefined && expandSignal !== prevExpandSignalRef.current) {
      prevExpandSignalRef.current = expandSignal;
      if (isCollapsedRef.current || Math.abs(physicsRef.current.y) > 0.5) {
        setIsCollapsed(false);
        springTo(0, 0);
      }
    }
  }, [expandSignal, springTo]);

  // Keep collapsed peek header pinned steadily even when background data updates sheet height
  useEffect(() => {
    const sheetEl = sheetRef.current;
    const zoneEl = dragZoneRef.current;
    if (!sheetEl || !zoneEl) return;

    const syncPeek = () => {
      const nextPeek = computePeekOffset();
      const p = physicsRef.current;
      p.peekMax = nextPeek;
      if (isCollapsedRef.current && p.mode === 'idle') {
        p.y = nextPeek;
        p.targetY = nextPeek;
        applyDomPosition(nextPeek, nextPeek, nextPeek > 0.02);
      }
    };

    syncPeek();
    const ro = new ResizeObserver(syncPeek);
    ro.observe(sheetEl);
    ro.observe(zoneEl);
    window.addEventListener('resize', syncPeek);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncPeek);
      stopSpring();
    };
  }, [applyDomPosition, computePeekOffset, stopSpring]);

  const expand = useCallback(() => {
    if (!isCollapsedRef.current && Math.abs(physicsRef.current.y) < 0.5) return;
    setIsCollapsed(false);
    springTo(0, 0);
  }, [springTo]);

  const setExpanded = useCallback(
    (next: boolean) => {
      if (isCollapsedRef.current) {
        setIsCollapsed(false);
      }
      commitExpanded(next);
      springTo(0, 0);
    },
    [commitExpanded, springTo]
  );

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (closing) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, a, select, textarea, label')) return;

      const sheetEl = sheetRef.current;
      if (!sheetEl) return;

      const p = physicsRef.current;
      const wasSpringing = p.mode === 'spring';
      stopSpring();
      const peekMax = computePeekOffset();
      p.peekMax = peekMax;
      const startOffset = wasSpringing ? p.y : isCollapsedRef.current ? peekMax : 0;
      p.y = startOffset;
      p.v = 0;
      p.mode = 'dragging';

      const now = performance.now();
      dragStateRef.current = {
        pointerId: e.pointerId,
        startY: e.clientY,
        lastY: e.clientY,
        startOffset,
        peekMax,
        startedCollapsed: isCollapsedRef.current,
        startedOnHandle: Boolean(target?.closest('.sheet-handle')),
        samples: [{ y: e.clientY, t: now }],
      };

      sheetEl.style.animation = 'none';
      sheetEl.classList.add('is-dragging');
      applyDomPosition(startOffset, peekMax, true);

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    },
    [applyDomPosition, closing, computePeekOffset, stopSpring]
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const st = dragStateRef.current;
      if (!st || st.pointerId !== e.pointerId) return;

      const now = performance.now();
      st.lastY = e.clientY;
      st.samples.push({ y: e.clientY, t: now });
      while (st.samples.length > 2 && now - st.samples[0].t > 90) {
        st.samples.shift();
      }

      const raw = st.startOffset + (e.clientY - st.startY);
      let nextY: number;
      if (raw < 0) {
        nextY = rubberBand(raw, 64);
      } else if (raw > st.peekMax) {
        nextY = st.peekMax + (raw - st.peekMax) * 0.52;
      } else {
        nextY = raw;
      }

      physicsRef.current.y = nextY;
      applyDomPosition(nextY, st.peekMax, true);
    },
    [applyDomPosition]
  );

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

      const sheetEl = sheetRef.current;
      sheetEl?.classList.remove('is-dragging');

      const endY = canceled ? st.lastY : e.clientY;
      const dy = endY - st.startY;
      const now = performance.now();
      const oldest = st.samples[0];
      const dtSec = oldest ? Math.max(0.012, (now - oldest.t) / 1000) : 0.1;
      const velocityPxPerSec = oldest ? (endY - oldest.y) / dtSec : 0;

      physicsRef.current.mode = 'idle';

      if (canceled) {
        springTo(st.startedCollapsed ? st.peekMax : 0, 0);
        return;
      }

      // Tap gesture (minimal vertical travel)
      if (Math.abs(dy) < 8) {
        const canExpandTall = Boolean(sheetEl && !sheetEl.classList.contains('sheet-tall'));
        if (st.startedCollapsed) {
          triggerHaptic('light');
          setIsCollapsed(false);
          springTo(0, 0);
        } else if (st.startedOnHandle && canExpandTall) {
          triggerHaptic('light');
          commitExpanded(!isExpandedRef.current);
          springTo(0, 0);
        } else if (st.startedOnHandle && st.peekMax > 32) {
          triggerHaptic('light');
          setIsCollapsed(true);
          springTo(st.peekMax, 0);
        } else {
          springTo(0, 0);
        }
        return;
      }

      if (!st.startedCollapsed) {
        const canExpandTall = Boolean(sheetEl && !sheetEl.classList.contains('sheet-tall'));
        // Swipe UP from compact default -> expand sheet to taller detent (84dvh)
        if (
          canExpandTall &&
          !isExpandedRef.current &&
          (dy < -20 || (velocityPxPerSec < -200 && dy < -10))
        ) {
          triggerHaptic('light');
          commitExpanded(true);
          springTo(0, velocityPxPerSec * 0.25);
          return;
        }
        // Swipe DOWN from expanded detent -> return smoothly to compact default
        if (
          isExpandedRef.current &&
          (dy > 26 || (velocityPxPerSec > 260 && dy > 12))
        ) {
          if (dy > st.peekMax + 70 || (velocityPxPerSec > 1750 && dy > 110)) {
            triggerHaptic('light');
            onClose();
            return;
          }
          triggerHaptic('light');
          commitExpanded(false);
          springTo(0, 0);
          return;
        }

        // Deep high-velocity downward fling closes directly; normal swipe snaps cleanly to peek
        if (
          st.peekMax <= 32 &&
          (dy > 42 || (velocityPxPerSec > 360 && dy > 16))
        ) {
          triggerHaptic('light');
          onClose();
          return;
        }
        if (dy > st.peekMax + 70 || (velocityPxPerSec > 1650 && dy > 95)) {
          triggerHaptic('light');
          onClose();
          return;
        }
        if (dy > 38 || (velocityPxPerSec > 340 && dy > 14)) {
          triggerHaptic('light');
          setIsCollapsed(true);
          springTo(st.peekMax, velocityPxPerSec);
        } else {
          springTo(0, velocityPxPerSec);
        }
      } else {
        // From peek (collapsed): swipe up -> restore (or expand on strong flick), swipe down -> dismiss
        const canExpandTall = Boolean(sheetEl && !sheetEl.classList.contains('sheet-tall'));
        if (dy < -24 || (velocityPxPerSec < -260 && dy < -12)) {
          triggerHaptic('light');
          setIsCollapsed(false);
          if (canExpandTall && (dy < -135 || velocityPxPerSec < -1150)) {
            commitExpanded(true);
          }
          springTo(0, velocityPxPerSec * 0.45);
        } else if (dy > 42 || (velocityPxPerSec > 340 && dy > 16)) {
          triggerHaptic('light');
          onClose();
        } else {
          springTo(st.peekMax, velocityPxPerSec);
        }
      }
    },
    [commitExpanded, onClose, springTo]
  );

  const sheetStyle: CSSProperties = {};

  const dragBind = {
    ref: dragZoneRef,
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => finishPointer(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => finishPointer(e, true),
  };

  return { sheetRef, isCollapsed, isExpanded, expand, setExpanded, sheetStyle, dragBind };
}
