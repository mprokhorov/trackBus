import { useEffect, useMemo, useState } from 'react';
import { BchLineIcon, IconBack, IconBookmark, IconClose, IconTrain } from './Icons';
import { EtaText } from './EtaText';
import { InAppScrollX } from './InAppScroll';
import { RouteEndpoints } from './RouteEndpoints';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
import { getRailSchedule, getRailStationByCode, getRailThread } from '../api/railApi';
import type {
  RailDeparture,
  RailScheduleResponse,
  RailSource,
  RailThread as RailThreadModel,
} from '../types/rail';
import {
  railCategoryName,
  railStationToStop,
  railStopCode,
} from '../types/rail';
import type { ApiStop } from '../types/transport';
import { formatStopAddress } from '../types/transport';
import { triggerHaptic } from '../utils/haptics';

/**
 * Safely formats ISO or space-separated Minsk timestamps ("2026-12-15 04:35:00" or
 * "2026-12-15T04:35:00+03:00") to "HH:MM" across Chrome, Safari, and iOS WebKit.
 */
function formatRailTime(raw: string | null | undefined): string {
  if (!raw) return '—';
  const m = raw.match(/(?:T|\s)(\d{2}:\d{2})/);
  if (m) return m[1];
  const parsed = Date.parse(raw.replace(' ', 'T'));
  if (!Number.isFinite(parsed)) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Minsk',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

function parseRailTimestamp(raw: string | null | undefined): number {
  if (!raw) return Number.NaN;
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}+03:00`;
  return Date.parse(iso);
}

function splitRailEndpoints(title: string): { start: string; finish: string } {
  const parts = title.split(/\s+[—–-]\s+/);
  if (parts.length >= 2) {
    return { start: parts[0].trim(), finish: parts[parts.length - 1].trim() };
  }
  return { start: '', finish: title.trim() };
}

function formatRailStopsNote(stops: string | null | undefined): string {
  const trimmed = (stops ?? '').trim();
  if (!trimmed || /^везде\.?$/i.test(trimmed)) return '';
  return trimmed;
}

function errorText(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg === 'RAIL_NOT_CONFIGURED') {
    return 'Расписание электричек временно недоступно: не задан ключ на прокси.';
  }
  return msg || 'Не удалось загрузить расписание электричек.';
}

function SourceFooter({ source }: { source: RailSource }) {
  return (
    <div className="rail-source-footer">
      <a href={source.url} target="_blank" rel="noopener noreferrer">
        {source.text} ↗
      </a>
    </div>
  );
}

function RailMeta({ platform, delayMinutes }: { platform: string; delayMinutes: number | null }) {
  if (!platform && (delayMinutes === null || delayMinutes === 0)) return null;
  return (
    <span className="rail-meta-row">
      {platform && <span className="rail-platform">{platform}</span>}
      {delayMinutes !== null && delayMinutes !== 0 && (
        <span className={`rail-delay ${delayMinutes > 0 ? 'is-late' : 'is-early'}`}>
          {delayMinutes > 0
            ? `опоздание +${delayMinutes} мин`
            : `раньше на ${Math.abs(delayMinutes)} мин`}
        </span>
      )}
    </span>
  );
}

interface RailStationSheetProps {
  stop: ApiStop;
  isFavorite: boolean;
  closing?: boolean;
  expandSignal?: number;
  mapInteractSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  onBack?: () => void;
  onToggleFavoriteStop: (stop: ApiStop) => void;
  onOpenThread: (stop: ApiStop, departure: RailDeparture) => void;
  onClose: () => void;
}

export function RailStationSheet({
  stop,
  isFavorite,
  closing = false,
  expandSignal,
  mapInteractSignal,
  navMode = 'open',
  canGoBack = false,
  onBack,
  onToggleFavoriteStop,
  onOpenThread,
  onClose,
}: RailStationSheetProps) {
  const stationCode = railStopCode(stop);
  const [data, setData] = useState<RailScheduleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const { sheetRef, detent, isCollapsed, isExpanded, sheetStyle, dragBind } =
    useSheetDragClose(onClose, expandSignal, closing, {
      initialDetent: 'mid',
      mapInteractSignal,
    });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!stationCode) {
      setLoading(false);
      setError('У станции отсутствует код расписания.');
      return;
    }
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    getRailSchedule(stationCode, undefined, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted) setData(res);
      })
      .catch((err) => {
        if (!ac.signal.aborted) setError(errorText(err));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [stationCode]);

  const departures = useMemo(
    () =>
      (data?.departures ?? [])
        .filter((item) => {
          const ts = parseRailTimestamp(item.departure);
          return Number.isFinite(ts) && ts >= now - 60_000;
        })
        .slice(0, 40),
    [data, now]
  );

  const miniDirections = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ item: RailDeparture; finish: string; minutes: number }> = [];
    for (const item of departures) {
      const { finish } = splitRailEndpoints(item.title);
      const key = finish.toLowerCase();
      if (!finish || seen.has(key)) continue;
      seen.add(key);
      const minutes = Math.max(
        0,
        Math.floor((parseRailTimestamp(item.departure) - now) / 60_000)
      );
      out.push({ item, finish, minutes });
      if (out.length >= 10) break;
    }
    return out;
  }, [departures, now]);

  const isMiniMode = detent === 'mid' && !loading && !error && miniDirections.length > 0;
  const navClass = navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      } ${isExpanded ? 'is-expanded' : ''}`}
      style={sheetStyle}
      aria-label="Табло железнодорожной станции"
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
            >
              <IconBack size={18} />
            </button>
          )}
          <div className="sheet-title-block">
            <div className="stop-title-row">
              <span className="stop-title-badge is-rail">
                <IconTrain size={22} />
              </span>
              <h2 className="sheet-title">{stop.StopName}</h2>
            </div>
            <p className="sheet-subtitle">
              {formatStopAddress(stop.Address) || 'Станция / о.п. БЖД'}
            </p>
          </div>
          <div className="sheet-header-actions">
            <button
              type="button"
              className={`icon-action-btn ${isFavorite ? 'is-starred' : ''}`}
              onClick={() => {
                triggerHaptic('medium');
                onToggleFavoriteStop(stop);
              }}
              aria-label={isFavorite ? 'Убрать станцию из закладок' : 'Добавить станцию в закладки'}
            >
              <IconBookmark size={18} filled={isFavorite} />
            </button>
            <button type="button" className="icon-action-btn" onClick={onClose} aria-label="Закрыть">
              <IconClose size={18} />
            </button>
          </div>
        </header>
      </div>

      <AnimatedSheetBody detent={detent}>
        {loading && (
          <div className="skeleton-stack" aria-label="Загрузка отправлений">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton-row-card">
                <span className="skeleton-pill" />
                <div className="skeleton-col">
                  <span className="skeleton-bar" />
                  <span className="skeleton-bar short" />
                </div>
              </div>
            ))}
          </div>
        )}

        {error && <div className="empty-box">{error}</div>}

        {!loading && !error && departures.length === 0 && (
          <div className="empty-box">
            Сегодня больше нет отправлений городских и региональных электричек.
          </div>
        )}

        {isMiniMode && (
          <InAppScrollX className="rail-mini-scroll">
            <div className="rail-mini-row">
              {miniDirections.map(({ item, finish, minutes }) => (
                <button
                  key={`mini-${item.uid}-${item.departure}`}
                  type="button"
                  className="rail-mini-tile"
                  onClick={() => {
                    triggerHaptic('selection');
                    onOpenThread(stop, item);
                  }}
                >
                  <span className={`rail-mini-pill is-${item.category}`}>
                    <span className="metro-mini-prep">к{'\u00A0'}</span>
                    <span className="metro-mini-dest">{finish}</span>
                  </span>
                  <span className="rail-mini-time mono-num">
                    {minutes < 60 ? (
                      <EtaText minutes={minutes} isArriving={minutes <= 0} />
                    ) : (
                      formatRailTime(item.departure)
                    )}
                  </span>
                </button>
              ))}
            </div>
          </InAppScrollX>
        )}

        {!isMiniMode && !loading && !error && departures.length > 0 && (
          <div className="rail-departure-list">
            {departures.map((item) => {
              const minutes = Math.max(
                0,
                Math.floor((parseRailTimestamp(item.departure) - now) / 60_000)
              );
              const { start, finish } = splitRailEndpoints(item.title);
              const stopsNote = formatRailStopsNote(item.stops);
              return (
                <button
                  key={`${item.uid}-${item.departure}`}
                  type="button"
                  className="rail-departure-row list-item-enter"
                  onClick={() => {
                    triggerHaptic('selection');
                    onOpenThread(stop, item);
                  }}
                >
                  <span className="rail-card-head">
                    <BchLineIcon category={item.category} size={15} className="rail-line-icon" />
                    <span className="rail-line-label">{railCategoryName(item.category)}</span>
                  </span>
                  <span className="rail-card-body">
                    <span className="rail-departure-main">
                      <span className="rail-departure-title">
                        <RouteEndpoints start={start} finish={finish} size="md" />
                      </span>
                      {stopsNote && <span className="rail-departure-stops">{stopsNote}</span>}
                      <RailMeta platform={item.platform} delayMinutes={item.delayMinutes} />
                    </span>
                    <span className="rail-departure-time mono-num">
                      <strong>{formatRailTime(item.departure)}</strong>
                      <span>
                        {item.cancelled ? (
                          'Отменён'
                        ) : minutes < 60 ? (
                          <EtaText minutes={minutes} isArriving={minutes <= 0} />
                        ) : (
                          `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`
                        )}
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {data && !isMiniMode && <SourceFooter source={data.source} />}
      </AnimatedSheetBody>
    </section>
  );
}

interface RailThreadSheetProps {
  stop: ApiStop;
  departure: RailDeparture;
  closing?: boolean;
  expandSignal?: number;
  mapInteractSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  onBack?: () => void;
  onSelectStation?: (stop: ApiStop) => void;
  onClose: () => void;
}

export function RailThreadSheet({
  stop,
  departure,
  closing = false,
  expandSignal,
  mapInteractSignal,
  navMode = 'open',
  canGoBack = false,
  onBack,
  onSelectStation,
  onClose,
}: RailThreadSheetProps) {
  const stationCode = railStopCode(stop);
  const [thread, setThread] = useState<RailThreadModel | null>(null);
  const [source, setSource] = useState<RailSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { sheetRef, detent, isCollapsed, isExpanded, sheetStyle, dragBind } =
    useSheetDragClose(onClose, expandSignal, closing, {
      initialDetent: 'mid',
      mapInteractSignal,
    });

  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    getRailThread(departure.uid, departure.date, ac.signal)
      .then((res) => {
        if (ac.signal.aborted) return;
        setThread(res.thread);
        setSource(res.source);
      })
      .catch((err) => {
        if (!ac.signal.aborted) setError(errorText(err));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [departure.uid, departure.date]);

  const { start, finish } = splitRailEndpoints(departure.title);
  const navClass = navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      } ${isExpanded ? 'is-expanded' : ''}`}
      style={sheetStyle}
      aria-label="Остановки электрички"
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
            >
              <IconBack size={18} />
            </button>
          )}
          <div className="sheet-title-block">
            <div className="stop-title-row">
              <BchLineIcon category={departure.category} size={20} className="rail-line-icon" />
              <h2 className="sheet-title">{railCategoryName(departure.category)}</h2>
            </div>
            <p className="sheet-subtitle">
              <RouteEndpoints start={start} finish={finish} size="md" />
            </p>
          </div>
          <button type="button" className="icon-action-btn" onClick={onClose} aria-label="Закрыть">
            <IconClose size={18} />
          </button>
        </header>
      </div>

      <AnimatedSheetBody detent={detent}>
        {loading && (
          <div className="skeleton-stack">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton-row-card">
                <span className="skeleton-square" />
                <div className="skeleton-col">
                  <span className="skeleton-bar" />
                  <span className="skeleton-bar short" />
                </div>
              </div>
            ))}
          </div>
        )}
        {error && <div className="empty-box">{error}</div>}
        {!loading && !error && (thread?.stops.length ?? 0) === 0 && (
          <div className="empty-box">Список остановок рейса недоступен.</div>
        )}
        <ol className="rail-thread-list">
          {(thread?.stops ?? []).map((item, idx) => {
            const current = item.code === stationCode;
            const knownStation = item.code ? getRailStationByCode(item.code) : null;
            const handleClick =
              knownStation && onSelectStation && !current
                ? () => {
                    triggerHaptic('selection');
                    onSelectStation(railStationToStop(knownStation));
                  }
                : undefined;
            return (
              <li
                key={`${item.code}-${idx}`}
                className={`rail-thread-stop ${current ? 'is-current' : ''} ${
                  handleClick ? 'is-clickable' : ''
                }`}
                onClick={handleClick}
              >
                <span className="rail-thread-rail" aria-hidden="true">
                  <span />
                </span>
                <div className="rail-thread-main">
                  <strong>{item.title}</strong>
                  {current && <span className="rail-current-label">Выбранная станция</span>}
                  <RailMeta platform={item.platform} delayMinutes={item.delayMinutes} />
                </div>
                <div className="rail-thread-times mono-num">
                  {item.arrival && (
                    <span>
                      Приб. <b>{formatRailTime(item.arrival)}</b>
                    </span>
                  )}
                  {item.departure && (
                    <span>
                      Отпр. <b>{formatRailTime(item.departure)}</b>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {source && <SourceFooter source={source} />}
      </AnimatedSheetBody>
    </section>
  );
}
