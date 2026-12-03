import { useEffect, useRef, useState, useCallback } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

// MapLibre GL v6 loads its GeoJSON/vector worker from a separate file;
// tell it the exact Vite-bundled asset URL so stop pins & route tracks always render.
maplibregl.setWorkerUrl(maplibreWorkerUrl);
import {
  IconCompass,
  IconLayers,
  IconLocate,
  IconMinus,
  IconPlus,
  IconRefresh,
} from './Icons';
import type {
  ApiRouteStops,
  ApiRouteTrack,
  ApiStop,
  ApiVehicle,
  AppSettings,
  FavoriteRoute,
  FavoriteStop,
  LodStage,
  RouteDirection,
  SelectedRouteState,
} from '../types/transport';
import { TRANSPORT_META, makeFavoriteRouteKey } from '../types/transport';
import {
  getCachedRouteTrack,
  getRectangleVehicles,
  getRouteStops,
  getRouteTrack,
  getRouteVehicles,
  getStopsInRectangle,
  resolveVehicleDirection,
} from '../api/transportApi';
import {
  doesViewportOverlapSettlements,
  getSelectedSettlements,
  isPointInSettlements,
} from '../data/settlements';
import { getMapStyleForSettings } from '../utils/mapStyles';
import { renderVehicleMarkerHtml } from '../utils/vehicleSvg';
import { motionEngine } from '../utils/motionEngine';

export interface MapCameraCommand {
  id: number;
  lng: number;
  lat: number;
  zoom?: number;
}

interface TransportMapProps {
  settings: AppSettings;
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  selectedRoute: SelectedRouteState | null;
  highlightedVehicleId: string | null;
  cameraCommand: MapCameraCommand | null;
  onSelectStop: (stop: ApiStop) => void;
  onSelectVehicle: (vehicle: ApiVehicle, resolvedDir: RouteDirection) => void;
  onToggleMapBase: () => void;
  onLodChange: (stage: LodStage, zoom: number) => void;
  onActiveRouteVehiclesCount: (count: number) => void;
}

interface ManagedMarker {
  marker: maplibregl.Marker;
  el: HTMLDivElement;
  rotatorEl: HTMLElement | null;
  renderSig: string;
  vehicle: ApiVehicle;
  resolvedDir: RouteDirection;
}

type GeoFeature = {
  type: 'Feature';
  geometry:
    | { type: 'Point'; coordinates: [number, number] }
    | { type: 'LineString'; coordinates: [number, number][] };
  properties: Record<string, unknown>;
};

type GeoFeatureCollection = {
  type: 'FeatureCollection';
  features: GeoFeature[];
};

const EMPTY_FC: GeoFeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

const POLL_INTERVAL_MS = 5000;

function computeLodStage(zoom: number, lod: AppSettings['lod']): LodStage {
  if (zoom < lod.favoriteRoutesZoom) return 'fav-stops';
  if (zoom < lod.regularStopsZoom) return 'fav-routes';
  if (zoom < lod.regularVehiclesZoom) return 'all-stops';
  return 'all-vehicles';
}

