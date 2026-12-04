import { useCallback, useEffect, useRef, useState } from 'react';
import { IconSearch, IconSettings, IconStar } from './components/Icons';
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
import { TransportMap, type MapCameraCommand } from './components/TransportMap';
import { StopSheet } from './components/StopSheet';
import { RouteSheet } from './components/RouteSheet';
import { SearchSheet } from './components/SearchSheet';
import { FavoritesSheet } from './components/FavoritesSheet';
import { SettingsSheet } from './components/SettingsSheet';

type ActiveOverlay =
  | { kind: 'none' }
  | { kind: 'search' }
  | { kind: 'favorites' }
  | { kind: 'settings' }
  | { kind: 'stop'; stop: ApiStop }
  | { kind: 'route'; route: SelectedRouteState; vehicle: ApiVehicle | null };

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
  const [favoriteStops, setFavoriteStops] = useState<FavoriteStop[]>(() =>
    loadFavoriteStops()
  );
  const [favoriteRoutes, setFavoriteRoutes] = useState<FavoriteRoute[]>(() =>
    loadFavoriteRoutes()
  );

  const [overlay, setOverlay] = useState<ActiveOverlay>({ kind: 'none' });
  const [sheetExpandSeq, setSheetExpandSeq] = useState(0);
  const [isClosing, setIsClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const [highlightedVehicleId, setHighlightedVehicleId] = useState<string | null>(
    null
  );
  const [activeRouteVehiclesCount, setActiveRouteVehiclesCount] = useState(0);
  const [cameraCommand, setCameraCommand] = useState<MapCameraCommand | null>(null);
  const cameraSeqRef = useRef(0);

  const openOverlay = useCallback((next: ActiveOverlay) => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setIsClosing(false);
    setSheetExpandSeq((s) => s + 1);
    setOverlay(next);
  }, []);

  const closeOverlay = useCallback((clearHighlight = false) => {
    if (closeTimerRef.current !== null) return;
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (clearHighlight) setHighlightedVehicleId(null);
      setOverlay({ kind: 'none' });
      setIsClosing(false);
    }, 260);
  }, []);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (overlay.kind === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeOverlay(overlay.kind === 'route');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlay.kind, closeOverlay]);

  // Follow device dark/light theme automatically when themeMode === 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme: ResolvedTheme =
    settings.themeMode === 'system'
      ? systemDark
        ? 'dark'
        : 'light'
      : settings.themeMode;

  const prevThemeRef = useRef<ResolvedTheme | null>(null);

  // Apply resolved theme to document root & browser chrome meta tag with smooth UI cross-fade
  useEffect(() => {
    const root = document.documentElement;
    let themeTimer: number | null = null;
    if (prevThemeRef.current !== null && prevThemeRef.current !== resolvedTheme) {
      root.classList.add('is-theme-switching');
      themeTimer = window.setTimeout(() => {
        root.classList.remove('is-theme-switching');
      }, 380);
    }
    prevThemeRef.current = resolvedTheme;
    root.dataset.theme = resolvedTheme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', resolvedTheme === 'dark' ? '#141416' : '#F6F7F8');
    }
    return () => {
      if (themeTimer !== null) window.clearTimeout(themeTimer);
    };
  }, [resolvedTheme]);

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
      setHighlightedVehicleId(null);
      openOverlay({ kind: 'stop', stop });
      focusPoint(stop.Point.Longitude, stop.Point.Latitude);
    },
    [focusPoint, openOverlay]
  );

  // Selecting a stop from Search / Favorites / Route timeline: zoom IN if zoomed far out, NEVER unzoom
  const handleSelectStopFromList = useCallback(
    (stop: ApiStop) => {
      setHighlightedVehicleId(null);
      openOverlay({ kind: 'stop', stop });
      focusPoint(stop.Point.Longitude, stop.Point.Latitude, { minZoom: 15.4 });
    },
    [focusPoint, openOverlay]
  );

  const handleOpenRoute = useCallback(
    (route: SelectedRouteState, focusVehicleId?: string) => {
      setHighlightedVehicleId(focusVehicleId ?? null);
      openOverlay({ kind: 'route', route, vehicle: null });
    },
    [openOverlay]
  );

  const handleSelectVehicle = useCallback(
    (vehicle: ApiVehicle, resolvedDir: RouteDirection) => {
      setHighlightedVehicleId(String(vehicle.VehicleId));
      openOverlay({
        kind: 'route',
        route: {
          routeId: String(vehicle.RouteId),
          direction: resolvedDir,
          number: String(vehicle.Number),
          type: vehicle.Type,
        },
        vehicle,
      });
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
          onSelectStop={handleSelectStopFromMap}
          onSelectVehicle={handleSelectVehicle}
          onActiveRouteVehiclesCount={setActiveRouteVehiclesCount}
        />

        {/* Bottom Floating Mobile Dock (smoothly fades out while a sheet is open) */}
        <nav
          className={`floating-dock ${dockHidden ? 'is-hidden' : ''}`}
          aria-label="Основная навигация"
          aria-hidden={dockHidden}
        >
          <button
            type="button"
            className="dock-search-btn"
            tabIndex={dockHidden ? -1 : 0}
            onClick={() => openOverlay({ kind: 'search' })}
          >
            <IconSearch size={15} />
            <span>Поиск маршрута или остановки</span>
          </button>

          <button
            type="button"
            className="dock-icon-btn"
            tabIndex={dockHidden ? -1 : 0}
            onClick={() => openOverlay({ kind: 'favorites' })}
            aria-label="Избранное"
          >
            <IconStar size={19} />
            {totalFavs > 0 && <span className="dock-badge">{totalFavs}</span>}
          </button>

          <button
            type="button"
            className="dock-icon-btn"
            tabIndex={dockHidden ? -1 : 0}
            onClick={() => openOverlay({ kind: 'settings' })}
            aria-label="Настройки"
          >
            <IconSettings size={19} />
          </button>
        </nav>

        {/* Active Bottom Sheet */}
        {overlay.kind === 'stop' && (
          <StopSheet
            key={overlay.stop.StopId}
            stop={overlay.stop}
            enabledTypes={settings.enabledTypes}
            vehicleIconMode={settings.vehicleIconMode}
            isFavorite={favoriteStops.some((s) => s.stopId === overlay.stop.StopId)}
            favoriteRoutes={favoriteRoutes}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            onToggleFavoriteStop={handleToggleFavoriteStop}
            onToggleFavoriteRoute={handleToggleFavoriteRoute}
            onOpenRoute={handleOpenRoute}
            onClose={() => closeOverlay()}
          />
        )}

        {overlay.kind === 'route' && (
          <RouteSheet
            key={overlay.route.routeId}
            route={overlay.route}
            activeVehicle={overlay.vehicle}
            liveVehiclesCount={activeRouteVehiclesCount}
            vehicleIconMode={settings.vehicleIconMode}
            favoriteRoutes={favoriteRoutes}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            onSwitchDirection={(nextRoute) =>
              openOverlay({ kind: 'route', route: nextRoute, vehicle: null })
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
            vehicleIconMode={settings.vehicleIconMode}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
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
            favoriteStops={favoriteStops}
            favoriteRoutes={favoriteRoutes}
            closing={isClosing}
            expandSignal={sheetExpandSeq}
            onChangeSettings={setSettings}
            onImportBackup={(stops, routes, importedSettings) => {
              setFavoriteStops(stops);
              setFavoriteRoutes(routes);
              setSettings(importedSettings);
            }}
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
