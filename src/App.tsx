import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { IconBookmark, IconSearch, IconSettings } from './components/Icons';
import { triggerHaptic } from './utils/haptics';
import {
  registerNativeBackHandler,
  setNativeBackInterceptEnabled,
  syncNativeTheme,
} from './utils/nativeBridge';
import { formatStopAddress } from './types/transport';
import type {
  ApiStop,
  ApiVehicle,
  AppSettings,
  FavoriteRoute,
  FavoriteStop,
  RouteDirection,
  SearchAddressHit,
  SelectedRouteState,
  TransportType,
} from './types/transport';
import {
  loadFavoriteRoutes,
  loadFavoriteStops,
  loadSettings,
  saveFavoriteRoutes,
  saveFavoriteStops,
  saveSettings,
} from './utils/storage';
import type { ResolvedTheme } from './utils/mapStyles';
import {
  TransportMap,
  type MapCameraCommand,
  type MapCameraSnapshot,
} from './components/TransportMap';
import { StopSheet, type StopTab } from './components/StopSheet';
import { RailStationSheet, RailThreadSheet } from './components/RailSheets';
import { RouteSheet } from './components/RouteSheet';
import { SearchSheet } from './components/SearchSheet';
import { FavoritesSheet } from './components/FavoritesSheet';
import { SettingsSheet } from './components/SettingsSheet';
import { type SheetNavMode } from './components/SheetMotion';
import { RAIL_STOP_TYPE, type RailDeparture } from './types/rail';
import { refreshBelarusPlaces } from './api/transportApi';

type ActiveOverlay =
  | { kind: 'none' }
  | { kind: 'search' }
  | { kind: 'favorites' }
  | { kind: 'settings' }
  | { kind: 'stop'; stop: ApiStop }
  | { kind: 'railThread'; stop: ApiStop; departure: RailDeparture }
  | { kind: 'route'; route: SelectedRouteState; vehicle: ApiVehicle | null };

interface HistoryEntry {
  overlay: Exclude<ActiveOverlay, { kind: 'none' }>;
  highlightedVehicleId: string | null;
  camera: MapCameraSnapshot | null;
}

const MAX_HISTORY_DEPTH = 12;

function isSameOverlay(a: ActiveOverlay, b: ActiveOverlay): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'stop' && b.kind === 'stop') {
    return a.stop.StopId === b.stop.StopId;
  }
  if (a.kind === 'railThread' && b.kind === 'railThread') {
    return a.departure.uid === b.departure.uid && a.departure.departure === b.departure.departure;
  }
  if (a.kind === 'route' && b.kind === 'route') {
    return (
      a.route.routeId === b.route.routeId &&
      a.route.direction === b.route.direction &&
      (a.vehicle?.VehicleId ?? null) === (b.vehicle?.VehicleId ?? null)
    );
  }
  return true;
}

function getSystemDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);
  const systemDarkRef = useRef<boolean>(systemDark);
  systemDarkRef.current = systemDark;
  const themeModeRef = useRef(settings.themeMode);
  themeModeRef.current = settings.themeMode;
  const skipThemeTransitionRef = useRef(false);
  const [favoriteStops, setFavoriteStops] = useState<FavoriteStop[]>(() =>
    loadFavoriteStops()
  );
  const [favoriteRoutes, setFavoriteRoutes] = useState<FavoriteRoute[]>(() =>
    loadFavoriteRoutes()
  );

  const [overlay, setOverlay] = useState<ActiveOverlay>({ kind: 'none' });
  const overlayRef = useRef<ActiveOverlay>(overlay);
  overlayRef.current = overlay;

  const [navMode, setNavMode] = useState<SheetNavMode>('open');
  const [canGoBack, setCanGoBack] = useState(false);
  const historyRef = useRef<HistoryEntry[]>([]);
  const searchDraftRef = useRef<{ query: string; typeFilter: TransportType }>({
    query: '',
    typeFilter: 0,
  });
  const stopTabByIdRef = useRef<Map<string, StopTab>>(new Map());

  const [sheetExpandSeq, setSheetExpandSeq] = useState(0);
  const [sheetMidSeq, setSheetMidSeq] = useState(0);
  const [isClosing, setIsClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const [highlightedVehicleId, setHighlightedVehicleId] = useState<string | null>(
    null
  );
  const highlightedVehicleIdRef = useRef<string | null>(highlightedVehicleId);
  highlightedVehicleIdRef.current = highlightedVehicleId;

  const [activeRouteVehiclesCount, setActiveRouteVehiclesCount] = useState(0);
  const subBackRef = useRef<(() => boolean) | null>(null);
  const dockRef = useRef<HTMLElement | null>(null);
  const [cameraCommand, setCameraCommand] = useState<MapCameraCommand | null>(null);
  const cameraSeqRef = useRef(0);
  const cameraSnapshotRef = useRef<(() => MapCameraSnapshot | null) | null>(null);

  const restoreCamera = useCallback((snapshot: MapCameraSnapshot) => {
    cameraSeqRef.current += 1;
    setCameraCommand({
      id: cameraSeqRef.current,
      kind: 'restore',
      snapshot,
    });
  }, []);

  const openOverlay = useCallback(
    (
      next: Exclude<ActiveOverlay, { kind: 'none' }>,
      opts?: { replace?: boolean; nextHighlight?: string | null }
    ) => {
      const wasClosing = closeTimerRef.current !== null;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setIsClosing(false);
      setSheetExpandSeq((s) => s + 1);

      const cur = overlayRef.current;
      if (cur.kind !== 'route' || next.kind !== 'route' || cur.route.routeId !== next.route.routeId) {
        setActiveRouteVehiclesCount(0);
      }

      if (cur.kind === 'none' || wasClosing) {
        historyRef.current = [];
        setCanGoBack(false);
        setNavMode('open');
      } else if (isSameOverlay(cur, next)) {
        // Re-tapping the identical overlay only expands it without pushing a redundant slide transition
        setNavMode('open');
      } else if (opts?.replace) {
        setNavMode('push');
      } else {
        const snapshot = cameraSnapshotRef.current?.() ?? null;
        historyRef.current.push({
          overlay: cur,
          highlightedVehicleId: highlightedVehicleIdRef.current,
          camera: snapshot,
        });
        if (historyRef.current.length > MAX_HISTORY_DEPTH) {
          historyRef.current.shift();
        }
        setCanGoBack(true);
        setNavMode('push');
      }

      if (opts?.nextHighlight !== undefined) {
        setHighlightedVehicleId(opts.nextHighlight);
      }
      setOverlay(next);
    },
    []
  );

  const closeOverlay = useCallback((clearHighlight = false) => {
    if (clearHighlight) {
      setHighlightedVehicleId(null);
    }
    if (closeTimerRef.current !== null) return;
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      historyRef.current = [];
      setCanGoBack(false);
      searchDraftRef.current = { query: '', typeFilter: 0 };
      stopTabByIdRef.current.clear();
      setActiveRouteVehiclesCount(0);
      if (clearHighlight) setHighlightedVehicleId(null);
      setOverlay({ kind: 'none' });
      setIsClosing(false);
    }, 260);
  }, []);

  const goBackOverlay = useCallback(() => {
    const prev = historyRef.current.pop();
    if (!prev) {
      closeOverlay(overlayRef.current.kind === 'route');
      return;
    }

    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setIsClosing(false);
    setCanGoBack(historyRef.current.length > 0);
    setNavMode('pop');
    setSheetExpandSeq((s) => s + 1);
    const cur = overlayRef.current;
    if (cur.kind !== 'route' || prev.overlay.kind !== 'route' || cur.route.routeId !== prev.overlay.route.routeId) {
      setActiveRouteVehiclesCount(0);
    }
    setHighlightedVehicleId(prev.highlightedVehicleId);
    setOverlay(prev.overlay);

    if (prev.camera) {
      restoreCamera(prev.camera);
    }
  }, [closeOverlay, restoreCamera]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (overlay.kind === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (subBackRef.current?.()) {
          e.preventDefault();
          return;
        }
        closeOverlay(overlay.kind === 'route');
      } else if (e.altKey && e.key === 'ArrowLeft') {
        if (subBackRef.current?.()) {
          e.preventDefault();
          return;
        }
        if (historyRef.current.length > 0) {
          e.preventDefault();
          goBackOverlay();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlay.kind, closeOverlay, goBackOverlay]);

  // Refresh all 126 Belarus settlements from the relay directory in background (24h cache)
  useEffect(() => {
    void refreshBelarusPlaces();
  }, []);

  // Wire Android hardware back button / predictive back gesture
  useEffect(() => {
    return registerNativeBackHandler(() => {
      if (overlayRef.current.kind === 'none') return false;
      if (subBackRef.current?.()) return true;
      if (historyRef.current.length > 0) {
        goBackOverlay();
        return true;
      }
      closeOverlay(overlayRef.current.kind === 'route');
      return true;
    });
  }, [closeOverlay, goBackOverlay]);

  useEffect(() => {
    setNativeBackInterceptEnabled(overlay.kind !== 'none');
  }, [overlay.kind]);

  // Follow device dark/light theme automatically when themeMode === 'system'
  // Guarded against iOS UIKit background App Switcher dual-appearance snapshots flipping prefers-color-scheme while hidden
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    let pendingTimer: number | null = null;
    const clearPending = () => {
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer);
        pendingTimer = null;
      }
    };
    const scheduleSync = (delayMs: number, isResume: boolean) => {
      clearPending();
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        if (document.hidden) return;
        const nextDark = mq.matches;
        if (nextDark !== systemDarkRef.current) {
          if (isResume && themeModeRef.current === 'system') {
            skipThemeTransitionRef.current = true;
          }
          setSystemDark(nextDark);
        }
      }, delayMs);
    };
    const onChange = () => {
      clearPending();
      if (document.hidden) return;
      scheduleSync(150, false);
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        clearPending();
      } else {
        scheduleSync(80, true);
      }
    };
    const onPageShow = () => {
      if (!document.hidden) {
        scheduleSync(80, true);
      }
    };
    if (!document.hidden && mq.matches !== systemDarkRef.current) {
      setSystemDark(mq.matches);
    }
    mq.addEventListener('change', onChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      clearPending();
      mq.removeEventListener('change', onChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  const resolvedTheme: ResolvedTheme =
    settings.themeMode === 'system'
      ? systemDark
        ? 'dark'
        : 'light'
      : settings.themeMode;

  const prevThemeRef = useRef<ResolvedTheme | null>(null);

  // Apply resolved theme to document root & browser chrome meta tags with smooth UI cross-fade
  useEffect(() => {
    const root = document.documentElement;
    const skipTransition = skipThemeTransitionRef.current;
    skipThemeTransitionRef.current = false;
    let themeTimer: number | null = null;
    if (
      prevThemeRef.current !== null &&
      prevThemeRef.current !== resolvedTheme &&
      !document.hidden &&
      !skipTransition
    ) {
      root.classList.add('is-theme-switching');
      themeTimer = window.setTimeout(() => {
        root.classList.remove('is-theme-switching');
      }, 380);
    } else {
      root.classList.remove('is-theme-switching');
    }
    prevThemeRef.current = resolvedTheme;
    root.dataset.theme = resolvedTheme;
    root.style.colorScheme = resolvedTheme;
    root.style.backgroundColor = resolvedTheme === 'dark' ? '#141416' : '#f2efe9';
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    metas.forEach((meta) => {
      meta.setAttribute('content', resolvedTheme === 'dark' ? '#141416' : '#F6F7F8');
    });
    return () => {
      if (themeTimer !== null) {
        window.clearTimeout(themeTimer);
        root.classList.remove('is-theme-switching');
      }
    };
  }, [resolvedTheme]);

  useEffect(() => {
    syncNativeTheme(resolvedTheme, settings.themeMode);
  }, [resolvedTheme, settings.themeMode]);

  const focusPoint = useCallback(
    (lng: number, lat: number, opts?: { minZoom?: number; exactZoom?: number }) => {
      cameraSeqRef.current += 1;
      setCameraCommand({
        id: cameraSeqRef.current,
        kind: 'focus',
        lng,
        lat,
        minZoom: opts?.minZoom,
        exactZoom: opts?.exactZoom,
      });
    },
    []
  );

  const triggerFitRoute = useCallback(() => {
    cameraSeqRef.current += 1;
    setCameraCommand({ id: cameraSeqRef.current, kind: 'fitRoute' });
  }, []);

  // Persist state to localStorage
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveFavoriteStops(favoriteStops);
  }, [favoriteStops]);

  useEffect(() => {
    saveFavoriteRoutes(favoriteRoutes);
  }, [favoriteRoutes]);

  const handleToggleFavoriteStop = useCallback((stop: ApiStop) => {
    setFavoriteStops((prev) => {
      const exists = prev.some((s) => s.stopId === stop.StopId);
      if (exists) return prev.filter((s) => s.stopId !== stop.StopId);
      return [
        {
          stopId: stop.StopId,
          stopName: stop.StopName,
          address: formatStopAddress(stop.Address),
          lat: stop.Point.Latitude,
          lng: stop.Point.Longitude,
          bearing: stop.Bearing || 0,
          stopType: stop.StopType,
        },
        ...prev,
      ];
    });
  }, []);

  const handleToggleFavoriteRoute = useCallback((fav: FavoriteRoute) => {
    setFavoriteRoutes((prev) => {
      const exists = prev.some((r) => r.key === fav.key);
      if (exists) return prev.filter((r) => r.key !== fav.key);
      return [fav, ...prev];
    });
  }, []);

  // Clicking a stop on the map: pan gently without changing zoom (never unzoom!)
  const handleSelectStopFromMap = useCallback(
    (stop: ApiStop) => {
      openOverlay({ kind: 'stop', stop }, { nextHighlight: null });
      focusPoint(stop.Point.Longitude, stop.Point.Latitude);
    },
    [focusPoint, openOverlay]
  );

  // Selecting a stop from Search / Favorites / Route timeline: zoom IN if zoomed far out, NEVER unzoom
  const handleSelectStopFromList = useCallback(
    (stop: ApiStop) => {
      openOverlay({ kind: 'stop', stop }, { nextHighlight: null });
      focusPoint(stop.Point.Longitude, stop.Point.Latitude, { minZoom: 15.4 });
    },
    [focusPoint, openOverlay]
  );

  const handleOpenRoute = useCallback(
    (route: SelectedRouteState, focusVehicleId?: string) => {
      openOverlay(
        { kind: 'route', route, vehicle: null },
        { nextHighlight: focusVehicleId ?? null }
      );
    },
    [openOverlay]
  );

  const handleSelectVehicle = useCallback(
    (vehicle: ApiVehicle, resolvedDir: RouteDirection) => {
      openOverlay(
        {
          kind: 'route',
          route: {
            routeId: String(vehicle.RouteId),
            direction: resolvedDir,
            number: String(vehicle.Number),
            type: vehicle.Type,
          },
          vehicle,
        },
        { nextHighlight: String(vehicle.VehicleId) }
      );
    },
    [openOverlay]
  );

  const handleSelectPlace = useCallback(
    (place: SearchAddressHit) => {
      closeOverlay();
      focusPoint(place.lng, place.lat, { minZoom: 15.4 });
    },
    [closeOverlay, focusPoint]
  );

  const handleMapBlankClick = useCallback(() => {
    if (overlayRef.current.kind === 'none') return;
    triggerHaptic('light');
    closeOverlay(true);
  }, [closeOverlay]);

  const handleMapInteractStart = useCallback(() => {
    if (overlayRef.current.kind === 'none') return;
    setSheetMidSeq((s) => s + 1);
  }, []);

  const [iosBlurSettled, setIosBlurSettled] = useState(false);

  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setIosBlurSettled(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, []);

  const selectedRoute = overlay.kind === 'route' ? overlay.route : null;
  const totalFavs = favoriteStops.length + favoriteRoutes.length;
  const dockHidden = overlay.kind !== 'none' && !isClosing;

  useEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    if (dockHidden && dock.contains(document.activeElement)) {
      (document.activeElement as HTMLElement | null)?.blur();
    }
    (dock as HTMLElement & { inert?: boolean }).inert = dockHidden;
  }, [dockHidden]);

  return (
    <>
      <div
        className={`ios-pwa-blur-guard ${iosBlurSettled ? 'is-settled' : ''}`}
        aria-hidden="true"
      />
      <main className="app-shell">
        <h1 className="sr-only">trackBus: карта общественного транспорта Беларуси</h1>

        <TransportMap
          settings={settings}
          resolvedTheme={resolvedTheme}
          favoriteStops={favoriteStops}
          favoriteRoutes={favoriteRoutes}
          selectedRoute={selectedRoute}
          highlightedVehicleId={highlightedVehicleId}
          cameraCommand={cameraCommand}
          cameraSnapshotRef={cameraSnapshotRef}
          onSelectStop={handleSelectStopFromMap}
          onSelectVehicle={handleSelectVehicle}
          onActiveRouteVehiclesCount={setActiveRouteVehiclesCount}
          onMapBlankClick={handleMapBlankClick}
          onMapInteractStart={handleMapInteractStart}
        />

        {/* Bottom Floating Mobile Dock (smoothly fades out while a sheet is open) */}
        <nav
          ref={dockRef}
          className={`floating-dock ${dockHidden ? 'is-hidden' : ''}`}
          aria-label="Основная навигация"
          aria-hidden={dockHidden}
        >
          <button
            type="button"
            className="dock-search-btn"
            tabIndex={dockHidden ? -1 : 0}
            aria-label="Поиск"
            onClick={() => {
              triggerHaptic('selection');
              flushSync(() => {
                openOverlay({ kind: 'search' });
              });
              const input = document.getElementById(
                'trackbus-search-input'
              ) as HTMLInputElement | null;
              input?.focus({ preventScroll: true });
            }}
          >
            <IconSearch size={18} />
            <span>Поиск</span>
          </button>

          <button
            type="button"
            className="dock-icon-btn"
            tabIndex={dockHidden ? -1 : 0}
            onClick={() => {
              triggerHaptic('selection');
              openOverlay({ kind: 'favorites' });
            }}
            aria-label="Закладки"
          >
            <IconBookmark size={19} />
            {totalFavs > 0 && <span className="dock-badge">{totalFavs}</span>}
          </button>

          <button
            type="button"
            className="dock-icon-btn"
            tabIndex={dockHidden ? -1 : 0}
            onClick={() => {
              triggerHaptic('selection');
              openOverlay({ kind: 'settings' });
            }}
            aria-label="Настройки"
          >
            <IconSettings size={19} />
          </button>
        </nav>

        {/* Active Bottom Sheet */}
        {overlay.kind === 'stop' && overlay.stop.StopType === RAIL_STOP_TYPE && (
          <RailStationSheet
            key={overlay.stop.StopId}
            stop={overlay.stop}
            isFavorite={favoriteStops.some((s) => s.stopId === overlay.stop.StopId)}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            mapInteractSignal={sheetMidSeq}
            navMode={navMode}
            canGoBack={canGoBack}
            onBack={goBackOverlay}
            onToggleFavoriteStop={handleToggleFavoriteStop}
            onOpenThread={(stop, departure) => openOverlay({ kind: 'railThread', stop, departure })}
            onClose={() => closeOverlay()}
          />
        )}

        {overlay.kind === 'railThread' && (
          <RailThreadSheet
            key={`${overlay.departure.uid}-${overlay.departure.departure}`}
            stop={overlay.stop}
            departure={overlay.departure}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            mapInteractSignal={sheetMidSeq}
            navMode={navMode}
            canGoBack={canGoBack}
            onBack={goBackOverlay}
            onSelectStation={handleSelectStopFromList}
            onClose={() => closeOverlay()}
          />
        )}

        {overlay.kind === 'stop' && overlay.stop.StopType !== RAIL_STOP_TYPE && (
          <StopSheet
            key={overlay.stop.StopId}
            stop={overlay.stop}
            enabledTypes={settings.enabledTypes}
            vehicleIconMode={settings.vehicleIconMode}
            isFavorite={favoriteStops.some((s) => s.stopId === overlay.stop.StopId)}
            favoriteRoutes={favoriteRoutes}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            mapInteractSignal={sheetMidSeq}
            navMode={navMode}
            canGoBack={canGoBack}
            subBackRef={subBackRef}
            initialTab={stopTabByIdRef.current.get(overlay.stop.StopId) ?? 'scoreboard'}
            onTabChange={(t) => stopTabByIdRef.current.set(overlay.stop.StopId, t)}
            onBack={goBackOverlay}
            onToggleFavoriteStop={handleToggleFavoriteStop}
            onToggleFavoriteRoute={handleToggleFavoriteRoute}
            onOpenRoute={handleOpenRoute}
            onSelectStop={handleSelectStopFromList}
            onClose={() => closeOverlay()}
          />
        )}

        {overlay.kind === 'route' && (
          <RouteSheet
            key="route-sheet"
            route={overlay.route}
            activeVehicle={overlay.vehicle}
            liveVehiclesCount={activeRouteVehiclesCount}
            vehicleIconMode={settings.vehicleIconMode}
            showLowFloorBadge={settings.showLowFloorBadge}
            showPaymentBadge={settings.showPaymentBadge}
            showGpsAgeBadge={settings.showGpsAgeBadge}
            favoriteRoutes={favoriteRoutes}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            mapInteractSignal={sheetMidSeq}
            navMode={navMode}
            canGoBack={canGoBack}
            onBack={goBackOverlay}
            onSwitchDirection={(nextRoute) =>
              openOverlay(
                { kind: 'route', route: nextRoute, vehicle: null },
                { replace: true, nextHighlight: null }
              )
            }
            onToggleFavoriteRoute={handleToggleFavoriteRoute}
            onSelectStopFromRoute={handleSelectStopFromList}
            onShowFullRoute={triggerFitRoute}
            onClose={() => closeOverlay(true)}
          />
        )}

        {overlay.kind === 'search' && (
          <SearchSheet
            settings={settings}
            favoriteStops={favoriteStops}
            favoriteRoutes={favoriteRoutes}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            mapInteractSignal={sheetMidSeq}
            navMode={navMode}
            canGoBack={canGoBack}
            initialQuery={searchDraftRef.current.query}
            initialTypeFilter={searchDraftRef.current.typeFilter}
            onDraftChange={(q, tf) => {
              searchDraftRef.current = { query: q, typeFilter: tf };
            }}
            onBack={goBackOverlay}
            onSelectStop={handleSelectStopFromList}
            onSelectRoute={(r) => handleOpenRoute(r)}
            onSelectPlace={handleSelectPlace}
            onOpenSettings={() => openOverlay({ kind: 'settings' })}
            onClose={() => closeOverlay()}
          />
        )}

        {overlay.kind === 'favorites' && (
          <FavoritesSheet
            favoriteStops={favoriteStops}
            favoriteRoutes={favoriteRoutes}
            enabledTypes={settings.enabledTypes}
            vehicleIconMode={settings.vehicleIconMode}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            mapInteractSignal={sheetMidSeq}
            navMode={navMode}
            canGoBack={canGoBack}
            onBack={goBackOverlay}
            onSelectStop={handleSelectStopFromList}
            onSelectRoute={(r) => handleOpenRoute(r)}
            onRemoveStop={(stopId) =>
              setFavoriteStops((prev) => prev.filter((s) => s.stopId !== stopId))
            }
            onRemoveRoute={(key) =>
              setFavoriteRoutes((prev) => prev.filter((r) => r.key !== key))
            }
            onClose={() => closeOverlay()}
          />
        )}

        {overlay.kind === 'settings' && (
          <SettingsSheet
            settings={settings}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            mapInteractSignal={sheetMidSeq}
            navMode={navMode}
            canGoBack={canGoBack}
            onBack={goBackOverlay}
            onChangeSettings={setSettings}
            onJumpToSettlement={(lng, lat, zoom) =>
              focusPoint(lng, lat, { exactZoom: zoom })
            }
            onClose={() => closeOverlay()}
          />
        )}
      </main>
    </>
  );
}
