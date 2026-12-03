import { useCallback, useEffect, useRef, useState } from 'react';
import { IconSearch, IconSettings, IconStar } from './components/Icons';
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
  const [highlightedVehicleId, setHighlightedVehicleId] = useState<string | null>(
    null
  );
  const [activeRouteVehiclesCount, setActiveRouteVehiclesCount] = useState(0);
  const [cameraCommand, setCameraCommand] = useState<MapCameraCommand | null>(null);
  const cameraSeqRef = useRef(0);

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

  // Apply resolved theme to document root & browser chrome meta tag
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', resolvedTheme === 'dark' ? '#10141B' : '#EEF1F6');
    }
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
          address: stop.Address || '',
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
      setOverlay({ kind: 'stop', stop });
      focusPoint(stop.Point.Longitude, stop.Point.Latitude);
    },
    [focusPoint]
  );

  // Selecting a stop from Search / Favorites / Route timeline: zoom IN if zoomed far out, NEVER unzoom
  const handleSelectStopFromList = useCallback(
    (stop: ApiStop) => {
      setHighlightedVehicleId(null);
      setOverlay({ kind: 'stop', stop });
      focusPoint(stop.Point.Longitude, stop.Point.Latitude, { minZoom: 15.4 });
    },
    [focusPoint]
  );

  const handleOpenRoute = useCallback(
    (route: SelectedRouteState, focusVehicleId?: string) => {
      setHighlightedVehicleId(focusVehicleId ?? null);
      setOverlay({ kind: 'route', route, vehicle: null });
    },
    []
  );

  const handleSelectVehicle = useCallback(
    (vehicle: ApiVehicle, resolvedDir: RouteDirection) => {
      setHighlightedVehicleId(String(vehicle.VehicleId));
      setOverlay({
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
    []
  );

  const handleSelectPlace = useCallback(
    (place: SearchAddressHit) => {
      setOverlay({ kind: 'none' });
      focusPoint(place.lng, place.lat, { minZoom: 15.4 });
    },
    [focusPoint]
  );

  const handleToggleMapBase = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      mapBaseMode: prev.mapBaseMode === 'scheme' ? 'satellite' : 'scheme',
    }));
  }, []);

  const selectedRoute = overlay.kind === 'route' ? overlay.route : null;
  const totalFavs = favoriteStops.length + favoriteRoutes.length;

  return (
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
        onToggleMapBase={handleToggleMapBase}
        onActiveRouteVehiclesCount={setActiveRouteVehiclesCount}
      />

      {/* Bottom Floating Mobile Dock (hidden when a sheet is open) */}
      {overlay.kind === 'none' && (
        <nav className="floating-dock" aria-label="Основная навигация">
          <button
            type="button"
            className="dock-search-btn"
            onClick={() => setOverlay({ kind: 'search' })}
          >
            <IconSearch size={17} />
            <span>Поиск маршрута или остановки...</span>
          </button>

          <button
            type="button"
            className="dock-icon-btn"
            onClick={() => setOverlay({ kind: 'favorites' })}
            aria-label="Избранное"
          >
            <IconStar size={19} />
            {totalFavs > 0 && <span className="dock-badge">{totalFavs}</span>}
          </button>

          <button
            type="button"
            className="dock-icon-btn"
            onClick={() => setOverlay({ kind: 'settings' })}
            aria-label="Настройки"
          >
            <IconSettings size={19} />
          </button>
        </nav>
      )}

      {/* Active Bottom Sheet */}
      {overlay.kind === 'stop' && (
        <StopSheet
          stop={overlay.stop}
          enabledTypes={settings.enabledTypes}
          isFavorite={favoriteStops.some((s) => s.stopId === overlay.stop.StopId)}
          favoriteRoutes={favoriteRoutes}
          onToggleFavoriteStop={handleToggleFavoriteStop}
          onToggleFavoriteRoute={handleToggleFavoriteRoute}
          onOpenRoute={handleOpenRoute}
          onClose={() => setOverlay({ kind: 'none' })}
        />
      )}

      {overlay.kind === 'route' && (
        <RouteSheet
          route={overlay.route}
          activeVehicle={overlay.vehicle}
          liveVehiclesCount={activeRouteVehiclesCount}
          favoriteRoutes={favoriteRoutes}
          onSwitchDirection={(nextRoute) =>
            setOverlay({ kind: 'route', route: nextRoute, vehicle: null })
          }
          onToggleFavoriteRoute={handleToggleFavoriteRoute}
          onSelectStopFromRoute={handleSelectStopFromList}
          onShowFullRoute={triggerFitRoute}
          onClose={() => {
            setHighlightedVehicleId(null);
            setOverlay({ kind: 'none' });
          }}
        />
      )}

      {overlay.kind === 'search' && (
        <SearchSheet
          settings={settings}
          favoriteStops={favoriteStops}
          favoriteRoutes={favoriteRoutes}
          onSelectStop={handleSelectStopFromList}
          onSelectRoute={(r) => handleOpenRoute(r)}
          onSelectPlace={handleSelectPlace}
          onOpenSettings={() => setOverlay({ kind: 'settings' })}
          onClose={() => setOverlay({ kind: 'none' })}
        />
      )}

      {overlay.kind === 'favorites' && (
        <FavoritesSheet
          favoriteStops={favoriteStops}
          favoriteRoutes={favoriteRoutes}
          onSelectStop={handleSelectStopFromList}
          onSelectRoute={(r) => handleOpenRoute(r)}
          onRemoveStop={(stopId) =>
            setFavoriteStops((prev) => prev.filter((s) => s.stopId !== stopId))
          }
          onRemoveRoute={(key) =>
            setFavoriteRoutes((prev) => prev.filter((r) => r.key !== key))
          }
          onClose={() => setOverlay({ kind: 'none' })}
        />
      )}

      {overlay.kind === 'settings' && (
        <SettingsSheet
          settings={settings}
          favoriteStops={favoriteStops}
          favoriteRoutes={favoriteRoutes}
          onChangeSettings={setSettings}
          onImportBackup={(stops, routes, importedSettings) => {
            setFavoriteStops(stops);
            setFavoriteRoutes(routes);
            setSettings(importedSettings);
          }}
          onJumpToSettlement={(lng, lat, zoom) =>
            focusPoint(lng, lat, { exactZoom: zoom })
          }
          onClose={() => setOverlay({ kind: 'none' })}
        />
      )}
    </main>
  );
}
