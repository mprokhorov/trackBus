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

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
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

  const flyTo = useCallback((lng: number, lat: number, zoom?: number) => {
    cameraSeqRef.current += 1;
    setCameraCommand({ id: cameraSeqRef.current, lng, lat, zoom });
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

  const handleSelectStop = useCallback(
    (stop: ApiStop) => {
      setHighlightedVehicleId(null);
      setOverlay({ kind: 'stop', stop });
      flyTo(stop.Point.Longitude, stop.Point.Latitude, 15.8);
    },
    [flyTo]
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
      flyTo(place.lng, place.lat, 15.6);
    },
    [flyTo]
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
        favoriteStops={favoriteStops}
        favoriteRoutes={favoriteRoutes}
        selectedRoute={selectedRoute}
        highlightedVehicleId={highlightedVehicleId}
        cameraCommand={cameraCommand}
        onSelectStop={handleSelectStop}
        onSelectVehicle={handleSelectVehicle}
        onToggleMapBase={handleToggleMapBase}
        onLodChange={() => {}}
        onActiveRouteVehiclesCount={setActiveRouteVehiclesCount}
      />

      {/* Bottom Floating Mobile Dock (hidden when a tall sheet covers it) */}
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
          onSelectStopFromRoute={handleSelectStop}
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
          onSelectStop={handleSelectStop}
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
          onSelectStop={handleSelectStop}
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
          onJumpToSettlement={(lng, lat, zoom) => flyTo(lng, lat, zoom)}
          onClose={() => setOverlay({ kind: 'none' })}
        />
      )}
    </main>
  );
}
