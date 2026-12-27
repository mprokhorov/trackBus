import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
  type CSSProperties,
  type MutableRefObject,
  type PointerEvent,
} from 'react';
import {
  IconBack,
  IconClose,
  IconMinskMetro,
  IconBookmark,
  IconStopShelter,
} from './Icons';
import { EtaText } from './EtaText';
import { InAppScrollX, useHorizontalScrollUX } from './InAppScroll';
import { RouteEndpoints } from './RouteEndpoints';
import { FitChipText, RoutePill } from './RoutePill';
import { AnimatedSheetBody, useSheetDragClose, type SheetDetent, type SheetNavMode } from './SheetMotion';
import type {
  ApiRouteSummary,
  ApiScheduleItem,
  ApiScoreboardItem,
  ApiStop,
  FavoriteRoute,
  RouteDirection,
  SelectedRouteState,
  TransportType,
  VehicleIconMode,
} from '../types/transport';
import {
  formatStopAddress,
  makeFavoriteRouteKey,
  normalizeTransportType,
} from '../types/transport';
import {
  buildOfflineScoreboardFromCache,
  getCachedRouteStops,
  getCachedRouteTrack,
  getCachedSchedule,
  getCachedStopRoutes,
  getRecentScoreboard,
  getRouteStops,
  getRouteTrack,
  getSchedule,
  getScoreboard,
  getStopRoutes,
  getTripStopSchedule,
  getVehiclePosition,
  resolveDirectionFromRouteStops,
  resolveVehicleDirection,
  type TripStopArrival,
} from '../api/transportApi';
import {
  getScoreboardSortRank,
  motionEngine,
  reconcileScoreboardItem,
} from '../utils/motionEngine';
import {
  getMetroLineCssVars,
  getMetroStationTransfers,
  getRemainingMetroStations,
  getRoutePillStyle,
  resolveMinskMetroLine,
} from '../data/minskMetro';
import { triggerHaptic } from '../utils/haptics';

/**
 * Platform-style diagonal station strip for Minsk Metro directions:
 * - Multi-station: angled -45deg labels whose real rendered bounding boxes are measured
 *   in useLayoutEffect so paddingTop/paddingRight ALWAYS fit every station name cleanly
 *   with zero top/right clipping and zero wasted empty space.
 * - Single-station terminus: rendered cleanly in one compact horizontal row.
 */
function MetroDiagonalStrip({
  stations,
  color,
}: {
  stations: string[];
  color: string;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const isTerminusOnly = stations.length === 1;
  const stationKey = stations.join('|');

  // Uncapped initial estimate for 9.5px labels tilted -45deg (sin 45° = cos 45° = 0.707)
  const maxLen = stations.reduce((m, s) => Math.max(m, s.length), 6);
  const lastLen = stations[stations.length - 1]?.length ?? 8;
  const estTop = Math.round(Math.max(40, maxLen * 5.6 * 0.707 + 20));
  const estRight = Math.round(Math.max(28, lastLen * 5.6 * 0.707 + 12));

  const [measuredPad, setMeasuredPad] = useState<{ top: number; right: number }>({
    top: estTop,
    right: estRight,
  });

  useLayoutEffect(() => {
    if (isTerminusOnly || !stripRef.current) return;
    const stripEl = stripRef.current;

    const measure = () => {
      const nodes = stripEl.querySelectorAll<HTMLElement>('.metro-diag-node');
      if (nodes.length === 0) return;

      const firstSlot = nodes[0].querySelector<HTMLElement>('.metro-diag-track-slot');
      const lastNode = nodes[nodes.length - 1];
      if (!firstSlot || !lastNode) return;

      const slotTop = firstSlot.getBoundingClientRect().top;
      const lastNodeRight = lastNode.getBoundingClientRect().right;
      let maxAboveSlot = 0;
      let maxPastRight = 0;

      stripEl.querySelectorAll<HTMLElement>('.metro-diag-label').forEach((lbl) => {
        const r = lbl.getBoundingClientRect();
        const above = slotTop - r.top;
        if (above > maxAboveSlot) maxAboveSlot = above;
        const past = r.right - lastNodeRight;
        if (past > maxPastRight) maxPastRight = past;
      });

      const nextTop = Math.max(36, Math.ceil(maxAboveSlot + 8));
      const nextRight = Math.max(10, Math.ceil(maxPastRight + 10));
      setMeasuredPad((prev) =>
        Math.abs(prev.top - nextTop) <= 1 && Math.abs(prev.right - nextRight) <= 1
          ? prev
          : { top: nextTop, right: nextRight }
      );
    };

    measure();

    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
    ro?.observe(stripEl);

    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.addEventListener?.('loadingdone', measure);

    return () => {
      ro?.disconnect();
      fonts?.removeEventListener?.('loadingdone', measure);
    };
  }, [isTerminusOnly, stationKey]);

  const handleScrollPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollWidth > el.clientWidth + 2) {
      e.stopPropagation();
    }
  };

  if (stations.length === 0) return null;

  if (isTerminusOnly) {
    const terminusTransfers = getMetroStationTransfers(stations[0]);
    return (
      <div className="metro-diagonal-scroll">
        <div
          className="metro-diagonal-strip is-single"
          style={{ '--metro-color': color } as CSSProperties}
        >
          <div className="metro-diag-single-row">
            <span className="metro-diag-node is-current is-terminus" style={{ width: 'auto' }}>
              <span className="metro-diag-track-slot" aria-hidden="true">
                <span className="metro-diag-dot" />
              </span>
            </span>
            <span className="metro-diag-single-name">
              {stations[0]}
              {terminusTransfers.map((tr) => (
                <span
                  key={tr.targetLineId}
                  className="metro-transfer-dot"
                  style={{ '--transfer-color': tr.color } as CSSProperties}
                  title={`Пересадка на ${tr.targetLineName} (ст. «${tr.targetStationName}»)`}
                  aria-label={`Пересадка на ${tr.targetLineName}`}
                />
              ))}
            </span>
            <span className="metro-terminus-note">· Конечная</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <InAppScrollX
      className="metro-diagonal-scroll-wrap"
      scrollerClassName="metro-diagonal-scroll"
      onPointerDown={handleScrollPointerDown}
    >
      <div
        ref={stripRef}
        className="metro-diagonal-strip"
        style={
          {
            '--metro-color': color,
            paddingTop: `${measuredPad.top}px`,
            paddingRight: `${measuredPad.right}px`,
          } as CSSProperties
        }
      >
        {stations.map((name, idx) => {
          const isCurrent = idx === 0;
          const isLast = idx === stations.length - 1;
          const transfers = getMetroStationTransfers(name);
          return (
            <div
              key={`${name}-${idx}`}
              className={`metro-diag-node ${isCurrent ? 'is-current' : ''} ${
                isLast ? 'is-terminus' : ''
              }`}
            >
              <span className="metro-diag-label">
                {name}
                {transfers.map((tr) => (
                  <span
                    key={tr.targetLineId}
                    className="metro-transfer-dot is-compact"
                    style={{ '--transfer-color': tr.color } as CSSProperties}
                    title={`Пересадка на ${tr.targetLineName} (ст. «${tr.targetStationName}»)`}
                    aria-label={`Пересадка на ${tr.targetLineName}`}
                  />
                ))}
              </span>
              <span className="metro-diag-track-slot" aria-hidden="true">
                {!isCurrent && <span className="metro-diag-seg is-left" />}
                {!isLast && <span className="metro-diag-seg is-right" />}
                <span className="metro-diag-dot" />
              </span>
            </div>
          );
        })}
      </div>
    </InAppScrollX>
  );
}

export type StopTab = 'scoreboard' | 'schedule' | 'routes';

interface StopSheetProps {
  stop: ApiStop;
  enabledTypes: TransportType[];
  vehicleIconMode: VehicleIconMode;
  isFavorite: boolean;
  favoriteRoutes: FavoriteRoute[];
  closing?: boolean;
  expandSignal?: number;
  mapInteractSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  initialTab?: StopTab;
  onTabChange?: (tab: StopTab) => void;
  onBack?: () => void;
  onToggleFavoriteStop: (stop: ApiStop) => void;
  onToggleFavoriteRoute: (route: FavoriteRoute) => void;
  onOpenRoute: (route: SelectedRouteState, focusVehicleId?: string) => void;
  onSelectStop?: (stop: ApiStop) => void;
  subBackRef?: MutableRefObject<(() => boolean) | null>;
  onClose: () => void;
}

type DayGroup = 'weekday' | 'sat' | 'sun';

const TAB_ORDER: StopTab[] = ['scoreboard', 'schedule', 'routes'];
const DAY_ORDER: DayGroup[] = ['weekday', 'sat', 'sun'];

interface ExitingScoreboardRow {
  key: string;
  item: ApiScoreboardItem;
  left: number;
  top: number;
  width: number;
  height: number;
  wasMini: boolean;
  expiresAt: number;
}

interface MorphBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MorphRowSnap {
  row: MorphBox;
  pill: MorphBox | null;
  times: MorphBox | null;
  wasVisible: boolean;
  surfaceBg: string;
  surfaceBorder: string;
  surfaceShadow: string;
}

interface MorphSnapshot {
  toExpanded: boolean;
  rows: Map<string, MorphRowSnap>;
}

function getScoreboardRowKey(item: ApiScoreboardItem): string {
  return `${item.RouteId}-${item.EndStop}`;
}

