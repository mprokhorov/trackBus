import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  IconBack,
  IconClose,
  IconFitRoute,
  IconPin,
  IconBookmark,
  IconSwap,
  IconSyncArrows,
} from './Icons';
import { EtaText } from './EtaText';
import { MinibusFareCard } from './MinibusFareCard';
import { RouteEndpoints } from './RouteEndpoints';
import { RoutePill } from './RoutePill';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
import type {
  ApiRouteScoreboard,
  ApiRouteScoreboardStop,
  ApiRouteStops,
  ApiRouteTrack,
  ApiStop,
  ApiVehicle,
  ApiVehicleTripInfo,
  EtaStatus,
  FavoriteRoute,
  RouteDirection,
  SelectedRouteState,
  VehicleIconMode,
} from '../types/transport';
import {
  formatStopAddress,
  makeFavoriteRouteKey,
} from '../types/transport';
import {
  getCachedRouteStops,
  getCachedRouteTrack,
  getRouteStops,
  getRouteTrack,
  getRouteVehicles,
  getScoreboardByRoute,
  getVehicleTripInfo,
  resolveVehicleDirection,
} from '../api/transportApi';
import {
  getMetroLineCssVars,
  getMetroStationTransfers,
  getRoutePillStyle,
  resolveMinskMetroLine,
} from '../data/minskMetro';
import { triggerHaptic } from '../utils/haptics';
import {
  computeRouteStopsEtas,
  motionEngine,
  type StopRouteEta,
} from '../utils/motionEngine';

interface RouteSheetProps {
  route: SelectedRouteState;
  activeVehicle: ApiVehicle | null;
  liveVehiclesCount: number;
  vehicleIconMode: VehicleIconMode;
  showLowFloorBadge?: boolean;
  showPaymentBadge?: boolean;
  showGpsAgeBadge?: boolean;
  favoriteRoutes: FavoriteRoute[];
  closing?: boolean;
  expandSignal?: number;
  mapInteractSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  onBack?: () => void;
  onSwitchDirection: (next: SelectedRouteState) => void;
  onToggleFavoriteRoute: (fav: FavoriteRoute) => void;
  onSelectStopFromRoute: (stop: ApiStop) => void;
  onShowFullRoute: () => void;
  onClose: () => void;
}

function formatServerScoreboardStopEta(
  entry: ApiRouteScoreboardStop,
  elapsedSec: number
): StopRouteEta | null {
  const infoM0 = entry.InfoM?.[0];
  const rawSec1 =
    entry.Info?.[0] !== undefined && entry.Info[0] >= 0 ? entry.Info[0] : undefined;
  const rawMin1 = infoM0 !== undefined && infoM0 >= 0 ? infoM0 : undefined;
  const departFlag = (entry.Depart ?? '').trim().toUpperCase();

  if (infoM0 === -2 || infoM0 === -3 || departFlag === 'A' || departFlag === 'D') {
    return { minutes: 0, isArriving: true, status: 'arriving', distM: 0 };
  }
  if (infoM0 === -1 || infoM0 === 0) {
    return { minutes: 0, isArriving: true, status: 'under_min', distM: 0 };
  }
  if (rawSec1 !== undefined) {
    const remainingSec = Math.max(0, rawSec1 - elapsedSec);
    if (remainingSec < 60) {
      return { minutes: 0, isArriving: true, status: 'under_min', distM: 0 };
    }
    const serverUsesRound =
      rawMin1 !== undefined && rawSec1 >= 60 && Math.round(rawSec1 / 60) === rawMin1;
    const minutes = serverUsesRound
      ? Math.max(1, Math.round(remainingSec / 60))
      : Math.max(1, Math.floor(remainingSec / 60));
    return { minutes, isArriving: false, status: 'minutes', distM: 0 };
  }
  if (rawMin1 !== undefined) {
    const adjusted = Math.max(0, rawMin1 - Math.floor(elapsedSec / 60));
    if (adjusted <= 0) {
      return { minutes: 0, isArriving: true, status: 'under_min', distM: 0 };
    }
    return { minutes: adjusted, isArriving: false, status: 'minutes', distM: 0 };
  }
  return null;
}

