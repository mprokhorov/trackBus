import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  IconClock,
  IconClose,
  IconDirection,
  IconRefresh,
  IconRoute,
  IconSignal,
  IconStar,
} from './Icons';
import type {
  ApiRouteSummary,
  ApiScheduleItem,
  ApiScoreboardItem,
  ApiStop,
  FavoriteRoute,
  RouteDirection,
  SelectedRouteState,
  TransportType,
} from '../types/transport';
import { TRANSPORT_META, makeFavoriteRouteKey } from '../types/transport';
import {
  getRouteStops,
  getSchedule,
  getScoreboard,
  getStopRoutes,
  resolveDirectionFromRouteStops,
} from '../api/transportApi';

interface StopSheetProps {
  stop: ApiStop;
  enabledTypes: TransportType[];
  isFavorite: boolean;
  favoriteRoutes: FavoriteRoute[];
  onToggleFavoriteStop: (stop: ApiStop) => void;
  onToggleFavoriteRoute: (route: FavoriteRoute) => void;
  onOpenRoute: (route: SelectedRouteState, focusVehicleId?: string) => void;
  onClose: () => void;
}

type StopTab = 'scoreboard' | 'routes' | 'schedule';
type DayGroup = 'weekday' | 'sat' | 'sun';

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
  isFavorite,
  favoriteRoutes,
  onToggleFavoriteStop,
  onToggleFavoriteRoute,
  onOpenRoute,
  onClose,
}: StopSheetProps) {
  const [tab, setTab] = useState<StopTab>('scoreboard');
  const [scoreboard, setScoreboard] = useState<ApiScoreboardItem[]>([]);
  const [routes, setRoutes] = useState<ApiRouteSummary[]>([]);
  const [loadingBoard, setLoadingBoard] = useState(true);
  const [loadingRoutes, setLoadingRoutes] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Schedule state
  const [selectedScheduleRouteId, setSelectedScheduleRouteId] = useState<string | null>(null);
  const [scheduleItems, setScheduleItems] = useState<ApiScheduleItem[]>([]);
  const [loadingSchedule, setLoadingSchedule] = useState(false);
  const [dayGroup, setDayGroup] = useState<DayGroup>(getTodayDayGroup);

  const favRouteKeys = useMemo(
    () => new Set(favoriteRoutes.map((r) => r.key)),
    [favoriteRoutes]
  );

  const loadScoreboard = useCallback(async () => {
    setLoadingBoard(true);
    try {
      const items = await getScoreboard(stop.StopId, enabledTypes);
      items.sort((a, b) => {
        const ma = a.InfoM?.[0] ?? 9999;
        const mb = b.InfoM?.[0] ?? 9999;
        return ma - mb;
      });
      setScoreboard(items);
      setError(null);
    } catch {
      setError('Не удалось загрузить табло прибытия');
    } finally {
      setLoadingBoard(false);
    }
  }, [stop.StopId, enabledTypes]);

  const loadRoutes = useCallback(async () => {
    setLoadingRoutes(true);
    try {
      const list = await getStopRoutes(stop.StopId, [0, 1, 2, 3, 4]);
      // Deduplicate by RouteId + FinishStopName
      const seen = new Set<string>();
      const unique: ApiRouteSummary[] = [];
      for (const r of list) {
        const k = `${r.RouteId}|${r.FinishStopName}`;
        if (seen.has(k)) continue;
        seen.add(k);
        unique.push(r);
      }
      unique.sort((a, b) => {
        if (a.Type !== b.Type) return a.Type - b.Type;
        return a.Number.localeCompare(b.Number, 'ru', { numeric: true });
      });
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
    setSelectedScheduleRouteId(null);
    setScheduleItems([]);
    loadScoreboard();
    loadRoutes();
    const timer = window.setInterval(loadScoreboard, 15000);
    return () => window.clearInterval(timer);
  }, [loadScoreboard, loadRoutes]);

  // Load schedule when schedule tab & route selected
  useEffect(() => {
    if (tab !== 'schedule' || !selectedScheduleRouteId) return;
    let cancelled = false;
    setLoadingSchedule(true);
    getSchedule(stop.StopId, selectedScheduleRouteId)
      .then((res) => {
        if (!cancelled) setScheduleItems(Array.isArray(res?.Items) ? res.Items : []);
      })
      .catch(() => {
        if (!cancelled) setScheduleItems([]);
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

  // Group schedule by hour for chosen day group
  const scheduleByHour = useMemo(() => {
    const map = new Map<string, string[]>();
    const seen = new Set<string>();
    for (const it of scheduleItems) {
      if (!matchesDayGroup(String(it.Days || ''), dayGroup)) continue;
      const hm = `${it.Hour}:${it.Minutes}`;
      if (seen.has(hm)) continue;
      seen.add(hm);
      const arr = map.get(it.Hour) ?? [];
      arr.push(it.Minutes);
      map.set(it.Hour, arr);
    }
    return Array.from(map.entries())
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([hour, mins]) => ({
        hour,
        mins: mins.sort((a, b) => Number(a) - Number(b)),
      }));
  }, [scheduleItems, dayGroup]);

  const nowDate = new Date();
  const nowMinutesTotal = nowDate.getHours() * 60 + nowDate.getMinutes();

  return (
    <section className="sheet" aria-label="Информация об остановке">
      <div className="sheet-handle" />

      <header className="sheet-header">
        <div className="sheet-title-block">
          <div className="sheet-kicker">Остановка</div>
          <h2 className="sheet-title">{stop.StopName}</h2>
          {stop.Address && <p className="sheet-subtitle">{stop.Address}</p>}
        </div>
        <div className="sheet-header-actions">
          <button
            type="button"
            className={`icon-action-btn ${isFavorite ? 'is-starred' : ''}`}
            onClick={() => onToggleFavoriteStop(stop)}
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

      <nav className="sheet-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scoreboard'}
          className={`sheet-tab ${tab === 'scoreboard' ? 'is-active' : ''}`}
          onClick={() => setTab('scoreboard')}
        >
          <IconSignal size={14} />
          <span>Табло</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'routes'}
          className={`sheet-tab ${tab === 'routes' ? 'is-active' : ''}`}
          onClick={() => setTab('routes')}
        >
          <IconRoute size={14} />
          <span>Маршруты ({routes.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'schedule'}
          className={`sheet-tab ${tab === 'schedule' ? 'is-active' : ''}`}
          onClick={() => setTab('schedule')}
        >
          <IconClock size={14} />
          <span>Расписание</span>
        </button>
      </nav>

      <div className="sheet-body">
        {tab === 'scoreboard' && (
          <div className="scoreboard-list">
            <div className="list-toolbar">
              <span className="legend-inline">
                <span className="legend-item">
                  <span className="legend-dot is-live" />
                  GPS
                </span>
                <span className="legend-item">
                  <span className="legend-dot is-sched" />
                  Расписание
                </span>
              </span>
              <button
                type="button"
                className="text-action-btn"
                onClick={loadScoreboard}
                disabled={loadingBoard}
              >
                <IconRefresh size={13} className={loadingBoard ? 'spin-icon' : ''} />
                <span>Обновить</span>
              </button>
            </div>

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

            {scoreboard.map((item) => {
              const meta = TRANSPORT_META[item.Type] ?? TRANSPORT_META[0];
              const m1 = item.InfoM?.[0];
              const m2 = item.InfoM?.[1];
              const hasLive1 = !item.IsScheduled1;
              const hasLive2 = !item.IsScheduled2;
              const veh1 =
                item.IdVehicle1 && Number(item.IdVehicle1) > 0
                  ? item.IdVehicle1
                  : undefined;

              return (
                <button
                  key={`${item.RouteId}-${item.EndStop}`}
                  type="button"
                  className="scoreboard-row"
                  onClick={() =>
                    handleOpenRouteWithResolvedDir(
                      item.RouteId,
                      item.Number,
                      item.Type,
                      { finishStopName: item.EndStop },
                      veh1
                    )
                  }
                >
                  <span
                    className="route-pill"
                    style={{ backgroundColor: meta.classicColor }}
                  >
                    {item.Number}
                  </span>

                  <div className="scoreboard-info">
                    <div className="scoreboard-dest">→ {item.EndStop}</div>
                    <div className="scoreboard-meta">{meta.label}</div>
                  </div>

                  <div className="scoreboard-times">
                    {m1 !== undefined && (
                      <span className={`eta-chip mono-num ${hasLive1 ? 'is-live' : 'is-sched'}`}>
                        {hasLive1 && <span className="live-pulse" />}
                        {m1 <= 0 ? 'Приб.' : `${m1} мин`}
                      </span>
                    )}
                    {m2 !== undefined && (
                      <span className={`eta-sub mono-num ${hasLive2 ? 'is-live-text' : ''}`}>
                        след. {m2} мин
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {tab === 'routes' && (
          <div className="stop-routes-list">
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
            {routes.map((r) => {
              const meta = TRANSPORT_META[r.Type] ?? TRANSPORT_META[0];
              const keyA = makeFavoriteRouteKey(r.RouteId, 'A');
              const keyB = makeFavoriteRouteKey(r.RouteId, 'B');
              const isAnyDirFav = favRouteKeys.has(keyA) || favRouteKeys.has(keyB);

              return (
                <div key={`${r.RouteId}-${r.FinishStopName}`} className="route-row-card">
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
                      style={{ backgroundColor: meta.classicColor }}
                    >
                      {r.Number}
                    </span>
                    <div className="route-row-text">
                      <div className="route-row-title">→ {r.FinishStopName}</div>
                      <div className="route-row-sub">
                        {meta.label} · от {r.StartStopName}
                      </div>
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
          <div className="schedule-pane">
            {routes.length > 0 && (
              <div className="route-chip-scroller">
                {routes.map((r) => {
                  const meta = TRANSPORT_META[r.Type] ?? TRANSPORT_META[0];
                  const active = selectedScheduleRouteId === r.RouteId;
                  return (
                    <button
                      key={r.RouteId}
                      type="button"
                      className={`schedule-route-chip mono-num ${active ? 'is-active' : ''}`}
                      style={
                        active
                          ? { backgroundColor: meta.classicColor, borderColor: meta.classicColor, color: '#fff' }
                          : undefined
                      }
                      onClick={() => setSelectedScheduleRouteId(r.RouteId)}
                    >
                      {r.Number}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="day-segment">
              {(
                [
                  ['weekday', 'Будни'],
                  ['sat', 'Суббота'],
                  ['sun', 'Воскресенье'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`day-seg-btn ${dayGroup === key ? 'is-active' : ''}`}
                  onClick={() => setDayGroup(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {loadingSchedule && (
              <div className="skeleton-schedule" aria-label="Загрузка расписания">
                {Array.from({ length: 6 }).map((_, idx) => (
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
            {!loadingSchedule && scheduleByHour.length === 0 && (
              <div className="empty-box">
                Нет данных по расписанию на выбранный день
              </div>
            )}

            {!loadingSchedule && scheduleByHour.length > 0 && (
              <div className="schedule-grid">
                {scheduleByHour.map(({ hour, mins }) => {
                  const hNum = Number(hour);
                  return (
                    <div key={hour} className="schedule-hour-row">
                      <div className="schedule-hour-col mono-num">{hour}</div>
                      <div className="schedule-mins-col">
                        {mins.map((m) => {
                          const total = hNum * 60 + Number(m);
                          const isPast =
                            dayGroup === getTodayDayGroup() && total < nowMinutesTotal;
                          const isNext =
                            dayGroup === getTodayDayGroup() &&
                            total >= nowMinutesTotal &&
                            total <= nowMinutesTotal + 25;
                          return (
                            <span
                              key={m}
                              className={`sched-min mono-num ${isPast ? 'is-past' : ''} ${
                                isNext ? 'is-next' : ''
                              }`}
                            >
                              {m}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="sheet-footer-hint">
        <IconDirection size={13} />
        <span>Нажмите на маршрут, чтобы показать его трек и транспорт на карте</span>
      </footer>
    </section>
  );
}
