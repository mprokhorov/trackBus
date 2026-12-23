import type { CSSProperties } from 'react';
import {
  IconBack,
  IconClose,
  IconMinskMetro,
  IconRoute,
  IconStar,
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
  VehicleIconMode,
} from '../types/transport';
import { formatStopAddress } from '../types/transport';
import {
  getMetroStationTransfers,
  getRoutePillStyle,
  resolveMinskMetroLine,
} from '../data/minskMetro';

interface FavoritesSheetProps {
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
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
  const isEmpty = favoriteStops.length === 0 && favoriteRoutes.length === 0;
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
      aria-label="Избранное"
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
            <h2 className="sheet-title">Избранное</h2>
            <p className="sheet-subtitle">
              Остановки видны на любом зуме, маршруты проявляются по мере приближения
            </p>
          </div>
          <button
            type="button"
            className="icon-action-btn"
            onClick={onClose}
            aria-label="Закрыть избранное"
          >
            <IconClose size={18} />
          </button>
        </header>
      </div>

      <AnimatedSheetBody detent={detent}>
        {isEmpty && (
          <div className="empty-state-card panel-fade">
            <IconStar size={28} className="empty-star-icon" />
            <h3>Пока ничего не сохранено</h3>
            <p>
              Откройте любую остановку или маршрут на карте и нажмите значок звезды.
              Прямое и обратное направления маршрута сохраняются отдельно.
            </p>
          </div>
        )}

        {favoriteStops.length > 0 && (
          <div className="fav-section">
            <div className="section-label">
              <IconStopShelter size={14} />
              <span>Остановки ({favoriteStops.length})</span>
            </div>

            {favoriteStops.map((st, idx) => {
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
                    onClick={() =>
                      onSelectStop({
                        StopId: st.stopId,
                        StopName: st.stopName,
                        Address: cleanAddr,
                        Bearing: st.bearing,
                        StopType: st.stopType ?? 1,
                        Point: { Latitude: st.lat, Longitude: st.lng },
                      })
                    }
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
                        <IconStar size={15} filled />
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
                    onClick={() => onRemoveStop(st.stopId)}
                    aria-label="Удалить остановку из избранного"
                  >
                    <IconTrash size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {favoriteRoutes.length > 0 && (
          <div className="fav-section">
            <div className="section-label">
              <IconRoute size={13} />
              <span>Маршруты ({favoriteRoutes.length})</span>
            </div>

            {favoriteRoutes.map((r, idx) => {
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
                    onClick={() =>
                      onSelectRoute({
                        routeId: r.routeId,
                        direction: r.direction,
                        number: r.number,
                        type: r.type,
                        startStopName: startName,
                        finishStopName: finishName,
                      })
                    }
                  >
                    {metroLine && (
                      <div className="metro-line-kicker fav-metro-kicker" style={{ color: metroLine.color }}>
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
                    onClick={() => onRemoveRoute(r.key)}
                    aria-label="Удалить маршрут из избранного"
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
