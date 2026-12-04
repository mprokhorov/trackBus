import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  IconBack,
  IconClose,
  IconMinskMetro,
  IconPin,
  IconSearch,
  IconSettings,
  IconStar,
  IconStopShelter,
} from './Icons';
import { RouteEndpoints } from './RouteEndpoints';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
import type {
  ApiStop,
  AppSettings,
  CatalogRouteEntry,
  FavoriteRoute,
  FavoriteStop,
  SearchAddressHit,
  SelectedRouteState,
  TransportType,
} from '../types/transport';
import {
  ALL_TRANSPORT_TYPES,
  TRANSPORT_META,
  formatStopAddress,
  makeFavoriteRouteKey,
} from '../types/transport';
import {
  fetchSettlementsRouteCatalog,
  searchStopsAndPlaces,
} from '../api/transportApi';
import { getSelectedSettlements } from '../data/settlements';
import {
  MINSK_METRO_LINES,
  getRoutePillStyle,
  resolveMetroStationLine,
} from '../data/minskMetro';
import { loadCachedCatalog, saveCachedCatalog } from '../utils/storage';
import { getVehicleMiniGlyph } from '../utils/vehicleSvg';

interface SearchSheetProps {
  settings: AppSettings;
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  closing?: boolean;
  expandSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  initialQuery?: string;
  initialTypeFilter?: TransportType;
  onDraftChange?: (query: string, typeFilter: TransportType) => void;
  onBack?: () => void;
  onSelectStop: (stop: ApiStop) => void;
  onSelectRoute: (route: SelectedRouteState) => void;
  onSelectPlace: (place: SearchAddressHit) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

export function SearchSheet({
  settings,
  favoriteStops,
  favoriteRoutes,
  closing = false,
  expandSignal,
  navMode = 'open',
  canGoBack = false,
  initialQuery = '',
  initialTypeFilter = 0,
  onDraftChange,
  onBack,
  onSelectStop,
  onSelectRoute,
  onSelectPlace,
  onOpenSettings,
  onClose,
}: SearchSheetProps) {
  const [query, setQuery] = useState(initialQuery);
  const [typeFilter, setTypeFilter] = useState<TransportType>(initialTypeFilter);
  const [filterDir, setFilterDir] = useState<'left' | 'right'>('right');
  const [catalog, setCatalog] = useState<CatalogRouteEntry[]>(
    () => loadCachedCatalog(settings.selectedSettlementIds) ?? []
  );
  const [loadingCatalog, setLoadingCatalog] = useState(
    () => !(loadCachedCatalog(settings.selectedSettlementIds)?.length)
  );

  const [stops, setStops] = useState<ApiStop[]>([]);
  const [addresses, setAddresses] = useState<SearchAddressHit[]>([]);
  const [searching, setSearching] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const { sheetRef, isCollapsed, expand, sheetStyle, dragBind } = useSheetDragClose(
    onClose,
    expandSignal,
    closing
  );

  const handleQueryChange = (nextQ: string) => {
    setQuery(nextQ);
    onDraftChange?.(nextQ, typeFilter);
  };

  const handleSelectTypeFilter = (next: TransportType) => {
    if (next === typeFilter) return;
    setFilterDir(
      ALL_TRANSPORT_TYPES.indexOf(next) > ALL_TRANSPORT_TYPES.indexOf(typeFilter)
        ? 'right'
        : 'left'
    );
    setTypeFilter(next);
    onDraftChange?.(query, next);
  };
  const settlements = useMemo(
    () => getSelectedSettlements(settings.selectedSettlementIds),
    [settings.selectedSettlementIds]
  );

  const hasMinskSelected = useMemo(
    () =>
      settings.selectedSettlementIds.includes('minsk') ||
      catalog.some((r) => r.type === 4),
    [settings.selectedSettlementIds, catalog]
  );

  const favStopIds = useMemo(
    () => new Set(favoriteStops.map((s) => s.stopId)),
    [favoriteStops]
  );
  const favRouteKeys = useMemo(
    () => new Set(favoriteRoutes.map((r) => r.key)),
    [favoriteRoutes]
  );

  useEffect(() => {
    if (navMode !== 'open') return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [navMode]);

  // Load or fetch route catalog for selected settlements automatically in background
  useEffect(() => {
    let cancelled = false;
    const cached = loadCachedCatalog(settings.selectedSettlementIds);
    if (cached && cached.length > 0) {
      setCatalog(cached);
      return;
    }
    setLoadingCatalog(true);
    fetchSettlementsRouteCatalog(settlements)
      .then((list) => {
        if (cancelled) return;
        setCatalog(list);
        if (list.length > 0) {
          saveCachedCatalog(settings.selectedSettlementIds, list);
        }
      })
      .catch(() => {
        // keep existing catalog if any
      })
      .finally(() => {
        if (!cancelled) setLoadingCatalog(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.selectedSettlementIds.join(',')]);

  // Debounced stop & place search
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setStops([]);
      setAddresses([]);
      setSearching(false);
      return;
    }

    const ac = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchStopsAndPlaces(q, settlements, ac.signal);
        if (!ac.signal.aborted) {
          setStops(res.stops);
          setAddresses(res.addresses);
        }
      } catch {
        if (!ac.signal.aborted) {
          setStops([]);
          setAddresses([]);
        }
      } finally {
        if (!ac.signal.aborted) setSearching(false);
      }
    }, 260);

    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [query, settlements]);

