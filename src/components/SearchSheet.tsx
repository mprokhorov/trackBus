import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  IconBack,
  IconClose,
  IconMinskMetro,
  IconPin,
  IconSearch,
  IconSettings,
  IconBookmark,
  IconStopShelter,
  IconTrain,
} from './Icons';
import { RouteEndpoints } from './RouteEndpoints';
import { RoutePill } from './RoutePill';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
import { InAppScrollX } from './InAppScroll';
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
  getCachedStopServedTypes,
  searchStopsAndPlaces,
  searchSyncedStopsLocally,
} from '../api/transportApi';
import { getRailStations } from '../api/railApi';
import { RAIL_STOP_TYPE, railStationToStop, type RailStation } from '../types/rail';
import {
  SETTLEMENTS_UPDATED_EVENT,
  getSelectedSettlements,
} from '../data/settlements';
import {
  MINSK_METRO_LINES,
  getMetroLineCssVars,
  getMetroStationTransfers,
  getRoutePillStyle,
} from '../data/minskMetro';
import { loadCachedCatalog, saveCachedCatalog } from '../utils/storage';
import { triggerHaptic } from '../utils/haptics';

interface SearchSheetProps {
  settings: AppSettings;
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  closing?: boolean;
  expandSignal?: number;
  mapInteractSignal?: number;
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
  mapInteractSignal,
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
  const enabledTypesOrdered = useMemo(() => {
    const filtered = ALL_TRANSPORT_TYPES.filter((t) => settings.enabledTypes.includes(t));
    return filtered.length > 0 ? filtered : ALL_TRANSPORT_TYPES;
  }, [settings.enabledTypes]);

