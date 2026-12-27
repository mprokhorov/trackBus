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

export type SheetNavMode = 'open' | 'push' | 'pop';

/** Unified 3-detent model shared by every sheet & tab across the app */
export type SheetDetent = 'peek' | 'mid' | 'full';

type SnapTarget = SheetDetent | 'closed';
const SNAP_ORDER: readonly SnapTarget[] = ['full', 'mid', 'peek', 'closed'];

export interface SheetDragOptions {
  initialDetent?: Exclude<SheetDetent, 'peek'>;
  mapInteractSignal?: number;
  onBeforeDetentChange?: (nextDetent: SheetDetent, prevDetent: SheetDetent) => void;
}

function getTargetSheetHeight(detent: 'mid' | 'full', isTallSheet: boolean): number {
  const vh = window.visualViewport?.height || window.innerHeight;
  const isDesktop = window.innerWidth >= 640;
  if (detent === 'full') {
    return isDesktop ? (isTallSheet ? vh - 32 : vh - 68) : vh * 0.84;
  }
  return isDesktop ? Math.min(480, vh - 88) : vh * 0.46;
}

interface AnimatedSheetBodyProps {
  children: ReactNode;
  className?: string;
  /** Changing this key resets scrollTop to 0 (e.g. tab switch) */
  resetScrollKey?: string | number;
  /** Current sheet detent ('peek' | 'mid' | 'full') */
  detent?: SheetDetent;
  /** When true (mini-scoreboard in 'mid'), size body tightly to content height */
  fitContent?: boolean;
  /** Optional horizontal swipe handler to switch tabs/filters inside the sheet */
  onSwipeX?: (direction: 'next' | 'prev') => void;
}

/**
 * Fixed-height-per-detent scrollable sheet body:
 * - 'mid' and 'full' always occupy their exact detent height (zero height jumps on tab/filter switches)
 * - When `fitContent` is true (mini-scoreboard in 'mid'), smoothly sizes to content height
 * - In 'peek', holds its last height while the sheet glides down via GPU translate3d
 */
