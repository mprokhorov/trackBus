import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
  type CSSProperties,
} from 'react';
import {
  IconBack,
  IconClock,
  IconClose,
  IconMinskMetro,
  IconRoute,
  IconSignal,
  IconStar,
  IconStopShelter,
} from './Icons';
import { RouteEndpoints } from './RouteEndpoints';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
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
  formatEtaMinutes,
  formatStopAddress,
  makeFavoriteRouteKey,
  normalizeTransportType,
} from '../types/transport';
import {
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
  formatDistanceM,
  motionEngine,
  reconcileScoreboardItem,
} from '../utils/motionEngine';
import {
  getRemainingMetroStations,
  getRoutePillStyle,
  resolveMetroStationLine,
  resolveMinskMetroLine,
} from '../data/minskMetro';
import { getVehicleMiniGlyph } from '../utils/vehicleSvg';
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
    const nextRight = Math.max(16, Math.ceil(maxPastRight + 10));
    setMeasuredPad((prev) =>
      Math.abs(prev.top - nextTop) <= 1 && Math.abs(prev.right - nextRight) <= 1
        ? prev
        : { top: nextTop, right: nextRight }
    );
  }, [isTerminusOnly, stationKey]);

  if (stations.length === 0) return null;

  if (isTerminusOnly) {
    return (
      <div
        className="metro-diagonal-scroll"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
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
            <span className="metro-diag-single-name">{stations[0]}</span>
            <span className="metro-terminus-note">· Конечная</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="metro-diagonal-scroll"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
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
          return (
            <div
              key={`${name}-${idx}`}
              className={`metro-diag-node ${isCurrent ? 'is-current' : ''} ${
                isLast ? 'is-terminus' : ''
              }`}
            >
              <span className="metro-diag-label">{name}</span>
              <span className="metro-diag-track-slot" aria-hidden="true">
                {!isCurrent && <span className="metro-diag-seg is-left" />}
                {!isLast && <span className="metro-diag-seg is-right" />}
                <span className="metro-diag-dot" />
              </span>
            </div>
          );
        })}
      </div>
    </div>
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
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  initialTab?: StopTab;
  onTabChange?: (tab: StopTab) => void;
  onBack?: () => void;
  onToggleFavoriteStop: (stop: ApiStop) => void;
  onToggleFavoriteRoute: (route: FavoriteRoute) => void;
  onOpenRoute: (route: SelectedRouteState, focusVehicleId?: string) => void;
  onSelectStop?: (stop: ApiStop) => void;
  onClose: () => void;
}

type DayGroup = 'weekday' | 'sat' | 'sun';

