import {
  IconClose,
  IconPin,
  IconRoute,
  IconStar,
  IconTrash,
} from './Icons';
import { AnimatedSheetBody, useSheetDragClose } from './SheetMotion';
import type {
  ApiStop,
  FavoriteRoute,
  FavoriteStop,
  SelectedRouteState,
} from '../types/transport';
import { TRANSPORT_META } from '../types/transport';

interface FavoritesSheetProps {
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  closing?: boolean;
  onSelectStop: (stop: ApiStop) => void;
  onSelectRoute: (route: SelectedRouteState) => void;
  onRemoveStop: (stopId: string) => void;
  onRemoveRoute: (key: string) => void;
  onClose: () => void;
}

export function FavoritesSheet({
  favoriteStops,
  favoriteRoutes,
  closing = false,
  onSelectStop,
  onSelectRoute,
  onRemoveStop,
  onRemoveRoute,
  onClose,
}: FavoritesSheetProps) {
  const isEmpty = favoriteStops.length === 0 && favoriteRoutes.length === 0;
  const { sheetStyle, dragBind } = useSheetDragClose(onClose);

  return (
    <section
      className={`sheet sheet-tall ${closing ? 'is-closing' : ''}`}
      style={sheetStyle}
      aria-label="Избранное"
    >
      <div className="sheet-drag-zone" {...dragBind}>
        <div className="sheet-handle" />

        <header className="sheet-header">
          <div className="sheet-title-block">
            <div className="sheet-kicker">Сохранённое</div>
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

      <AnimatedSheetBody minHeight={180}>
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
              <IconPin size={13} />
              <span>Остановки ({favoriteStops.length})</span>
            </div>

            {favoriteStops.map((st) => (
              <div key={st.stopId} className="fav-card">
                <button
                  type="button"
                  className="fav-card-main"
                  onClick={() =>
                    onSelectStop({
                      StopId: st.stopId,
                      StopName: st.stopName,
                      Address: st.address,
                      Bearing: st.bearing,
                      StopType: st.stopType ?? 1,
                      Point: { Latitude: st.lat, Longitude: st.lng },
                    })
                  }
                >
                  <span className="fav-stop-star">
                    <IconStar size={15} filled />
                  </span>
                  <div className="fav-card-text">
                    <div className="fav-card-title">{st.stopName}</div>
                    {st.address && (
                      <div className="fav-card-sub">{st.address}</div>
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
            ))}
          </div>
        )}

        {favoriteRoutes.length > 0 && (
          <div className="fav-section">
            <div className="section-label">
              <IconRoute size={13} />
              <span>Маршруты по направлениям ({favoriteRoutes.length})</span>
            </div>

            {favoriteRoutes.map((r) => {
              const meta = TRANSPORT_META[r.type] ?? TRANSPORT_META[0];
              return (
                <div key={r.key} className="fav-card">
                  <button
                    type="button"
                    className="fav-card-main"
                    onClick={() =>
                      onSelectRoute({
                        routeId: r.routeId,
                        direction: r.direction,
                        number: r.number,
                        type: r.type,
                        startStopName: r.startStopName,
                        finishStopName: r.finishStopName,
                      })
                    }
                  >
                    <span
                      className="route-pill"
                      style={{ backgroundColor: meta.classicColor }}
                    >
                      {r.number}
                    </span>
                    <div className="fav-card-text">
                      <div className="fav-card-title">
                        → {r.finishStopName || `Направление ${r.direction}`}
                      </div>
                      <div className="fav-card-sub">
                        {meta.label} · от {r.startStopName || 'начальной'} · Напр. {r.direction}
                      </div>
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
