import { useMemo, type CSSProperties } from 'react';
import {
  IconBack,
  IconClose,
  IconMinskMetro,
  IconRoute,
  IconBookmark,
  IconStopShelter,
  IconTrain,
  IconTrash,
} from './Icons';
import { RouteEndpoints } from './RouteEndpoints';
import { RoutePill } from './RoutePill';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
import type {
  ApiStop,
  FavoriteRoute,
  FavoriteStop,
  SelectedRouteState,
  TransportType,
  VehicleIconMode,
} from '../types/transport';
import { formatStopAddress } from '../types/transport';
import { getCachedStopServedTypes } from '../api/transportApi';
import { RAIL_STOP_TYPE } from '../types/rail';
import {
  getMetroLineCssVars,
  getMetroStationTransfers,
  getRoutePillStyle,
  resolveMinskMetroLine,
} from '../data/minskMetro';
import { triggerHaptic } from '../utils/haptics';

interface FavoritesSheetProps {
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  enabledTypes: TransportType[];
  vehicleIconMode: VehicleIconMode;
  closing?: boolean;
  expandSignal?: number;
  mapInteractSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  onBack?: () => void;
  onSelectStop: (stop: ApiStop) => void;
  onSelectRoute: (route: SelectedRouteState) => void;
  onRemoveStop: (stopId: string) => void;
  onRemoveRoute: (key: string) => void;
  onClose: () => void;
}