export function TransportMap({
  settings,
  favoriteStops,
  favoriteRoutes,
  selectedRoute,
  highlightedVehicleId,
  cameraCommand,
  onSelectStop,
  onSelectVehicle,
  onToggleMapBase,
  onLodChange,
  onActiveRouteVehiclesCount,
}: TransportMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const lastStyleKeyRef = useRef('');

  const [zoom, setZoom] = useState<number>(12.2);
  const [bearing, setBearing] = useState<number>(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [outOfRegion, setOutOfRegion] = useState(false);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);

  // Refs for latest props inside async loops & map callbacks
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const favStopsRef = useRef(favoriteStops);
  favStopsRef.current = favoriteStops;
  const favRoutesRef = useRef(favoriteRoutes);
  favRoutesRef.current = favoriteRoutes;
  const selectedRouteRef = useRef(selectedRoute);
  selectedRouteRef.current = selectedRoute;
  const highlightedVehicleIdRef = useRef(highlightedVehicleId);
  highlightedVehicleIdRef.current = highlightedVehicleId;

  const onSelectStopRef = useRef(onSelectStop);
  onSelectStopRef.current = onSelectStop;
  const onSelectVehicleRef = useRef(onSelectVehicle);
  onSelectVehicleRef.current = onSelectVehicle;
  const onLodChangeRef = useRef(onLodChange);
  onLodChangeRef.current = onLodChange;
  const onActiveRouteVehiclesCountRef = useRef(onActiveRouteVehiclesCount);
  onActiveRouteVehiclesCountRef.current = onActiveRouteVehiclesCount;

  // Data caches for map layers
  const regularStopsRef = useRef<ApiStop[]>([]);
  const favTracksRef = useRef<Map<string, ApiRouteTrack>>(new Map());
  const selectedTrackRef = useRef<ApiRouteTrack | null>(null);
  const selectedRouteStopsRef = useRef<ApiRouteStops | null>(null);

  // Managed animated vehicle markers
  const markersRef = useRef<Map<string, ManagedMarker>>(new Map());
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const rafRef = useRef<number | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const stopsAbortRef = useRef<AbortController | null>(null);

  // Draw crisp retina stop icons directly onto canvas (works on both Scheme & Satellite with zero external glyphs)
  const registerStopImages = useCallback((map: maplibregl.Map) => {
    const makeBadge = (
      size: number,
      fill: string,
      drawGlyph: (ctx: CanvasRenderingContext2D, c: number) => void
    ) => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const c = size / 2;
      const r = size / 2 - 4;

      // Subtle dark outer hairline for high contrast on white roads & green satellite
      ctx.beginPath();
      ctx.arc(c, c, r + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(23, 23, 21, 0.45)';
      ctx.fill();

      // White ring
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      // Colored core
      ctx.beginPath();
      ctx.arc(c, c, r - 3.5, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      drawGlyph(ctx, c);
      return ctx.getImageData(0, 0, size, size);
    };

    if (!map.hasImage('regular-stop-pin')) {
      const img = makeBadge(44, '#1D4ED8', (ctx, c) => {
        // Minimal crisp white bus-front glyph inside the stop badge
        const x = c - 7;
        const y = c - 7.5;
        const w = 14;
        const h = 12.5;
        const rad = 2.5;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.moveTo(x + rad, y);
        ctx.lineTo(x + w - rad, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
        ctx.lineTo(x + w, y + h - rad);
        ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
        ctx.lineTo(x + rad, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
        ctx.lineTo(x, y + rad);
        ctx.quadraticCurveTo(x, y, x + rad, y);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#1D4ED8';
        ctx.fillRect(c - 5, c - 5.5, 10, 4.8);
        ctx.fillRect(c - 4.8, c + 1.2, 2.2, 2);
        ctx.fillRect(c + 2.6, c + 1.2, 2.2, 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(c - 5.2, c + 5, 2.6, 2.4);
        ctx.fillRect(c + 2.6, c + 5, 2.6, 2.4);
      });
      if (img) map.addImage('regular-stop-pin', img, { pixelRatio: 2 });
    }

    if (!map.hasImage('fav-stop-pin')) {
      const img = makeBadge(52, '#D97706', (ctx, c) => {
        // Crisp white 5-point star
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const rad = (i * Math.PI) / 5 - Math.PI / 2;
          const dist = i % 2 === 0 ? 10 : 4.4;
          const x = c + Math.cos(rad) * dist;
          const y = c + Math.sin(rad) * dist;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
      });
      if (img) map.addImage('fav-stop-pin', img, { pixelRatio: 2 });
    }
  }, []);

  const ensureCustomLayers = useCallback(
    (map: maplibregl.Map): boolean => {
      // Do NOT gate on map.isStyleLoaded() here: during style.load, raster tiles are
      // still downloading so isStyleLoaded() is false even though the style accepts layers!
      if (!map.getStyle()) return false;

      try {
        registerStopImages(map);

        const addSourceIfMissing = (id: string) => {
          if (!map.getSource(id)) {
            map.addSource(id, { type: 'geojson', data: EMPTY_FC });
          }
        };

        addSourceIfMissing('fav-routes-src');
        addSourceIfMissing('selected-route-src');
        addSourceIfMissing('selected-route-stops-src');
        addSourceIfMissing('regular-stops-src');
        addSourceIfMissing('fav-stops-src');

        // 1. Favorite routes track lines
        if (!map.getLayer('fav-routes-casing')) {
          map.addLayer({
            id: 'fav-routes-casing',
            type: 'line',
            source: 'fav-routes-src',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': '#FFFFFF',
              'line-width': ['interpolate', ['linear'], ['zoom'], 11, 5, 16, 8],
              'line-opacity': 0.72,
            },
          });
        }
        if (!map.getLayer('fav-routes-line')) {
          map.addLayer({
            id: 'fav-routes-line',
            type: 'line',
            source: 'fav-routes-src',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': ['get', 'color'],
              'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.8, 16, 4.5],
              'line-opacity': 0.88,
            },
          });
        }

        // 2. Selected route highlighted track
        if (!map.getLayer('selected-route-casing')) {
          map.addLayer({
            id: 'selected-route-casing',
            type: 'line',
            source: 'selected-route-src',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': '#FFFFFF',
              'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 16, 11],
              'line-opacity': 0.92,
            },
          });
        }
        if (!map.getLayer('selected-route-line')) {
          map.addLayer({
            id: 'selected-route-line',
            type: 'line',
            source: 'selected-route-src',
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': ['get', 'color'],
              'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 6.5],
              'line-opacity': 1,
            },
          });
        }

        // 3. Regular stops (shown at zoom >= lod.regularStopsZoom)
        if (!map.getLayer('regular-stops-circle')) {
          map.addLayer({
            id: 'regular-stops-circle',
            type: 'symbol',
            source: 'regular-stops-src',
            layout: {
              'icon-image': 'regular-stop-pin',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 13.5, 0.78, 16, 1.05],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          });
        }

        // 4. Stops along selected route
        if (!map.getLayer('selected-route-stops-circle')) {
          map.addLayer({
            id: 'selected-route-stops-circle',
            type: 'circle',
            source: 'selected-route-stops-src',
            paint: {
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 5, 16, 8],
              'circle-color': '#FFFFFF',
              'circle-stroke-color': ['get', 'color'],
              'circle-stroke-width': 2.8,
            },
          });
        }

        // 5. Favorite stops (always visible, even at far zoom!)
        if (!map.getLayer('fav-stops-halo')) {
          map.addLayer({
            id: 'fav-stops-halo',
            type: 'circle',
            source: 'fav-stops-src',
            paint: {
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 13, 14, 17],
              'circle-color': '#F59E0B',
              'circle-opacity': 0.25,
            },
          });
        }
        if (!map.getLayer('fav-stops-circle')) {
          map.addLayer({
            id: 'fav-stops-circle',
            type: 'symbol',
            source: 'fav-stops-src',
            layout: {
              'icon-image': 'fav-stop-pin',
              'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.82, 14, 1.05],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          });
        }

        return true;
      } catch {
        return false;
      }
    },
    [registerStopImages]
  );

  // Push current GeoJSON sources to MapLibre
  const syncGeoJsonSources = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!map.getSource('regular-stops-src')) {
      const ok = ensureCustomLayers(map);
      if (!ok) return;
      styleReadyRef.current = true;
    }

    const currentZoom = map.getZoom();
    const s = settingsRef.current;
    const stage = computeLodStage(currentZoom, s.lod);

    // Favorite stops (visible at ALL zoom levels)
    const favStopsSrc = map.getSource('fav-stops-src') as maplibregl.GeoJSONSource | undefined;
    if (favStopsSrc) {
      favStopsSrc.setData({
        type: 'FeatureCollection',
        features: favStopsRef.current.map((st) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [st.lng, st.lat] },
          properties: {
            stopId: st.stopId,
            stopName: st.stopName,
            address: st.address,
            bearing: st.bearing,
          },
        })),
      });
    }

    // Favorite routes lines (visible at zoom >= lod.favoriteRoutesZoom)
    const favRoutesSrc = map.getSource('fav-routes-src') as maplibregl.GeoJSONSource | undefined;
    if (favRoutesSrc) {
      if (stage === 'fav-stops') {
        favRoutesSrc.setData(EMPTY_FC);
      } else {
        const features: GeoFeature[] = [];
        for (const fav of favRoutesRef.current) {
          if (!s.enabledTypes.includes(fav.type)) continue;
          const track = favTracksRef.current.get(fav.routeId);
          if (!track) continue;
          const pts = fav.direction === 'A' ? track.PointsA : track.PointsB;
          if (pts.length < 2) continue;
          features.push({
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: pts.map((p) => [p.Point.Longitude, p.Point.Latitude]),
            },
            properties: {
              routeId: fav.routeId,
              direction: fav.direction,
              color: TRANSPORT_META[fav.type].classicColor,
            },
          });
        }
        favRoutesSrc.setData({ type: 'FeatureCollection', features });
      }
    }

    // Regular stops (visible at zoom >= lod.regularStopsZoom)
    const regStopsSrc = map.getSource('regular-stops-src') as maplibregl.GeoJSONSource | undefined;
    if (regStopsSrc) {
      if (stage === 'all-stops' || stage === 'all-vehicles') {
        const favIds = new Set(favStopsRef.current.map((x) => x.stopId));
        regStopsSrc.setData({
          type: 'FeatureCollection',
          features: regularStopsRef.current
            .filter((st) => !favIds.has(st.StopId))
            .map((st) => ({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [st.Point.Longitude, st.Point.Latitude] },
              properties: {
                stopId: st.StopId,
                stopName: st.StopName,
                address: st.Address,
                bearing: st.Bearing,
                stopType: st.StopType,
              },
            })),
        });
      } else {
        regStopsSrc.setData(EMPTY_FC);
      }
    }

    // Selected route track + stops (always visible while a route is selected)
    const selRouteSrc = map.getSource('selected-route-src') as maplibregl.GeoJSONSource | undefined;
    const selStopsSrc = map.getSource('selected-route-stops-src') as maplibregl.GeoJSONSource | undefined;
    const sel = selectedRouteRef.current;

    if (selRouteSrc) {
      if (sel && selectedTrackRef.current) {
        const pts =
          sel.direction === 'A'
            ? selectedTrackRef.current.PointsA
            : selectedTrackRef.current.PointsB;
        if (pts.length >= 2) {
          selRouteSrc.setData({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: {
                  type: 'LineString',
                  coordinates: pts.map((p) => [p.Point.Longitude, p.Point.Latitude]),
                },
                properties: {
                  color: TRANSPORT_META[sel.type].classicColor,
                },
              },
            ],
          });
        } else {
          selRouteSrc.setData(EMPTY_FC);
        }
      } else {
        selRouteSrc.setData(EMPTY_FC);
      }
    }

    if (selStopsSrc) {
      if (sel && selectedRouteStopsRef.current) {
        const stList =
          sel.direction === 'A'
            ? selectedRouteStopsRef.current.StopsA
            : selectedRouteStopsRef.current.StopsB;
        const color = TRANSPORT_META[sel.type].classicColor;
        selStopsSrc.setData({
          type: 'FeatureCollection',
          features: stList.map((st) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [st.Point.Longitude, st.Point.Latitude] },
            properties: {
              stopId: st.StopId,
              stopName: st.StopName,
              address: st.Address,
              bearing: st.Bearing,
              stopType: st.StopType,
              color,
            },
          })),
        });
      } else {
        selStopsSrc.setData(EMPTY_FC);
      }
    }
  }, [ensureCustomLayers]);

  // Track in-flight background route-track fetches so regular buses snap to real roads
  const prefetchingRoutesRef = useRef<Set<string>>(new Set());

  // Always prefetch missing route tracks for visible vehicles so every bus aligns cleanly to its road lane
  const prefetchTracksForVehicles = useCallback(
    (items: Array<{ vehicle: ApiVehicle; resolvedDir: RouteDirection; isFav: boolean }>) => {
      const missingIds: string[] = [];
      for (const { vehicle } of items) {
        const rid = String(vehicle.RouteId);
        if (getCachedRouteTrack(rid) || prefetchingRoutesRef.current.has(rid)) continue;
        if (!missingIds.includes(rid)) {
          missingIds.push(rid);
          if (missingIds.length >= 24) break;
        }
      }
      if (missingIds.length === 0) return;

      for (const rid of missingIds) prefetchingRoutesRef.current.add(rid);

      const CONCURRENCY = 3;
      let cursor = 0;
      async function worker() {
        while (cursor < missingIds.length) {
          const rid = missingIds[cursor++];
          try {
            const track = await getRouteTrack(rid);
            const now = performance.now();
            // Re-ingest active markers on this route so they immediately snap to the road polyline & road tangent
            for (const entry of markersRef.current.values()) {
              if (String(entry.vehicle.RouteId) === rid) {
                const dir = resolveVehicleDirection(
                  entry.vehicle,
                  track,
                  motionEngine.getDirectionHint(String(entry.vehicle.VehicleId))
                );
                entry.resolvedDir = dir;
                motionEngine.ingestVehicle(entry.vehicle, dir, track, now);
              }
            }
          } catch {
            // ignore transient track fetch failures
          } finally {
            prefetchingRoutesRef.current.delete(rid);
          }
        }
      }

      void Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, missingIds.length) }, worker)
      );
    },
    []
  );

  // Continuous 60fps conservative motion loop powered by motionEngine
  const startAnimationLoop = useCallback(() => {
    if (rafRef.current !== null) return;
    const tick = (now: number) => {
      if (document.hidden || markersRef.current.size === 0) {
        rafRef.current = null;
        return;
      }

      const predEnabled = settingsRef.current.motionPrediction;
      for (const [id, m] of markersRef.current.entries()) {
        const pose = motionEngine.evaluatePosition(id, now, predEnabled);
        if (!pose) continue;
        m.marker.setLngLat([pose.lng, pose.lat]);
        if (m.rotatorEl) {
          m.rotatorEl.style.transform = `rotate(${pose.bearing.toFixed(1)}deg)`;
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  // Resume animation loop automatically when user switches back to tab
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden && markersRef.current.size > 0) {
        startAnimationLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [startAnimationLoop]);

  // Reconcile rendered vehicle markers with the latest fetched list
  const updateVehicleMarkers = useCallback(
    (items: Array<{ vehicle: ApiVehicle; resolvedDir: RouteDirection; isFav: boolean }>) => {
      const map = mapRef.current;
      if (!map) return;

      const mode = settingsRef.current.vehicleIconMode;
      const predEnabled = settingsRef.current.motionPrediction;
      const selVehicleId = highlightedVehicleIdRef.current;
      const selRoute = selectedRouteRef.current;
      const nextIds = new Set<string>();
      const now = performance.now();

      for (const { vehicle, resolvedDir, isFav } of items) {
        const id = String(vehicle.VehicleId);
        const rid = String(vehicle.RouteId);
        nextIds.add(id);

        const track =
          (selRoute?.routeId === rid ? selectedTrackRef.current : null) ??
          favTracksRef.current.get(rid) ??
          getCachedRouteTrack(rid);

        motionEngine.ingestVehicle(vehicle, resolvedDir, track, now);
        const pose = motionEngine.evaluatePosition(id, now, predEnabled);
        const initLng = pose ? pose.lng : vehicle.Point.Longitude;
        const initLat = pose ? pose.lat : vehicle.Point.Latitude;
        const initBearing = pose ? pose.bearing : vehicle.Bearing;

        const isSelected =
          selVehicleId === id ||
          (selRoute !== null &&
            selRoute.routeId === rid &&
            selRoute.direction === resolvedDir);

        const sig = `${mode}|${vehicle.Type}|${vehicle.Number}|${isFav ? 1 : 0}|${isSelected ? 1 : 0}`;
        const existing = markersRef.current.get(id);

        if (existing) {
          existing.vehicle = vehicle;
          existing.resolvedDir = resolvedDir;

          if (existing.renderSig !== sig) {
            existing.renderSig = sig;
            existing.el.innerHTML = renderVehicleMarkerHtml({
              type: vehicle.Type,
              number: vehicle.Number,
              bearing: initBearing,
              mode,
              isFavorite: isFav,
              isSelected,
            });
            existing.rotatorEl = existing.el.querySelector('.vm-rotator') as HTMLElement | null;
          }
          existing.el.style.zIndex = isSelected ? '30' : isFav ? '20' : '10';
        } else {
          const el = document.createElement('div');
          el.className = 'vehicle-marker-shell';
          el.style.zIndex = isSelected ? '30' : isFav ? '20' : '10';
          el.innerHTML = renderVehicleMarkerHtml({
            type: vehicle.Type,
            number: vehicle.Number,
            bearing: initBearing,
            mode,
            isFavorite: isFav,
            isSelected,
          });

          const entry: ManagedMarker = {
            marker: new maplibregl.Marker({ element: el, anchor: 'center' })
              .setLngLat([initLng, initLat])
              .addTo(map),
            el,
            rotatorEl: el.querySelector('.vm-rotator') as HTMLElement | null,
            renderSig: sig,
            vehicle,
            resolvedDir,
          };

          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            onSelectVehicleRef.current(entry.vehicle, entry.resolvedDir);
          });

          markersRef.current.set(id, entry);
        }
      }

      // Remove stale markers
      for (const [id, entry] of markersRef.current.entries()) {
        if (!nextIds.has(id)) {
          entry.marker.remove();
          markersRef.current.delete(id);
        }
      }

      motionEngine.pruneStale(now);
      prefetchTracksForVehicles(items);
      if (markersRef.current.size > 0) {
        startAnimationLoop();
      }
    },
    [prefetchTracksForVehicles, startAnimationLoop]
  );

  // Fetch regular stops in viewport when zoomed in enough
  const refreshRegularStops = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;

    const s = settingsRef.current;
    const stage = computeLodStage(map.getZoom(), s.lod);
    if (stage !== 'all-stops' && stage !== 'all-vehicles') {
      regularStopsRef.current = [];
      syncGeoJsonSources();
      return;
    }

    const bounds = map.getBounds();
    const settlements = getSelectedSettlements(s.selectedSettlementIds);
    const overlaps = doesViewportOverlapSettlements(
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
      settlements
    );
    setOutOfRegion(!overlaps);
    if (!overlaps) {
      regularStopsRef.current = [];
      syncGeoJsonSources();
      return;
    }

    stopsAbortRef.current?.abort();
    const ac = new AbortController();
    stopsAbortRef.current = ac;

    try {
      const stops = await getStopsInRectangle(
        { Latitude: bounds.getNorth(), Longitude: bounds.getWest() },
        { Latitude: bounds.getSouth(), Longitude: bounds.getEast() },
        ac.signal
      );
      if (ac.signal.aborted) return;
      regularStopsRef.current = stops.filter((st) =>
        isPointInSettlements(st.Point.Latitude, st.Point.Longitude, settlements)
      );
      syncGeoJsonSources();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        // Soft fail; don't overwrite error if live poll handles it
      }
    }
  }, [syncGeoJsonSources]);

  // Poll live vehicles according to current LOD level + selected route
  const pollVehicles = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;

    const s = settingsRef.current;
    const currentZoom = map.getZoom();
    const stage = computeLodStage(currentZoom, s.lod);
    const sel = selectedRouteRef.current;
    const favRoutes = favRoutesRef.current;
    const enabledSet = new Set(s.enabledTypes);
    const settlements = getSelectedSettlements(s.selectedSettlementIds);

    // At far zoom with no selected route -> show zero vehicles, zero network load
    if (stage === 'fav-stops' && !sel) {
      updateVehicleMarkers([]);
      onActiveRouteVehiclesCountRef.current(0);
      setApiError(null);
      return;
    }

    pollAbortRef.current?.abort();
    const ac = new AbortController();
    pollAbortRef.current = ac;
    setIsRefreshing(true);

    try {
      const merged = new Map<
        string,
        { vehicle: ApiVehicle; resolvedDir: RouteDirection; isFav: boolean }
      >();

      const favRouteKeySet = new Set(favRoutes.map((f) => f.key));

      // 1. Selected route vehicles (always fetched regardless of zoom)
      let selectedCount = 0;
      if (sel) {
        const track = selectedTrackRef.current;
        const list = await getRouteVehicles(sel.routeId, ac.signal);
        for (const v of list) {
          const dir = resolveVehicleDirection(
            v,
            track,
            motionEngine.getDirectionHint(String(v.VehicleId))
          );
          if (dir !== sel.direction) continue;
          selectedCount++;
          const key = makeFavoriteRouteKey(String(v.RouteId), dir);
          merged.set(String(v.VehicleId), {
            vehicle: v,
            resolvedDir: dir,
            isFav: favRouteKeySet.has(key),
          });
        }
      }
      onActiveRouteVehiclesCountRef.current(selectedCount);

      // 2. Favorite route vehicles (zoom >= lod.favoriteRoutesZoom)
      if (stage !== 'fav-stops' && favRoutes.length > 0) {
        // Deduplicate upstream routeIds across A/B directions
        const routeIds = Array.from(
          new Set(
            favRoutes
              .filter((f) => enabledSet.has(f.type))
              .map((f) => f.routeId)
          )
        );
        const results = await Promise.all(
          routeIds.map((rid) =>
            getRouteVehicles(rid, ac.signal).catch(() => [] as ApiVehicle[])
          )
        );
        for (let idx = 0; idx < routeIds.length; idx++) {
          const rid = routeIds[idx];
          const track = favTracksRef.current.get(rid);
          for (const v of results[idx]) {
            const dir = resolveVehicleDirection(
              v,
              track,
              motionEngine.getDirectionHint(String(v.VehicleId))
            );
            const fKey = makeFavoriteRouteKey(rid, dir);
            if (!favRouteKeySet.has(fKey)) continue;
            merged.set(String(v.VehicleId), {
              vehicle: v,
              resolvedDir: dir,
              isFav: true,
            });
          }
        }
      }

      // 3. Regular vehicles in viewport (zoom >= lod.regularVehiclesZoom)
      if (stage === 'all-vehicles') {
        const bounds = map.getBounds();
        const overlaps = doesViewportOverlapSettlements(
          bounds.getWest(),
          bounds.getSouth(),
          bounds.getEast(),
          bounds.getNorth(),
          settlements
        );
        setOutOfRegion(!overlaps);
        if (overlaps) {
          const rectList = await getRectangleVehicles(
            { Latitude: bounds.getNorth(), Longitude: bounds.getWest() },
            { Latitude: bounds.getSouth(), Longitude: bounds.getEast() },
            ac.signal
          );
          for (const v of rectList) {
            if (!enabledSet.has(v.Type)) continue;
            if (!isPointInSettlements(v.Point.Latitude, v.Point.Longitude, settlements)) {
              continue;
            }
            const id = String(v.VehicleId);
            if (merged.has(id)) continue; // keep already-resolved fav/selected entry
            const track =
              favTracksRef.current.get(String(v.RouteId)) ??
              getCachedRouteTrack(String(v.RouteId));
            const dir = resolveVehicleDirection(
              v,
              track,
              motionEngine.getDirectionHint(id)
            );
            const fKey = makeFavoriteRouteKey(String(v.RouteId), dir);
            merged.set(id, {
              vehicle: v,
              resolvedDir: dir,
              isFav: favRouteKeySet.has(fKey),
            });
          }
        }
      } else {
        setOutOfRegion(false);
      }

      if (ac.signal.aborted) return;
      updateVehicleMarkers(Array.from(merged.values()));
      setApiError(null);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setApiError('Нет связи с сервером transport-by.app');
      }
    } finally {
      if (!ac.signal.aborted) {
        setIsRefreshing(false);
      }
    }
  }, [updateVehicleMarkers]);

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialSettlements = getSelectedSettlements(settingsRef.current.selectedSettlementIds);
    const primary = initialSettlements[0];
    const initialStyle = getMapStyleForSettings(
      settingsRef.current.mapBaseMode,
      settingsRef.current.satelliteProvider,
      settingsRef.current.satelliteLabels
    );
    lastStyleKeyRef.current = `${settingsRef.current.mapBaseMode}|${settingsRef.current.satelliteProvider}|${settingsRef.current.satelliteLabels}`;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: initialStyle,
        center: primary.center,
        zoom: primary.defaultZoom,
        maxZoom: 19,
        minZoom: 6.5,
        attributionControl: false,
        pitchWithRotate: false,
      });
    } catch (err) {
      setMapInitError(
        err instanceof Error
          ? err.message
          : 'Браузер не поддерживает WebGL для отображения карты'
      );
      return;
    }

    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      'bottom-left'
    );

    mapRef.current = map;

    const handleStyleReady = () => {
      if (ensureCustomLayers(map)) {
        styleReadyRef.current = true;
        syncGeoJsonSources();
      }
    };

    map.on('style.load', handleStyleReady);
    map.on('styledata', () => {
      if (!map.getSource('regular-stops-src')) {
        handleStyleReady();
      }
    });

    map.on('load', () => {
      handleStyleReady();
      const z = map.getZoom();
      setZoom(z);
      onLodChangeRef.current(computeLodStage(z, settingsRef.current.lod), z);
      refreshRegularStops();
      pollVehicles();
    });

    // Generous +-16px tap/click hit-box for effortless stop selection on mobile & desktop
    const STOP_LAYERS = [
      'fav-stops-circle',
      'selected-route-stops-circle',
      'regular-stops-circle',
    ];

    const queryNearbyStop = (point: maplibregl.Point, pad: number) => {
      const activeLayers = STOP_LAYERS.filter((id) => Boolean(map.getLayer(id)));
      if (activeLayers.length === 0) return null;
      const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
        [point.x - pad, point.y - pad],
        [point.x + pad, point.y + pad],
      ];
      const features = map.queryRenderedFeatures(bbox, { layers: activeLayers });
      if (features.length === 0) return null;

      // Pick highest priority layer, breaking ties by closest pixel distance to tap point
      let best = features[0];
      let bestPriority = activeLayers.indexOf(best.layer.id);
      let bestDist2 = Infinity;

      for (const f of features) {
        if (f.geometry.type !== 'Point') continue;
        const prio = activeLayers.indexOf(f.layer.id);
        const projected = map.project(f.geometry.coordinates as [number, number]);
        const dx = projected.x - point.x;
        const dy = projected.y - point.y;
        const d2 = dx * dx + dy * dy;
        if (prio < bestPriority || (prio === bestPriority && d2 < bestDist2)) {
          best = f;
          bestPriority = prio;
          bestDist2 = d2;
        }
      }
      return best;
    };

    map.on('click', (e) => {
      const f = queryNearbyStop(e.point, 18);
      if (!f || !f.properties || f.geometry.type !== 'Point') return;
      const [lng, lat] = f.geometry.coordinates;
      onSelectStopRef.current({
        StopId: String(f.properties.stopId),
        StopName: String(f.properties.stopName),
        Address: String(f.properties.address || ''),
        Bearing: Number(f.properties.bearing || 0),
        StopType: Number(f.properties.stopType || 1),
        Point: { Latitude: lat, Longitude: lng },
      });
    });

    map.on('mousemove', (e) => {
      const hit = queryNearbyStop(e.point, 12);
      map.getCanvas().style.cursor = hit ? 'pointer' : '';
    });

    let moveDebounce: number | null = null;
    map.on('moveend', () => {
      const z = map.getZoom();
      setZoom(z);
      setBearing(map.getBearing());
      onLodChangeRef.current(computeLodStage(z, settingsRef.current.lod), z);
      syncGeoJsonSources();

      if (moveDebounce !== null) window.clearTimeout(moveDebounce);
      moveDebounce = window.setTimeout(() => {
        refreshRegularStops();
        pollVehicles();
      }, 220);
    });

    map.on('rotate', () => {
      setBearing(map.getBearing());
    });

    const interval = window.setInterval(() => {
      pollVehicles();
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
      if (moveDebounce !== null) window.clearTimeout(moveDebounce);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      pollAbortRef.current?.abort();
      stopsAbortRef.current?.abort();
      for (const m of markersRef.current.values()) m.marker.remove();
      markersRef.current.clear();
      userMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [ensureCustomLayers, pollVehicles, refreshRegularStops, syncGeoJsonSources]);

  // Switch map base style (scheme <-> google/esri satellite + labels) seamlessly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const styleKey = `${settings.mapBaseMode}|${settings.satelliteProvider}|${settings.satelliteLabels}`;
    if (styleKey === lastStyleKeyRef.current) return;
    lastStyleKeyRef.current = styleKey;
    styleReadyRef.current = false;

    const nextStyle = getMapStyleForSettings(
      settings.mapBaseMode,
      settings.satelliteProvider,
      settings.satelliteLabels
    );
    map.setStyle(nextStyle, { diff: false });
  }, [settings.mapBaseMode, settings.satelliteProvider, settings.satelliteLabels]);

  // Load tracks for favorite routes whenever favoriteRoutes changes
  useEffect(() => {
    let cancelled = false;
    const uniqueIds = Array.from(new Set(favoriteRoutes.map((r) => r.routeId)));
    const missing = uniqueIds.filter((id) => !favTracksRef.current.has(id));

    if (missing.length === 0) {
      syncGeoJsonSources();
      pollVehicles();
      return;
    }

    Promise.all(
      missing.map(async (id) => {
        try {
          const track = await getRouteTrack(id);
          if (!cancelled) favTracksRef.current.set(id, track);
        } catch {
          // ignore individual track error
        }
      })
    ).then(() => {
      if (cancelled) return;
      syncGeoJsonSources();
      pollVehicles();
    });

    return () => {
      cancelled = true;
    };
  }, [favoriteRoutes, pollVehicles, syncGeoJsonSources]);

  // Load track & stops for selectedRoute whenever it changes
  useEffect(() => {
    let cancelled = false;
    if (!selectedRoute) {
      selectedTrackRef.current = null;
      selectedRouteStopsRef.current = null;
      syncGeoJsonSources();
      pollVehicles();
      return;
    }

    Promise.all([
      getRouteTrack(selectedRoute.routeId).catch(() => null),
      getRouteStops(selectedRoute.routeId).catch(() => null),
    ]).then(([track, stops]) => {
      if (cancelled) return;
      selectedTrackRef.current = track;
      selectedRouteStopsRef.current = stops;
      syncGeoJsonSources();
      pollVehicles();

      // Gently fit route bounds when route is newly selected and has points
      const map = mapRef.current;
      if (map && track) {
        const pts = selectedRoute.direction === 'A' ? track.PointsA : track.PointsB;
        if (pts.length > 2) {
          const b = new maplibregl.LngLatBounds();
          for (const p of pts) b.extend([p.Point.Longitude, p.Point.Latitude]);
          map.fitBounds(b, {
            padding: { top: 88, right: 48, bottom: 260, left: 48 },
            maxZoom: 14.5,
            duration: 650,
          });
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [selectedRoute, pollVehicles, syncGeoJsonSources]);

  // Sync favorite stops + settings changes (icon mode, types, settlements, lod)
  useEffect(() => {
    syncGeoJsonSources();
    const map = mapRef.current;
    if (map) {
      const z = map.getZoom();
      onLodChangeRef.current(computeLodStage(z, settings.lod), z);
    }
    refreshRegularStops();
    pollVehicles();
  }, [
    favoriteStops,
    settings.vehicleIconMode,
    settings.motionPrediction,
    settings.enabledTypes,
    settings.selectedSettlementIds,
    settings.lod,
    highlightedVehicleId,
    pollVehicles,
    refreshRegularStops,
    syncGeoJsonSources,
  ]);

  // Execute external camera flyTo commands (search hit, favorite tap, region jump)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraCommand) return;
    map.flyTo({
      center: [cameraCommand.lng, cameraCommand.lat],
      zoom: cameraCommand.zoom ?? Math.max(map.getZoom(), 15.2),
      duration: 650,
      essential: true,
    });
  }, [cameraCommand]);

  // Render user GPS location dot
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userLocation) return;
    if (!userMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'user-loc-dot';
      userMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat(userLocation)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userLocation);
    }
  }, [userLocation]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        setUserLocation(coords);
        mapRef.current?.flyTo({ center: coords, zoom: 15.6, duration: 700 });
      },
      () => {
        // Fallback to primary settlement center
        const primary = getSelectedSettlements(settings.selectedSettlementIds)[0];
        mapRef.current?.flyTo({
          center: primary.center,
          zoom: primary.defaultZoom,
          duration: 650,
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleReturnToRegion = () => {
    const primary = getSelectedSettlements(settings.selectedSettlementIds)[0];
    mapRef.current?.flyTo({
      center: primary.center,
      zoom: primary.defaultZoom,
      duration: 650,
    });
  };

  const stage = computeLodStage(zoom, settings.lod);
  const stageLabels: Record<LodStage, string> = {
    'fav-stops': 'Только избранные остановки',
    'fav-routes': 'Избранные остановки и маршруты',
    'all-stops': '+ Обычные остановки',
    'all-vehicles': '+ Весь транспорт онлайн',
  };

  return (
    <div className="map-stage">
      <div ref={containerRef} className="map-canvas" />

      {mapInitError && (
        <div className="fatal-error-screen" role="alert">
          <div className="fatal-error-card">
            <h2>Не удалось запустить карту (WebGL)</h2>
            <p className="fatal-error-detail">{mapInitError}</p>
            <button
              type="button"
              className="fatal-error-btn"
              onClick={() => window.location.reload()}
            >
              Повторить
            </button>
          </div>
        </div>
      )}

      {/* Top-left LOD & network status bar */}
      <div className="map-status-stack">
        <div className={`lod-pill stage-${stage}`}>
          <span className="lod-dot" />
          <span className="lod-text">{stageLabels[stage]}</span>
          <span className="lod-zoom mono-num">z{zoom.toFixed(1)}</span>
          {isRefreshing && <IconRefresh size={12} className="spin-icon" />}
        </div>

        {apiError && (
          <div className="map-warning-pill" role="alert">
            {apiError}
          </div>
        )}

        {outOfRegion && (
          <button
            type="button"
            className="map-region-pill"
            onClick={handleReturnToRegion}
          >
            Вне выбранных населённых пунктов · Вернуться
          </button>
        )}
      </div>

      {/* Right-side tactile map controls */}
      <div className="map-controls">
        <button
          type="button"
          className={`map-ctrl-btn ${settings.mapBaseMode === 'satellite' ? 'is-active' : ''}`}
          onClick={onToggleMapBase}
          title={settings.mapBaseMode === 'scheme' ? 'Включить спутник' : 'Включить схему'}
          aria-label="Переключить схему и спутник"
        >
          <IconLayers size={19} />
          <span className="map-ctrl-sub">
            {settings.mapBaseMode === 'scheme' ? 'Спут.' : 'Схема'}
          </span>
        </button>

        {Math.abs(bearing) > 2 && (
          <button
            type="button"
            className="map-ctrl-btn"
            onClick={() => mapRef.current?.easeTo({ bearing: 0, duration: 350 })}
            title="На север"
            aria-label="Выровнять карту на север"
          >
            <IconCompass
              size={19}
              style={{ transform: `rotate(${-bearing}deg)` }}
            />
          </button>
        )}

        <div className="map-zoom-group">
          <button
            type="button"
            className="map-ctrl-btn"
            onClick={() => mapRef.current?.zoomIn({ duration: 250 })}
            aria-label="Приблизить"
          >
            <IconPlus size={19} />
          </button>
          <button
            type="button"
            className="map-ctrl-btn"
            onClick={() => mapRef.current?.zoomOut({ duration: 250 })}
            aria-label="Отдалить"
          >
            <IconMinus size={19} />
          </button>
        </div>

        <button
          type="button"
          className="map-ctrl-btn map-ctrl-locate"
          onClick={handleLocateMe}
          title="Моё местоположение"
          aria-label="Моё местоположение"
        >
          <IconLocate size={19} />
        </button>
      </div>
    </div>
  );
}