  const [query, setQuery] = useState(initialQuery);
  const [typeFilter, setTypeFilter] = useState<TransportType>(() =>
    enabledTypesOrdered.includes(initialTypeFilter)
      ? initialTypeFilter
      : enabledTypesOrdered[0]
  );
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
  const [railStations, setRailStations] = useState<RailStation[]>([]);
  const [loadingRail, setLoadingRail] = useState(false);
  const [railError, setRailError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabledTypesOrdered.includes(typeFilter)) {
      const next = enabledTypesOrdered[0];
      setTypeFilter(next);
      onDraftChange?.(query, next);
    }
  }, [enabledTypesOrdered, typeFilter, query, onDraftChange]);

  useEffect(() => {
    if (typeFilter !== RAIL_STOP_TYPE || railStations.length > 0) return;
    const ac = new AbortController();
    setLoadingRail(true);
    setRailError(null);
    getRailStations()
      .then((res) => {
        if (!ac.signal.aborted) setRailStations(res.stations);
      })
      .catch((err) => {
        if (!ac.signal.aborted) {
          const msg = err instanceof Error ? err.message : String(err);
          setRailError(
            msg === 'RAIL_NOT_CONFIGURED'
              ? 'Ключ Яндекс Расписаний не настроен на сервере.'
              : 'Не удалось загрузить список станций БЖД.'
          );
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingRail(false);
      });
    return () => ac.abort();
  }, [typeFilter, railStations.length]);

  const [placesRev, setPlacesRev] = useState(0);

  useEffect(() => {
    const onPlaces = () => setPlacesRev((v) => v + 1);
    window.addEventListener(SETTLEMENTS_UPDATED_EVENT, onPlaces);
    return () => window.removeEventListener(SETTLEMENTS_UPDATED_EVENT, onPlaces);
  }, []);

  const settlements = useMemo(() => {
    void placesRev;
    return getSelectedSettlements(settings.selectedSettlementIds);
  }, [settings.selectedSettlementIds, placesRev]);

  const filteredRailStations = useMemo(() => {
    if (typeFilter !== RAIL_STOP_TYPE) return [];
    const q = query.trim().toLowerCase();
    const list = q
      ? railStations.filter(
          (st) =>
            st.title.toLowerCase().includes(q) ||
            st.settlement.toLowerCase().includes(q) ||
            st.region.toLowerCase().includes(q)
        )
      : [...railStations].sort((a, b) => {
          if (settlements.length === 0) return a.title.localeCompare(b.title, 'ru');
          const dist = (st: RailStation) =>
            Math.min(
              ...settlements.map((c) => {
                const dLat = st.lat - c.center[1];
                const dLng = (st.lng - c.center[0]) * 0.6;
                return dLat * dLat + dLng * dLng;
              })
            );
          return dist(a) - dist(b);
        });
    return list.slice(0, 60);
  }, [typeFilter, query, railStations, settlements]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const { sheetRef, detent, isCollapsed, isExpanded, expand, sheetStyle, dragBind } =
    useSheetDragClose(onClose, expandSignal, closing, {
      initialDetent: 'full',
      mapInteractSignal,
    });

  const handleQueryChange = (nextQ: string) => {
    setQuery(nextQ);
    onDraftChange?.(nextQ, typeFilter);
  };

  const handleSelectTypeFilter = (next: TransportType) => {
    if (next === typeFilter) return;
    triggerHaptic('selection');
    setFilterDir(
      enabledTypesOrdered.indexOf(next) > enabledTypesOrdered.indexOf(typeFilter)
        ? 'right'
        : 'left'
    );
    setTypeFilter(next);
    onDraftChange?.(query, next);
  };

  const hasMinskSelected = useMemo(
    () =>
      settings.selectedSettlementIds.includes('100') ||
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

  const settlementKey = settings.selectedSettlementIds.join(',');
  // Load or fetch route catalog for selected settlements automatically in background
  useEffect(() => {
    const cached = loadCachedCatalog(settings.selectedSettlementIds);
    if (cached && cached.length > 0) {
      setCatalog(cached);
      setLoadingCatalog(false);
      return;
    }
    const ac = new AbortController();
    setCatalog([]);
    setLoadingCatalog(true);
    fetchSettlementsRouteCatalog(settlements, ac.signal)
      .then((list) => {
        if (ac.signal.aborted) return;
        if (list.length > 0) {
          setCatalog(list);
          saveCachedCatalog(settings.selectedSettlementIds, list);
        } else {
          const stale = loadCachedCatalog(settings.selectedSettlementIds, true);
          if (stale && stale.length > 0) setCatalog(stale);
        }
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        const stale = loadCachedCatalog(settings.selectedSettlementIds, true);
        if (stale && stale.length > 0) setCatalog(stale);
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingCatalog(false);
      });
    return () => {
      ac.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settlementKey, placesRev]);

  // Debounced stop & place search (instant local synced stops + remote Pelias/API merge; skipped on Rail tab)
  useEffect(() => {
    const q = query.trim();
    if (typeFilter === RAIL_STOP_TYPE || q.length < 2) {
      setStops([]);
      setAddresses([]);
      setSearching(false);
      return;
    }

    const localStops = searchSyncedStopsLocally(q, settlements, 30);
    setStops(localStops);

    const ac = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchStopsAndPlaces(q, settlements, ac.signal);
        if (!ac.signal.aborted) {
          const seen = new Set<string>();
          const merged: ApiStop[] = [];
          for (const st of localStops) {
            const sid = String(st.StopId);
            if (!seen.has(sid)) {
              seen.add(sid);
              merged.push(st);
            }
          }
          for (const st of res.stops) {
            const sid = String(st.StopId);
            if (!seen.has(sid)) {
              seen.add(sid);
              merged.push(st);
            }
          }
          setStops(merged);
          setAddresses(res.addresses);
        }
      } catch {
        if (!ac.signal.aborted) {
          setStops(localStops);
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
  }, [query, settlements, typeFilter]);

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

  // Surface transport routes filtered by selected transport category (all routes, no 40-item cap)
  const matchingSurfaceRoutes = useMemo(() => {
    if (typeFilter === 4 || typeFilter === RAIL_STOP_TYPE) return [];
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
      });
  }, [catalog, query, typeFilter]);

  const visibleStops = useMemo(() => {
    const enabledSet = new Set(settings.enabledTypes);
    const hasGround = [0, 1, 2, 3].some((t) => enabledSet.has(t as TransportType));
    return stops.filter((st) => {
      if (st.StopType === 2) return enabledSet.has(4);
      if (!hasGround) return false;
      const served = getCachedStopServedTypes(String(st.StopId));
      if (served) {
        for (const t of served) {
          if (enabledSet.has(t)) return true;
        }
        return false;
      }
      return true;
    });
  }, [stops, settings.enabledTypes]);

  const totalMatches = matchingMetroLines.length + matchingSurfaceRoutes.length;
  const navClass =
    navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet sheet-tall ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      } ${isExpanded ? 'is-expanded' : ''}`}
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
                onClick={() => {
                  triggerHaptic('light');
                  handleQueryChange('');
                }}
                aria-label="Очистить"
              >
                <IconClose size={15} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="icon-action-btn"
            onClick={() => {
              triggerHaptic('light');
              onClose();
            }}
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
          onClick={() => {
            triggerHaptic('selection');
            onOpenSettings();
          }}
        >
          <IconSettings size={13} />
          <span>
            Регионы: {settlements.map((s) => s.name).join(', ')}
          </span>
        </button>
      </div>

      {/* Transport type filter chips — only enabled transport types */}
      <InAppScrollX className="filter-chip-scroll-wrap" scrollerClassName="filter-chip-row">
        {enabledTypesOrdered.map((t) => {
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
      </InAppScrollX>

      <AnimatedSheetBody
        resetScrollKey={typeFilter}
        detent={detent}
        onSwipeX={(dir) => {
          const idx = enabledTypesOrdered.indexOf(typeFilter);
          const nextIdx = idx + (dir === 'next' ? 1 : -1);
          if (nextIdx >= 0 && nextIdx < enabledTypesOrdered.length) {
            handleSelectTypeFilter(enabledTypesOrdered[nextIdx]);
          }
        }}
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
                    className="search-metro-title metro-line-accent"
                    style={getMetroLineCssVars(line)}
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
                        {isFav && <IconBookmark size={14} className="star-inline" filled />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Matching Surface Routes */}
        {typeFilter !== 4 && typeFilter !== RAIL_STOP_TYPE && (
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
                    <RoutePill type={r.type} number={r.number} pill={pill} />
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
                      {isFavA && <IconBookmark size={14} className="star-inline" filled />}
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
                      {isFavB && <IconBookmark size={14} className="star-inline" filled />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Belarus Railway stations when Электрички tab is active */}
        {typeFilter === RAIL_STOP_TYPE && (
          <div
            key="search-cat-rail"
            className={`search-section tab-pane tab-pane-${filterDir}`}
          >
            <div className="section-label">
              Станции и о.п. БЖД {loadingRail ? '' : `(${filteredRailStations.length})`}
            </div>
            {loadingRail && (
              <div className="skeleton-stack" aria-label="Загрузка станций БЖД">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="skeleton-row-card">
                    <span className="skeleton-square" />
                    <div className="skeleton-col">
                      <span className="skeleton-bar" style={{ width: `${55 + idx * 10}%` }} />
                      <span className="skeleton-bar short" style={{ width: '40%' }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {railError && <div className="empty-inline">{railError}</div>}
            {!loadingRail && !railError && filteredRailStations.length === 0 && (
              <div className="empty-inline">Станции не найдены</div>
            )}
            {filteredRailStations.map((st, idx) => {
              const stop = railStationToStop(st);
              const cleanAddr = formatStopAddress(stop.Address);
              const isFav = favStopIds.has(st.id);
              return (
                <button
                  key={st.id}
                  type="button"
                  className="search-stop-row list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                  onClick={() => {
                    triggerHaptic('selection');
                    onSelectStop(stop);
                  }}
                >
                  <span className="stop-dot-badge is-rail">
                    <IconTrain size={16} />
                  </span>
                  <div className="search-stop-text">
                    <div className="search-stop-name">{st.title}</div>
                    {cleanAddr && <div className="search-stop-addr">{cleanAddr}</div>}
                  </div>
                  {isFav && <IconBookmark size={14} className="star-inline" filled />}
                </button>
              );
            })}
          </div>
        )}

        {/* Matching Stops */}
        {typeFilter !== RAIL_STOP_TYPE && query.trim().length >= 2 && (
          <div className="search-section">
            <div className="section-label">
              Остановки {searching ? '' : `(${visibleStops.length})`}
            </div>
            {searching && visibleStops.length === 0 && (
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
            {!searching && visibleStops.length === 0 && (
              <div className="empty-inline">
                В выбранных населённых пунктах остановок не найдено
              </div>
            )}
            {visibleStops.map((st, idx) => {
              const cleanAddr = formatStopAddress(st.Address);
              const isMetro = st.StopType === 2;
              const transfers = isMetro ? getMetroStationTransfers(st.StopName) : [];
              return (
                <button
                  key={st.StopId}
                  type="button"
                  className="search-stop-row list-item-enter"
                  style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                  onClick={() => {
                    triggerHaptic('selection');
                    onSelectStop(st);
                  }}
                >
                  <span className={`stop-dot-badge ${isMetro ? 'is-metro' : ''}`}>
                    {isMetro ? (
                      <IconMinskMetro size={26} />
                    ) : favStopIds.has(st.StopId) ? (
                      <IconBookmark size={14} filled />
                    ) : (
                      <IconStopShelter size={15} />
                    )}
                  </span>
                  <div className="search-stop-text">
                    <div className="search-stop-name">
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
                    </div>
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