const TAB_ORDER: StopTab[] = ['scoreboard', 'schedule', 'routes'];
const DAY_ORDER: DayGroup[] = ['weekday', 'sat', 'sun'];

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
  navMode = 'open',
  canGoBack = false,
  initialTab = 'scoreboard',
  onTabChange,
  onBack,
  onToggleFavoriteStop,
  onToggleFavoriteRoute,
  onOpenRoute,
  onSelectStop,
  onClose,
}: StopSheetProps) {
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
  const boardReqSeqRef = useRef(0);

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

  const { sheetRef, isCollapsed, isExpanded, sheetStyle, dragBind } = useSheetDragClose(
    onClose,
    expandSignal,
    closing
  );

  const clearSelectedTrip = useCallback(() => {
    tripAbortRef.current?.abort();
    tripAbortRef.current = null;
    setSelectedTrip(null);
    setTripStops([]);
    setLoadingTrip(false);
  }, []);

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

  const loadScoreboard = useCallback(
    async (signal?: AbortSignal, silent = false) => {
      const seq = ++boardReqSeqRef.current;
      if (!silent) setLoadingBoard(true);
      try {
        const items = await getScoreboard(stop.StopId, enabledTypes, signal);
        if (signal?.aborted || seq !== boardReqSeqRef.current) return;
        items.sort((a, b) => {
          const sa = a.Info?.[0] ?? (a.InfoM?.[0] ?? 9999) * 60;
          const sb = b.Info?.[0] ?? (b.InfoM?.[0] ?? 9999) * 60;
          return sa - sb;
        });
        const fetchedWallAt = Date.now();
        setScoreboard(items);
        setBoardFetchedAt(fetchedWallAt);
        setNowTs(fetchedWallAt);
        setError(null);
        // Share live scoreboard ETA hints with the map motion predictor
        motionEngine.setScoreboardHints(stop, items, performance.now());
        void enrichApproachingVehicles(items, signal);
      } catch (err) {
        if ((err as Error).name !== 'AbortError' && seq === boardReqSeqRef.current) {
          setError('Не удалось загрузить табло прибытия');
        }
      } finally {
        if (!signal?.aborted && seq === boardReqSeqRef.current) {
          setLoadingBoard(false);
        }
      }
    },
    [stop, enabledTypes, enrichApproachingVehicles]
  );

  const loadRoutes = useCallback(async () => {
    const cached = getCachedStopRoutes(stop.StopId, [0, 1, 2, 3, 4]);
    if (cached) {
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
      const list = await getStopRoutes(stop.StopId, [0, 1, 2, 3, 4]);
      const unique = normalizeStopRoutes(list);
      setRoutes(unique);
      if (unique.length > 0) {
        setSelectedScheduleRouteId((prev) => prev ?? unique[0].RouteId);
      }
    } catch {
      // handled gracefully
    } finally {
      setLoadingRoutes(false);
    }
  }, [stop.StopId]);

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
    void loadRoutes();

    const tickTimer = window.setInterval(() => setNowTs(Date.now()), 1000);

    // Immediately re-sync wall clock & fetch fresh scoreboard when unlocking phone / returning to PWA
    const onWake = () => {
      if (document.hidden || disposed) return;
      setNowTs(Date.now());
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
      window.clearInterval(tickTimer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [loadScoreboard, loadRoutes, stop.StopId, enabledTypes]);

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

    let cancelled = false;
    setLoadingSchedule(true);
    getSchedule(stop.StopId, selectedScheduleRouteId)
      .then((res) => {
        if (!cancelled) {
          setScheduleItems(Array.isArray(res?.Items) ? res.Items : []);
          setLoadedScheduleKey(reqKey);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setScheduleItems([]);
          setLoadedScheduleKey(reqKey);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSchedule(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, selectedScheduleRouteId, stop.StopId]);

  const handleOpenRouteWithResolvedDir = async (
    routeId: string,
    number: string,
    type: TransportType,
    hint: { finishStopName?: string; upstreamDirection?: boolean },
    focusVehicleId?: string
  ) => {
    let dir: RouteDirection = hint.upstreamDirection ? 'B' : 'A';
    let startName = '';
    let finishName = hint.finishStopName || '';
    try {
      const rs = await getRouteStops(routeId);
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
      // fallback
    }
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
    let dir: RouteDirection = r.Direction ? 'B' : 'A';
    let startName = r.StartStopName || '';
    let finishName = r.FinishStopName || '';
    try {
      const rs = await getRouteStops(r.RouteId);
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
      // fallback
    }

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

  const selectedScheduleRoute = useMemo(
    () => routes.find((r) => r.RouteId === selectedScheduleRouteId) ?? null,
    [routes, selectedScheduleRouteId]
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
  const isMetroStop = stop.StopType === 2;

  const currentScheduleKey = selectedScheduleRouteId
    ? `${stop.StopId}|${selectedScheduleRouteId}`
    : null;
  const isScheduleLoading =
    tab === 'schedule' &&
    (loadingRoutes ||
      loadingTrip ||
      (currentScheduleKey !== null &&
        (loadingSchedule || loadedScheduleKey !== currentScheduleKey)));

  const isBodyLoading =
    tab === 'scoreboard'
      ? loadingBoard && scoreboard.length === 0
      : tab === 'routes'
      ? loadingRoutes && routes.length === 0
      : isScheduleLoading;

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
              onClick={onBack}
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
                  <IconMinskMetro
                    size={26}
                    color={resolveMetroStationLine(stop.StopName)?.color}
                  />
                ) : (
                  <IconStopShelter size={22} />
                )}
              </span>
              <h2 className="sheet-title">{stop.StopName}</h2>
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
              aria-label={isFavorite ? 'Убрать остановку из избранного' : 'Добавить остановку в избранное'}
              title={isFavorite ? 'В избранном' : 'В избранное'}
            >
              <IconStar size={18} filled={isFavorite} />
            </button>
            <button
              type="button"
              className="icon-action-btn"
              onClick={onClose}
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
          <IconSignal size={14} />
          <span>Табло</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'schedule'}
          className={`sheet-tab ${tab === 'schedule' ? 'is-active' : ''}`}
          onClick={() => switchTab('schedule')}
        >
          <IconClock size={14} />
          <span>Расписание</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'routes'}
          className={`sheet-tab ${tab === 'routes' ? 'is-active' : ''}`}
          onClick={() => switchTab('routes')}
        >
          <IconRoute size={14} />
          <span>Маршруты</span>
        </button>
      </nav>

      <AnimatedSheetBody
        minHeight={150}
        resetScrollKey={`${tab}-${selectedTrip ? selectedTrip.timeLabel : 'grid'}`}
        loading={isBodyLoading}
        preserveHeight={navMode !== 'open'}
        expanded={isExpanded}
      >
        {tab === 'scoreboard' && (
          <div key="tab-scoreboard" className={`scoreboard-list tab-pane tab-pane-${tabDir}`}>
            {error && <div className="empty-box">{error}</div>}

            {loadingBoard && scoreboard.length === 0 && (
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
            )}

            {!loadingBoard && !error && scoreboard.length === 0 && (
              <div className="empty-box">
                Нет ближайших рейсов по выбранным видам транспорта
              </div>
            )}

            {scoreboard.map((item, idx) => {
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

              // Compact diagonal platform diagram on top for Minsk Metro directions
              if (metroLine) {
                const remainingStations = getRemainingMetroStations(metroLine, stop.StopName);
                return (
                  <div
                    key={`${item.RouteId}-${item.EndStop}`}
                    className="metro-direction-card list-item-enter"
                    style={
                      {
                        '--metro-color': metroLine.color,
                        '--stagger-i': Math.min(idx, 8),
                      } as CSSProperties
                    }
                  >
                    <MetroDiagonalStrip
                      stations={remainingStations}
                      color={metroLine.color}
                    />
                    <button
                      type="button"
                      className="metro-direction-head"
                      onClick={() =>
                        handleOpenRouteWithResolvedDir(
                          item.RouteId,
                          item.Number,
                          item.Type,
                          { finishStopName },
                          veh1
                        )
                      }
                    >
                      <span
                        className="route-pill is-metro-pill"
                        style={{
                          backgroundColor: pill.backgroundColor,
                          color: pill.color,
                        }}
                      >
                        М
                      </span>
                      <div className="scoreboard-times">
                        {rec.primaryMinutes !== null && (
                          <span
                            className={`eta-chip mono-num ${rec.isLivePrimary ? 'is-live' : 'is-sched'}`}
                          >
                            {rec.isLivePrimary && <span className="live-pulse" />}
                            {formatEtaMinutes(rec.primaryMinutes, rec.isArriving)}
                          </span>
                        )}
                        {rec.secondaryMinutes !== null && (
                          <span className={`eta-sub mono-num ${rec.isLiveSecondary ? 'is-live-text' : ''}`}>
                            {formatEtaMinutes(rec.secondaryMinutes, rec.secondaryMinutes <= 0)}
                          </span>
                        )}
                      </div>
                    </button>
                  </div>
                );
              }

              const distLabel =
                rec.isLivePrimary && rec.distToStopM !== null
                  ? formatDistanceM(rec.distToStopM)
                  : null;

              return (
                <button
                  key={`${item.RouteId}-${item.EndStop}`}
                  type="button"
                  className="scoreboard-row list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                  onClick={() =>
                    handleOpenRouteWithResolvedDir(
                      item.RouteId,
                      item.Number,
                      item.Type,
                      { finishStopName },
                      veh1
                    )
                  }
                >
                  <span
                    className="route-pill"
                    style={
                      {
                        backgroundColor: pill.backgroundColor,
                        color: pill.color,
                        borderColor: pill.borderColor,
                        '--pill-cutout': pill.cutoutColor,
                      } as CSSProperties
                    }
                  >
                    <span
                      className="route-pill-glyph"
                      dangerouslySetInnerHTML={{ __html: getVehicleMiniGlyph(item.Type) }}
                    />
                    <span>{item.Number}</span>
                  </span>

                  <RouteEndpoints
                    start={startStopName}
                    finish={finishStopName}
                    loadingStart={loadingRoutes && !startStopName}
                    accentColor={pill.lineColor}
                    size="md"
                  />

                  <div className="scoreboard-times">
                    {rec.primaryMinutes !== null && (
                      <span
                        className={`eta-chip mono-num ${rec.isLivePrimary ? 'is-live' : 'is-sched'}`}
                      >
                        {rec.isLivePrimary && <span className="live-pulse" />}
                        {formatEtaMinutes(rec.primaryMinutes, rec.isArriving)}
                      </span>
                    )}
                    {rec.secondaryMinutes !== null && (
                      <span className={`eta-sub mono-num ${rec.isLiveSecondary ? 'is-live-text' : ''}`}>
                        {formatEtaMinutes(rec.secondaryMinutes, rec.secondaryMinutes <= 0)}
                      </span>
                    )}
                  </div>

                  {distLabel && (
                    <div className="scoreboard-meta">{distLabel}</div>
                  )}
                </button>
              );
            })}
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
            {!loadingRoutes && routes.length === 0 && (
              <div className="empty-box">Маршруты для этой остановки не найдены</div>
            )}
            {routes.map((r, idx) => {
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
              const keyA = makeFavoriteRouteKey(r.RouteId, 'A');
              const keyB = makeFavoriteRouteKey(r.RouteId, 'B');
              const isAnyDirFav = favRouteKeys.has(keyA) || favRouteKeys.has(keyB);

              if (metroLine) {
                const remainingStations = getRemainingMetroStations(metroLine, stop.StopName);
                return (
                  <div
                    key={`${r.RouteId}-${r.FinishStopName}`}
                    className="metro-direction-card list-item-enter"
                    style={
                      {
                        '--metro-color': metroLine.color,
                        '--stagger-i': Math.min(idx, 8),
                      } as CSSProperties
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
                        onClick={() =>
                          handleOpenRouteWithResolvedDir(r.RouteId, r.Number, r.Type, {
                            finishStopName: r.FinishStopName,
                            upstreamDirection: r.Direction,
                          })
                        }
                      >
                        <span
                          className="route-pill is-metro-pill"
                          style={{
                            backgroundColor: pill.backgroundColor,
                            color: pill.color,
                          }}
                        >
                          М
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`icon-action-btn small ${isAnyDirFav ? 'is-starred' : ''}`}
                        onClick={() => handleStarRouteFromStop(r)}
                        title="Добавить это направление маршрута в избранное"
                        aria-label="Добавить направление в избранное"
                      >
                        <IconStar size={16} filled={isAnyDirFav} />
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={`${r.RouteId}-${r.FinishStopName}`}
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
                    <span
                      className="route-pill"
                      style={
                        {
                          backgroundColor: pill.backgroundColor,
                          color: pill.color,
                          borderColor: pill.borderColor,
                          '--pill-cutout': pill.cutoutColor,
                        } as CSSProperties
                      }
                    >
                      <span
                        className="route-pill-glyph"
                        dangerouslySetInnerHTML={{ __html: getVehicleMiniGlyph(r.Type) }}
                      />
                      <span>{r.Number}</span>
                    </span>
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
                    className={`icon-action-btn small ${isAnyDirFav ? 'is-starred' : ''}`}
                    onClick={() => handleStarRouteFromStop(r)}
                    title="Добавить это направление маршрута в избранное"
                    aria-label="Добавить направление в избранное"
                  >
                    <IconStar size={16} filled={isAnyDirFav} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'schedule' && (
          <div key="tab-schedule" className={`schedule-pane tab-pane tab-pane-${tabDir}`}>
            {routes.length > 0 && (
              <div className="route-chip-scroller">
                {routes.map((r) => {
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
                      key={`${r.RouteId}-${r.FinishStopName}`}
                      type="button"
                      className={`schedule-route-chip ${metroLine ? '' : 'mono-num'} ${active ? 'is-active' : ''}`}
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
                          <span>
                            {r.StartStopName
                              ? `${r.StartStopName} → ${r.FinishStopName}`
                              : r.FinishStopName || metroLine.shortName}
                          </span>
                        </span>
                      ) : (
                        r.Number
                      )}
                    </button>
                  );
                })}
              </div>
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