  // Official Minsk Metro lines (3 named non-circular lines with 2 directions each; never numbered 1..6)
  const matchingMetroLines = useMemo(() => {
    if (!hasMinskSelected || typeFilter !== 4) return [];

    const q = query.trim().toLowerCase();
    if (!q) return MINSK_METRO_LINES;

    return MINSK_METRO_LINES.filter((line) => {
      if ('метро'.includes(q) && q.length >= 2) return true;
      if (line.lineName.toLowerCase().includes(q)) return true;
      return line.directions.some(
        (d) =>
          d.startStopName.toLowerCase().includes(q) ||
          d.finishStopName.toLowerCase().includes(q)
      );
    });
  }, [hasMinskSelected, query, typeFilter]);

  // Surface transport routes filtered by selected transport category
  const matchingSurfaceRoutes = useMemo(() => {
    if (typeFilter === 4) return [];
    const q = query.trim().toLowerCase();

    return catalog
      .filter((r) => {
        if (r.type !== typeFilter) return false;
        if (!q) return true;
        return (
          r.number.toLowerCase().includes(q) ||
          r.startStopName.toLowerCase().includes(q) ||
          r.finishStopName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (q) {
          const aExact = a.number.toLowerCase() === q ? 0 : a.number.toLowerCase().startsWith(q) ? 1 : 2;
          const bExact = b.number.toLowerCase() === q ? 0 : b.number.toLowerCase().startsWith(q) ? 1 : 2;
          if (aExact !== bExact) return aExact - bExact;
        }
        return a.number.localeCompare(b.number, 'ru', { numeric: true });
      })
      .slice(0, 40);
  }, [catalog, query, typeFilter]);

  const totalMatches = matchingMetroLines.length + matchingSurfaceRoutes.length;
  const isSearchLoading =
    (typeFilter !== 4 && loadingCatalog && catalog.length === 0) ||
    (query.trim().length >= 2 && searching && stops.length === 0);
  const navClass =
    navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet sheet-tall ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      }`}
      style={sheetStyle}
      aria-label="Поиск остановок и маршрутов"
    >
      <div className="sheet-drag-zone" {...dragBind}>
        <div className="sheet-handle" />

        <div className="search-top-bar">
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
          <div className="search-input-wrap">
            <IconSearch size={16} className="search-input-icon" />
            <input
              id="trackbus-search-input"
              ref={inputRef}
              type="search"
              className="search-input"
              placeholder="Поиск"
              aria-label="Поиск маршрута или остановки"
              value={query}
              onFocus={expand}
              onChange={(e) => handleQueryChange(e.target.value)}
              autoComplete="off"
            />
            {query && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => handleQueryChange('')}
                aria-label="Очистить"
              >
                <IconClose size={15} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="icon-action-btn"
            onClick={onClose}
            aria-label="Закрыть поиск"
          >
            <IconClose size={18} />
          </button>
        </div>
      </div>

      {/* Active settlement scope */}
      <div className="search-scope-bar">
        <button
          type="button"
          className="scope-chip"
          onClick={onOpenSettings}
        >
          <IconSettings size={13} />
          <span>
            Регионы: {settlements.map((s) => s.name).join(', ')}
          </span>
        </button>
      </div>

      {/* Transport type filter chips — full names, defaults to Автобусы */}
      <div className="filter-chip-row">
        {ALL_TRANSPORT_TYPES.map((t) => {
          const m = TRANSPORT_META[t];
          const active = typeFilter === t;
          const chipPill = getRoutePillStyle(t, settings.vehicleIconMode);
          return (
            <button
              key={t}
              type="button"
              className={`filter-chip ${active ? 'is-active' : ''}`}
              style={
                active
                  ? {
                      backgroundColor: chipPill.backgroundColor,
                      borderColor: chipPill.borderColor ?? chipPill.backgroundColor,
                      color: chipPill.color,
                    }
                  : undefined
              }
              onClick={() => handleSelectTypeFilter(t)}
            >
              {m.pluralLabel}
            </button>
          );
        })}
      </div>

      <AnimatedSheetBody
        minHeight={240}
        resetScrollKey={typeFilter}
        loading={isSearchLoading}
        preserveHeight={navMode !== 'open'}
      >
        {/* Minsk Metro Lines (3 named lines with official colors) */}
        {typeFilter === 4 && (
          <div
            key="search-cat-metro"
            className={`search-section tab-pane tab-pane-${filterDir}`}
          >
            <div className="section-label">Линии метро</div>
            {matchingMetroLines.length === 0 && (
              <div className="empty-inline">Линии метро по запросу не найдены</div>
            )}
            {matchingMetroLines.map((line, idx) => (
              <div
                key={line.lineId}
                className="search-route-card list-item-enter"
                style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
              >
                <div className="search-route-head">
                  <span
                    className="route-pill is-metro-pill"
                    style={{ backgroundColor: line.color }}
                  >
                    М
                  </span>
                  <span
                    className="search-metro-title"
                    style={{ color: line.color }}
                  >
                    {line.lineName}
                  </span>
                </div>

                <div className="search-route-dirs">
                  {line.directions.map((dir) => {
                    const isFav = favRouteKeys.has(makeFavoriteRouteKey(dir.routeId, 'A'));
                    return (
                      <button
                        key={dir.routeId}
                        type="button"
                        className="dir-pick-btn"
                        onClick={() =>
                          onSelectRoute({
                            routeId: dir.routeId,
                            direction: 'A',
                            number: line.shortName,
                            type: 4,
                            startStopName: dir.startStopName,
                            finishStopName: dir.finishStopName,
                          })
                        }
                      >
                        <RouteEndpoints
                          start={dir.startStopName}
                          finish={dir.finishStopName}
                          accentColor={line.color}
                          size="sm"
                          className="dir-endpoints"
                        />
                        {isFav && <IconStar size={14} className="star-inline" filled />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Matching Surface Routes */}
        {typeFilter !== 4 && (
          <div
            key={`search-cat-${typeFilter}`}
            className={`search-section tab-pane tab-pane-${filterDir}`}
          >
            <div className="section-label">
              {TRANSPORT_META[typeFilter].pluralLabel}{' '}
              {loadingCatalog ? '' : `(${matchingSurfaceRoutes.length})`}
            </div>

            {loadingCatalog && catalog.length === 0 && (
              <div className="skeleton-stack" aria-label="Загрузка каталога маршрутов">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="skeleton-route-card">
                    <div className="skeleton-route-head">
                      <span className="skeleton-pill" />
                      <span className="skeleton-bar short" style={{ width: '28%' }} />
                    </div>
                    <span className="skeleton-bar" style={{ width: '92%' }} />
                    <span className="skeleton-bar" style={{ width: '84%' }} />
                  </div>
                ))}
              </div>
            )}

            {!loadingCatalog && totalMatches === 0 && (
              <div className="empty-inline">Маршруты по запросу не найдены</div>
            )}

            {matchingSurfaceRoutes.map((r, idx) => {
              const pill = getRoutePillStyle(r.type, settings.vehicleIconMode);
              const isFavA = favRouteKeys.has(makeFavoriteRouteKey(r.routeId, 'A'));
              const isFavB = favRouteKeys.has(makeFavoriteRouteKey(r.routeId, 'B'));

              return (
                <div
                  key={r.routeId}
                  className="search-route-card list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                >
                  <div className="search-route-head">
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
                        dangerouslySetInnerHTML={{ __html: getVehicleMiniGlyph(r.type) }}
                      />
                      <span>{r.number}</span>
                    </span>
                  </div>

                  <div className="search-route-dirs">
                    <button
                      type="button"
                      className="dir-pick-btn"
                      onClick={() =>
                        onSelectRoute({
                          routeId: r.routeId,
                          direction: 'A',
                          number: r.number,
                          type: r.type,
                          startStopName: r.startStopName,
                          finishStopName: r.finishStopName,
                        })
                      }
                    >
                      <RouteEndpoints
                        start={r.startStopName}
                        finish={r.finishStopName}
                        accentColor={pill.lineColor}
                        size="sm"
                        className="dir-endpoints"
                      />
                      {isFavA && <IconStar size={14} className="star-inline" filled />}
                    </button>

                    <button
                      type="button"
                      className="dir-pick-btn"
                      onClick={() =>
                        onSelectRoute({
                          routeId: r.routeId,
                          direction: 'B',
                          number: r.number,
                          type: r.type,
                          startStopName: r.finishStopName,
                          finishStopName: r.startStopName,
                        })
                      }
                    >
                      <RouteEndpoints
                        start={r.finishStopName}
                        finish={r.startStopName}
                        accentColor={pill.lineColor}
                        size="sm"
                        className="dir-endpoints"
                      />
                      {isFavB && <IconStar size={14} className="star-inline" filled />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Matching Stops */}
        {query.trim().length >= 2 && (
          <div className="search-section">
            <div className="section-label">
              Остановки {searching ? '' : `(${stops.length})`}
            </div>
            {searching && stops.length === 0 && (
              <div className="skeleton-stack" aria-label="Поиск остановок">
                {Array.from({ length: 3 }).map((_, idx) => (
                  <div key={idx} className="skeleton-row-card">
                    <span className="skeleton-square" />
                    <div className="skeleton-col">
                      <span className="skeleton-bar" style={{ width: `${56 + idx * 11}%` }} />
                      <span className="skeleton-bar short" style={{ width: '42%' }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!searching && stops.length === 0 && (
              <div className="empty-inline">
                В выбранных населённых пунктах остановок не найдено
              </div>
            )}
            {stops.map((st, idx) => {
              const cleanAddr = formatStopAddress(st.Address);
              const isMetro = st.StopType === 2;
              return (
                <button
                  key={st.StopId}
                  type="button"
                  className="search-stop-row list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                  onClick={() => onSelectStop(st)}
                >
                  <span className={`stop-dot-badge ${isMetro ? 'is-metro' : ''}`}>
                    {isMetro ? (
                      <IconMinskMetro
                        size={26}
                        color={resolveMetroStationLine(st.StopName)?.color}
                      />
                    ) : favStopIds.has(st.StopId) ? (
                      <IconStar size={14} filled />
                    ) : (
                      <IconStopShelter size={15} />
                    )}
                  </span>
                  <div className="search-stop-text">
                    <div className="search-stop-name">{st.StopName}</div>
                    {cleanAddr && (
                      <div className="search-stop-addr">{cleanAddr}</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Matching Addresses */}
        {addresses.length > 0 && (
          <div className="search-section">
            <div className="section-label">Адреса и места</div>
            {addresses.map((addr, idx) => (
              <button
                key={addr.id}
                type="button"
                className="search-stop-row list-item-enter"
                style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                onClick={() => onSelectPlace(addr)}
              >
                <span className="stop-dot-badge is-place">
                  <IconPin size={14} />
                </span>
                <div className="search-stop-text">
                  <div className="search-stop-name">{addr.name}</div>
                  <div className="search-stop-addr">{addr.label}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </AnimatedSheetBody>
    </section>
  );
}