export function AnimatedSheetBody({
  children,
  className = '',
  resetScrollKey,
  detent = 'mid',
  fitContent = false,
  onSwipeX,
}: AnimatedSheetBodyProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const measureRafRef = useRef<number | null>(null);

  const detentRef = useRef<SheetDetent>(detent);
  detentRef.current = detent;
  const fitContentRef = useRef<boolean>(fitContent);
  fitContentRef.current = fitContent;
  const onSwipeXRef = useRef(onSwipeX);
  onSwipeXRef.current = onSwipeX;

  const [heightPx, setHeightPx] = useState<number | null>(null);
  const [animate, setAnimate] = useState(false);

  const computeHeight = useCallback((): number | null => {
    const cur = detentRef.current;
    if (cur === 'peek') return null;

    const shellEl = shellRef.current;
    const innerEl = innerRef.current;
    if (!shellEl || !innerEl) return null;

    const sheetEl = shellEl.closest('.sheet') as HTMLElement | null;
    if (
      sheetEl &&
      (sheetEl.classList.contains('is-closing') ||
        sheetEl.classList.contains('is-dragging'))
    ) {
      return null;
    }

    const isTallSheet = Boolean(sheetEl?.classList.contains('sheet-tall'));
    const sheetMaxH = getTargetSheetHeight(cur, isTallSheet);
    let maxBodyH = Math.round(sheetMaxH);

    if (sheetEl) {
      const sheetStyle = getComputedStyle(sheetEl);
      const padTop = parseFloat(sheetStyle.paddingTop) || 0;
      const padBottom = parseFloat(sheetStyle.paddingBottom) || 0;
      const overscrollPad = parseFloat(sheetStyle.getPropertyValue('--sheet-overscroll-pad')) || 0;
      const visiblePadBottom = Math.max(0, padBottom - overscrollPad);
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
        Math.floor(sheetMaxH - siblingsH - padTop - visiblePadBottom - borderTop - borderBottom)
      );
    }

    if (fitContentRef.current) {
      const contentH = Math.ceil(innerEl.offsetHeight);
      return Math.min(maxBodyH, Math.max(76, contentH));
    }
    return maxBodyH;
  }, []);

  const measureNow = useCallback(() => {
    const next = computeHeight();
    if (next === null) return;
    setHeightPx((prev) => (prev !== null && Math.abs(prev - next) <= 1 ? prev : next));
  }, [computeHeight]);

  const scheduleMeasure = useCallback(() => {
    if (measureRafRef.current !== null) return;
    measureRafRef.current = requestAnimationFrame(() => {
      measureRafRef.current = null;
      measureNow();
    });
  }, [measureNow]);

  // Set exact height synchronously before first paint, then enable CSS transition for subsequent detent changes
  useLayoutEffect(() => {
    const initial = computeHeight();
    if (initial !== null) {
      setHeightPx(initial);
    }
    const raf = requestAnimationFrame(() => setAnimate(true));
    return () => cancelAnimationFrame(raf);
  }, [computeHeight]);

  useEffect(() => {
    if (detent !== 'peek') {
      scheduleMeasure();
    }
  }, [detent, fitContent, scheduleMeasure]);

  useEffect(() => {
    const innerEl = innerRef.current;
    const shellEl = shellRef.current;
    const sheetEl = shellEl?.closest('.sheet') as HTMLElement | null;

    const innerRo = innerEl
      ? new ResizeObserver(() => {
          if (fitContentRef.current) {
            scheduleMeasure();
          }
        })
      : null;
    if (innerRo && innerEl) innerRo.observe(innerEl);

    const siblingRo = sheetEl ? new ResizeObserver(() => scheduleMeasure()) : null;
    if (siblingRo && sheetEl && shellEl) {
      for (const child of Array.from(sheetEl.children)) {
        if (child !== shellEl) siblingRo.observe(child);
      }
    }

    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    window.addEventListener('resize', scheduleMeasure);
    vv?.addEventListener('resize', scheduleMeasure);
    return () => {
      innerRo?.disconnect();
      siblingRo?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      vv?.removeEventListener('resize', scheduleMeasure);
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
  }, [resetScrollKey]);

  // Horizontal swipe-to-switch-tab gesture (touch + mouse), yielding to any inner horizontal scroller
  const hasSwipeX = Boolean(onSwipeX);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !hasSwipeX) return;

    type SwipeState = {
      startX: number;
      startY: number;
      startTime: number;
      locked: 'none' | 'x' | 'y';
      hScroller: HTMLElement | null;
      startScrollLeft: number;
      maxScrollLeft: number;
    };

    let swipe: SwipeState | null = null;
    let suppressClickUntil = 0;

    const findHorizontalScroller = (target: EventTarget | null): HTMLElement | null => {
      let node = target instanceof HTMLElement ? target : null;
      while (node && node !== el) {
        if (node.scrollWidth > node.clientWidth + 4) {
          const ovx = getComputedStyle(node).overflowX;
          if (ovx === 'auto' || ovx === 'scroll') {
            return node;
          }
        }
        node = node.parentElement;
      }
      return null;
    };

    const startGesture = (x: number, y: number, target: EventTarget | null) => {
      if (target instanceof HTMLElement && target.closest('input, textarea, select')) {
        swipe = null;
        return;
      }
      const hScroller = findHorizontalScroller(target);
      swipe = {
        startX: x,
        startY: y,
        startTime: performance.now(),
        locked: 'none',
        hScroller,
        startScrollLeft: hScroller ? hScroller.scrollLeft : 0,
        maxScrollLeft: hScroller ? Math.max(0, hScroller.scrollWidth - hScroller.clientWidth) : 0,
      };
    };

    const moveGesture = (x: number, y: number) => {
      if (!swipe || swipe.locked !== 'none') return;
      const dx = x - swipe.startX;
      const dy = y - swipe.startY;
      if (Math.hypot(dx, dy) < 12) return;
      swipe.locked = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
    };

    const endGesture = (x: number, y: number) => {
      const st = swipe;
      swipe = null;
      if (!st || st.locked === 'y') return;

      const dx = x - st.startX;
      const dy = y - st.startY;
      const dt = performance.now() - st.startTime;

      if (Math.abs(dx) < 46 || Math.abs(dx) < Math.abs(dy) * 1.4 || dt > 750) {
        return;
      }

      const direction: 'next' | 'prev' = dx < 0 ? 'next' : 'prev';

      // Yield to inner horizontal scrollers unless already at the edge and untouched
      if (st.hScroller) {
        const scrolledDelta = Math.abs(st.hScroller.scrollLeft - st.startScrollLeft);
        if (scrolledDelta > 2) return;
        if (direction === 'next' && st.startScrollLeft < st.maxScrollLeft - 2) return;
        if (direction === 'prev' && st.startScrollLeft > 2) return;
      }

      suppressClickUntil = performance.now() + 180;
      onSwipeXRef.current?.(direction);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        swipe = null;
        return;
      }
      const t = e.touches[0];
      startGesture(t.clientX, t.clientY, e.target);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      moveGesture(t.clientX, t.clientY);
    };

    const onTouchEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!t) {
        swipe = null;
        return;
      }
      endGesture(t.clientX, t.clientY);
    };

    const onTouchCancel = () => {
      swipe = null;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      startGesture(e.clientX, e.clientY, e.target);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      moveGesture(e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      endGesture(e.clientX, e.clientY);
    };

    const onClickCapture = (e: MouseEvent) => {
      if (performance.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });
    el.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    el.addEventListener('click', onClickCapture, true);

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('click', onClickCapture, true);
    };
  }, [hasSwipeX]);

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
 * Unified 3-detent ('peek' | 'mid' | 'full') spring-physics sheet controller:
 * - Zero React re-renders during drag or spring settling (direct GPU transform updates)
 * - 1D projected-position detent snapping across ['full', 'mid', 'peek', 'closed']
 * - Any map interaction while in 'full' smoothly lowers any open sheet to 'mid'
 * - Tapping the narrow .sheet-handle bar never triggers any action
 */