export function RouteSheet({
  route,
  activeVehicle,
  liveVehiclesCount,
  vehicleIconMode,
  showLowFloorBadge = false,
  showPaymentBadge = false,
  showGpsAgeBadge = false,
  favoriteRoutes,
  closing = false,
  expandSignal,
  mapInteractSignal,
  navMode = 'open',
  canGoBack = false,
  onBack,
  onSwitchDirection,
  onToggleFavoriteRoute,
  onSelectStopFromRoute,
  onShowFullRoute,
  onClose,
}: RouteSheetProps) {
  const initialStopsCached = getCachedRouteStops(route.routeId) ?? null;
  const [routeStops, setRouteStops] = useState<ApiRouteStops | null>(() => initialStopsCached);
  const [loadedStopsRouteId, setLoadedStopsRouteId] = useState<string | null>(() =>
    initialStopsCached ? route.routeId : null
  );
  const [routeTrack, setRouteTrack] = useState<ApiRouteTrack | null>(() =>
    getCachedRouteTrack(route.routeId) ?? null
  );
  const [routeVehicles, setRouteVehicles] = useState<
    Array<{ vehicle: ApiVehicle; direction: RouteDirection }>
  >([]);
  const [routeScoreboard, setRouteScoreboard] = useState<{
    routeId: string;
    data: ApiRouteScoreboard;
    fetchedAt: number;
  } | null>(null);
  const [vehicleTripInfo, setVehicleTripInfo] = useState<{
    vehicleId: string;
    routeId: string;
    data: ApiVehicleTripInfo;
    fetchedAt: number;
  } | null>(null);
  const [loading, setLoading] = useState(() => !initialStopsCached);
  const [flipCount, setFlipCount] = useState(0);
  const [tick, setTick] = useState(0);

  const { sheetRef, detent, isCollapsed, isExpanded, sheetStyle, dragBind } =
    useSheetDragClose(onClose, expandSignal, closing, {
      initialDetent: 'mid',
      mapInteractSignal,
    });

  // Refresh per-stop ETAs & active vehicle telemetry smoothly every second (surface routes)
  useEffect(() => {
    if (route.type === 4) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), activeVehicle ? 1000 : 2500);
    return () => window.clearInterval(timer);
  }, [activeVehicle, route.type]);

  const lastWakeRef = useRef(0);

  useEffect(() => {
    const cached = getCachedRouteStops(route.routeId);
    if (cached) {
      setRouteStops(cached);
      setLoadedStopsRouteId(route.routeId);
      setLoading(false);
      return;
    }

    const ac = new AbortController();
    setLoading(true);
    setRouteStops(null);
    getRouteStops(route.routeId, ac.signal)
      .then((data) => {
        if (!ac.signal.aborted) {
          setRouteStops(data);
          setLoadedStopsRouteId(route.routeId);
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          setRouteStops(null);
          setLoadedStopsRouteId(route.routeId);
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => {
      ac.abort();
    };
  }, [route.routeId]);

  const activeVehicleId = activeVehicle ? String(activeVehicle.VehicleId) : null;

  // Fetch route track and poll live vehicles + exact server ETAs (GetScoreboardByRoute / GetVehicleTripInfo)
  useEffect(() => {
    setRouteVehicles([]);
    if (route.type === 4) {
      setRouteTrack(null);
      setRouteScoreboard(null);
      setVehicleTripInfo(null);
      return;
    }

    const ac = new AbortController();
    let trackLocal: ApiRouteTrack | null = getCachedRouteTrack(route.routeId) ?? null;
    setRouteTrack(trackLocal);
    setRouteScoreboard((prev) => (prev?.routeId === route.routeId ? prev : null));
    setVehicleTripInfo((prev) =>
      prev?.routeId === route.routeId && prev?.vehicleId === activeVehicleId ? prev : null
    );
    let nextTimer: number | null = null;
    let disposed = false;

    const scheduleNext = () => {
      if (disposed || ac.signal.aborted) return;
      if (nextTimer !== null) window.clearTimeout(nextTimer);
      nextTimer = window.setTimeout(() => {
        nextTimer = null;
        if (!document.hidden) void pollRouteLive();
        else scheduleNext();
      }, 4000);
    };

    const pollRouteLive = async () => {
      try {
        if (!trackLocal) {
          trackLocal = await getRouteTrack(route.routeId, ac.signal);
          if (ac.signal.aborted) return;
          setRouteTrack(trackLocal);
        }

        const [vehiclesRes, scoreboardRes, tripInfoRes] = await Promise.allSettled([
          getRouteVehicles(route.routeId, ac.signal),
          getScoreboardByRoute(route.routeId, ac.signal),
          activeVehicleId
            ? getVehicleTripInfo(activeVehicleId, route.routeId, 0, ac.signal)
            : Promise.resolve(null),
        ]);
        if (ac.signal.aborted) return;

        const nowPerf = performance.now();
        const nowWall = Date.now();

        if (vehiclesRes.status === 'fulfilled') {
          const mapped = vehiclesRes.value.map((v) => {
            const dir = resolveVehicleDirection(
              v,
              trackLocal,
              motionEngine.getDirectionHint(String(v.VehicleId))
            );
            motionEngine.ingestVehicle(v, dir, trackLocal, nowPerf);
            return { vehicle: v, direction: dir };
          });
          setRouteVehicles(mapped);
        }

        if (scoreboardRes.status === 'fulfilled') {
          const sb = scoreboardRes.value;
          if (sb.StopsA.length > 0 || sb.StopsB.length > 0) {
            setRouteScoreboard({
              routeId: route.routeId,
              data: sb,
              fetchedAt: nowWall,
            });
          }
        }

        if (activeVehicleId && tripInfoRes.status === 'fulfilled' && Array.isArray(tripInfoRes.value)) {
          const list = tripInfoRes.value;
          const exact =
            list.find(
              (item) => String(item.RouteId) === String(route.routeId) && item.stopinfo.length > 0
            ) ?? list.find((item) => item.stopinfo.length > 0);
          if (exact) {
            setVehicleTripInfo({
              vehicleId: activeVehicleId,
              routeId: route.routeId,
              data: exact,
              fetchedAt: nowWall,
            });
          }
        }
      } catch {
        // Keep last known ETAs on transient network blip
      } finally {
        scheduleNext();
      }
    };

    void pollRouteLive();
    const onWake = () => {
      if (!document.hidden && !disposed) {
        const nowMs = Date.now();
        if (nowMs - lastWakeRef.current < 3000) return;
        lastWakeRef.current = nowMs;
        if (nextTimer !== null) {
          window.clearTimeout(nextTimer);
          nextTimer = null;
        }
        void pollRouteLive();
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);
    return () => {
      disposed = true;
      ac.abort();
      if (nextTimer !== null) window.clearTimeout(nextTimer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [route.routeId, route.type, activeVehicleId]);

  const metroLine =
    route.type === 4
      ? resolveMinskMetroLine({
          routeId: route.routeId,
          number: route.number,
          startStopName: route.startStopName,
          finishStopName: route.finishStopName,
        })
      : null;
  const pill = getRoutePillStyle(route.type, vehicleIconMode, {
    routeId: route.routeId,
    number: route.number,
    startStopName: route.startStopName,
    finishStopName: route.finishStopName,
  });
  const accentColor = pill.lineColor;

  const activeRouteStops = loadedStopsRouteId === route.routeId ? routeStops : null;

  const effectiveDir: RouteDirection =
    activeRouteStops && activeRouteStops.StopsB.length === 0 && activeRouteStops.StopsA.length > 0
      ? 'A'
      : route.direction;

  const stopsList = useMemo(
    () =>
      activeRouteStops === null
        ? []
        : effectiveDir === 'A'
        ? activeRouteStops.StopsA
        : activeRouteStops.StopsB,
    [activeRouteStops, effectiveDir]
  );

  const otherStopsList =
    activeRouteStops === null
      ? []
      : effectiveDir === 'A'
      ? activeRouteStops.StopsB
      : activeRouteStops.StopsA;

  const startStopName =
    stopsList[0]?.StopName ||
    route.startStopName ||
    metroLine?.startStopName ||
    '';
  const finishStopName =
    stopsList[stopsList.length - 1]?.StopName ||
    route.finishStopName ||
    metroLine?.finishStopName ||
    '';
  const endpointsLoading = loading && (!startStopName || !finishStopName);

  const { stopEtas, passedStopIndices, etaSource } = useMemo((): {
    stopEtas: Map<number, StopRouteEta>;
    passedStopIndices: Set<number>;
    etaSource: 'vehicle' | 'server' | 'estimate';
  } => {
    void tick;
    const emptyPassed = new Set<number>();
    if (route.type === 4 || stopsList.length === 0) {
      return { stopEtas: new Map(), passedStopIndices: emptyPassed, etaSource: 'estimate' };
    }

    const nowWall = Date.now();

    // Priority 1: Exact countdown for the tapped vehicle (GetVehicleTripInfo)
    if (
      activeVehicleId &&
      vehicleTripInfo &&
      vehicleTripInfo.vehicleId === activeVehicleId &&
      vehicleTripInfo.routeId === route.routeId &&
      vehicleTripInfo.data.stopinfo.length > 0
    ) {
      const elapsedSec = Math.max(0, (nowWall - vehicleTripInfo.fetchedAt) / 1000);
      const upcoming = vehicleTripInfo.data.stopinfo;
      const mapped = new Map<number, StopRouteEta>();
      let cursor = 0;
      let firstUpcomingIdx = -1;

      for (let i = 0; i < stopsList.length; i++) {
        const sid = String(stopsList[i].StopId);
        let matchIdx = -1;
        for (let j = cursor; j < upcoming.length; j++) {
          if (String(upcoming[j].StopId) === sid) {
            matchIdx = j;
            break;
          }
        }
        if (matchIdx >= 0) {
          const entry = upcoming[matchIdx];
          cursor = matchIdx + 1;
          if (entry.Time > 0) {
            const remSec = Math.max(0, entry.Time - elapsedSec);
            let status: EtaStatus;
            let isArriving: boolean;
            let minutes: number;
            if (remSec <= 25) {
              status = 'arriving';
              isArriving = true;
              minutes = 0;
            } else if (remSec < 60) {
              status = 'under_min';
              isArriving = true;
              minutes = 0;
            } else {
              status = 'minutes';
              isArriving = false;
              minutes = Math.max(1, Math.round(remSec / 60));
            }
            if (firstUpcomingIdx === -1) firstUpcomingIdx = i;
            mapped.set(i, { minutes, isArriving, status, distM: 0 });
          }
        }
      }

      if (mapped.size > 0) {
        const passed = new Set<number>();
        if (firstUpcomingIdx > 0) {
          for (let i = 0; i < firstUpcomingIdx; i++) passed.add(i);
        }
        return { stopEtas: mapped, passedStopIndices: passed, etaSource: 'vehicle' };
      }
    }

    // Priority 2: Exact server route scoreboard (GetScoreboardByRoute)
    if (routeScoreboard && routeScoreboard.routeId === route.routeId) {
      const serverStops =
        effectiveDir === 'A' ? routeScoreboard.data.StopsA : routeScoreboard.data.StopsB;
      if (serverStops.length > 0) {
        const elapsedSec = Math.max(0, (nowWall - routeScoreboard.fetchedAt) / 1000);
        const mapped = new Map<number, StopRouteEta>();
        let cursor = 0;
        for (let i = 0; i < stopsList.length; i++) {
          const sid = String(stopsList[i].StopId);
          let matchIdx = -1;
          for (let j = cursor; j < serverStops.length; j++) {
            if (String(serverStops[j].StopId) === sid) {
              matchIdx = j;
              break;
            }
          }
          if (matchIdx === -1) {
            // Secondary lookup in case server list order differs slightly
            matchIdx = serverStops.findIndex((s) => String(s.StopId) === sid);
          } else {
            cursor = matchIdx + 1;
          }
          if (matchIdx >= 0) {
            const eta = formatServerScoreboardStopEta(serverStops[matchIdx], elapsedSec);
            if (eta) mapped.set(i, eta);
          }
        }
        if (mapped.size > 0) {
          return { stopEtas: mapped, passedStopIndices: emptyPassed, etaSource: 'server' };
        }
      }
    }

    // Priority 3: Graceful local speed-estimate fallback
    if (!routeTrack || routeVehicles.length === 0) {
      return { stopEtas: new Map(), passedStopIndices: emptyPassed, etaSource: 'estimate' };
    }
    return {
      stopEtas: computeRouteStopsEtas({
        stops: stopsList,
        track: routeTrack,
        vehicles: routeVehicles,
        routeId: route.routeId,
        direction: effectiveDir,
        type: route.type,
      }),
      passedStopIndices: emptyPassed,
      etaSource: 'estimate',
    };
  }, [
    stopsList,
    routeTrack,
    routeVehicles,
    routeScoreboard,
    vehicleTripInfo,
    activeVehicleId,
    route.routeId,
    effectiveDir,
    route.type,
    tick,
  ]);

  const favKey = makeFavoriteRouteKey(route.routeId, effectiveDir);
  const isFavThisDir = favoriteRoutes.some((f) => f.key === favKey);
  const otherDir: RouteDirection = effectiveDir === 'A' ? 'B' : 'A';
  const isFavOtherDir = metroLine
    ? favoriteRoutes.some((f) => f.routeId === metroLine.oppositeRouteId)
    : favoriteRoutes.some(
        (f) => f.key === makeFavoriteRouteKey(route.routeId, otherDir)
      );

  // Read freshest live telemetry for the active vehicle from motionEngine (only for optional badges)
  const liveRec = activeVehicle ? motionEngine.getRecord(String(activeVehicle.VehicleId)) : undefined;
  const gpsAgeSec = liveRec
    ? Math.max(0, Math.round((performance.now() - liveRec.lastGpsChangeAt) / 1000))
    : null;
  const hasVisibleBadges = Boolean(
    activeVehicle &&
      ((showGpsAgeBadge && gpsAgeSec !== null) ||
        (showLowFloorBadge && (activeVehicle.Equipment & 1) !== 0) ||
        (showPaymentBadge && (activeVehicle.PaymentSystems ?? 0) > 0))
  );

  const handleFlip = () => {
    triggerHaptic('light');
    setFlipCount((c) => c + 1);
    if (metroLine) {
      onSwitchDirection({
        ...route,
        routeId: metroLine.oppositeRouteId,
        direction: 'A',
        startStopName: metroLine.oppositeStartStopName,
        finishStopName: metroLine.oppositeFinishStopName,
      });
      return;
    }

    const nextStart = otherStopsList[0]?.StopName || finishStopName;
    const nextFinish =
      otherStopsList[otherStopsList.length - 1]?.StopName || startStopName;
    onSwitchDirection({
      ...route,
      direction: otherDir,
      startStopName: nextStart,
      finishStopName: nextFinish,
    });
  };

  const handleToggleFav = () => {
    triggerHaptic('medium');
    onToggleFavoriteRoute({
      key: favKey,
      routeId: route.routeId,
      direction: effectiveDir,
      number: metroLine ? metroLine.shortName : route.number,
      type: route.type,
      startStopName,
      finishStopName,
    });
  };

  const isStopsLoading = loading || loadedStopsRouteId !== route.routeId;
  const navClass =
    navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';
  const etaTooltip =
    etaSource === 'vehicle'
      ? 'Время прибытия выбранного ТС по данным сервера'
      : etaSource === 'server'
      ? 'Время прибытия ближайшего ТС по данным сервера'
      : 'Расчётное время до прибытия ближайшего ТС этого маршрута';

  return (
    <section
      ref={sheetRef}
      className={`sheet ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      } ${isExpanded ? 'is-expanded' : ''}`}
      style={sheetStyle}
      aria-label="Карточка маршрута"
    >
      <div className="sheet-drag-zone" {...dragBind}>
        <div className="sheet-handle" />

        <header className="sheet-header is-route-header">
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
          <div className="route-sheet-badge-wrap">
            <RoutePill
              type={route.type}
              number={route.number}
              pill={pill}
              size="lg"
              isMetro={Boolean(metroLine)}
              ariaLabel={metroLine?.lineName}
            />
          </div>

          <div
            key={`head-${route.routeId}-${effectiveDir}`}
            className="sheet-title-block panel-fade"
          >
            {metroLine && (
              <div
                className="metro-line-kicker metro-line-accent"
                style={getMetroLineCssVars(metroLine)}
              >
                {metroLine.lineName}
              </div>
            )}
            <RouteEndpoints
              start={startStopName}
              finish={finishStopName}
              loading={endpointsLoading}
              accentColor={accentColor}
              size="lg"
            />
          </div>

          <div className="sheet-header-actions">
            <button
              type="button"
              className="icon-action-btn"
              onClick={() => {
                triggerHaptic('light');
                onClose();
              }}
              aria-label="Закрыть маршрут"
            >
              <IconClose size={18} />
            </button>
          </div>
        </header>
      </div>

      {/* Action bar: favorite this direction, fit full route on map, or flip direction */}
      <div className="route-action-bar">
        <button
          type="button"
          className={`primary-star-btn ${isFavThisDir ? 'is-starred' : ''}`}
          onClick={handleToggleFav}
        >
          <IconBookmark size={16} filled={isFavThisDir} />
          <span>{isFavThisDir ? 'В закладках' : 'В закладки'}</span>
        </button>

        <button
          type="button"
          className="flip-dir-btn"
          onClick={onShowFullRoute}
          title="Показать весь маршрут на карте целиком"
        >
          <IconFitRoute size={16} />
          <span>Весь маршрут</span>
        </button>

        <button
          type="button"
          className="flip-dir-btn"
          onClick={handleFlip}
          disabled={!metroLine && !isStopsLoading && otherStopsList.length === 0}
          title={
            !metroLine && !isStopsLoading && otherStopsList.length === 0
              ? 'Односторонний маршрут'
              : 'Поменять направление на обратное'
          }
        >
          <IconSwap
            size={16}
            className="swap-rot-icon"
            style={{ transform: `rotate(${flipCount * 180}deg)` }}
          />
          <span>Обратно</span>
          {isFavOtherDir && <IconBookmark size={12} filled className="star-inline" />}
        </button>
      </div>

      {/* Live status & selected vehicle telemetry (hidden for metro which uses timetable only) */}
      {!metroLine && (
        <div className="route-live-strip">
          <span className="live-count-pill">
            <span className={`live-pulse ${liveVehiclesCount > 0 ? '' : 'is-idle'}`} />
            <span>
              На линии: <strong className="mono-num">{liveVehiclesCount}</strong>
            </span>
          </span>

          {hasVisibleBadges && activeVehicle && (
            <div className="vehicle-telemetry-chips">
              {showGpsAgeBadge && gpsAgeSec !== null && (
                <span className="telemetry-chip mono-num" title="Время с последнего обновления позиции">
                  <IconSyncArrows size={13} className="telemetry-chip-icon" />
                  <span>
                    {gpsAgeSec < 60
                      ? `${gpsAgeSec} сек. назад`
                      : `${Math.floor(gpsAgeSec / 60)} мин. назад`}
                  </span>
                </span>
              )}
              {showLowFloorBadge && (activeVehicle.Equipment & 1) !== 0 && (
                <span className="telemetry-chip">Низкопольный</span>
              )}
              {showPaymentBadge && (activeVehicle.PaymentSystems ?? 0) > 0 && (
                <span className="telemetry-chip">Оплата QR / карта</span>
              )}
            </div>
          )}
        </div>
      )}

      {route.type === 3 && (
        <MinibusFareCard
          key={route.routeId}
          routeNumber={route.number}
          directionLabel={
            startStopName && finishStopName
              ? `${startStopName} — ${finishStopName}`
              : route.number
          }
          stops={stopsList}
          trackPoints={
            routeTrack
              ? effectiveDir === 'A'
                ? routeTrack.PointsA
                : routeTrack.PointsB
              : null
          }
        />
      )}

      <AnimatedSheetBody
        resetScrollKey={`${route.routeId}-${effectiveDir}`}
        detent={detent}
      >
        {isStopsLoading && (
          <div className="skeleton-timeline panel-fade" aria-label="Загрузка списка остановок">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="skeleton-timeline-row">
                <span className="skeleton-dot" />
                <div className="skeleton-col">
                  <span className="skeleton-bar" style={{ width: `${58 + (idx % 3) * 14}%` }} />
                  <span className="skeleton-bar short" style={{ width: `${34 + (idx % 2) * 16}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}

        {!isStopsLoading && stopsList.length === 0 && (
          <div className="empty-box panel-fade">Список остановок для этого направления недоступен</div>
        )}

        {!isStopsLoading && stopsList.length > 0 && (
          <ol key={`stops-${route.routeId}-${effectiveDir}`} className="route-stops-timeline panel-fade">
            {stopsList.map((st, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === stopsList.length - 1;
              const cleanAddr = formatStopAddress(st.Address);
              const eta = stopEtas.get(idx);
              const isPassed = passedStopIndices.has(idx);
              const transfers =
                route.type === 4 || st.StopType === 2 ? getMetroStationTransfers(st.StopName) : [];
              return (
                <li
                  key={`${st.StopId}-${idx}`}
                  className={`timeline-item list-item-enter ${isPassed ? 'is-passed-trip-stop' : ''}`}
                  style={{ '--stagger-i': Math.min(idx, 10) } as CSSProperties}
                >
                  <button
                    type="button"
                    className="timeline-btn"
                    onClick={() => onSelectStopFromRoute(st)}
                  >
                    <span
                      className={`timeline-dot ${isFirst || isLast ? 'is-terminal' : ''}`}
                      style={{ borderColor: accentColor }}
                    />
                    <div className="timeline-content">
                      <span className="timeline-name">
                        {st.StopName}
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
                      {cleanAddr && (
                        <span className="timeline-addr">{cleanAddr}</span>
                      )}
                    </div>
                    {eta ? (
                      <span
                        className={`timeline-eta-chip mono-num ${eta.isArriving ? 'is-arriving' : ''}`}
                        title={etaTooltip}
                      >
                        <EtaText
                          minutes={eta.minutes}
                          isArriving={eta.isArriving}
                          status={eta.status}
                        />
                      </span>
                    ) : (
                      <IconPin size={14} className="timeline-pin" />
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </AnimatedSheetBody>
    </section>
  );
}