export function FavoritesSheet({
  favoriteStops,
  favoriteRoutes,
  enabledTypes,
  vehicleIconMode,
  closing = false,
  expandSignal,
  mapInteractSignal,
  navMode = 'open',
  canGoBack = false,
  onBack,
  onSelectStop,
  onSelectRoute,
  onRemoveStop,
  onRemoveRoute,
  onClose,
}: FavoritesSheetProps) {
  const visibleStops = useMemo(() => {
    const enabledSet = new Set(enabledTypes);
    const hasGround = [0, 1, 2, 3].some((t) => enabledSet.has(t as TransportType));
    return favoriteStops.filter((st) => {
      const stopType = st.stopType ?? 1;
      if (stopType === RAIL_STOP_TYPE) return enabledSet.has(RAIL_STOP_TYPE);
      if (stopType === 2) return enabledSet.has(4);
      if (!hasGround) return false;
      const served = getCachedStopServedTypes(String(st.stopId));
      if (served) {
        for (const t of served) {
          if (enabledSet.has(t)) return true;
        }
        return false;
      }
      return true;
    });
  }, [favoriteStops, enabledTypes]);

  const visibleRoutes = useMemo(() => {
    const enabledSet = new Set(enabledTypes);
    return favoriteRoutes.filter((r) => enabledSet.has(r.type));
  }, [favoriteRoutes, enabledTypes]);

  const hasAnySaved = favoriteStops.length > 0 || favoriteRoutes.length > 0;
  const isEmpty = visibleStops.length === 0 && visibleRoutes.length === 0;
  const { sheetRef, detent, isCollapsed, isExpanded, sheetStyle, dragBind } =
    useSheetDragClose(onClose, expandSignal, closing, {
      initialDetent: 'full',
      mapInteractSignal,
    });
  const navClass =
    navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet sheet-tall ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      } ${isExpanded ? 'is-expanded' : ''}`}
      style={sheetStyle}
      aria-label="Закладки"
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
            <h2 className="sheet-title">Закладки</h2>
            <p className="sheet-subtitle">
              Остановки видны на любом зуме, маршруты проявляются по мере приближения
            </p>
          </div>
          <button
            type="button"
            className="icon-action-btn"
            onClick={() => {
              triggerHaptic('light');
              onClose();
            }}
            aria-label="Закрыть закладки"
          >
            <IconClose size={18} />
          </button>
        </header>
      </div>

      <AnimatedSheetBody detent={detent}>
        {isEmpty && (
          <div className="empty-state-card panel-fade">
            <IconBookmark size={28} className="empty-star-icon" />
            <h3>
              {hasAnySaved
                ? 'Скрыто фильтром видов транспорта'
                : 'Пока ничего не сохранено'}
            </h3>
            <p>
              {hasAnySaved
                ? 'В закладках есть сохранённые объекты, но их виды транспорта сейчас отключены в настройках.'
                : 'Откройте любую остановку или маршрут на карте и нажмите значок закладки. Прямое и обратное направления маршрута сохраняются отдельно.'}
            </p>
          </div>
        )}

        {visibleStops.length > 0 && (
          <div className="fav-section">
            <div className="section-label">
              <IconStopShelter size={14} />
              <span>Остановки ({visibleStops.length})</span>
            </div>

            {visibleStops.map((st, idx) => {
              const cleanAddr = formatStopAddress(st.address);
              return (
                <div
                  key={st.stopId}
                  className="fav-card list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                >
                  <button
                    type="button"
                    className="fav-card-main"
                    onClick={() => {
                      triggerHaptic('selection');
                      onSelectStop({
                        StopId: st.stopId,
                        StopName: st.stopName,
                        Address: cleanAddr,
                        Bearing: st.bearing,
                        StopType: st.stopType ?? 1,
                        Point: { Latitude: st.lat, Longitude: st.lng },
                      });
                    }}
                  >
                    <span
                      className={`fav-stop-star ${
                        st.stopType === 2 ? 'is-metro' : st.stopType === 5 ? 'is-rail' : ''
                      }`}
                    >
                      {st.stopType === 2 ? (
                        <IconMinskMetro size={26} />
                      ) : st.stopType === 5 ? (
                        <IconTrain size={16} />
                      ) : (
                        <IconBookmark size={15} filled />
                      )}
                    </span>
                    <div className="fav-card-text">
                      <div className="fav-card-title">
                        {st.stopName}
                        {st.stopType === 2 &&
                          getMetroStationTransfers(st.stopName).map((tr) => (
                            <span
                              key={tr.targetLineId}
                              className="metro-transfer-dot"
                              style={{ '--transfer-color': tr.color } as CSSProperties}
                              title={`Пересадка на ${tr.targetLineName} (ст. «${tr.targetStationName}»)`}
                              aria-label={`Пересадка на ${tr.targetLineName}`}
                            />
                          ))}
                      </div>
                      {cleanAddr && (
                        <div className="fav-card-sub">{cleanAddr}</div>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="icon-action-btn small danger"
                    onClick={() => {
                      triggerHaptic('light');
                      onRemoveStop(st.stopId);
                    }}
                    aria-label="Удалить остановку из закладок"
                  >
                    <IconTrash size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {visibleRoutes.length > 0 && (
          <div className="fav-section">
            <div className="section-label">
              <IconRoute size={13} />
              <span>Маршруты ({visibleRoutes.length})</span>
            </div>

            {visibleRoutes.map((r, idx) => {
              const metroLine =
                r.type === 4
                  ? resolveMinskMetroLine({
                      routeId: r.routeId,
                      number: r.number,
                      startStopName: r.startStopName,
                      finishStopName: r.finishStopName,
                    })
                  : null;
              const pill = getRoutePillStyle(r.type, vehicleIconMode, {
                routeId: r.routeId,
                number: r.number,
                startStopName: r.startStopName,
                finishStopName: r.finishStopName,
              });
              const startName = r.startStopName || metroLine?.startStopName || '';
              const finishName = r.finishStopName || metroLine?.finishStopName || '';

              return (
                <div
                  key={r.key}
                  className="fav-card list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                >
                  <button
                    type="button"
                    className={`fav-card-main ${metroLine ? 'is-metro-card' : ''}`}
                    onClick={() => {
                      triggerHaptic('selection');
                      onSelectRoute({
                        routeId: r.routeId,
                        direction: r.direction,
                        number: r.number,
                        type: r.type,
                        startStopName: startName,
                        finishStopName: finishName,
                      });
                    }}
                  >
                    {metroLine && (
                      <div
                        className="metro-line-kicker fav-metro-kicker metro-line-accent"
                        style={getMetroLineCssVars(metroLine)}
                      >
                        {metroLine.lineName}
                      </div>
                    )}
                    <RoutePill
                      type={r.type}
                      number={r.number}
                      pill={pill}
                      isMetro={Boolean(metroLine)}
                    />
                    <div className="fav-card-text">
                      <RouteEndpoints
                        start={startName}
                        finish={finishName}
                        accentColor={pill.lineColor}
                        size="md"
                      />
                    </div>
                  </button>
                  <button
                    type="button"
                    className="icon-action-btn small danger"
                    onClick={() => {
                      triggerHaptic('light');
                      onRemoveRoute(r.key);
                    }}
                    aria-label="Удалить маршрут из закладок"
                  >
                    <IconTrash size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </AnimatedSheetBody>
    </section>
  );
}