function normalizeStopRoutes(list: ApiRouteSummary[]): ApiRouteSummary[] {
  const seen = new Set<string>();
  const unique: ApiRouteSummary[] = [];
  for (const r of list) {
    const k = `${r.RouteId}|${r.FinishStopName}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push({ ...r, Type: normalizeTransportType(r.Type) });
  }
  unique.sort((a, b) => {
    if (a.Type !== b.Type) return a.Type - b.Type;
    return a.Number.localeCompare(b.Number, 'ru', { numeric: true });
  });
  return unique;
}

function getTodayDayGroup(): DayGroup {
  const d = new Date().getDay();
  if (d === 6) return 'sat';
  if (d === 0) return 'sun';
  return 'weekday';
}

function matchesDayGroup(daysStr: string, group: DayGroup): boolean {
  if (group === 'sat') return daysStr.includes('6');
  if (group === 'sun') return daysStr.includes('7');
  return (
    daysStr.includes('1') ||
    daysStr.includes('2') ||
    daysStr.includes('3') ||
    daysStr.includes('4') ||
    daysStr.includes('5')
  );
}

export function StopSheet({
  stop,
  enabledTypes,
  vehicleIconMode,
  isFavorite,
  favoriteRoutes,
  closing = false,
  expandSignal,
  mapInteractSignal,
  navMode = 'open',
  canGoBack = false,
  initialTab = 'scoreboard',
  onTabChange,
  onBack,
  onToggleFavoriteStop,
  onToggleFavoriteRoute,
  onOpenRoute,
  onSelectStop,
  subBackRef,
  onClose,
}: StopSheetProps) {
  const mountedRef = useRef(true);
  const openRouteReqRef = useRef(0);
  const starRouteReqRef = useRef(0);
  const lastWakeAtRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const initialBoardSnap = useMemo(
    () => getRecentScoreboard(stop.StopId, enabledTypes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stop.StopId]
  );
  const initialRoutesCached = useMemo(() => {
    const raw = getCachedStopRoutes(stop.StopId, [0, 1, 2, 3, 4]);
    return raw ? normalizeStopRoutes(raw) : null;
  }, [stop.StopId]);

  const [tab, setTab] = useState<StopTab>(initialTab);
  const [tabDir, setTabDir] = useState<'left' | 'right'>('right');
  const [scoreboard, setScoreboard] = useState<ApiScoreboardItem[]>(
    () => initialBoardSnap?.items ?? []
  );
  const [boardFetchedAt, setBoardFetchedAt] = useState<number>(
    () => initialBoardSnap?.fetchedAt ?? Date.now()
  );
  const [nowTs, setNowTs] = useState<number>(() => Date.now());
  const [routes, setRoutes] = useState<ApiRouteSummary[]>(() => initialRoutesCached ?? []);
  const [loadingBoard, setLoadingBoard] = useState(() => !initialBoardSnap);
  const [loadingRoutes, setLoadingRoutes] = useState(() => !initialRoutesCached);
  const [error, setError] = useState<string | null>(null);
  const isMetroStop = stop.StopType === 2;
  const boardReqSeqRef = useRef(0);
  const sbWrapRef = useRef<HTMLDivElement | null>(null);
  const scoreboardListRef = useRef<HTMLDivElement | null>(null);
  const scoreboardRef = useRef<ApiScoreboardItem[]>(scoreboard);
  const tabRef = useRef<StopTab>(tab);
  const isMetroStopRef = useRef<boolean>(isMetroStop);
  const hasBoardRenderedRef = useRef<boolean>((initialBoardSnap?.items.length ?? 0) > 0);
  const pendingFlipRef = useRef<{
    rects: Map<string, { left: number; top: number }>;
    prevKeys: Set<string>;
    wasMini: boolean;
  } | null>(null);
  const pendingMorphRef = useRef<MorphSnapshot | null>(null);
  const morphTimerRef = useRef<number | null>(null);
  const suppressMiniClickUntilRef = useRef(0);
  const [exitingRows, setExitingRows] = useState<ExitingScoreboardRow[]>([]);
  const exitingTimersRef = useRef<number[]>([]);
  scoreboardRef.current = scoreboard;
  tabRef.current = tab;
  isMetroStopRef.current = isMetroStop;

  // Schedule state (seeded synchronously from session cache when available)
  const initialSchedRouteId = initialRoutesCached?.[0]?.RouteId ?? null;
  const initialSchedCached = initialSchedRouteId
    ? getCachedSchedule(stop.StopId, initialSchedRouteId)
    : undefined;
  const [selectedScheduleRouteId, setSelectedScheduleRouteId] = useState<string | null>(
    initialSchedRouteId
  );
  const [scheduleItems, setScheduleItems] = useState<ApiScheduleItem[]>(
    () => (Array.isArray(initialSchedCached?.Items) ? initialSchedCached.Items : [])
  );
  const [loadedScheduleKey, setLoadedScheduleKey] = useState<string | null>(
    () => (initialSchedCached && initialSchedRouteId ? `${stop.StopId}|${initialSchedRouteId}` : null)
  );
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [dayGroup, setDayGroup] = useState<DayGroup>(getTodayDayGroup);

  // Selected trip timetable (opened when tapping a minute chip in the schedule grid)
  const [selectedTrip, setSelectedTrip] = useState<{
    route: ApiRouteSummary;
    item: ApiScheduleItem;
    timeLabel: string;
    dayGroup: DayGroup;
  } | null>(null);
  const [tripStops, setTripStops] = useState<TripStopArrival[]>([]);
  const [loadingTrip, setLoadingTrip] = useState(false);
  const tripAbortRef = useRef<AbortController | null>(null);

  const captureMorphBeforeChange = useCallback(
    (nextDetent: SheetDetent, prevDetent: SheetDetent) => {
      const wasMini = prevDetent === 'mid';
      const nextMini = nextDetent === 'mid';
      if (wasMini === nextMini || prevDetent === 'peek' || nextDetent === 'peek') {
        pendingMorphRef.current = null;
        return;
      }

      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reducedMotion || tabRef.current !== 'scoreboard' || isMetroStopRef.current) {
        pendingMorphRef.current = null;
        return;
      }
      const listEl = scoreboardListRef.current;
      if (!listEl) {
        pendingMorphRef.current = null;
        return;
      }
      const scrollBodyEl = (listEl.closest('.sheet-body') as HTMLElement | null) ?? listEl;
      const bodyRect = scrollBodyEl.getBoundingClientRect();

      const rows = new Map<string, MorphRowSnap>();
      const rowNodes = listEl.querySelectorAll<HTMLElement>(
        '.scoreboard-row[data-sb-key]:not(.is-exiting)'
      );
      if (rowNodes.length === 0) {
        pendingMorphRef.current = null;
        return;
      }

      rowNodes.forEach((node) => {
        const k = node.dataset.sbKey;
        if (!k) return;
        const r = node.getBoundingClientRect();
        const pillEl = node.querySelector<HTMLElement>('.route-pill');
        const timesEl = node.querySelector<HTMLElement>('.scoreboard-times');
        const pr = pillEl ? pillEl.getBoundingClientRect() : null;
        const tr = timesEl ? timesEl.getBoundingClientRect() : null;
        const cs = getComputedStyle(node);

        const wasVisible =
          r.right > bodyRect.left - 16 &&
          r.left < bodyRect.right + 16 &&
          r.bottom > bodyRect.top - 16 &&
          r.top < bodyRect.bottom + 24;

        rows.set(k, {
          row: {
            left: r.left - bodyRect.left,
            top: r.top - bodyRect.top,
            width: r.width,
            height: r.height,
          },
          pill: pr
            ? {
                left: pr.left - bodyRect.left,
                top: pr.top - bodyRect.top,
                width: pr.width,
                height: pr.height,
              }
            : null,
          times: tr
            ? {
                left: tr.left - bodyRect.left,
                top: tr.top - bodyRect.top,
                width: tr.width,
                height: tr.height,
              }
            : null,
          wasVisible,
          surfaceBg: cs.backgroundColor,
          surfaceBorder: cs.borderColor,
          surfaceShadow: cs.boxShadow,
        });
      });

      pendingMorphRef.current = { toExpanded: !nextMini, rows };
    },
    []
  );

  const { sheetRef, detent, isCollapsed, isExpanded, setDetent, sheetStyle, dragBind } =
    useSheetDragClose(onClose, expandSignal, closing, {
      initialDetent: 'mid',
      mapInteractSignal,
      onBeforeDetentChange: captureMorphBeforeChange,
    });

  const lastOpenDetentRef = useRef<Exclude<SheetDetent, 'peek'>>('mid');
  if (detent !== 'peek') {
    lastOpenDetentRef.current = detent;
  }
  const effectiveVisualDetent = detent === 'peek' ? lastOpenDetentRef.current : detent;

  const isMetroScoreboard =
    tab === 'scoreboard' &&
    (isMetroStop || (scoreboard.length > 0 && scoreboard.every((it) => it.Type === 4)));
  const isMiniScoreboard = tab === 'scoreboard' && effectiveVisualDetent === 'mid';

  const isMiniScoreboardRef = useRef(isMiniScoreboard);
  isMiniScoreboardRef.current = isMiniScoreboard;

  useHorizontalScrollUX(scoreboardListRef, {
    wrapRef: sbWrapRef,
    active: isMiniScoreboard,
  });

  useEffect(() => {
    if (!isMiniScoreboard) return;
    const el = scoreboardListRef.current;
    if (!el) return;

    let active = false;
    let startX = 0;
    let startY = 0;
    let triggered = false;
    let isTouch = false;

    const start = (x: number, y: number, touch: boolean) => {
      active = true;
      startX = x;
      startY = y;
      triggered = false;
      isTouch = touch;
    };

    const move = (x: number, y: number) => {
      if (!active || triggered) return;
      const dx = x - startX;
      const dy = y - startY;
      // Vertical swipe on mini-scoreboard: UP -> full detailed list, DOWN -> peek header
      if (Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx) * 1.35) {
        triggered = true;
        suppressMiniClickUntilRef.current = performance.now() + 260;
        triggerHaptic('light');
        setDetent(dy < 0 ? 'full' : 'peek');
      }
    };

    const end = () => {
      active = false;
      isTouch = false;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        end();
        return;
      }
      start(e.touches[0].clientX, e.touches[0].clientY, true);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!isTouch || e.touches.length !== 1) return;
      move(e.touches[0].clientX, e.touches[0].clientY);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      start(e.clientX, e.clientY, false);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!active || isTouch) return;
      move(e.clientX, e.clientY);
    };

    const onMouseUp = () => {
      if (!isTouch) end();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isMiniScoreboard, setDetent]);

  const clearSelectedTrip = useCallback(() => {
    tripAbortRef.current?.abort();
    tripAbortRef.current = null;
    setSelectedTrip(null);
    setTripStops([]);
    setLoadingTrip(false);
  }, []);

  useEffect(() => {
    if (!subBackRef) return;
    if (selectedTrip) {
      subBackRef.current = () => {
        clearSelectedTrip();
        return true;
      };
    } else {
      subBackRef.current = null;
    }
    return () => {
      subBackRef.current = null;
    };
  }, [subBackRef, selectedTrip, clearSelectedTrip]);

  const switchTab = (next: StopTab) => {
    if (next === tab) return;
    triggerHaptic('selection');
    setTabDir(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(tab) ? 'right' : 'left');
    setTab(next);
    onTabChange?.(next);
  };

  const selectScheduleRoute = (routeId: string) => {
    triggerHaptic('selection');
    clearSelectedTrip();
    setSelectedScheduleRouteId(routeId);
    const cached = getCachedSchedule(stop.StopId, routeId);
    if (cached) {
      setScheduleItems(Array.isArray(cached.Items) ? cached.Items : []);
      setLoadedScheduleKey(`${stop.StopId}|${routeId}`);
      setLoadingSchedule(false);
    }
  };

  const handleOpenTripForMinute = useCallback(
    (route: ApiRouteSummary, item: ApiScheduleItem, timeLabel: string) => {
      triggerHaptic('selection');
      tripAbortRef.current?.abort();
      const ac = new AbortController();
      tripAbortRef.current = ac;

      setSelectedTrip({ route, item, timeLabel, dayGroup });
      setTripStops([]);
      setLoadingTrip(true);

      getTripStopSchedule({
        routeId: route.RouteId,
        currentStopId: stop.StopId,
        clickedItem: item,
        finishStopName: route.FinishStopName,
        matchesDay: (daysStr) => matchesDayGroup(daysStr, dayGroup),
        signal: ac.signal,
      })
        .then((res) => {
          if (!ac.signal.aborted) {
            setTripStops(res.stops);
          }
        })
        .catch(() => {
          if (!ac.signal.aborted) {
            setTripStops([]);
          }
        })
        .finally(() => {
          if (!ac.signal.aborted) {
            setLoadingTrip(false);
          }
        });
    },
    [dayGroup, stop.StopId]
  );

  useEffect(() => {
    return () => {
      tripAbortRef.current?.abort();
    };
  }, []);

  const favRouteKeys = useMemo(
    () => new Set(favoriteRoutes.map((r) => r.key)),
    [favoriteRoutes]
  );

  // Enrich top live approaching vehicles with track geometry & live position for distance/speed metadata
  const enrichApproachingVehicles = useCallback(
    async (items: ApiScoreboardItem[], signal?: AbortSignal) => {
      const liveRows = items
        .filter((it) => !it.IsScheduled1 && it.IdVehicle1 && Number(it.IdVehicle1) > 0)
        .slice(0, 6);
      if (liveRows.length === 0) return;

      const CONCURRENCY = 3;
      let cursor = 0;
      const nowPerf = performance.now();

      async function worker() {
        while (cursor < liveRows.length) {
          if (signal?.aborted) return;
          const row = liveRows[cursor++];
          const rid = String(row.RouteId);
          const vid = String(row.IdVehicle1);
          try {
            let track = getCachedRouteTrack(rid);
            if (!track) {
              track = await getRouteTrack(rid, signal);
            }
            if (signal?.aborted) return;

            const existing = motionEngine.getRecord(vid);
            if (!existing || nowPerf - existing.lastPollAt > 5_000) {
              const veh = await getVehiclePosition(vid, signal);
              if (veh && !signal?.aborted) {
                const dir = resolveVehicleDirection(
                  veh,
                  track,
                  motionEngine.getDirectionHint(vid)
                );
                motionEngine.ingestVehicle(veh, dir, track, performance.now());
              }
            }
          } catch {
            // Best-effort enrichment; scoreboard still renders normally
          }
        }
      }

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, liveRows.length) }, worker));
      if (!signal?.aborted) {
        setNowTs(Date.now());
      }
    },
    []
  );

  const clearExitingState = useCallback(() => {
    for (const id of exitingTimersRef.current) {
      window.clearTimeout(id);
    }
    exitingTimersRef.current = [];
    pendingFlipRef.current = null;
    setExitingRows([]);
  }, []);

  useEffect(() => {
    clearExitingState();
    hasBoardRenderedRef.current = false;
  }, [stop.StopId, enabledTypes, clearExitingState]);

  useEffect(() => {
    if (tab !== 'scoreboard') {
      clearExitingState();
    }
  }, [tab, clearExitingState]);

  useEffect(() => {
    return () => {
      for (const id of exitingTimersRef.current) {
        window.clearTimeout(id);
      }
      exitingTimersRef.current = [];
      if (morphTimerRef.current !== null) {
        window.clearTimeout(morphTimerRef.current);
        morphTimerRef.current = null;
      }
    };
  }, []);

  const loadScoreboard = useCallback(
    async (signal?: AbortSignal, silent = false) => {
      const seq = ++boardReqSeqRef.current;
      if (!silent) setLoadingBoard(true);
      try {
        const items = await getScoreboard(stop.StopId, enabledTypes, signal);
        if (signal?.aborted || seq !== boardReqSeqRef.current) return;
        items.sort((a, b) => {
          const sa = getScoreboardSortRank(a);
          const sb = getScoreboardSortRank(b);
          if (sa !== sb) return sa - sb;
          const numCmp = String(a.Number).localeCompare(String(b.Number), 'ru', { numeric: true });
          if (numCmp !== 0) return numCmp;
          return String(a.RouteId).localeCompare(String(b.RouteId));
        });
        const fetchedWallAt = Date.now();

        // Capture current visual positions (First) before React commits the updated list
        const prevItems = scoreboardRef.current;
        const listEl = scoreboardListRef.current;
        const reducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

        if (
          !reducedMotion &&
          tabRef.current === 'scoreboard' &&
          listEl &&
          prevItems.length > 0 &&
          hasBoardRenderedRef.current
        ) {
          const listRect = listEl.getBoundingClientRect();
          const scrollLeft = listEl.scrollLeft;
          const wasMini = isMiniScoreboardRef.current;
          const prevRects = new Map<string, { left: number; top: number }>();
          const prevBoxes = new Map<
            string,
            { left: number; top: number; width: number; height: number }
          >();

          const rowNodes = listEl.querySelectorAll<HTMLElement>('[data-sb-key]:not(.is-exiting)');
          rowNodes.forEach((node) => {
            const k = node.dataset.sbKey;
            if (!k) return;
            const r = node.getBoundingClientRect();
            const relLeft = r.left - listRect.left + scrollLeft;
            const relTop = r.top - listRect.top;
            prevRects.set(k, { left: relLeft, top: relTop });
            prevBoxes.set(k, { left: relLeft, top: relTop, width: r.width, height: r.height });
          });

          const nextKeySet = new Set(items.map(getScoreboardRowKey));
          const newlyExiting: ExitingScoreboardRow[] = [];
          const exitDurationMs = 450;

          for (const prevItem of prevItems) {
            const k = getScoreboardRowKey(prevItem);
            if (!nextKeySet.has(k)) {
              const box = prevBoxes.get(k);
              if (box) {
                newlyExiting.push({
                  key: k,
                  item: prevItem,
                  left: box.left,
                  top: box.top,
                  width: box.width,
                  height: box.height,
                  wasMini,
                  expiresAt: fetchedWallAt + exitDurationMs,
                });
              }
            }
          }

          if (newlyExiting.length > 0) {
            const newlyKeys = new Set(newlyExiting.map((r) => r.key));
            setExitingRows((prev) => [
              ...prev.filter((r) => !nextKeySet.has(r.key) && !newlyKeys.has(r.key)),
              ...newlyExiting,
            ]);
            const tid = window.setTimeout(() => {
              const nowCleanup = Date.now();
              setExitingRows((prev) => prev.filter((r) => r.expiresAt > nowCleanup));
              exitingTimersRef.current = exitingTimersRef.current.filter((id) => id !== tid);
            }, exitDurationMs + 30);
            exitingTimersRef.current.push(tid);
          } else {
            // If a previously exiting route re-appeared, cancel its ghost immediately
            setExitingRows((prev) =>
              prev.some((r) => nextKeySet.has(r.key))
                ? prev.filter((r) => !nextKeySet.has(r.key))
                : prev
            );
          }

          if (prevRects.size > 0) {
            pendingFlipRef.current = {
              rects: prevRects,
              prevKeys: new Set(prevItems.map(getScoreboardRowKey)),
              wasMini,
            };
          }
        }

        setScoreboard(items);
        setBoardFetchedAt(fetchedWallAt);
        setNowTs(fetchedWallAt);
        setError(null);
        // Share live scoreboard ETA hints with the map motion predictor
        motionEngine.setScoreboardHints(stop, items, performance.now());
        void enrichApproachingVehicles(items, signal);
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && seq === boardReqSeqRef.current) {
          // Seamless offline/poor-network fallback to locally cached timetable — never show "no connection"
          const offlineItems = await buildOfflineScoreboardFromCache(
            stop.StopId,
            enabledTypes
          );
          if (!signal?.aborted && seq === boardReqSeqRef.current) {
            if (offlineItems.length > 0) {
              setScoreboard(offlineItems);
              const nowWall = Date.now();
              setBoardFetchedAt(nowWall);
              setNowTs(nowWall);
            }
            setError(null);
          }
        }
      } finally {
        if (!signal?.aborted && seq === boardReqSeqRef.current) {
          setLoadingBoard(false);
        }
      }
    },
    [stop, enabledTypes, enrichApproachingVehicles]
  );

  // FLIP animation after scoreboard updates (supports both horizontal mini mode & vertical full mode):
  // - Departed routes with a next trip glide down/right smoothly into their new later slot
  // - Remaining routes fill the vacated space with a subtle cascading spring bounce
  // - Newly appearing routes fade/scale in gently
  useLayoutEffect(() => {
    if (tab !== 'scoreboard') {
      pendingFlipRef.current = null;
      return;
    }
    if (scoreboard.length > 0) {
      hasBoardRenderedRef.current = true;
    }

    const pending = pendingFlipRef.current;
    if (!pending) return;
    pendingFlipRef.current = null;

    const listEl = scoreboardListRef.current;
    if (!listEl) return;

    const rowNodes = Array.from(
      listEl.querySelectorAll<HTMLElement>('[data-sb-key]:not(.is-exiting)')
    );
    if (rowNodes.length === 0) return;

    // Cancel any in-flight FLIP animations so we measure clean final layout coordinates (Last)
    for (const node of rowNodes) {
      for (const anim of node.getAnimations()) {
        if (anim.id === 'sb-flip') anim.cancel();
      }
      node.classList.remove('is-flip-up', 'is-flip-down');
    }

    const listRect = listEl.getBoundingClientRect();
    const scrollLeft = listEl.scrollLeft;
    const isMini = isMiniScoreboardRef.current;
    // Skip FLIP if layout mode changed simultaneously (morph effect handles mode transition)
    if (isMini !== pending.wasMini) return;

    let upCascadeIdx = 0;

    for (const node of rowNodes) {
      const k = node.dataset.sbKey;
      if (!k) continue;

      const prevPos = pending.rects.get(k);
      if (prevPos === undefined) {
        // Newly entered route while viewing live scoreboard
        if (!pending.prevKeys.has(k)) {
          const anim = node.animate(
            [
              {
                opacity: 0,
                transform: isMini
                  ? 'translate3d(14px, 0, 0) scale(0.92)'
                  : 'translate3d(0, 14px, 0) scale(0.95)',
              },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            {
              duration: 380,
              easing: 'cubic-bezier(0.22, 1.12, 0.36, 1)',
            }
          );
          anim.id = 'sb-flip';
        }
        continue;
      }

      const nr = node.getBoundingClientRect();
      const nextLeft = nr.left - listRect.left + scrollLeft;
      const nextTop = nr.top - listRect.top;
      const dx = prevPos.left - nextLeft;
      const dy = prevPos.top - nextTop;
      const deltaPrimary = isMini ? dx : dy;
      if (Math.abs(deltaPrimary) < 2) continue;

      const dist = Math.abs(deltaPrimary);
      const t3d = (val: number) =>
        isMini ? `translate3d(${val}px, 0, 0)` : `translate3d(0, ${val}px, 0)`;

      if (deltaPrimary < 0) {
        // Moved LATER (down in full mode, right in mini mode)
        const duration = Math.min(740, Math.max(480, 410 + dist * 0.42));
        const settleOvershoot = Math.min(6, Math.max(2.5, dist * 0.04));
        node.classList.add('is-flip-down');
        const anim = node.animate(
          [
            { transform: `${t3d(deltaPrimary)} scale(1)`, opacity: 1, offset: 0 },
            {
              transform: `${t3d(deltaPrimary * 0.72)} scale(0.955)`,
              opacity: 0.78,
              offset: 0.24,
            },
            {
              transform: `${t3d(settleOvershoot)} scale(0.992)`,
              opacity: 0.98,
              offset: 0.82,
            },
            { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1, offset: 1 },
          ],
          {
            duration,
            easing: 'cubic-bezier(0.22, 0.88, 0.32, 1)',
          }
        );
        anim.id = 'sb-flip';
        const cleanup = () => node.classList.remove('is-flip-down');
        anim.onfinish = cleanup;
        anim.oncancel = cleanup;
      } else {
        // Moved EARLIER (up in full mode, left in mini mode) with cascading spring bounce
        const delay = Math.min(upCascadeIdx * 20, 120);
        upCascadeIdx += 1;
        const duration = Math.min(560, Math.max(420, 370 + dist * 0.34));
        const overshoot = Math.min(6, Math.max(2.5, dist * 0.065));
        node.classList.add('is-flip-up');
        const anim = node.animate(
          [
            { transform: t3d(deltaPrimary), offset: 0 },
            { transform: t3d(-overshoot), offset: 0.66 },
            { transform: t3d(overshoot * 0.3), offset: 0.86 },
            { transform: 'translate3d(0, 0, 0)', offset: 1 },
          ],
          {
            duration,
            delay,
            easing: 'cubic-bezier(0.24, 0.86, 0.34, 1)',
            fill: 'backwards',
          }
        );
        anim.id = 'sb-flip';
        const cleanup = () => node.classList.remove('is-flip-up');
        anim.onfinish = cleanup;
        anim.oncancel = cleanup;
      }
    }
  }, [scoreboard, tab]);

  // Shared-element FLIP morph between compact horizontal mini-scoreboard tiles
  // and expanded full scoreboard rows (pill, ETA, card surface & endpoints glide seamlessly)
  useLayoutEffect(() => {
    const snap = pendingMorphRef.current;
    if (!snap) return;
    pendingMorphRef.current = null;

    if (tab !== 'scoreboard' || isMetroStop) return;
    const listEl = scoreboardListRef.current;
    if (!listEl) return;

    // Clear any departing ghosts from the previous layout mode
    setExitingRows((prev) => (prev.length > 0 ? [] : prev));

    const scrollBodyEl = (listEl.closest('.sheet-body') as HTMLElement | null) ?? listEl;

    // Reset scroll offsets synchronously before measuring target layout when returning to mini mode
    if (!snap.toExpanded) {
      listEl.scrollLeft = 0;
      scrollBodyEl.scrollTop = 0;
    }

    const rowNodes = Array.from(
      listEl.querySelectorAll<HTMLElement>('.scoreboard-row[data-sb-key]:not(.is-exiting)')
    );
    if (rowNodes.length === 0) return;

    // Cancel any in-flight morph or flip animations before reading clean Last positions
    for (const node of rowNodes) {
      for (const el of [
        node,
        node.querySelector<HTMLElement>('.route-pill'),
        node.querySelector<HTMLElement>('.scoreboard-times'),
        node.querySelector<HTMLElement>('.sb-endpoints-wrap'),
        node.querySelector<HTMLElement>('.eta-sub'),
      ]) {
        if (!el) continue;
        for (const anim of el.getAnimations()) {
          if (anim.id === 'sb-morph' || anim.id === 'sb-flip') anim.cancel();
        }
      }
    }

    // Temporarily allow overflow: visible during collapse so rows gliding up into mini tiles never clip
    listEl.classList.add('is-morphing');
    if (morphTimerRef.current !== null) {
      window.clearTimeout(morphTimerRef.current);
    }

    const bodyRect = scrollBodyEl.getBoundingClientRect();
    const duration = snap.toExpanded ? 460 : 390;
    const easing = snap.toExpanded
      ? 'cubic-bezier(0.22, 0.94, 0.32, 1)'
      : 'cubic-bezier(0.24, 0.92, 0.34, 1)';

    let visibleIdx = 0;
    let hiddenIdx = 0;

    for (const node of rowNodes) {
      const k = node.dataset.sbKey;
      if (!k) continue;
      const prev = snap.rows.get(k);
      if (!prev) continue;

      const nr = node.getBoundingClientRect();
      const nextRow: MorphBox = {
        left: nr.left - bodyRect.left,
        top: nr.top - bodyRect.top,
        width: nr.width,
        height: nr.height,
      };
      const isNowVisible =
        nr.right > bodyRect.left - 24 &&
        nr.left < bodyRect.right + 24 &&
        nr.top < bodyRect.top + window.innerHeight * 0.88;

      if (!prev.wasVisible && !isNowVisible) continue;

      if (!prev.wasVisible) {
        // Off-screen item entering gently after visible shared-element tiles
        const delay = Math.min(80 + hiddenIdx * 24, 240);
        hiddenIdx += 1;
        const enterAnim = node.animate(
          [
            {
              opacity: 0,
              transform: snap.toExpanded
                ? 'translate3d(0, 18px, 0) scale(0.96)'
                : 'translate3d(14px, 0, 0) scale(0.92)',
            },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          {
            duration: 340,
            delay,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards',
          }
        );
        enterAnim.id = 'sb-morph';
        continue;
      }

      const stagger = Math.min(visibleIdx * 14, 70);
      visibleIdx += 1;

      const rowDx = prev.row.left - nextRow.left;
      const rowDy = prev.row.top - nextRow.top;
      const cs = getComputedStyle(node);

      if (snap.toExpanded) {
        // Expanding: compact horizontal mini tile -> full route card
        const rightClip = Math.max(0, Math.round(nextRow.width - prev.row.width));
        const rowAnim = node.animate(
          [
            {
              transform: `translate3d(${rowDx.toFixed(1)}px, ${rowDy.toFixed(1)}px, 0)`,
              backgroundColor: 'transparent',
              borderColor: 'transparent',
              boxShadow: 'none',
              clipPath: `inset(-6px ${rightClip}px -6px -4px round 14px)`,
              offset: 0,
            },
            {
              backgroundColor: cs.backgroundColor,
              borderColor: cs.borderColor,
              boxShadow: cs.boxShadow,
              offset: 0.58,
            },
            {
              transform: 'translate3d(0, 0, 0)',
              backgroundColor: cs.backgroundColor,
              borderColor: cs.borderColor,
              boxShadow: cs.boxShadow,
              clipPath: 'inset(-6px -4px -6px -4px round 14px)',
              offset: 1,
            },
          ],
          {
            duration,
            delay: stagger,
            easing,
            fill: 'backwards',
          }
        );
        rowAnim.id = 'sb-morph';
      } else {
        // Collapsing: full route card -> compact horizontal mini tile
        const rowAnim = node.animate(
          [
            {
              transform: `translate3d(${rowDx.toFixed(1)}px, ${rowDy.toFixed(1)}px, 0)`,
              backgroundColor: prev.surfaceBg,
              borderColor: prev.surfaceBorder,
              boxShadow: prev.surfaceShadow,
              offset: 0,
            },
            {
              backgroundColor: 'transparent',
              borderColor: 'transparent',
              boxShadow: 'none',
              offset: 0.45,
            },
            {
              transform: 'translate3d(0, 0, 0)',
              backgroundColor: 'transparent',
              borderColor: 'transparent',
              boxShadow: 'none',
              offset: 1,
            },
          ],
          {
            duration,
            delay: Math.min(stagger * 0.7, 45),
            easing,
            fill: 'backwards',
          }
        );
        rowAnim.id = 'sb-morph';
      }

      // Shared-element pill trajectory (compensate row translation so screen path is 1:1 exact)
      const pillEl = node.querySelector<HTMLElement>('.route-pill');
      if (pillEl && prev.pill) {
        const pr = pillEl.getBoundingClientRect();
        const nextPillLeft = pr.left - bodyRect.left;
        const nextPillTop = pr.top - bodyRect.top;
        const pillRelDx = prev.pill.left - nextPillLeft - rowDx;
        const pillRelDy = prev.pill.top - nextPillTop - rowDy;
        if (Math.abs(pillRelDx) > 0.5 || Math.abs(pillRelDy) > 0.5) {
          const pillAnim = pillEl.animate(
            [
              {
                transform: `translate3d(${pillRelDx.toFixed(1)}px, ${pillRelDy.toFixed(1)}px, 0)`,
              },
              { transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration,
              delay: snap.toExpanded ? stagger : Math.min(stagger * 0.7, 45),
              easing,
              fill: 'backwards',
            }
          );
          pillAnim.id = 'sb-morph';
        }
      }

      // Shared-element ETA trajectory (glides smoothly from below pill <-> right column)
      const timesEl = node.querySelector<HTMLElement>('.scoreboard-times');
      if (timesEl && prev.times) {
        const tr = timesEl.getBoundingClientRect();
        const nextTimesLeft = tr.left - bodyRect.left;
        const nextTimesTop = tr.top - bodyRect.top;
        const timesRelDx = prev.times.left - nextTimesLeft - rowDx;
        const timesRelDy = prev.times.top - nextTimesTop - rowDy;
        if (Math.abs(timesRelDx) > 0.5 || Math.abs(timesRelDy) > 0.5) {
          const timesAnim = timesEl.animate(
            [
              {
                transform: `translate3d(${timesRelDx.toFixed(1)}px, ${timesRelDy.toFixed(1)}px, 0)`,
              },
              { transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration,
              delay: snap.toExpanded ? stagger : Math.min(stagger * 0.7, 45),
              easing,
              fill: 'backwards',
            }
          );
          timesAnim.id = 'sb-morph';
        }
      }

      // Gradually reveal endpoints & secondary ETA as full cards unfurl
      if (snap.toExpanded) {
        const epEl = node.querySelector<HTMLElement>('.sb-endpoints-wrap');
        if (epEl) {
          const epAnim = epEl.animate(
            [
              { opacity: 0, transform: 'translate3d(-10px, 5px, 0) scale(0.97)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            {
              duration: 330,
              delay: 105 + stagger,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'backwards',
            }
          );
          epAnim.id = 'sb-morph';
        }

        const subEl = node.querySelector<HTMLElement>('.eta-sub');
        if (subEl) {
          const subAnim = subEl.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 5px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 280,
              delay: 135 + stagger,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'backwards',
            }
          );
          subAnim.id = 'sb-morph';
        }
      }
    }

    morphTimerRef.current = window.setTimeout(() => {
      morphTimerRef.current = null;
      listEl.classList.remove('is-morphing');
    }, duration + 100);
  }, [detent, tab, isMetroStop]);

  const loadRoutes = useCallback(
    async (signal?: AbortSignal) => {
      const cached = getCachedStopRoutes(stop.StopId, [0, 1, 2, 3, 4]);
      if (cached) {
        if (signal?.aborted) return;
        const unique = normalizeStopRoutes(cached);
        setRoutes(unique);
        if (unique.length > 0) {
          setSelectedScheduleRouteId((prev) => prev ?? unique[0].RouteId);
        }
        setLoadingRoutes(false);
        return;
      }

      setLoadingRoutes(true);
      try {
        const list = await getStopRoutes(stop.StopId, [0, 1, 2, 3, 4], signal);
        if (signal?.aborted) return;
        const unique = normalizeStopRoutes(list);
        setRoutes(unique);
        if (unique.length > 0) {
          setSelectedScheduleRouteId((prev) => prev ?? unique[0].RouteId);
          // Gently warm IndexedDB schedule cache for this stop (max 8 routes, 2 concurrent) for offline fallback
          const toWarm = unique
            .filter((r) => !getCachedSchedule(stop.StopId, r.RouteId))
            .slice(0, 8);
          if (toWarm.length > 0) {
            let cursor = 0;
            const warmWorker = async () => {
              while (cursor < toWarm.length && !signal?.aborted) {
                const r = toWarm[cursor++];
                try {
                  await getSchedule(stop.StopId, r.RouteId, signal);
                } catch {
                  // best-effort background warm
                }
              }
            };
            void Promise.all(
              Array.from({ length: Math.min(2, toWarm.length) }, warmWorker)
            );
          }
        }
      } catch {
        // handled gracefully
      } finally {
        if (!signal?.aborted) {
          setLoadingRoutes(false);
        }
      }
    },
    [stop.StopId]
  );

  useEffect(() => {
    const ac = new AbortController();
    const hasRecent = Boolean(getRecentScoreboard(stop.StopId, enabledTypes));
    let disposed = false;
    let pollTimer: number | null = null;

    const scheduleNextBoard = () => {
      if (disposed || ac.signal.aborted) return;
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      pollTimer = window.setTimeout(() => {
        pollTimer = null;
        if (!document.hidden) {
          void loadScoreboard(ac.signal, true).finally(scheduleNextBoard);
        } else {
          scheduleNextBoard();
        }
      }, 3500);
    };

    void loadScoreboard(ac.signal, hasRecent).finally(scheduleNextBoard);
    void loadRoutes(ac.signal);

    // Immediately re-sync wall clock & fetch fresh scoreboard when unlocking phone / returning to PWA
    const onWake = () => {
      if (document.hidden || disposed) return;
      setNowTs(Date.now());
      const now = Date.now();
      if (now - lastWakeAtRef.current < 3000) return;
      lastWakeAtRef.current = now;
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
      void loadScoreboard(ac.signal, true).finally(scheduleNextBoard);
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);

    return () => {
      disposed = true;
      ac.abort();
      if (pollTimer !== null) window.clearTimeout(pollTimer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [loadScoreboard, loadRoutes, stop.StopId, enabledTypes]);

  // Run 1s live countdown tick only while scoreboard is visible and expanded past peek;
  // run a lightweight 30s tick on the schedule tab so current/next highlights stay accurate.
  useEffect(() => {
    const isLiveScoreboardTick = tab === 'scoreboard' && detent !== 'peek';
    const isScheduleTick = tab === 'schedule' && detent !== 'peek';
    if (!isLiveScoreboardTick && !isScheduleTick) return;

    const intervalMs = isLiveScoreboardTick ? 1000 : 30_000;
    let timer: number | null = null;

    const start = () => {
      if (timer !== null || document.hidden) return;
      timer = window.setInterval(() => setNowTs(Date.now()), intervalMs);
    };
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const onVis = () => {
      if (document.hidden) {
        stopTimer();
      } else {
        setNowTs(Date.now());
        start();
      }
    };

    if (!document.hidden) {
      setNowTs(Date.now());
      start();
    }
    document.addEventListener('visibilitychange', onVis);

    return () => {
      stopTimer();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [tab, detent]);

  // Load schedule when schedule tab & route selected (instant when cached, height-locked while loading)
  useEffect(() => {
    if (tab !== 'schedule' || !selectedScheduleRouteId) return;
    const reqKey = `${stop.StopId}|${selectedScheduleRouteId}`;
    const cached = getCachedSchedule(stop.StopId, selectedScheduleRouteId);
    if (cached) {
      setScheduleItems(Array.isArray(cached.Items) ? cached.Items : []);
      setLoadedScheduleKey(reqKey);
      setLoadingSchedule(false);
      return;
    }

    const ac = new AbortController();
    setLoadingSchedule(true);
    getSchedule(stop.StopId, selectedScheduleRouteId, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted) {
          setScheduleItems(Array.isArray(res?.Items) ? res.Items : []);
          setLoadedScheduleKey(reqKey);
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          setScheduleItems([]);
          setLoadedScheduleKey(reqKey);
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingSchedule(false);
      });
    return () => {
      ac.abort();
    };
  }, [tab, selectedScheduleRouteId, stop.StopId]);

  const handleOpenRouteWithResolvedDir = async (
    routeId: string,
    number: string,
    type: TransportType,
    hint: { finishStopName?: string; upstreamDirection?: boolean },
    focusVehicleId?: string
  ) => {
    const reqToken = ++openRouteReqRef.current;
    let dir: RouteDirection = hint.upstreamDirection ? 'B' : 'A';
    let startName = '';
    let finishName = hint.finishStopName || '';
    try {
      const rs = await getRouteStops(routeId);
      if (!mountedRef.current || openRouteReqRef.current !== reqToken) return;
      dir = resolveDirectionFromRouteStops(rs, {
        stopId: stop.StopId,
        finishStopName: hint.finishStopName,
        upstreamDirection: hint.upstreamDirection,
      });
      const list = dir === 'A' ? rs.StopsA : rs.StopsB;
      if (list.length > 0) {
        startName = list[0].StopName;
        finishName = list[list.length - 1].StopName;
      }
    } catch {
      if (!mountedRef.current || openRouteReqRef.current !== reqToken) return;
    }
    if (!mountedRef.current || openRouteReqRef.current !== reqToken) return;
    onOpenRoute(
      {
        routeId,
        direction: dir,
        number,
        type,
        startStopName: startName,
        finishStopName: finishName,
      },
      focusVehicleId
    );
  };

  const handleStarRouteFromStop = async (r: ApiRouteSummary) => {
    const reqToken = ++starRouteReqRef.current;
    let dir: RouteDirection = r.Direction ? 'B' : 'A';
    let startName = r.StartStopName || '';
    let finishName = r.FinishStopName || '';
    try {
      const rs = await getRouteStops(r.RouteId);
      if (!mountedRef.current || starRouteReqRef.current !== reqToken) return;
      dir = resolveDirectionFromRouteStops(rs, {
        stopId: stop.StopId,
        finishStopName: r.FinishStopName,
        upstreamDirection: r.Direction,
      });
      const list = dir === 'A' ? rs.StopsA : rs.StopsB;
      if (list.length > 0) {
        startName = list[0].StopName;
        finishName = list[list.length - 1].StopName;
      }
    } catch {
      if (!mountedRef.current || starRouteReqRef.current !== reqToken) return;
    }
    if (!mountedRef.current || starRouteReqRef.current !== reqToken) return;

    onToggleFavoriteRoute({
      key: makeFavoriteRouteKey(r.RouteId, dir),
      routeId: r.RouteId,
      direction: dir,
      number: r.Number,
      type: r.Type,
      startStopName: startName,
      finishStopName: finishName,
    });
  };

  // Group schedule by hour for chosen day group, keeping each ApiScheduleItem for trip drill-down
  const scheduleByHour = useMemo(() => {
    const map = new Map<string, Array<{ minutes: string; item: ApiScheduleItem }>>();
    const seen = new Set<string>();
    for (const it of scheduleItems) {
      if (!matchesDayGroup(String(it.Days || ''), dayGroup)) continue;
      const hm = `${it.Hour}:${it.Minutes}`;
      if (seen.has(hm)) continue;
      seen.add(hm);
      const arr = map.get(it.Hour) ?? [];
      arr.push({ minutes: it.Minutes, item: it });
      map.set(it.Hour, arr);
    }
    return Array.from(map.entries())
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([hour, entries]) => ({
        hour,
        entries: entries.sort((a, b) => Number(a.minutes) - Number(b.minutes)),
      }));
  }, [scheduleItems, dayGroup]);

  const visibleRoutes = useMemo(() => {
    const allowed = new Set(enabledTypes);
    return routes.filter((r) => allowed.has(r.Type));
  }, [routes, enabledTypes]);

  useEffect(() => {
    if (visibleRoutes.length === 0) {
      setSelectedScheduleRouteId(null);
      return;
    }
    setSelectedScheduleRouteId((prev) =>
      prev && visibleRoutes.some((r) => r.RouteId === prev) ? prev : visibleRoutes[0].RouteId
    );
  }, [visibleRoutes]);

  useEffect(() => {
    if (selectedTrip && !enabledTypes.includes(selectedTrip.route.Type)) {
      clearSelectedTrip();
    }
  }, [enabledTypes, selectedTrip, clearSelectedTrip]);

  const selectedScheduleRoute = useMemo(
    () => visibleRoutes.find((r) => r.RouteId === selectedScheduleRouteId) ?? null,
    [visibleRoutes, selectedScheduleRouteId]
  );

  // Resolve start -> finish endpoints for each scoreboard route using parallel getStopRoutes data
  const routeEndpointsByRoute = useMemo(() => {
    const byRoute = new Map<string, ApiRouteSummary[]>();
    for (const r of routes) {
      const list = byRoute.get(r.RouteId) ?? [];
      list.push(r);
      byRoute.set(r.RouteId, list);
    }
    return byRoute;
  }, [routes]);

  const nowDate = new Date();
  const nowMinutesTotal = nowDate.getHours() * 60 + nowDate.getMinutes();

  const tabIndex = TAB_ORDER.indexOf(tab);
  const dayIndex = DAY_ORDER.indexOf(dayGroup);

  const cleanStopAddress = formatStopAddress(stop.Address);

  const currentScheduleKey = selectedScheduleRouteId
    ? `${stop.StopId}|${selectedScheduleRouteId}`
    : null;
  const isScheduleLoading =
    tab === 'schedule' &&
    (loadingRoutes ||
      loadingTrip ||
      (currentScheduleKey !== null &&
        (loadingSchedule || loadedScheduleKey !== currentScheduleKey)));

  const navClass =
    navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      } ${isExpanded ? 'is-expanded' : ''}`}
      style={sheetStyle}
      aria-label="Информация об остановке"
    >
      <div className="sheet-drag-zone" {...dragBind}>
        <div className="sheet-handle" />

        <header className="sheet-header">
          {canGoBack && onBack && (
            <button
              type="button"
              className="icon-action-btn sheet-back-btn"
              onClick={() => {
                triggerHaptic('light');
                onBack();
              }}
              aria-label="Назад"
              title="Назад"
            >
              <IconBack size={18} />
            </button>
          )}
          <div className="sheet-title-block">
            <div className="stop-title-row">
              <span
                className={`stop-title-badge ${isMetroStop ? 'is-metro' : ''}`}
                aria-hidden="true"
              >
                {isMetroStop ? (
                  <IconMinskMetro size={26} />
                ) : (
                  <IconStopShelter size={22} />
                )}
              </span>
              <h2 className="sheet-title">
                {stop.StopName}
                {isMetroStop &&
                  getMetroStationTransfers(stop.StopName).map((tr) => (
                    <span
                      key={tr.targetLineId}
                      className="metro-transfer-dot is-header"
                      style={{ '--transfer-color': tr.color } as CSSProperties}
                      title={`Пересадка на ${tr.targetLineName} (ст. «${tr.targetStationName}»)`}
                      aria-label={`Пересадка на ${tr.targetLineName}`}
                    />
                  ))}
              </h2>
            </div>
            {cleanStopAddress && <p className="sheet-subtitle">{cleanStopAddress}</p>}
          </div>
          <div className="sheet-header-actions">
            <button
              type="button"
              className={`icon-action-btn ${isFavorite ? 'is-starred' : ''}`}
              onClick={() => {
                triggerHaptic('medium');
                onToggleFavoriteStop(stop);
              }}
              aria-label={isFavorite ? 'Убрать остановку из закладок' : 'Добавить остановку в закладки'}
              title={isFavorite ? 'В закладках' : 'В закладки'}
            >
              <IconBookmark size={18} filled={isFavorite} />
            </button>
            <button
              type="button"
              className="icon-action-btn"
              onClick={() => {
                triggerHaptic('light');
                onClose();
              }}
              aria-label="Закрыть"
            >
              <IconClose size={18} />
            </button>
          </div>
        </header>
      </div>

      <nav
        className="sheet-tabs has-indicator"
        role="tablist"
        style={{ '--seg-count': 3, '--seg-index': tabIndex } as CSSProperties}
      >
        <span className="seg-indicator" aria-hidden="true" />
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scoreboard'}
          className={`sheet-tab ${tab === 'scoreboard' ? 'is-active' : ''}`}
          onClick={() => switchTab('scoreboard')}
        >
          <span>Табло</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'schedule'}
          className={`sheet-tab ${tab === 'schedule' ? 'is-active' : ''}`}
          onClick={() => switchTab('schedule')}
        >
          <span>Расписание</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'routes'}
          className={`sheet-tab ${tab === 'routes' ? 'is-active' : ''}`}
          onClick={() => switchTab('routes')}
        >
          <span>Маршруты</span>
        </button>
      </nav>

      <AnimatedSheetBody
        resetScrollKey={`${tab}-${selectedTrip ? selectedTrip.timeLabel : 'grid'}`}
        detent={detent}
        fitContent={tab === 'scoreboard'}
        onSwipeX={(dir) => {
          const idx = TAB_ORDER.indexOf(tab);
          const nextIdx = idx + (dir === 'next' ? 1 : -1);
          if (nextIdx >= 0 && nextIdx < TAB_ORDER.length) {
            switchTab(TAB_ORDER[nextIdx]);
          }
        }}
      >
        {tab === 'scoreboard' && (
          <div
            key="tab-scoreboard"
            ref={sbWrapRef}
            className={`scoreboard-scroll-wrap ${
              isMiniScoreboard ? 'is-mini' : ''
            } tab-pane tab-pane-${tabDir}`}
          >
            <div
              ref={scoreboardListRef}
              className={`scoreboard-list ${isMiniScoreboard ? 'is-mini' : ''} ${
                isMiniScoreboard && isMetroScoreboard ? 'is-metro-mini' : ''
              } ${
                !isMiniScoreboard && isMetroScoreboard && scoreboard.length > 0
                  ? `is-metro-columns ${scoreboard.length === 1 ? 'is-single-col' : ''}`
                  : ''
              }`}
            >
              {error && <div className="empty-box">{error}</div>}

              {loadingBoard &&
                scoreboard.length === 0 &&
                (isMiniScoreboard ? (
                  <div
                    className={`skeleton-mini-row ${isMetroScoreboard ? 'is-metro-mini' : ''}`}
                    aria-label="Загрузка табло"
                  >
                    {Array.from({ length: isMetroScoreboard ? 2 : 5 }).map((_, idx) => (
                      <div key={idx} className="skeleton-mini-tile">
                        <span className="skeleton-pill" />
                        <span className="skeleton-bar skeleton-mini-eta" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="skeleton-stack" aria-label="Загрузка табло">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <div key={idx} className="skeleton-row-card">
                        <span className="skeleton-pill" />
                        <div className="skeleton-col">
                          <span className="skeleton-bar" style={{ width: `${62 + (idx % 2) * 18}%` }} />
                          <span className="skeleton-bar short" style={{ width: '36%' }} />
                        </div>
                        <span className="skeleton-eta" />
                      </div>
                    ))}
                  </div>
                ))}

              {!loadingBoard && !error && scoreboard.length === 0 && exitingRows.length === 0 && (
                <div className="empty-box">
                  Нет ближайших рейсов по выбранным видам транспорта
                </div>
              )}

              {(() => {
                const renderScoreboardCard = (
                  item: ApiScoreboardItem,
                  idx: number,
                  exitingMeta?: ExitingScoreboardRow
                ) => {
                  const rowKey = getScoreboardRowKey(item);
                  const isExiting = Boolean(exitingMeta);
                  const useInitialEnter = !isExiting && !hasBoardRenderedRef.current;

                  const metroLine =
                    item.Type === 4
                      ? resolveMinskMetroLine({
                          routeId: item.RouteId,
                          number: item.Number,
                          finishStopName: item.EndStop,
                        })
                      : null;
                  const pill = getRoutePillStyle(item.Type, vehicleIconMode, {
                    routeId: item.RouteId,
                    number: item.Number,
                    finishStopName: item.EndStop,
                  });
                  const veh1 =
                    item.IdVehicle1 && Number(item.IdVehicle1) > 0
                      ? item.IdVehicle1
                      : undefined;

                  // Match scoreboard route with stop's routes list to display full Start -> Finish
                  const candidates = routeEndpointsByRoute.get(String(item.RouteId)) ?? [];
                  const normEnd = (item.EndStop || '').trim().toLowerCase();
                  const matchedRoute =
                    candidates.find(
                      (c) => (c.FinishStopName || '').trim().toLowerCase() === normEnd
                    ) ??
                    candidates.find((c) => {
                      const f = (c.FinishStopName || '').trim().toLowerCase();
                      return f && normEnd && (f.includes(normEnd) || normEnd.includes(f));
                    }) ??
                    (candidates.length === 1 ? candidates[0] : undefined);

                  const startStopName =
                    metroLine?.startStopName || matchedRoute?.StartStopName || '';
                  const finishStopName =
                    item.EndStop ||
                    matchedRoute?.FinishStopName ||
                    metroLine?.finishStopName ||
                    '';

                  const rec = reconcileScoreboardItem({
                    item,
                    stop,
                    fetchedAt: boardFetchedAt,
                    now: nowTs,
                    track: getCachedRouteTrack(String(item.RouteId)),
                  });

                  const exitingPosStyle: CSSProperties | undefined = exitingMeta
                    ? {
                        left: `${exitingMeta.left}px`,
                        top: `${exitingMeta.top}px`,
                        width: `${exitingMeta.width}px`,
                        height: `${exitingMeta.height}px`,
                      }
                    : undefined;

                  // Minsk Metro scoreboard:
                  // - mid (mini): compact badge "к <Конечная>" + nearest train ETA
                  // - full: two side-by-side rectangles (left & right) with primary/secondary ETAs on top
                  //   and vertical station list starting from the current station downward
                  if (metroLine) {
                    if (isMiniScoreboard) {
                      return (
                        <button
                          key={isExiting ? `exit-${rowKey}-${exitingMeta?.expiresAt}` : rowKey}
                          data-sb-key={isExiting ? undefined : rowKey}
                          type="button"
                          aria-hidden={isExiting || undefined}
                          tabIndex={isExiting ? -1 : undefined}
                          className={`metro-mini-tile ${useInitialEnter ? 'list-item-enter' : ''} ${
                            isExiting ? 'is-exiting' : ''
                          }`}
                          style={
                            {
                              ...getMetroLineCssVars(metroLine),
                              ...(useInitialEnter ? { '--stagger-i': Math.min(idx, 8) } : {}),
                              ...exitingPosStyle,
                            } as CSSProperties
                          }
                          onClick={
                            isExiting
                              ? undefined
                              : () => {
                                  if (performance.now() < suppressMiniClickUntilRef.current) {
                                    return;
                                  }
                                  handleOpenRouteWithResolvedDir(
                                    item.RouteId,
                                    item.Number,
                                    item.Type,
                                    { finishStopName },
                                    veh1
                                  );
                                }
                          }
                        >
                          <span className="metro-mini-pill">
                            <span className="metro-mini-prep">к{'\u00A0'}</span>
                            <span className="metro-mini-dest">{finishStopName}</span>
                          </span>
                          <div className="scoreboard-times">
                            {rec.primaryMinutes !== null && (
                              <span
                                className={`eta-chip mono-num ${
                                  rec.isLivePrimary ? 'is-live' : 'is-sched'
                                }`}
                              >
                                <EtaText
                                  minutes={rec.primaryMinutes}
                                  isArriving={rec.isArriving}
                                  status={rec.primaryStatus}
                                />
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    }

                    const remainingStations = getRemainingMetroStations(metroLine, stop.StopName);
                    return (
                      <button
                        key={isExiting ? `exit-${rowKey}-${exitingMeta?.expiresAt}` : rowKey}
                        data-sb-key={isExiting ? undefined : rowKey}
                        type="button"
                        aria-hidden={isExiting || undefined}
                        tabIndex={isExiting ? -1 : undefined}
                        className={`metro-column-card ${useInitialEnter ? 'list-item-enter' : ''} ${
                          isExiting ? 'is-exiting' : ''
                        }`}
                        style={
                          {
                            ...getMetroLineCssVars(metroLine),
                            ...(useInitialEnter ? { '--stagger-i': Math.min(idx, 8) } : {}),
                            ...exitingPosStyle,
                          } as CSSProperties
                        }
                        onClick={
                          isExiting
                            ? undefined
                            : () =>
                                handleOpenRouteWithResolvedDir(
                                  item.RouteId,
                                  item.Number,
                                  item.Type,
                                  { finishStopName },
                                  veh1
                                )
                        }
                      >
                        <div className="metro-col-times">
                          {rec.primaryMinutes !== null && (
                            <span
                              className={`eta-chip mono-num ${
                                rec.isLivePrimary ? 'is-live' : 'is-sched'
                              }`}
                            >
                              <EtaText
                                minutes={rec.primaryMinutes}
                                isArriving={rec.isArriving}
                                status={rec.primaryStatus}
                              />
                            </span>
                          )}
                          {rec.secondaryMinutes !== null && (
                            <span
                              className={`eta-sub mono-num ${
                                rec.isLiveSecondary ? 'is-live-text' : ''
                              }`}
                            >
                              <EtaText
                                minutes={rec.secondaryMinutes}
                                isArriving={rec.secondaryMinutes <= 0}
                                status={rec.secondaryStatus}
                              />
                            </span>
                          )}
                        </div>
                        <ol
                          className="metro-col-stations"
                          aria-label={`Направление к ${finishStopName}`}
                        >
                          {remainingStations.map((stName, stIdx) => {
                            const isCurrent = stIdx === 0;
                            const isLast = stIdx === remainingStations.length - 1;
                            const transfers = getMetroStationTransfers(stName);
                            return (
                              <li
                                key={`${stName}-${stIdx}`}
                                className={`metro-col-station ${isCurrent ? 'is-current' : ''} ${
                                  isLast ? 'is-terminus' : ''
                                }`}
                              >
                                <span className="metro-col-rail" aria-hidden="true">
                                  <span className="metro-col-dot" />
                                </span>
                                <span className="metro-col-name">
                                  {stName}
                                  {transfers.map((tr) => (
                                    <span
                                      key={tr.targetLineId}
                                      className="metro-transfer-dot"
                                      style={{ '--transfer-color': tr.color } as CSSProperties}
                                      title={`Пересадка на ${tr.targetLineName} (ст. «${tr.targetStationName}»)`}
                                      aria-label={`Пересадка на ${tr.targetLineName}`}
                                    />
                                  ))}
                                </span>
                              </li>
                            );
                          })}
                        </ol>
                      </button>
                    );
                  }

                  return (
                    <button
                      key={isExiting ? `exit-${rowKey}-${exitingMeta?.expiresAt}` : rowKey}
                      data-sb-key={isExiting ? undefined : rowKey}
                      type="button"
                      aria-hidden={isExiting || undefined}
                      tabIndex={isExiting ? -1 : undefined}
                      className={`scoreboard-row ${useInitialEnter ? 'list-item-enter' : ''} ${
                        isExiting ? 'is-exiting' : ''
                      }`}
                      style={
                        {
                          ...(useInitialEnter ? { '--stagger-i': Math.min(idx, 8) } : {}),
                          ...exitingPosStyle,
                        } as CSSProperties
                      }
                      onClick={
                        isExiting
                          ? undefined
                          : () => {
                              if (performance.now() < suppressMiniClickUntilRef.current) {
                                return;
                              }
                              handleOpenRouteWithResolvedDir(
                                item.RouteId,
                                item.Number,
                                item.Type,
                                { finishStopName },
                                veh1
                              );
                            }
                      }
                    >
                      <RoutePill type={item.Type} number={item.Number} pill={pill} />

                      <div className="sb-endpoints-wrap">
                        <RouteEndpoints
                          start={startStopName}
                          finish={finishStopName}
                          loadingStart={loadingRoutes && !startStopName}
                          accentColor={pill.lineColor}
                          size="md"
                        />
                      </div>

                      <div className="scoreboard-times">
                        {rec.primaryMinutes !== null && (
                          <span
                            className={`eta-chip mono-num ${rec.isLivePrimary ? 'is-live' : 'is-sched'}`}
                          >
                            <EtaText
                              minutes={rec.primaryMinutes}
                              isArriving={rec.isArriving}
                              status={rec.primaryStatus}
                            />
                          </span>
                        )}
                        {rec.secondaryMinutes !== null && (
                          <span className={`eta-sub mono-num ${rec.isLiveSecondary ? 'is-live-text' : ''}`}>
                            <EtaText
                              minutes={rec.secondaryMinutes}
                              isArriving={rec.secondaryMinutes <= 0}
                              status={rec.secondaryStatus}
                            />
                          </span>
                        )}
                      </div>
                    </button>
                  );
                };

                return (
                  <>
                    {exitingRows.map((ex, idx) => renderScoreboardCard(ex.item, idx, ex))}
                    {scoreboard.map((item, idx) => renderScoreboardCard(item, idx))}
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {tab === 'routes' && (
          <div key="tab-routes" className={`stop-routes-list tab-pane tab-pane-${tabDir}`}>
            {loadingRoutes && (
              <div className="skeleton-stack" aria-label="Загрузка маршрутов">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="skeleton-row-card">
                    <span className="skeleton-pill" />
                    <div className="skeleton-col">
                      <span className="skeleton-bar" style={{ width: `${55 + (idx % 3) * 14}%` }} />
                      <span className="skeleton-bar short" style={{ width: '48%' }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!loadingRoutes && visibleRoutes.length === 0 && (
              <div className="empty-box">
                {routes.length > 0
                  ? 'Нет маршрутов выбранных видов транспорта'
                  : 'Маршруты для этой остановки не найдены'}
              </div>
            )}
            {visibleRoutes.map((r, idx) => {
              const metroLine =
                r.Type === 4
                  ? resolveMinskMetroLine({
                      routeId: r.RouteId,
                      number: r.Number,
                      startStopName: r.StartStopName,
                      finishStopName: r.FinishStopName,
                    })
                  : null;
              const pill = getRoutePillStyle(r.Type, vehicleIconMode, {
                routeId: r.RouteId,
                number: r.Number,
                startStopName: r.StartStopName,
                finishStopName: r.FinishStopName,
              });
              const cachedRs = getCachedRouteStops(String(r.RouteId));
              const resolvedDir: RouteDirection = cachedRs
                ? resolveDirectionFromRouteStops(cachedRs, {
                    stopId: stop.StopId,
                    finishStopName: r.FinishStopName,
                    upstreamDirection: r.Direction,
                  })
                : r.Direction
                ? 'B'
                : 'A';
              const isDirFav = favRouteKeys.has(makeFavoriteRouteKey(r.RouteId, resolvedDir));

              if (metroLine) {
                const remainingStations = getRemainingMetroStations(metroLine, stop.StopName);
                return (
                  <div
                    key={`${r.RouteId}-${r.FinishStopName}-${idx}`}
                    className="metro-direction-card list-item-enter"
                    style={
                      {
                        ...getMetroLineCssVars(metroLine),
                        '--stagger-i': Math.min(idx, 8),
                      } as CSSProperties
                    }
                    onClick={() =>
                      handleOpenRouteWithResolvedDir(r.RouteId, r.Number, r.Type, {
                        finishStopName: r.FinishStopName,
                        upstreamDirection: r.Direction,
                      })
                    }
                  >
                    <MetroDiagonalStrip
                      stations={remainingStations}
                      color={metroLine.color}
                    />
                    <div className="metro-direction-head-row">
                      <button
                        type="button"
                        className="metro-direction-head"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenRouteWithResolvedDir(r.RouteId, r.Number, r.Type, {
                            finishStopName: r.FinishStopName,
                            upstreamDirection: r.Direction,
                          });
                        }}
                      >
                        <span className="metro-direction-dest">
                          {metroLine.lineName}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`icon-action-btn small ${isDirFav ? 'is-starred' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStarRouteFromStop(r);
                        }}
                        title={
                          isDirFav
                            ? 'Убрать это направление маршрута из закладок'
                            : 'Добавить это направление маршрута в закладки'
                        }
                        aria-label={
                          isDirFav
                            ? 'Убрать направление из закладок'
                            : 'Добавить направление в закладки'
                        }
                      >
                        <IconBookmark size={16} filled={isDirFav} />
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={`${r.RouteId}-${r.FinishStopName}-${idx}`}
                  className="route-row-card list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                >
                  <button
                    type="button"
                    className="route-row-main"
                    onClick={() =>
                      handleOpenRouteWithResolvedDir(r.RouteId, r.Number, r.Type, {
                        finishStopName: r.FinishStopName,
                        upstreamDirection: r.Direction,
                      })
                    }
                  >
                    <RoutePill type={r.Type} number={r.Number} pill={pill} />
                    <div className="route-row-text">
                      <RouteEndpoints
                        start={r.StartStopName}
                        finish={r.FinishStopName}
                        accentColor={pill.lineColor}
                        size="md"
                      />
                    </div>
                  </button>
                  <button
                    type="button"
                    className={`icon-action-btn small ${isDirFav ? 'is-starred' : ''}`}
                    onClick={() => handleStarRouteFromStop(r)}
                    title={
                      isDirFav
                        ? 'Убрать это направление маршрута из закладок'
                        : 'Добавить это направление маршрута в закладки'
                    }
                    aria-label={
                      isDirFav
                        ? 'Убрать направление из закладок'
                        : 'Добавить направление в закладки'
                    }
                  >
                    <IconBookmark size={16} filled={isDirFav} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'schedule' && (
          <div key="tab-schedule" className={`schedule-pane tab-pane tab-pane-${tabDir}`}>
            {visibleRoutes.length > 0 && (
              <InAppScrollX
                className="route-chip-scroll-wrap"
                scrollerClassName="route-chip-scroller"
              >
                {visibleRoutes.map((r, idx) => {
                  const metroLine =
                    r.Type === 4
                      ? resolveMinskMetroLine({
                          routeId: r.RouteId,
                          number: r.Number,
                          startStopName: r.StartStopName,
                          finishStopName: r.FinishStopName,
                        })
                      : null;
                  const pill = getRoutePillStyle(r.Type, vehicleIconMode, {
                    routeId: r.RouteId,
                    number: r.Number,
                    startStopName: r.StartStopName,
                    finishStopName: r.FinishStopName,
                  });
                  const active = selectedScheduleRouteId === r.RouteId;
                  return (
                    <button
                      key={`${r.RouteId}-${r.Direction ? 'B' : 'A'}-${idx}`}
                      type="button"
                      className={`schedule-route-chip ${metroLine ? 'is-metro-chip' : 'mono-num'} ${active ? 'is-active' : ''}`}
                      style={{
                        backgroundColor: pill.backgroundColor,
                        borderColor: pill.borderColor ?? pill.backgroundColor,
                        color: pill.color,
                      }}
                      onClick={() => selectScheduleRoute(r.RouteId)}
                    >
                      {metroLine ? (
                        <span className="metro-chip-inner">
                          <span
                            className="metro-chip-dot"
                            style={{ backgroundColor: '#fff' }}
                          />
                          {r.StartStopName ? (
                            <span>
                              <span className="re-prep">от{'\u00A0'}</span>
                              {r.StartStopName}{' '}
                              <span className="re-prep">к{'\u00A0'}</span>
                              {r.FinishStopName}
                            </span>
                          ) : (
                            <span>{r.FinishStopName || metroLine.shortName}</span>
                          )}
                        </span>
                      ) : (
                        <FitChipText text={r.Number} />
                      )}
                    </button>
                  );
                })}
              </InAppScrollX>
            )}

            {selectedTrip ? (
              <div key={`trip-${selectedTrip.route.RouteId}-${selectedTrip.timeLabel}`} className="trip-schedule-view panel-fade">
                <div className="trip-schedule-header">
                  <button
                    type="button"
                    className="trip-back-btn"
                    onClick={clearSelectedTrip}
                  >
                    <IconBack size={15} />
                    <span>К расписанию</span>
                  </button>
                  <div className="trip-header-meta">
                    <span className="trip-time-badge mono-num">{selectedTrip.timeLabel}</span>
                    <span className="trip-day-label">
                      {selectedTrip.dayGroup === 'sat'
                        ? 'Суббота'
                        : selectedTrip.dayGroup === 'sun'
                        ? 'Воскресенье'
                        : 'Будние дни'}
                    </span>
                  </div>
                </div>

                {loadingTrip && (
                  <div className="skeleton-timeline panel-fade" aria-label="Загрузка рейса по остановкам">
                    {Array.from({ length: 5 }).map((_, idx) => (
                      <div key={idx} className="skeleton-timeline-row">
                        <span className="skeleton-dot" />
                        <div className="skeleton-col">
                          <span className="skeleton-bar" style={{ width: `${56 + (idx % 3) * 14}%` }} />
                        </div>
                        <span className="skeleton-min" />
                      </div>
                    ))}
                  </div>
                )}

                {!loadingTrip && tripStops.length === 0 && (
                  <div className="empty-box panel-fade">
                    Не удалось загрузить расписание остановок для этого рейса
                  </div>
                )}

                {!loadingTrip && tripStops.length > 0 && (() => {
                  const pill = getRoutePillStyle(selectedTrip.route.Type, vehicleIconMode, {
                    routeId: selectedTrip.route.RouteId,
                    number: selectedTrip.route.Number,
                    startStopName: selectedTrip.route.StartStopName,
                    finishStopName: selectedTrip.route.FinishStopName,
                  });
                  const currentIdx = tripStops.findIndex((x) => x.isCurrentStop);
                  return (
                    <ol className="route-stops-timeline trip-stops-timeline panel-fade">
                      {tripStops.map((row, idx) => {
                        const isFirst = idx === 0;
                        const isLast = idx === tripStops.length - 1;
                        const isPassed = currentIdx >= 0 && idx < currentIdx;
                        const cleanAddr = formatStopAddress(row.stop.Address);
                        return (
                          <li
                            key={`${row.stop.StopId}-${idx}`}
                            className={`timeline-item list-item-enter ${
                              row.isCurrentStop ? 'is-current-trip-stop' : ''
                            } ${isPassed ? 'is-passed-trip-stop' : ''}`}
                            style={{ '--stagger-i': Math.min(idx, 10) } as CSSProperties}
                          >
                            <button
                              type="button"
                              className="timeline-btn"
                              onClick={() => {
                                if (!row.isCurrentStop) {
                                  onSelectStop?.(row.stop);
                                }
                              }}
                            >
                              <span
                                className={`timeline-dot ${
                                  isFirst || isLast || row.isCurrentStop ? 'is-terminal' : ''
                                }`}
                                style={{
                                  borderColor: pill.lineColor,
                                  backgroundColor: row.isCurrentStop ? pill.lineColor : undefined,
                                }}
                              />
                              <div className="timeline-content">
                                <span className="timeline-name">{row.stop.StopName}</span>
                                {cleanAddr && (
                                  <span className="timeline-addr">{cleanAddr}</span>
                                )}
                              </div>
                              <span
                                className={`trip-stop-time mono-num ${
                                  row.isCurrentStop ? 'is-current' : ''
                                } ${!row.time ? 'is-missing' : ''}`}
                              >
                                {row.time ?? '—'}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  );
                })()}
              </div>
            ) : !loadingRoutes && visibleRoutes.length === 0 ? (
              <div className="empty-box panel-fade">
                {routes.length > 0
                  ? 'Нет маршрутов выбранных видов транспорта'
                  : 'Маршруты для этой остановки не найдены'}
              </div>
            ) : (
              <>
                <div
                  className="day-segment has-indicator"
                  style={{ '--seg-count': 3, '--seg-index': dayIndex } as CSSProperties}
                >
                  <span className="seg-indicator" aria-hidden="true" />
                  {(
                    [
                      ['weekday', 'Будние дни'],
                      ['sat', 'Суббота'],
                      ['sun', 'Воскресенье'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`day-seg-btn ${dayGroup === key ? 'is-active' : ''}`}
                      onClick={() => {
                        clearSelectedTrip();
                        setDayGroup(key);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {isScheduleLoading && (
                  <div className="skeleton-schedule panel-fade" aria-label="Загрузка расписания">
                    {Array.from({ length: 5 }).map((_, idx) => (
                      <div key={idx} className="skeleton-schedule-row">
                        <span className="skeleton-hour" />
                        <div className="skeleton-mins">
                          <span className="skeleton-min" />
                          <span className="skeleton-min" />
                          <span className="skeleton-min" />
                          <span className="skeleton-min" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {!isScheduleLoading && scheduleByHour.length === 0 && (
                  <div key={`empty-${selectedScheduleRouteId}-${dayGroup}`} className="empty-box panel-fade">
                    Нет данных по расписанию на выбранный день
                  </div>
                )}

                {!isScheduleLoading && scheduleByHour.length > 0 && (
                  <div key={`grid-${selectedScheduleRouteId}-${dayGroup}`} className="schedule-grid panel-fade">
                    {scheduleByHour.map(({ hour, entries }) => {
                      const hNum = Number(hour);
                      const hPad = String(hour).padStart(2, '0');
                      return (
                        <div key={hour} className="schedule-hour-row">
                          <div className="schedule-hour-col mono-num">{hour}</div>
                          <div className="schedule-mins-col">
                            {entries.map(({ minutes: m, item }) => {
                              const total = hNum * 60 + Number(m);
                              const isPast =
                                dayGroup === getTodayDayGroup() && total < nowMinutesTotal;
                              const isNext =
                                dayGroup === getTodayDayGroup() &&
                                total >= nowMinutesTotal &&
                                total <= nowMinutesTotal + 25;
                              const mPad = String(m).padStart(2, '0');
                              const timeLabel = `${hPad}:${mPad}`;
                              return (
                                <button
                                  key={`${hour}-${m}`}
                                  type="button"
                                  className={`sched-min mono-num ${isPast ? 'is-past' : ''} ${
                                    isNext ? 'is-next' : ''
                                  }`}
                                  title={`Прибытия рейса ${timeLabel} по остановкам маршрута`}
                                  onClick={() => {
                                    if (selectedScheduleRoute) {
                                      handleOpenTripForMinute(selectedScheduleRoute, item, timeLabel);
                                    }
                                  }}
                                >
                                  {m}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </AnimatedSheetBody>
    </section>
  );
}