export function useSheetDragClose(
  onClose: () => void,
  expandSignal?: number,
  closing = false,
  options?: SheetDragOptions
) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const dragZoneRef = useRef<HTMLDivElement | null>(null);

  const initialDetent = options?.initialDetent ?? 'mid';
  const initialDetentRef = useRef<Exclude<SheetDetent, 'peek'>>(initialDetent);
  initialDetentRef.current = initialDetent;

  const onBeforeDetentChangeRef = useRef(options?.onBeforeDetentChange);
  onBeforeDetentChangeRef.current = options?.onBeforeDetentChange;

  const [detent, setDetentState] = useState<SheetDetent>(initialDetent);
  const detentRef = useRef<SheetDetent>(detent);
  detentRef.current = detent;

  const commitDetent = useCallback((next: SheetDetent) => {
    const prev = detentRef.current;
    if (next === prev) return;
    onBeforeDetentChangeRef.current?.(next, prev);
    detentRef.current = next;
    setDetentState(next);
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
      if (detentRef.current === 'peek' || Math.abs(physicsRef.current.y) > 0.5) {
        if (detentRef.current === 'peek') {
          commitDetent(initialDetentRef.current);
        }
        springTo(0, 0);
      }
    }
  }, [expandSignal, commitDetent, springTo]);

  // Lower any full-screen sheet smoothly into 'mid' when user begins interacting with the map
  const prevMapInteractRef = useRef(options?.mapInteractSignal);
  useEffect(() => {
    const sig = options?.mapInteractSignal;
    if (sig === undefined || sig === prevMapInteractRef.current) return;
    prevMapInteractRef.current = sig;
    if (closing || physicsRef.current.mode === 'dragging') return;
    if (detentRef.current === 'full') {
      const active = document.activeElement;
      if (active instanceof HTMLElement && sheetRef.current?.contains(active)) {
        active.blur();
      }
      commitDetent('mid');
      springTo(0, 0);
    }
  }, [options?.mapInteractSignal, closing, commitDetent, springTo]);

  // Keep collapsed peek header pinned steadily even when background data updates sheet height
  useEffect(() => {
    const sheetEl = sheetRef.current;
    const zoneEl = dragZoneRef.current;
    if (!sheetEl || !zoneEl) return;

    const syncPeek = () => {
      const nextPeek = computePeekOffset();
      const p = physicsRef.current;
      p.peekMax = nextPeek;
      if (detentRef.current === 'peek' && p.mode === 'idle') {
        p.y = nextPeek;
        p.targetY = nextPeek;
        applyDomPosition(nextPeek, nextPeek, nextPeek > 0.02);
      }
    };

    syncPeek();
    const ro = new ResizeObserver(syncPeek);
    ro.observe(sheetEl);
    ro.observe(zoneEl);
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    window.addEventListener('resize', syncPeek);
    vv?.addEventListener('resize', syncPeek);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncPeek);
      vv?.removeEventListener('resize', syncPeek);
      stopSpring();
    };
  }, [applyDomPosition, computePeekOffset, stopSpring]);

  const expand = useCallback(() => {
    const cur = detentRef.current;
    if (cur === 'peek') {
      commitDetent(initialDetentRef.current);
      springTo(0, 0);
      return;
    }
    if (initialDetentRef.current === 'full' && cur !== 'full') {
      commitDetent('full');
      springTo(0, 0);
      return;
    }
    if (Math.abs(physicsRef.current.y) > 0.5) {
      springTo(0, 0);
    }
  }, [commitDetent, springTo]);

  const setDetent = useCallback(
    (next: SheetDetent) => {
      commitDetent(next);
      if (next === 'peek') {
        const peekMax = computePeekOffset();
        physicsRef.current.peekMax = peekMax;
        springTo(peekMax, 0);
      } else {
        springTo(0, 0);
      }
    },
    [commitDetent, computePeekOffset, springTo]
  );

  const beginDrag = useCallback(
    (pointerId: number, clientY: number, startedOnHandle: boolean) => {
      const sheetEl = sheetRef.current;
      if (!sheetEl) return false;

      const p = physicsRef.current;
      const wasSpringing = p.mode === 'spring';
      stopSpring();
      const peekMax = computePeekOffset();
      p.peekMax = peekMax;
      const isPeek = detentRef.current === 'peek';
      const startOffset = wasSpringing ? p.y : isPeek ? peekMax : 0;
      p.y = startOffset;
      p.v = 0;
      p.mode = 'dragging';

      const now = performance.now();
      dragStateRef.current = {
        pointerId,
        startY: clientY,
        lastY: clientY,
        startOffset,
        peekMax,
        startedCollapsed: isPeek,
        startedOnHandle,
        samples: [{ y: clientY, t: now }],
      };

      sheetEl.style.animation = 'none';
      sheetEl.classList.add('is-dragging');
      applyDomPosition(startOffset, peekMax, true);
      return true;
    },
    [applyDomPosition, computePeekOffset, stopSpring]
  );

  const moveDrag = useCallback(
    (pointerId: number, clientY: number) => {
      const st = dragStateRef.current;
      if (!st || st.pointerId !== pointerId) return;

      const now = performance.now();
      st.lastY = clientY;
      st.samples.push({ y: clientY, t: now });
      while (st.samples.length > 2 && now - st.samples[0].t > 90) {
        st.samples.shift();
      }

      const raw = st.startOffset + (clientY - st.startY);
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

  const endDrag = useCallback(
    (pointerId: number, clientY: number, canceled = false) => {
      const st = dragStateRef.current;
      if (!st || st.pointerId !== pointerId) return;
      dragStateRef.current = null;

      const sheetEl = sheetRef.current;
      sheetEl?.classList.remove('is-dragging');

      const endY = canceled ? st.lastY : clientY;
      const dy = endY - st.startY;
      const now = performance.now();
      const oldest = st.samples[0];
      const dtSec = oldest ? Math.max(0.012, (now - oldest.t) / 1000) : 0.1;
      const velocityPxPerSec = oldest ? (endY - oldest.y) / dtSec : 0;

      physicsRef.current.mode = 'idle';

      const cur = detentRef.current;
      const stayOffset = cur === 'peek' ? st.peekMax : 0;

      if (canceled) {
        springTo(stayOffset, 0);
        return;
      }

      // Tap gesture: tapping .sheet-handle never does anything; tapping collapsed header reopens
      if (Math.abs(dy) < 8) {
        if (cur === 'peek' && !st.startedOnHandle) {
          triggerHaptic('light');
          const next = initialDetentRef.current;
          commitDetent(next);
          if (physicsRef.current.y > 0) {
            const targetH = getTargetSheetHeight(
              next,
              Boolean(sheetEl?.classList.contains('sheet-tall'))
            );
            physicsRef.current.y = Math.min(physicsRef.current.y, Math.max(0, targetH - 72));
          }
          springTo(0, 0);
        } else {
          springTo(stayOffset, 0);
        }
        return;
      }

      // Small accidental micro-drag stays on current detent
      if (Math.abs(dy) < 22 && Math.abs(velocityPxPerSec) < 240) {
        springTo(stayOffset, velocityPxPerSec);
        return;
      }

      // Unified 1D projected-position detent selector over ['full', 'mid', 'peek', 'closed']
      const isTallSheet = Boolean(sheetEl?.classList.contains('sheet-tall'));
      const overscrollPad = sheetEl
        ? parseFloat(getComputedStyle(sheetEl).getPropertyValue('--sheet-overscroll-pad')) || 0
        : 0;
      const curSheetH = sheetEl
        ? Math.max(0, sheetEl.offsetHeight - overscrollPad)
        : getTargetSheetHeight('mid', isTallSheet);
      const fullH = getTargetSheetHeight('full', isTallSheet);
      const midH = cur === 'mid' ? curSheetH : getTargetSheetHeight('mid', isTallSheet);
      const headerH = Math.max(48, curSheetH - st.peekMax);

      const heightOf: Record<SnapTarget, number> = {
        full: fullH,
        mid: midH,
        peek: headerH,
        closed: 0,
      };

      const projected = dy + velocityPxPerSec * 0.16;
      const dir = projected < 0 ? -1 : 1; // -1 = up toward full, +1 = down toward closed
      const curIdx = SNAP_ORDER.indexOf(cur);
      const nextIdx = curIdx + dir;

      if (nextIdx < 0 || nextIdx >= SNAP_ORDER.length) {
        springTo(stayOffset, velocityPxPerSec);
        return;
      }

      // Move at least 1 step in swipe direction, or farther if projected position is closer to a farther detent
      let target: SnapTarget = SNAP_ORDER[nextIdx];
      let bestDist = Math.abs(projected - (heightOf[cur] - heightOf[target]));

      for (let i = nextIdx + dir; i >= 0 && i < SNAP_ORDER.length; i += dir) {
        const cand = SNAP_ORDER[i];
        const dist = Math.abs(projected - (heightOf[cur] - heightOf[cand]));
        if (dist < bestDist) {
          bestDist = dist;
          target = cand;
        }
      }

      if (target === 'peek' && st.peekMax <= 32) {
        target = 'closed';
      }

      triggerHaptic('light');
      if (target === 'closed') {
        onClose();
        return;
      }

      commitDetent(target);
      if (target === 'peek') {
        springTo(st.peekMax, velocityPxPerSec);
      } else {
        if (cur === 'peek') {
          physicsRef.current.y = Math.min(
            physicsRef.current.y,
            Math.max(0, heightOf[target] - headerH)
          );
        }
        springTo(0, cur === 'peek' ? velocityPxPerSec * 0.45 : velocityPxPerSec * 0.25);
      }
    },
    [commitDetent, onClose, springTo]
  );

  // Allow dragging the sheet by empty spaces inside tabs/body (outside interactive controls),
  // yielding cleanly to vertical body scrolling and horizontal tab swipes.
  useEffect(() => {
    const sheetEl = sheetRef.current;
    if (!sheetEl) return;

    const EMPTY_DRAG_TOUCH_ID = -101;
    const EMPTY_DRAG_MOUSE_ID = -102;

    type PendingBodyDrag = {
      id: number;
      startX: number;
      startY: number;
      scrollEl: HTMLElement | null;
      canScrollY: boolean;
      active: boolean;
    };

    let pending: PendingBodyDrag | null = null;

    const findScrollableY = (el: HTMLElement): HTMLElement | null => {
      let node: HTMLElement | null = el;
      while (node && node !== sheetEl) {
        if (node.scrollHeight > node.clientHeight + 2) {
          const ov = getComputedStyle(node).overflowY;
          if (ov === 'auto' || ov === 'scroll') return node;
        }
        node = node.parentElement;
      }
      return null;
    };

    const canStartEmptyDrag = (target: EventTarget | null): boolean => {
      if (closing || dragStateRef.current) return false;
      if (!(target instanceof HTMLElement)) return false;
      if (target.closest('.sheet-drag-zone')) return false;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [data-no-drag], .scoreboard-list.is-mini, .inapp-scroll-x'
        )
      ) {
        return false;
      }
      return true;
    };

    const initPending = (id: number, x: number, y: number, target: EventTarget | null) => {
      if (!canStartEmptyDrag(target)) {
        pending = null;
        return;
      }
      const el = target as HTMLElement;
      const scrollEl = findScrollableY(el);
      pending = { id, startX: x, startY: y, scrollEl, canScrollY: Boolean(scrollEl), active: false };
    };

    const handleMove = (x: number, y: number, preventNative?: () => void) => {
      if (!pending) return;
      if (pending.active) {
        preventNative?.();
        moveDrag(pending.id, y);
        return;
      }

      const dx = x - pending.startX;
      const dy = y - pending.startY;
      if (Math.hypot(dx, dy) < 10) return;

      // Horizontal gesture -> yield to horizontal tab swipe
      if (Math.abs(dx) > Math.abs(dy) * 1.1) {
        pending = null;
        return;
      }

      // Vertical gesture inside a scrollable container: allow native scroll when dragging up or already scrolled down
      if (pending.scrollEl && pending.canScrollY) {
        if (dy < 0 || pending.scrollEl.scrollTop > 1) {
          pending = null;
          return;
        }
      }

      if (beginDrag(pending.id, pending.startY, false)) {
        pending.active = true;
        preventNative?.();
        moveDrag(pending.id, y);
      } else {
        pending = null;
      }
    };

    const handleEnd = (y: number, canceled = false) => {
      const p = pending;
      pending = null;
      if (!p || !p.active) return;
      endDrag(p.id, y, canceled);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        pending = null;
        return;
      }
      const t = e.touches[0];
      initPending(EMPTY_DRAG_TOUCH_ID, t.clientX, t.clientY, e.target);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!pending || pending.id !== EMPTY_DRAG_TOUCH_ID || e.touches.length !== 1) return;
      const t = e.touches[0];
      handleMove(t.clientX, t.clientY, () => {
        if (e.cancelable) e.preventDefault();
      });
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!pending || pending.id !== EMPTY_DRAG_TOUCH_ID) return;
      const t = e.changedTouches[0];
      handleEnd(t ? t.clientY : pending.startY, false);
    };

    const onTouchCancel = () => {
      if (!pending || pending.id !== EMPTY_DRAG_TOUCH_ID) return;
      handleEnd(pending.startY, true);
    };

    const onMouseDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      initPending(EMPTY_DRAG_MOUSE_ID, e.clientX, e.clientY, e.target);
    };

    const onMouseMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !pending || pending.id !== EMPTY_DRAG_MOUSE_ID) return;
      handleMove(e.clientX, e.clientY);
    };

    const onMouseUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !pending || pending.id !== EMPTY_DRAG_MOUSE_ID) return;
      handleEnd(e.clientY, false);
    };

    const onMouseCancel = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !pending || pending.id !== EMPTY_DRAG_MOUSE_ID) return;
      handleEnd(pending.startY, true);
    };

    const onWindowBlur = () => {
      if (!pending || pending.id !== EMPTY_DRAG_MOUSE_ID) return;
      handleEnd(pending.startY, true);
    };

    sheetEl.addEventListener('touchstart', onTouchStart, { passive: true });
    sheetEl.addEventListener('touchmove', onTouchMove, { passive: false });
    sheetEl.addEventListener('touchend', onTouchEnd, { passive: true });
    sheetEl.addEventListener('touchcancel', onTouchCancel, { passive: true });
    sheetEl.addEventListener('pointerdown', onMouseDown, { passive: true });
    window.addEventListener('pointermove', onMouseMove, { passive: true });
    window.addEventListener('pointerup', onMouseUp, { passive: true });
    window.addEventListener('pointercancel', onMouseCancel, { passive: true });
    window.addEventListener('blur', onWindowBlur);

    return () => {
      sheetEl.removeEventListener('touchstart', onTouchStart);
      sheetEl.removeEventListener('touchmove', onTouchMove);
      sheetEl.removeEventListener('touchend', onTouchEnd);
      sheetEl.removeEventListener('touchcancel', onTouchCancel);
      sheetEl.removeEventListener('pointerdown', onMouseDown);
      window.removeEventListener('pointermove', onMouseMove);
      window.removeEventListener('pointerup', onMouseUp);
      window.removeEventListener('pointercancel', onMouseCancel);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [beginDrag, closing, endDrag, moveDrag]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (closing) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, a, select, textarea, label, [data-no-drag]')) return;

      if (!beginDrag(e.pointerId, e.clientY, Boolean(target?.closest('.sheet-handle')))) {
        return;
      }

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    },
    [beginDrag, closing]
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      moveDrag(e.pointerId, e.clientY);
    },
    [moveDrag]
  );

  const finishPointer = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, canceled = false) => {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      endDrag(e.pointerId, e.clientY, canceled);
    },
    [endDrag]
  );

  const sheetStyle: CSSProperties = {};

  const dragBind = {
    ref: dragZoneRef,
    onPointerDown,
    onPointerMove,
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => finishPointer(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => finishPointer(e, true),
  };

  return {
    sheetRef,
    detent,
    isCollapsed: detent === 'peek',
    isExpanded: detent === 'full',
    expand,
    setDetent,
    sheetStyle,
    dragBind,
  };
}
