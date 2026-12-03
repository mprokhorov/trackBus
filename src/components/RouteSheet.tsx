import { useEffect, useState } from 'react';
import {
  IconClose,
  IconCompass,
  IconPin,
  IconSpeed,
  IconStar,
  IconSwap,
} from './Icons';
import type {
  ApiRouteStops,
  ApiStop,
  ApiVehicle,
  FavoriteRoute,
  RouteDirection,
  SelectedRouteState,
} from '../types/transport';
import { TRANSPORT_META, makeFavoriteRouteKey } from '../types/transport';
import { getRouteStops } from '../api/transportApi';
import { getVehicleFigureSvg } from '../utils/vehicleSvg';

interface RouteSheetProps {
  route: SelectedRouteState;
  activeVehicle: ApiVehicle | null;
  liveVehiclesCount: number;
  favoriteRoutes: FavoriteRoute[];
  onSwitchDirection: (next: SelectedRouteState) => void;
  onToggleFavoriteRoute: (fav: FavoriteRoute) => void;
  onSelectStopFromRoute: (stop: ApiStop) => void;
  onClose: () => void;
}

export function RouteSheet({
  route,
  activeVehicle,
  liveVehiclesCount,
  favoriteRoutes,
  onSwitchDirection,
  onToggleFavoriteRoute,
  onSelectStopFromRoute,
  onClose,
}: RouteSheetProps) {
  const [routeStops, setRouteStops] = useState<ApiRouteStops | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getRouteStops(route.routeId)
      .then((data) => {
        if (!cancelled) setRouteStops(data);
      })
      .catch(() => {
        if (!cancelled) setRouteStops(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [route.routeId]);

  const meta = TRANSPORT_META[route.type] ?? TRANSPORT_META[0];
  const stopsList =
    routeStops === null
      ? []
      : route.direction === 'A'
      ? routeStops.StopsA
      : routeStops.StopsB;

  const otherStopsList =
    routeStops === null
      ? []
      : route.direction === 'A'
      ? routeStops.StopsB
      : routeStops.StopsA;

  const startStopName =
    stopsList[0]?.StopName || route.startStopName || 'Начальная';
  const finishStopName =
    stopsList[stopsList.length - 1]?.StopName || route.finishStopName || 'Конечная';

  const favKey = makeFavoriteRouteKey(route.routeId, route.direction);
  const isFavThisDir = favoriteRoutes.some((f) => f.key === favKey);
  const otherDir: RouteDirection = route.direction === 'A' ? 'B' : 'A';
  const isFavOtherDir = favoriteRoutes.some(
    (f) => f.key === makeFavoriteRouteKey(route.routeId, otherDir)
  );

  const handleFlip = () => {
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
    onToggleFavoriteRoute({
      key: favKey,
      routeId: route.routeId,
      direction: route.direction,
      number: route.number,
      type: route.type,
      startStopName,
      finishStopName,
    });
  };

  return (
    <section className="sheet" aria-label="Карточка маршрута">
      <div className="sheet-handle" />

      <header className="sheet-header">
        <div className="route-sheet-badge-wrap">
          <span
            className="route-pill route-pill-lg"
            style={{ backgroundColor: meta.classicColor }}
          >
            {route.number}
          </span>
          <div
            className="route-mini-figure"
            dangerouslySetInnerHTML={{
              __html: getVehicleFigureSvg(route.type, 0.56),
            }}
          />
        </div>

        <div className="sheet-title-block">
          <div className="sheet-kicker">
            {meta.label} · Направление {route.direction}
          </div>
          <h2 className="sheet-title">{finishStopName}</h2>
          <p className="sheet-subtitle">от «{startStopName}»</p>
        </div>

        <div className="sheet-header-actions">
          <button
            type="button"
            className="icon-action-btn"
            onClick={onClose}
            aria-label="Закрыть маршрут"
          >
            <IconClose size={18} />
          </button>
        </div>
      </header>

      {/* Directional action bar: explicitly treats A and B as separate favorite routes */}
      <div className="route-action-bar">
        <button
          type="button"
          className={`primary-star-btn ${isFavThisDir ? 'is-starred' : ''}`}
          onClick={handleToggleFav}
        >
          <IconStar size={16} filled={isFavThisDir} />
          <span>
            {isFavThisDir
              ? 'Это направление в избранном'
              : 'В избранное (это направление)'}
          </span>
        </button>

        <button
          type="button"
          className="flip-dir-btn"
          onClick={handleFlip}
          title="Поменять направление на обратное"
        >
          <IconSwap size={16} />
          <span>Обратно</span>
          {isFavOtherDir && <IconStar size={12} filled className="star-inline" />}
        </button>
      </div>

      {/* Live status & selected vehicle telemetry */}
      <div className="route-live-strip">
        <span className="live-count-pill">
          <span className="live-pulse" />
          На линии в этом направлении: <strong className="mono-num">{liveVehiclesCount}</strong>
        </span>

        {activeVehicle && (
          <div className="vehicle-telemetry-chips">
            <span className="telemetry-chip mono-num">
              <IconSpeed size={13} />
              {activeVehicle.Speed > 0 ? `${activeVehicle.Speed} м/с` : 'На остановке'}
            </span>
            <span className="telemetry-chip mono-num">
              <IconCompass size={13} />
              {Math.round(activeVehicle.Bearing)}°
            </span>
            {(activeVehicle.Equipment & 1) !== 0 && (
              <span className="telemetry-chip">Низкопольный</span>
            )}
          </div>
        )}
      </div>

      <div className="sheet-body">
        {loading && (
          <div className="skeleton-timeline" aria-label="Загрузка списка остановок">
            {Array.from({ length: 6 }).map((_, idx) => (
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

        {!loading && stopsList.length === 0 && (
          <div className="empty-box">Список остановок для этого направления недоступен</div>
        )}

        {!loading && stopsList.length > 0 && (
          <ol className="route-stops-timeline">
            {stopsList.map((st, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === stopsList.length - 1;
              return (
                <li key={`${st.StopId}-${idx}`} className="timeline-item">
                  <button
                    type="button"
                    className="timeline-btn"
                    onClick={() => onSelectStopFromRoute(st)}
                  >
                    <span
                      className={`timeline-dot ${isFirst || isLast ? 'is-terminal' : ''}`}
                      style={{ borderColor: meta.classicColor }}
                    />
                    <div className="timeline-content">
                      <span className="timeline-name">{st.StopName}</span>
                      {st.Address && (
                        <span className="timeline-addr">{st.Address}</span>
                      )}
                    </div>
                    <IconPin size={14} className="timeline-pin" />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
