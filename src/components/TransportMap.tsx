import { useEffect, useRef, useState, useCallback, type MutableRefObject } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

// MapLibre GL v6 loads its GeoJSON/vector worker from a separate file;
// tell it the exact Vite-bundled asset URL so stop pins & route tracks always render.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

import {
  IconCompass,
  IconLocate,
  IconMinus,
  IconPlus,
} from './Icons';
import type {
  ApiRouteStops,
  ApiRouteTrack,
  ApiStop,
  ApiVehicle,
  AppSettings,
  FavoriteRoute,
  FavoriteStop,
  RouteDirection,
  SelectedRouteState,
  TransportType,
} from '../types/transport';
import { TRANSPORT_META, makeFavoriteRouteKey } from '../types/transport';
import {
  fetchSettlementTramStopIds,
  getBrainHeatmap,
  getCachedRouteTrack,
  getCachedStopServedTypes,
  getRectangleVehicles,
  getRouteStops,
  getRouteTrack,
  getRouteVehicles,
  getStopsInRectangle,
  hydrateRouteTracksFromStorage,
  querySyncedStopsInRect,
  resolveStopServedTypes,
  resolveVehicleDirection,
  syncStopsForSettlements,
} from '../api/transportApi';
import {
  SETTLEMENTS_UPDATED_EVENT,
  doesViewportOverlapSettlements,
  getSelectedSettlements,
  isPointInSettlements,
} from '../data/settlements';
import {
  getMetroStationTransfers,
  getRouteDisplayColor,
  resolveMetroStationLine,
} from '../data/minskMetro';
import { triggerHaptic } from '../utils/haptics';
import {
  HOUSE_NUMBER_LAYER_IDS,
  STREET_LABEL_LAYER_IDS,
  getMapStyleForSettings,
  registerSummerSatelliteProtocol,
  type ResolvedTheme,
} from '../utils/mapStyles';

registerSummerSatelliteProtocol(maplibregl);
import {
  loadCachedTramStopIds,
  loadLastGeo,
  saveCachedTramStopIds,
  saveLastGeo,
} from '../utils/storage';
import { renderVehicleMarkerHtml } from '../utils/vehicleSvg';
import { distanceMeters, motionEngine } from '../utils/motionEngine';
import { getRailStations } from '../api/railApi';
import { RAIL_STOP_TYPE, type RailStation } from '../types/rail';

export interface MapCameraSnapshot {
  center: [number, number];
  zoom: number;
  bearing: number;
}

export type MapCameraCommand =
  | {
      id: number;
      kind: 'focus';
      lng: number;
      lat: number;
      minZoom?: number;
      exactZoom?: number;
    }
  | {
      id: number;
      kind: 'fitRoute';
    }
  | {
      id: number;
      kind: 'restore';
      snapshot: MapCameraSnapshot;
    };

interface TransportMapProps {
  settings: AppSettings;
  resolvedTheme: ResolvedTheme;
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  selectedRoute: SelectedRouteState | null;
  highlightedVehicleId: string | null;
  cameraCommand: MapCameraCommand | null;
  cameraSnapshotRef?: MutableRefObject<(() => MapCameraSnapshot | null) | null>;
  onSelectStop: (stop: ApiStop) => void;
  onSelectVehicle: (vehicle: ApiVehicle, resolvedDir: RouteDirection) => void;
  onActiveRouteVehiclesCount: (count: number) => void;
  onMapBlankClick?: () => void;
  onMapInteractStart?: () => void;
}

interface ManagedMarker {
  marker: maplibregl.Marker;
  el: HTMLDivElement;
  rotatorEl: HTMLElement | null;
  renderSig: string;
  vehicle: ApiVehicle;
  resolvedDir: RouteDirection;
  lastLng: number;
  lastLat: number;
  lastGeoBearing: number;
  lastBearingStr: string;
  lastLayover: boolean;
  tier: 'regular' | 'fav' | 'selected';
  missedPolls: number;
  removeTimer: number | null;
  awaitingTrack: boolean;
  revealTimer: number | null;
  badgeDx: number;
  badgeDy: number;
  lastDeclutterSig: string;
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

const POLL_INTERVAL_MS = 3000;
const TRACK_REVEAL_TIMEOUT_MS = 1200;

// Crisp binary zoom thresholds: objects are strictly 100% visible or 0% hidden (never stuck half-faded),
// dissolving smoothly over THRESHOLD_FADE_MS (480ms) whenever zoom crosses a threshold.
const THRESHOLD_FADE_MS = 480;
const FAV_ROUTES_ZOOM = 11.2;
const SEL_ROUTE_LABELS_ZOOM = 12.2;
const REG_STOPS_ZOOM = 13.2;
const REG_STOPS_LABELS_ZOOM = 13.5;
const REG_VEHICLES_ZOOM = 14.4;

/**
 * Expands viewport bounds with both proportional and minimum geographic padding so
 * zooming in deeply (z17-z19) never drops vehicles whose predicted screen position is
 * ahead of their last raw GPS point, nor stops near screen edges.
 */
function expandBoundsForQuery(
  bounds: maplibregl.LngLatBounds,
  minPadLat: number,
  minPadLng: number,
  ratio = 0.35
): { north: number; south: number; west: number; east: number } {
  const latSpan = Math.max(0, bounds.getNorth() - bounds.getSouth());
  const lngSpan = Math.max(0, bounds.getEast() - bounds.getWest());
  const padLat = Math.max(latSpan * ratio, minPadLat);
  const padLng = Math.max(lngSpan * ratio, minPadLng);
  return {
    north: bounds.getNorth() + padLat,
    south: bounds.getSouth() - padLat,
    west: bounds.getWest() - padLng,
    east: bounds.getEast() + padLng,
  };
}

/**
 * Nonlinear power-law zoom scaling for vehicle markers:
 * - Compact & uncluttered at district overview (z14.7 -> 0.63x body, 0.90x legible badge)
 * - Natural street-level presence when zoomed in (z16.5 -> 0.88x, z17.5 -> 1.02x, z18.2+ -> 1.10x)
 * - Gently shrinks for far city overview (z11.5 -> 0.41x) without vanishing like strict 2^(z-z0) scaling.
 */
function computeMarkerScales(zoom: number): {
  bodyScale: number;
  badgeBoost: number;
} {
  const t = Math.max(0, Math.min(1, (zoom - 11.2) / 6.8));
  const bodyScale = 0.40 + 0.70 * Math.pow(t, 1.65);
  const targetBadgeScale = 0.76 + 0.28 * t;
  const badgeBoost = Math.max(0.94, Math.min(1.5, targetBadgeScale / bodyScale));
  return { bodyScale, badgeBoost };
}

// Smooth iOS-like camera deceleration curve for buttons, compass reset, and focus animations
const easeOutQuart = (t: number): number => 1 - Math.pow(1 - t, 4);

const GROUND_TRANSPORT_TYPES: TransportType[] = [0, 1, 2, 3];

function isStopVisibleForEnabledTypes(
  stopId: string,
  stopType: number | undefined,
  enabledTypes: TransportType[],
  tramIds: Set<string>
): boolean {
  const enabledSet = new Set(enabledTypes);
  if (stopType === RAIL_STOP_TYPE) return enabledSet.has(RAIL_STOP_TYPE);
  if (stopType === 2) return enabledSet.has(4);

  const enabledGround = GROUND_TRANSPORT_TYPES.filter((t) => enabledSet.has(t));
  if (enabledGround.length === 0) return false;
  if (enabledGround.length === GROUND_TRANSPORT_TYPES.length) return true;

  // Fast exact path: only trams (2) enabled among ground types
  if (enabledGround.length === 1 && enabledGround[0] === 2) {
    const served = getCachedStopServedTypes(stopId);
    if (served) return served.has(2);
    return tramIds.has(stopId);
  }

  // Partial subset of ground types: check cached served types for this stop
  const served = getCachedStopServedTypes(stopId);
  if (served) {
    for (const t of enabledGround) {
      if (served.has(t)) return true;
    }
    return false;
  }

  // If trams are enabled and we already know it's a tram stop, show immediately
  if (enabledSet.has(2) && tramIds.has(stopId)) return true;

  return false;
}

function needsGroundStopTypeResolution(enabledTypes: TransportType[]): boolean {
  const enabledGround = GROUND_TRANSPORT_TYPES.filter((t) => enabledTypes.includes(t));
  if (enabledGround.length === 0 || enabledGround.length === GROUND_TRANSPORT_TYPES.length) {
    return false;
  }
  if (enabledGround.length === 1 && enabledGround[0] === 2) {
    return false;
  }
  return true;
}

export function TransportMap({
  settings,
  resolvedTheme,
  favoriteStops,
  favoriteRoutes,
  selectedRoute,
  highlightedVehicleId,
  cameraCommand,
  cameraSnapshotRef,
  onSelectStop,
  onSelectVehicle,
  onActiveRouteVehiclesCount,
  onMapBlankClick,
  onMapInteractStart,
}: TransportMapProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const compassIconRef = useRef<HTMLSpanElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const styleGenRef = useRef(0);
  const lastStyleKeyRef = useRef('');
  const appliedStyleKeyRef = useRef('');
  const userInteractedRef = useRef(false);
  const initialGeoDoneRef = useRef(false);
  const mountedRef = useRef(true);
  const locateInFlightRef = useRef(false);
  const lastPollAtRef = useRef(0);
  const lastSelectedRouteIdRef = useRef<string | null>(selectedRoute?.routeId ?? null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!cameraSnapshotRef) return;
    cameraSnapshotRef.current = () => {
      const m = mapRef.current;
      if (!m) return null;
      const c = m.getCenter();
      return {
        center: [c.lng, c.lat],
        zoom: m.getZoom(),
        bearing: m.getBearing(),
      };
    };
    return () => {
      cameraSnapshotRef.current = null;
    };
  }, [cameraSnapshotRef]);

  const [mapReady, setMapReady] = useState(false);
  const [styleSwitching, setStyleSwitching] = useState(false);
  const styleSwitchTimerRef = useRef<number | null>(null);
  const [showCompass, setShowCompass] = useState(false);
  const showCompassRef = useRef(false);
  const [zoomLimit, setZoomLimit] = useState<'min' | 'max' | null>(null);
  const zoomLimitRef = useRef<'min' | 'max' | null>(null);
  const vmScaleRef = useRef(0.72);
  const badgeBoostRef = useRef(1);
  const lastDeclutterAtRef = useRef(0);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [outOfRegion, setOutOfRegion] = useState(false);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);

  // Refs for latest props inside async loops & map callbacks
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const resolvedThemeRef = useRef(resolvedTheme);
  resolvedThemeRef.current = resolvedTheme;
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
  const onActiveRouteVehiclesCountRef = useRef(onActiveRouteVehiclesCount);
  onActiveRouteVehiclesCountRef.current = onActiveRouteVehiclesCount;
  const onMapBlankClickRef = useRef(onMapBlankClick);
  onMapBlankClickRef.current = onMapBlankClick;
  const onMapInteractStartRef = useRef(onMapInteractStart);
  onMapInteractStartRef.current = onMapInteractStart;

  // Data caches for map layers
  const regularStopsRef = useRef<ApiStop[]>([]);
  const railStationsRef = useRef<RailStation[]>([]);
  const tramStopIdsRef = useRef<Set<string>>(new Set());
  const favTracksRef = useRef<Map<string, ApiRouteTrack>>(new Map());
  const selectedTrackRef = useRef<ApiRouteTrack | null>(null);
  const selectedRouteStopsRef = useRef<ApiRouteStops | null>(null);
  const brainHeatmapDataRef = useRef<GeoFeatureCollection>(EMPTY_FC);
  const lastDebugSyncAtRef = useRef(0);

  // Managed animated vehicle markers
  const markersRef = useRef<Map<string, ManagedMarker>>(new Map());
  const mapBearingRef = useRef<number>(0);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const rafRef = useRef<number | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const vehiclePollFailuresRef = useRef(0);
  const stopsAbortRef = useRef<AbortController | null>(null);
  const stopTypesAbortRef = useRef<AbortController | null>(null);
  const stopsClearTimerRef = useRef<number | null>(null);
  const selRouteVisibleRef = useRef(false);
  const selRouteRenderedKeyRef = useRef<string | null>(null);
  const selRouteFadeTimerRef = useRef<number | null>(null);
  const selRouteRevealRafRef = useRef<number | null>(null);
  const favStopsVisibleRef = useRef(false);
  const favStopsFadeTimerRef = useRef<number | null>(null);
  const favStopsRevealRafRef = useRef<number | null>(null);
  const favRoutesVisibleRef = useRef(false);
  const favRoutesFadeTimerRef = useRef<number | null>(null);
  const favRoutesRevealRafRef = useRef<number | null>(null);

  // Draw crisp retina stop icons on canvas:
  // - Ground / Tram / Favorite: strict architectural rounded squares (flat matte fill, crisp border)
  // - Metro: official Minsk Metro emblem (white disc, double red rings, geometric red M with V-beak)
  const registerStopImages = useCallback((map: maplibregl.Map, isDarkSurface: boolean) => {
    const drawRoundRect = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      r: number
    ) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    };

    // Match native display DPR (2x or 3x) instead of oversampling to 4x:
    // MapLibre symbol atlases sample with gl.LINEAR without mipmaps, so >2x downsampling causes Nyquist pixelation.
    const spriteDpr = Math.min(
      3,
      Math.max(2, Math.round(typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2))
    );

    const makeSquareBadge = (
      logicalSize: number,
      fill: string,
      drawGlyph: (ctx: CanvasRenderingContext2D, c: number) => void
    ) => {
      const px = Math.round(logicalSize * spriteDpr);
      const canvas = document.createElement('canvas');
      canvas.width = px;
      canvas.height = px;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.scale(spriteDpr, spriteDpr);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const c = logicalSize / 2;
      const pad = 3.5;
      const side = logicalSize - pad * 2;
      const radius = 5.2;

      // Soft natural elevation shadow (no white outer outline)
      ctx.save();
      ctx.shadowColor = 'rgba(8, 15, 28, 0.36)';
      ctx.shadowBlur = 3.1;
      ctx.shadowOffsetY = 1.05;
      drawRoundRect(ctx, pad, pad, side, side, radius);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();

      // Clip to squircle for soft Liquid Glass pillow-bevel gradient & gentle top sheen
      ctx.save();
      drawRoundRect(ctx, pad, pad, side, side, radius);
      ctx.clip();

      const bevelGrad = ctx.createLinearGradient(0, pad, 0, pad + side);
      bevelGrad.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
      bevelGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.05)');
      bevelGrad.addColorStop(0.78, 'rgba(0, 0, 0, 0)');
      bevelGrad.addColorStop(1, 'rgba(0, 0, 0, 0.12)');
      ctx.fillStyle = bevelGrad;
      ctx.fillRect(pad, pad, side, side);

      // Subtle inner top specular rim for light convexity (keeps dark graphite pins crisp even on dark maps)
      const rimGrad = ctx.createLinearGradient(0, pad, 0, pad + side);
      rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.44)');
      rimGrad.addColorStop(0.38, 'rgba(255, 255, 255, 0.08)');
      rimGrad.addColorStop(1, 'rgba(0, 0, 0, 0.10)');
      drawRoundRect(ctx, pad + 0.4, pad + 0.4, side - 0.8, side - 0.8, radius - 0.4);
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 0.7;
      ctx.stroke();

      drawGlyph(ctx, c);
      ctx.restore();
      return ctx.getImageData(0, 0, px, px);
    };

    // Bold, crisp architectural shelter glyph (thick strokes >= 1.6 CSS px so it stays razor-sharp at every zoom)
    const drawStopShelterGlyph = (
      ctx: CanvasRenderingContext2D,
      c: number,
      inkColor: string,
      glassColor: string
    ) => {
      ctx.save();
      const s = 15.5 / 24;
      ctx.translate(c - 12 * s, c - 12 * s);
      ctx.scale(s, s);

      // Clean tinted glass back wall
      ctx.fillStyle = glassColor;
      drawRoundRect(ctx, 6.2, 8.6, 11.6, 6.0, 0.8);
      ctx.fill();

      ctx.fillStyle = inkColor;

      // Bold cantilevered modern pavilion canopy roof
      drawRoundRect(ctx, 2.0, 3.6, 20.0, 3.8, 1.7);
      ctx.fill();

      // Sturdy symmetric left & right pillars
      drawRoundRect(ctx, 3.6, 6.8, 2.6, 13.6, 1.0);
      ctx.fill();
      drawRoundRect(ctx, 17.8, 6.8, 2.6, 13.6, 1.0);
      ctx.fill();

      // Clean horizontal bench seat & twin sturdy legs
      drawRoundRect(ctx, 7.8, 14.8, 8.4, 2.4, 1.0);
      ctx.fill();
      drawRoundRect(ctx, 9.0, 16.6, 2.0, 3.8, 0.8);
      ctx.fill();
      drawRoundRect(ctx, 13.0, 16.6, 2.0, 3.8, 0.8);
      ctx.fill();

      ctx.restore();
    };

    if (!map.hasImage('ground-stop-pin')) {
      // Modern Minsk dark graphite stop pavilion (#3F4652)
      const img = makeSquareBadge(28, '#3F4652', (ctx, c) =>
        drawStopShelterGlyph(ctx, c, '#FFFFFF', 'rgba(255, 255, 255, 0.24)')
      );
      if (img) map.addImage('ground-stop-pin', img, { pixelRatio: spriteDpr });
    }

    // Selected-route ground stop pins in canonical transport colors (same shape & crisp shelter glyph)
    if (!map.hasImage('route-stop-bus')) {
      const img = makeSquareBadge(28, TRANSPORT_META[0].minskColor, (ctx, c) =>
        drawStopShelterGlyph(ctx, c, TRANSPORT_META[0].inkOnColor, 'rgba(23, 20, 0, 0.16)')
      );
      if (img) map.addImage('route-stop-bus', img, { pixelRatio: spriteDpr });
    }
    if (!map.hasImage('route-stop-trolley')) {
      const img = makeSquareBadge(28, TRANSPORT_META[1].minskColor, (ctx, c) =>
        drawStopShelterGlyph(ctx, c, TRANSPORT_META[1].inkOnColor, 'rgba(11, 38, 20, 0.16)')
      );
      if (img) map.addImage('route-stop-trolley', img, { pixelRatio: spriteDpr });
    }
    if (!map.hasImage('route-stop-minibus')) {
      const img = makeSquareBadge(28, TRANSPORT_META[3].minskColor, (ctx, c) =>
        drawStopShelterGlyph(ctx, c, TRANSPORT_META[3].inkOnColor, 'rgba(31, 41, 55, 0.15)')
      );
      if (img) map.addImage('route-stop-minibus', img, { pixelRatio: spriteDpr });
    }

    if (!map.hasImage('tram-stop-pin')) {
      const img = makeSquareBadge(28, '#00BAC9', (ctx, c) => {
        // Overhead pantograph bar (crisp 1.6px stroke matching ground-stop-pin)
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(c - 3.2, c - 5.4);
        ctx.lineTo(c + 3.2, c - 5.4);
        ctx.moveTo(c, c - 5.4);
        ctx.lineTo(c, c - 3.5);
        ctx.stroke();

        // Crisp tram body
        drawRoundRect(ctx, c - 4.2, c - 3.4, 8.4, 7.1, 1.5);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();

        // Windshield & central headlamp
        ctx.fillStyle = '#00BAC9';
        drawRoundRect(ctx, c - 2.8, c - 2.2, 5.6, 2.7, 0.55);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(c, c + 1.85, 0.9, 0, Math.PI * 2);
        ctx.fill();

        // Rails
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(c - 2.3, c + 3.9);
        ctx.lineTo(c - 3.6, c + 5.7);
        ctx.moveTo(c + 2.3, c + 3.9);
        ctx.lineTo(c + 3.6, c + 5.7);
        ctx.stroke();
      });
      if (img) map.addImage('tram-stop-pin', img, { pixelRatio: spriteDpr });
    }

    // Stylized narrow red Metro "М" pin with soft shadow and subtle pillow gradient (no white border)
    if (!map.hasImage('metro-pin')) {
      const w = 28;
      const h = 21;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * spriteDpr);
      canvas.height = Math.round(h * spriteDpr);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(spriteDpr * 0.5, spriteDpr * 0.5);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        const traceMetroM = () => {
          ctx.beginPath();
          ctx.moveTo(9, 12.5);
          ctx.lineTo(17.5, 10.5);
          ctx.lineTo(28, 18.2);
          ctx.lineTo(38.5, 10.5);
          ctx.lineTo(47, 12.5);
          ctx.lineTo(47, 29.5);
          ctx.lineTo(35.8, 29.5);
          ctx.lineTo(33.2, 26.8);
          ctx.lineTo(28, 33.4);
          ctx.lineTo(22.8, 26.8);
          ctx.lineTo(20.2, 29.5);
          ctx.lineTo(9, 29.5);
          ctx.closePath();
        };

        // Soft elevation shadow + solid vivid red fill
        ctx.save();
        ctx.shadowColor = 'rgba(8, 15, 28, 0.42)';
        ctx.shadowBlur = 5.5;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = '#E02424';
        traceMetroM();
        ctx.fill();
        ctx.restore();

        // Gentle pillow-bevel sheen clipped to the "М" silhouette
        ctx.save();
        traceMetroM();
        ctx.clip();
        const mGrad = ctx.createLinearGradient(0, 10, 0, 34);
        mGrad.addColorStop(0, 'rgba(255, 255, 255, 0.25)');
        mGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.04)');
        mGrad.addColorStop(1, 'rgba(0, 0, 0, 0.12)');
        ctx.fillStyle = mGrad;
        ctx.fillRect(8, 9, 40, 26);
        ctx.restore();

        map.addImage(
          'metro-pin',
          ctx.getImageData(0, 0, canvas.width, canvas.height),
          { pixelRatio: spriteDpr }
        );
      }
    }

    if (!map.hasImage('rail-station-pin')) {
      const img = makeSquareBadge(28, '#B9382C', (ctx, c) => {
        // Centered compact electric train silhouette (~12px tall, drawRoundRect for older WebView safety)
        ctx.strokeStyle = '#FFFFFF';
        ctx.fillStyle = '#FFFFFF';
        ctx.lineWidth = 1.45;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        drawRoundRect(ctx, c - 4.4, c - 5.9, 8.8, 9.6, 1.9);
        ctx.stroke();
        drawRoundRect(ctx, c - 2.9, c - 4.3, 5.8, 3.2, 0.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(c - 2.1, c + 1.6, 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(c + 2.1, c + 1.6, 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(c - 2.6, c + 3.9);
        ctx.lineTo(c - 4.3, c + 5.9);
        ctx.moveTo(c + 2.6, c + 3.9);
        ctx.lineTo(c + 4.3, c + 5.9);
        ctx.moveTo(c - 4.0, c + 5.9);
        ctx.lineTo(c + 4.0, c + 5.9);
        ctx.stroke();
      });
      if (img) map.addImage('rail-station-pin', img, { pixelRatio: spriteDpr });
    }

    if (!map.hasImage('fav-stop-pin')) {
      const img = makeSquareBadge(29, '#D97706', (ctx, c) => {
        const bw = 7.6;
        const bh = 10.0;
        const bx = c - bw / 2;
        const by = c - bh / 2;
        const br = 1.25;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.moveTo(bx + br, by);
        ctx.lineTo(bx + bw - br, by);
        ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + br);
        ctx.lineTo(bx + bw, by + bh);
        ctx.lineTo(c, by + bh - 3.0);
        ctx.lineTo(bx, by + bh);
        ctx.lineTo(bx, by + br);
        ctx.quadraticCurveTo(bx, by, bx + br, by);
        ctx.closePath();
        ctx.fill();
      });
      if (img) map.addImage('fav-stop-pin', img, { pixelRatio: spriteDpr });
    }

    // Crisp colored transfer circles embedded inline in metro station map labels
    const registerTransferDot = (id: string, fillColor: string, forceReplace = false) => {
      if (map.hasImage(id)) {
        if (!forceReplace) return;
        map.removeImage(id);
      }
      const cssSize = 11;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(cssSize * spriteDpr);
      canvas.height = Math.round(cssSize * spriteDpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(spriteDpr, spriteDpr);
      const c = cssSize / 2;
      const r = 3.9;

      ctx.save();
      ctx.shadowColor = 'rgba(8, 15, 28, 0.32)';
      ctx.shadowBlur = 2;
      ctx.shadowOffsetY = 0.7;
      ctx.fillStyle = fillColor;
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Subtle Liquid Glass pillow sheen (no harsh border)
      ctx.save();
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.clip();
      const grad = ctx.createLinearGradient(0, c - r, 0, c + r);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
      grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.02)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cssSize, cssSize);
      ctx.restore();

      if (isDarkSurface && id === 'metro-transfer-moskovskaya') {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.arc(c, c, r - 0.3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), {
        pixelRatio: spriteDpr,
      });
    };

    registerTransferDot(
      'metro-transfer-moskovskaya',
      isDarkSurface ? '#8F88F0' : '#393186',
      true
    );
    registerTransferDot('metro-transfer-avtozavodskaya', '#E31E25');
    registerTransferDot('metro-transfer-zelenoluzhskaya', '#009746');

    // Crisp rounded forward chevrons (pointing +X / East along LineString vertex direction)
    const registerRouteArrow = (
      id: string,
      strokeColor: string,
      haloStroke: string
    ) => {
      if (map.hasImage(id)) return;
      const cssSize = 14;
      const px = Math.round(cssSize * spriteDpr);
      const canvas = document.createElement('canvas');
      canvas.width = px;
      canvas.height = px;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(spriteDpr, spriteDpr);

      const drawChevron = () => {
        ctx.beginPath();
        ctx.moveTo(5.0, 3.8);
        ctx.lineTo(8.8, 7.0);
        ctx.lineTo(5.0, 10.2);
      };

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.strokeStyle = haloStroke;
      ctx.lineWidth = 3.1;
      drawChevron();
      ctx.stroke();

      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.8;
      drawChevron();
      ctx.stroke();

      map.addImage(id, ctx.getImageData(0, 0, px, px), { pixelRatio: spriteDpr });
    };

    registerRouteArrow('route-arrow-light', '#FFFFFF', 'rgba(15, 23, 42, 0.24)');
    registerRouteArrow('route-arrow-dark', 'rgba(26, 21, 0, 0.84)', 'rgba(255, 255, 255, 0.32)');
  }, []);

  const ensureCustomLayers = useCallback(
    (map: maplibregl.Map): boolean => {
      if (!map.getStyle()) return false;

      const isDarkSurface =
        settingsRef.current.mapBaseMode === 'satellite' ||
        resolvedThemeRef.current === 'dark';

      const haloColor = isDarkSurface
        ? 'rgba(11, 15, 22, 0.94)'
        : 'rgba(255, 255, 255, 0.96)';

      try {
        registerStopImages(map, isDarkSurface);
        const curZoom = map.getZoom();

        const routeBeforeId = [
          'ofm-house-number',
          'ofm-road-name-minor',
          'ofm-road-name-major',
          'label_road',
        ].find((id) => Boolean(map.getLayer(id)));

        const addSourceIfMissing = (id: string, isRouteLine = false) => {
          if (!map.getSource(id)) {
            map.addSource(
              id,
              isRouteLine
                ? {
                    type: 'geojson',
                    data: EMPTY_FC,
                    maxzoom: 19,
                    buffer: 192,
                    tolerance: 0.25,
                  }
                : { type: 'geojson', data: EMPTY_FC, maxzoom: 19 }
            );
          }
        };

        addSourceIfMissing('fav-routes-src', true);
        addSourceIfMissing('selected-route-src', true);
        addSourceIfMissing('selected-route-stops-src');
        addSourceIfMissing('regular-stops-src');
        addSourceIfMissing('rail-stations-src');
        addSourceIfMissing('fav-stops-src');
        addSourceIfMissing('brain-debug-heatmap-src');
        addSourceIfMissing('brain-debug-vectors-src');
        addSourceIfMissing('brain-debug-raw-src');

        // 1. Favorite routes track lines (below street/house labels, crisp binary threshold with 480ms GPU fade)
        if (!map.getLayer('fav-routes-casing')) {
          map.addLayer(
            {
              id: 'fav-routes-casing',
              type: 'line',
              source: 'fav-routes-src',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': isDarkSurface ? '#0F141D' : '#FFFFFF',
                'line-width': ['interpolate', ['linear'], ['zoom'], 11, 5.5, 16, 8.5, 18, 11.5],
                'line-opacity': curZoom >= FAV_ROUTES_ZOOM ? 0.78 : 0,
                'line-opacity-transition': { duration: THRESHOLD_FADE_MS },
              },
            },
            routeBeforeId
          );
        }
        if (!map.getLayer('fav-routes-line')) {
          map.addLayer(
            {
              id: 'fav-routes-line',
              type: 'line',
              source: 'fav-routes-src',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': ['get', 'color'],
                'line-width': ['interpolate', ['linear'], ['zoom'], 11, 3, 16, 4.8, 18, 6.8],
                'line-opacity': curZoom >= FAV_ROUTES_ZOOM ? 0.92 : 0,
                'line-opacity-transition': { duration: THRESHOLD_FADE_MS },
              },
            },
            routeBeforeId
          );
        }
        if (!map.getLayer('fav-routes-arrows')) {
          map.addLayer(
            {
              id: 'fav-routes-arrows',
              type: 'symbol',
              source: 'fav-routes-src',
              layout: {
                'symbol-placement': 'line',
                'symbol-spacing': 96,
                'icon-image': ['coalesce', ['get', 'arrowIcon'], 'route-arrow-light'],
                'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.34, 16, 0.5, 18, 0.64],
                'icon-rotation-alignment': 'map',
                'icon-pitch-alignment': 'map',
                'icon-keep-upright': false,
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              },
              paint: {
                'icon-opacity': curZoom >= FAV_ROUTES_ZOOM ? 0.84 : 0,
                'icon-opacity-transition': { duration: THRESHOLD_FADE_MS },
              },
            },
            routeBeforeId
          );
        }

        // 2. Selected route highlighted track (below street/house labels, starts hidden at opacity 0 for smooth GPU reveal)
        if (!map.getLayer('selected-route-casing')) {
          map.addLayer(
            {
              id: 'selected-route-casing',
              type: 'line',
              source: 'selected-route-src',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': isDarkSurface ? '#0F141D' : '#FFFFFF',
                'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7.5, 16, 11.5, 18, 15.0],
                'line-opacity': 0,
                'line-opacity-transition': { duration: THRESHOLD_FADE_MS },
              },
            },
            routeBeforeId
          );
        }
        if (!map.getLayer('selected-route-line')) {
          map.addLayer(
            {
              id: 'selected-route-line',
              type: 'line',
              source: 'selected-route-src',
              layout: { 'line-join': 'round', 'line-cap': 'round' },
              paint: {
                'line-color': ['get', 'color'],
                'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.2, 16, 6.8, 18, 9.2],
                'line-opacity': 0,
                'line-opacity-transition': { duration: THRESHOLD_FADE_MS },
              },
            },
            routeBeforeId
          );
        }
        if (!map.getLayer('selected-route-arrows')) {
          map.addLayer(
            {
              id: 'selected-route-arrows',
              type: 'symbol',
              source: 'selected-route-src',
              layout: {
                'symbol-placement': 'line',
                'symbol-spacing': 76,
                'icon-image': ['coalesce', ['get', 'arrowIcon'], 'route-arrow-light'],
                'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.42, 16, 0.66, 18, 0.82],
                'icon-rotation-alignment': 'map',
                'icon-pitch-alignment': 'map',
                'icon-keep-upright': false,
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
              },
              paint: {
                'icon-opacity': 0,
                'icon-opacity-transition': { duration: THRESHOLD_FADE_MS },
              },
            },
            routeBeforeId
          );
        }

        const hasSelectedRoute = selectedRouteRef.current !== null;
        const regIconOpacity = curZoom >= REG_STOPS_ZOOM ? (hasSelectedRoute ? 0.46 : 1) : 0;
        const regTextOpacity = curZoom >= REG_STOPS_LABELS_ZOOM ? (hasSelectedRoute ? 0.4 : 1) : 0;

        // 3. Regular stops & metro stations (nonlinear exponential zoom compression matching vehicle scaling + 480ms GPU fade)
        if (!map.getLayer('regular-stops-circle')) {
          map.addLayer({
            id: 'regular-stops-circle',
            type: 'symbol',
            source: 'regular-stops-src',
            layout: {
              'icon-image': ['get', 'icon'],
              'icon-size': ['interpolate', ['exponential', 1.32], ['zoom'], 13.0, 0.45, 18.0, 1.14],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'symbol-sort-key': ['get', 'sortKey'],
              'text-field': [
                'case',
                ['!=', ['coalesce', ['get', 'transferIcon'], ''], ''],
                ['format', ['get', 'stopName'], {}, ' ', {}, ['image', ['get', 'transferIcon']]],
                ['get', 'stopName'],
              ],
              'text-font': ['Open Sans Semibold'],
              'text-letter-spacing': -0.035,
              'text-size': ['interpolate', ['exponential', 1.24], ['zoom'], 13.4, 7.6, 18.0, 14.2],
              'text-offset': [0, 1.26],
              'text-anchor': 'top',
              'text-max-width': 10.5,
              'text-optional': true,
              'text-padding': 3.5,
            },
            paint: {
              'icon-opacity': regIconOpacity,
              'icon-opacity-transition': { duration: THRESHOLD_FADE_MS },
              'text-opacity': regTextOpacity,
              'text-opacity-transition': { duration: THRESHOLD_FADE_MS },
              'text-color': isDarkSurface
                ? [
                    'match',
                    ['get', 'category'],
                    'metro-moskovskaya',
                    '#8F88F0',
                    'metro-avtozavodskaya',
                    '#FF7B86',
                    'metro-zelenoluzhskaya',
                    '#38E086',
                    'metro',
                    '#FF7B86',
                    'tram',
                    '#67F0FA',
                    '#FFFFFF',
                  ]
                : [
                    'match',
                    ['get', 'category'],
                    'metro-moskovskaya',
                    '#393186',
                    'metro-avtozavodskaya',
                    '#9E1420',
                    'metro-zelenoluzhskaya',
                    '#009746',
                    'metro',
                    '#9E1420',
                    'tram',
                    '#007F8C',
                    '#2C323B',
                  ],
              'text-halo-color': haloColor,
              'text-halo-width': ['interpolate', ['linear'], ['zoom'], 13.4, 0.7, 17.5, 1.15],
              'text-halo-blur': 0.4,
            },
          });
        }

        // Belarus Railway stations & halts (synchronized 1:1 with regular-stops-circle thresholds & 480ms GPU fade)
        if (!map.getLayer('rail-stations-circle')) {
          map.addLayer({
            id: 'rail-stations-circle',
            type: 'symbol',
            source: 'rail-stations-src',
            layout: {
              'icon-image': 'rail-station-pin',
              'icon-size': ['interpolate', ['exponential', 1.32], ['zoom'], 13.0, 0.45, 18.0, 1.14],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'symbol-sort-key': 0,
              'text-field': ['get', 'stopName'],
              'text-font': ['Open Sans Semibold'],
              'text-letter-spacing': -0.035,
              'text-size': ['interpolate', ['exponential', 1.24], ['zoom'], 13.4, 7.6, 18.0, 14.2],
              'text-offset': [0, 1.26],
              'text-anchor': 'top',
              'text-max-width': 10.5,
              'text-optional': true,
              'text-padding': 3.5,
            },
            paint: {
              'icon-opacity': regIconOpacity,
              'icon-opacity-transition': { duration: THRESHOLD_FADE_MS },
              'text-opacity': regTextOpacity,
              'text-opacity-transition': { duration: THRESHOLD_FADE_MS },
              'text-color': isDarkSurface ? '#FFB4AC' : '#91261C',
              'text-halo-color': haloColor,
              'text-halo-width': ['interpolate', ['linear'], ['zoom'], 13.4, 0.7, 17.5, 1.15],
              'text-halo-blur': 0.4,
            },
          });
        }

        // 4. Stops along selected route (same squircle pin shape & crisp glyph as regular stops, tinted in route color)
        if (!map.getLayer('selected-route-stops-circle')) {
          map.addLayer({
            id: 'selected-route-stops-circle',
            type: 'symbol',
            source: 'selected-route-stops-src',
            layout: {
              'icon-image': ['get', 'icon'],
              'icon-size': [
                'interpolate',
                ['exponential', 1.32],
                ['zoom'],
                10.5,
                0.34,
                13.0,
                0.48,
                18.0,
                1.14,
              ],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
            paint: {
              'icon-opacity': 0,
              'icon-opacity-transition': { duration: THRESHOLD_FADE_MS },
            },
          });
        }
        if (!map.getLayer('selected-route-stops-label')) {
          map.addLayer({
            id: 'selected-route-stops-label',
            type: 'symbol',
            source: 'selected-route-stops-src',
            layout: {
              'text-field': [
                'case',
                ['!=', ['coalesce', ['get', 'transferIcon'], ''], ''],
                ['format', ['get', 'stopName'], {}, ' ', {}, ['image', ['get', 'transferIcon']]],
                ['get', 'stopName'],
              ],
              'text-font': ['Noto Sans Bold'],
              'text-letter-spacing': -0.025,
              'text-size': ['interpolate', ['exponential', 1.24], ['zoom'], 12.0, 8.2, 18.0, 14.8],
              'text-offset': [0, 1.28],
              'text-anchor': 'top',
              'text-max-width': 10.5,
              'text-padding': 3.5,
            },
            paint: {
              'text-opacity': 0,
              'text-opacity-transition': { duration: THRESHOLD_FADE_MS },
              'text-color': isDarkSurface
                ? [
                    'match',
                    ['get', 'labelCategory'],
                    'metro-moskovskaya',
                    '#A6A0F7',
                    'metro-avtozavodskaya',
                    '#FF8C96',
                    'metro-zelenoluzhskaya',
                    '#4EE898',
                    'metro',
                    '#FF8C96',
                    'bus',
                    '#FFF8D6',
                    'trolley',
                    '#DFFCE8',
                    'tram',
                    '#DCF9FC',
                    '#FFFFFF',
                  ]
                : [
                    'match',
                    ['get', 'labelCategory'],
                    'metro-moskovskaya',
                    '#393186',
                    'metro-avtozavodskaya',
                    '#9E1420',
                    'metro-zelenoluzhskaya',
                    '#009746',
                    'metro',
                    '#9E1420',
                    'bus',
                    '#292000',
                    'trolley',
                    '#0A2B16',
                    'tram',
                    '#06323B',
                    '#111827',
                  ],
              'text-halo-color': haloColor,
              'text-halo-width': ['interpolate', ['linear'], ['zoom'], 12.0, 0.85, 17.5, 1.35],
              'text-halo-blur': 0.42,
            },
          });
        }

        // 5. Favorite stops (always visible at every zoom, nonlinearly scaled gold badge + label)
        if (!map.getLayer('fav-stops-halo')) {
          map.addLayer({
            id: 'fav-stops-halo',
            type: 'circle',
            source: 'fav-stops-src',
            paint: {
              'circle-radius': ['interpolate', ['exponential', 1.28], ['zoom'], 8.0, 8.5, 18.0, 21.0],
              'circle-color': '#F59E0B',
              'circle-opacity': 0,
              'circle-opacity-transition': { duration: THRESHOLD_FADE_MS },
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
              'icon-size': ['interpolate', ['exponential', 1.28], ['zoom'], 8.0, 0.46, 18.0, 1.18],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': ['get', 'stopName'],
              'text-font': ['Open Sans Semibold'],
              'text-letter-spacing': -0.035,
              'text-size': ['interpolate', ['exponential', 1.22], ['zoom'], 10.0, 8.0, 18.0, 14.2],
              'text-offset': [0, 1.32],
              'text-anchor': 'top',
              'text-max-width': 11,
              'text-optional': true,
              'text-padding': 2.5,
            },
            paint: {
              'icon-opacity': 0,
              'icon-opacity-transition': { duration: THRESHOLD_FADE_MS },
              'text-color': isDarkSurface ? '#FDE68A' : '#92400E',
              'text-halo-color': haloColor,
              'text-halo-width': ['interpolate', ['linear'], ['zoom'], 10.0, 0.75, 17.5, 1.2],
              'text-halo-blur': 0.4,
              'text-opacity': 0,
              'text-opacity-transition': { duration: THRESHOLD_FADE_MS },
            },
          });
        }

        // 6. Hidden developer Brain debug overlay (populated only when debugBrainOverlay is enabled)
        if (!map.getLayer('brain-debug-heatmap-circles')) {
          map.addLayer({
            id: 'brain-debug-heatmap-circles',
            type: 'circle',
            source: 'brain-debug-heatmap-src',
            paint: {
              'circle-radius': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                ['case', ['==', ['get', 'kind'], 'slow'], 5, 4],
                14,
                ['case', ['==', ['get', 'kind'], 'slow'], 11, 8],
                17,
                ['case', ['==', ['get', 'kind'], 'slow'], 18, 12],
              ],
              'circle-color': [
                'case',
                ['==', ['get', 'kind'], 'slow'],
                '#FF453A',
                '#FF9F0A',
              ],
              'circle-opacity': [
                'case',
                ['==', ['get', 'kind'], 'slow'],
                0.38,
                0.32,
              ],
              'circle-stroke-width': 1.2,
              'circle-stroke-color': [
                'case',
                ['==', ['get', 'kind'], 'slow'],
                '#FF453A',
                '#FF9F0A',
              ],
              'circle-stroke-opacity': 0.72,
            },
          });
        }
        if (!map.getLayer('brain-debug-heatmap-labels')) {
          map.addLayer({
            id: 'brain-debug-heatmap-labels',
            type: 'symbol',
            source: 'brain-debug-heatmap-src',
            minzoom: 13,
            filter: ['==', ['get', 'kind'], 'slow'],
            layout: {
              'text-field': ['get', 'label'],
              'text-font': ['Open Sans Semibold'],
              'text-size': 10.5,
              'text-offset': [0, 1.1],
              'text-anchor': 'top',
              'text-allow-overlap': false,
              'text-optional': true,
            },
            paint: {
              'text-color': isDarkSurface ? '#FFB4AC' : '#991B1B',
              'text-halo-color': haloColor,
              'text-halo-width': 1.1,
            },
          });
        }
        if (!map.getLayer('brain-debug-vectors-line')) {
          map.addLayer({
            id: 'brain-debug-vectors-line',
            type: 'line',
            source: 'brain-debug-vectors-src',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#38BDF8',
              'line-width': 1.8,
              'line-opacity': 0.72,
              'line-dasharray': [2, 2],
            },
          });
        }
        if (!map.getLayer('brain-debug-raw-dots')) {
          map.addLayer({
            id: 'brain-debug-raw-dots',
            type: 'circle',
            source: 'brain-debug-raw-src',
            paint: {
              'circle-radius': 3.5,
              'circle-color': '#38BDF8',
              'circle-opacity': 0.85,
              'circle-stroke-width': 1.2,
              'circle-stroke-color': '#0F172A',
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

  const syncRailStationsSource = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const source = map.getSource('rail-stations-src') as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    if (!settingsRef.current.enabledTypes.includes(RAIL_STOP_TYPE)) {
      source.setData(EMPTY_FC);
      return;
    }
    const favoriteIds = new Set(favStopsRef.current.map((stop) => stop.stopId));
    source.setData({
      type: 'FeatureCollection',
      features: railStationsRef.current
        .filter((station) => !favoriteIds.has(station.id))
        .map((station) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [station.lng, station.lat] },
          properties: {
            stopId: station.id,
            stopName: station.title,
            address: [station.settlement, station.region].filter(Boolean).join(', '),
            bearing: 0,
            stopType: RAIL_STOP_TYPE,
          },
        })),
    });
  }, []);

  // Update ONLY fav-stops-src (filtered by enabled transport types, with smooth GPU fade-in/out)
  const syncFavStopsSource = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const favStopsSrc = map.getSource('fav-stops-src') as maplibregl.GeoJSONSource | undefined;
    if (!favStopsSrc) return;
    const enabledTypes = settingsRef.current.enabledTypes;
    const tramIds = tramStopIdsRef.current;
    const hasSel = selectedRouteRef.current !== null;

    const setFavStopsOpacity = (visible: boolean, instant = false) => {
      const dur = instant ? 0 : THRESHOLD_FADE_MS;
      const haloOp: maplibregl.DataDrivenPropertyValueSpecification<number> = visible
        ? hasSel
          ? ['case', ['boolean', ['get', 'onSelectedRoute'], false], 0.18, 0.08]
          : 0.18
        : 0;
      const iconOp: maplibregl.DataDrivenPropertyValueSpecification<number> = visible
        ? hasSel
          ? ['case', ['boolean', ['get', 'onSelectedRoute'], false], 1, 0.54]
          : 1
        : 0;
      const textOp: maplibregl.DataDrivenPropertyValueSpecification<number> = visible
        ? hasSel
          ? ['case', ['boolean', ['get', 'onSelectedRoute'], false], 1, 0.46]
          : 1
        : 0;
      if (map.getLayer('fav-stops-halo')) {
        map.setPaintProperty('fav-stops-halo', 'circle-opacity-transition', { duration: dur });
        map.setPaintProperty('fav-stops-halo', 'circle-opacity', haloOp);
      }
      if (map.getLayer('fav-stops-circle')) {
        map.setPaintProperty('fav-stops-circle', 'icon-opacity-transition', { duration: dur });
        map.setPaintProperty('fav-stops-circle', 'icon-opacity', iconOp);
        map.setPaintProperty('fav-stops-circle', 'text-opacity-transition', { duration: dur });
        map.setPaintProperty('fav-stops-circle', 'text-opacity', textOp);
      }
    };

    const sel = selectedRouteRef.current;
    const selStopsList =
      sel && selectedRouteStopsRef.current
        ? sel.direction === 'A'
          ? selectedRouteStopsRef.current.StopsA
          : selectedRouteStopsRef.current.StopsB
        : [];
    const selStopIds = new Set(selStopsList.map((s) => String(s.StopId)));

    const features: GeoFeature[] = favStopsRef.current
      .filter((st) =>
        isStopVisibleForEnabledTypes(String(st.stopId), st.stopType ?? 1, enabledTypes, tramIds)
      )
      .map((st) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [st.lng, st.lat] },
        properties: {
          stopId: st.stopId,
          stopName: st.stopName,
          address: st.address,
          bearing: st.bearing,
          stopType: st.stopType ?? 1,
          onSelectedRoute: selStopIds.has(String(st.stopId)),
        },
      }));

    if (features.length > 0) {
      if (favStopsFadeTimerRef.current !== null) {
        window.clearTimeout(favStopsFadeTimerRef.current);
        favStopsFadeTimerRef.current = null;
      }
      const needsReveal = !favStopsVisibleRef.current;
      if (needsReveal) {
        setFavStopsOpacity(false, true);
      }
      favStopsSrc.setData({ type: 'FeatureCollection', features });
      favStopsVisibleRef.current = true;
      if (needsReveal) {
        if (favStopsRevealRafRef.current !== null) {
          window.cancelAnimationFrame(favStopsRevealRafRef.current);
        }
        favStopsRevealRafRef.current = window.requestAnimationFrame(() => {
          favStopsRevealRafRef.current = window.requestAnimationFrame(() => {
            favStopsRevealRafRef.current = null;
            if (!favStopsVisibleRef.current || mapRef.current !== map) return;
            setFavStopsOpacity(true, false);
          });
        });
      } else {
        setFavStopsOpacity(true, false);
      }
    } else {
      if (favStopsRevealRafRef.current !== null) {
        window.cancelAnimationFrame(favStopsRevealRafRef.current);
        favStopsRevealRafRef.current = null;
      }
      if (favStopsVisibleRef.current) {
        favStopsVisibleRef.current = false;
        setFavStopsOpacity(false, false);
        if (favStopsFadeTimerRef.current !== null) {
          window.clearTimeout(favStopsFadeTimerRef.current);
        }
        favStopsFadeTimerRef.current = window.setTimeout(() => {
          favStopsFadeTimerRef.current = null;
          if (favStopsVisibleRef.current) return;
          const m = mapRef.current;
          if (!m) return;
          (m.getSource('fav-stops-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        }, THRESHOLD_FADE_MS + 60);
      } else if (favStopsFadeTimerRef.current === null) {
        favStopsSrc.setData(EMPTY_FC);
      }
    }
  }, []);

  // Update ONLY regular-stops-src so viewport stop refreshes never re-tile route lines
  const syncRegularStopsSource = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!map.getSource('regular-stops-src')) {
      const ok = ensureCustomLayers(map);
      if (!ok) return;
      styleReadyRef.current = true;
    }

    const regStopsSrc = map.getSource('regular-stops-src') as maplibregl.GeoJSONSource | undefined;
    if (!regStopsSrc) return;

    if (regularStopsRef.current.length > 0) {
      const enabledTypes = settingsRef.current.enabledTypes;
      const tramEnabled = enabledTypes.includes(2);
      const favIds = new Set(favStopsRef.current.map((x) => String(x.stopId)));
      const sel = selectedRouteRef.current;
      const selStopsList =
        sel && selectedRouteStopsRef.current
          ? sel.direction === 'A'
            ? selectedRouteStopsRef.current.StopsA
            : selectedRouteStopsRef.current.StopsB
          : [];
      const selStopIds = new Set(selStopsList.map((s) => String(s.StopId)));
      const tramIds = tramStopIdsRef.current;

      const overlapsSelectedStop = (st: ApiStop): boolean => {
        if (selStopIds.size === 0) return false;
        if (selStopIds.has(String(st.StopId))) return true;
        // Also hide any duplicate stop badge sitting right on top of a selected-route dot (< ~18m)
        const lat = st.Point.Latitude;
        const lng = st.Point.Longitude;
        for (const s of selStopsList) {
          if (
            Math.abs(s.Point.Latitude - lat) < 0.00017 &&
            Math.abs(s.Point.Longitude - lng) < 0.00028
          ) {
            return true;
          }
        }
        return false;
      };

      regStopsSrc.setData({
        type: 'FeatureCollection',
        features: regularStopsRef.current
          .filter(
            (st) =>
              !favIds.has(String(st.StopId)) &&
              !overlapsSelectedStop(st) &&
              isStopVisibleForEnabledTypes(String(st.StopId), st.StopType, enabledTypes, tramIds)
          )
          .map((st) => {
            const isMetro = st.StopType === 2;
            const metroLine = isMetro ? resolveMetroStationLine(st.StopName) : null;
            const transfers = isMetro ? getMetroStationTransfers(st.StopName) : [];
            const transferIcon =
              transfers.length > 0 ? `metro-transfer-${transfers[0].targetLineId}` : '';
            const isTram = !isMetro && tramEnabled && tramIds.has(String(st.StopId));
            const category = isMetro
              ? metroLine
                ? `metro-${metroLine.lineId}`
                : 'metro'
              : isTram
                ? 'tram'
                : 'ground';
            const icon = isMetro ? 'metro-pin' : isTram ? 'tram-stop-pin' : 'ground-stop-pin';
            const sortKey = isMetro ? 1 : isTram ? 2 : 3;
            return {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [st.Point.Longitude, st.Point.Latitude] },
              properties: {
                stopId: st.StopId,
                stopName: st.StopName,
                address: st.Address,
                bearing: st.Bearing,
                stopType: st.StopType,
                category,
                icon,
                transferIcon,
                sortKey,
              },
            };
          }),
      });
    } else {
      regStopsSrc.setData(EMPTY_FC);
    }
  }, [ensureCustomLayers]);

  // Lazily resolve served transport types for visible ground stops when a partial subset of [0,1,2,3] is enabled
  const resolveVisibleStopTypes = useCallback(() => {
    stopTypesAbortRef.current?.abort();
    stopTypesAbortRef.current = null;

    const enabledTypes = settingsRef.current.enabledTypes;
    if (!needsGroundStopTypeResolution(enabledTypes)) return;

    const tramEnabled = enabledTypes.includes(2);
    const tramIds = tramStopIdsRef.current;
    const seen = new Set<string>();
    const missingRegular: string[] = [];
    const missingFav: string[] = [];

    for (const st of favStopsRef.current) {
      if ((st.stopType ?? 1) !== 1) continue;
      const sid = String(st.stopId);
      if (seen.has(sid)) continue;
      if (getCachedStopServedTypes(sid)) continue;
      if (tramEnabled && tramIds.has(sid)) continue;
      seen.add(sid);
      missingFav.push(sid);
    }

    for (const st of regularStopsRef.current) {
      if (st.StopType !== 1) continue;
      const sid = String(st.StopId);
      if (seen.has(sid)) continue;
      if (getCachedStopServedTypes(sid)) continue;
      if (tramEnabled && tramIds.has(sid)) continue;
      seen.add(sid);
      missingRegular.push(sid);
    }

    const queue = [...missingFav, ...missingRegular];
    if (queue.length === 0) return;

    const ac = new AbortController();
    stopTypesAbortRef.current = ac;
    const favSet = new Set(missingFav);
    let cursor = 0;
    let resolvedSinceSync = 0;
    let favDirty = false;
    let regDirty = false;

    const flush = () => {
      if (ac.signal.aborted) return;
      if (favDirty) {
        favDirty = false;
        syncFavStopsSource();
      }
      if (regDirty) {
        regDirty = false;
        syncRegularStopsSource();
      }
      resolvedSinceSync = 0;
    };

    const worker = async () => {
      while (!ac.signal.aborted && cursor < queue.length) {
        const sid = queue[cursor++];
        const types = await resolveStopServedTypes(sid, ac.signal);
        if (ac.signal.aborted) return;
        if (types !== null) {
          if (favSet.has(sid)) favDirty = true;
          else regDirty = true;
          resolvedSinceSync += 1;
          if (resolvedSinceSync >= 6) {
            flush();
          }
        }
      }
    };

    const concurrency = Math.min(6, queue.length);
    void Promise.all(Array.from({ length: concurrency }, worker)).then(() => {
      flush();
    });
  }, [syncFavStopsSource, syncRegularStopsSource]);

  // Push current GeoJSON sources to MapLibre
  const syncGeoJsonSources = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!map.getSource('regular-stops-src')) {
      const ok = ensureCustomLayers(map);
      if (!ok) return;
      styleReadyRef.current = true;
    }

    const s = settingsRef.current;

    // Favorite stops (visible at ALL zoom levels, filtered by enabled transport types)
    syncFavStopsSource();

    // Favorite routes lines (smooth GPU fade-in/out on star/unstar, filter toggle, and FAV_ROUTES_ZOOM)
    const favRoutesSrc = map.getSource('fav-routes-src') as maplibregl.GeoJSONSource | undefined;
    if (favRoutesSrc) {
      const setFavRoutesOpacity = (visible: boolean, instant = false) => {
        const dur = instant ? 0 : THRESHOLD_FADE_MS;
        const canShow = visible && map.getZoom() >= FAV_ROUTES_ZOOM;
        if (map.getLayer('fav-routes-casing')) {
          map.setPaintProperty('fav-routes-casing', 'line-opacity-transition', { duration: dur });
          map.setPaintProperty('fav-routes-casing', 'line-opacity', canShow ? 0.78 : 0);
        }
        if (map.getLayer('fav-routes-line')) {
          map.setPaintProperty('fav-routes-line', 'line-opacity-transition', { duration: dur });
          map.setPaintProperty('fav-routes-line', 'line-opacity', canShow ? 0.92 : 0);
        }
        if (map.getLayer('fav-routes-arrows')) {
          map.setPaintProperty('fav-routes-arrows', 'icon-opacity-transition', { duration: dur });
          map.setPaintProperty('fav-routes-arrows', 'icon-opacity', canShow ? 0.84 : 0);
        }
      };

      const features: GeoFeature[] = [];
      for (const fav of favRoutesRef.current) {
        if (!s.enabledTypes.includes(fav.type)) continue;
        const track = favTracksRef.current.get(fav.routeId);
        if (!track) continue;
        const pts = fav.direction === 'A' ? track.PointsA : track.PointsB;
        if (pts.length < 2) continue;
        const lineColor = getRouteDisplayColor(
          fav.type,
          {
            routeId: fav.routeId,
            number: fav.number,
            startStopName: fav.startStopName,
            finishStopName: fav.finishStopName,
          },
          s.vehicleIconMode
        );
        const arrowIcon =
          fav.type === 0 || fav.type === 1 || fav.type === 3
            ? 'route-arrow-dark'
            : 'route-arrow-light';
        features.push({
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: pts.map((p) => [p.Point.Longitude, p.Point.Latitude]),
          },
          properties: {
            routeId: fav.routeId,
            direction: fav.direction,
            color: lineColor,
            arrowIcon,
          },
        });
      }

      if (features.length > 0) {
        if (favRoutesFadeTimerRef.current !== null) {
          window.clearTimeout(favRoutesFadeTimerRef.current);
          favRoutesFadeTimerRef.current = null;
        }
        const needsReveal = !favRoutesVisibleRef.current;
        if (needsReveal) {
          setFavRoutesOpacity(false, true);
        }
        favRoutesSrc.setData({ type: 'FeatureCollection', features });
        favRoutesVisibleRef.current = true;
        if (needsReveal) {
          if (favRoutesRevealRafRef.current !== null) {
            window.cancelAnimationFrame(favRoutesRevealRafRef.current);
          }
          favRoutesRevealRafRef.current = window.requestAnimationFrame(() => {
            favRoutesRevealRafRef.current = window.requestAnimationFrame(() => {
              favRoutesRevealRafRef.current = null;
              if (!favRoutesVisibleRef.current || mapRef.current !== map) return;
              setFavRoutesOpacity(true, false);
            });
          });
        } else {
          setFavRoutesOpacity(true, false);
        }
      } else {
        if (favRoutesRevealRafRef.current !== null) {
          window.cancelAnimationFrame(favRoutesRevealRafRef.current);
          favRoutesRevealRafRef.current = null;
        }
        if (favRoutesVisibleRef.current) {
          favRoutesVisibleRef.current = false;
          setFavRoutesOpacity(false, false);
          if (favRoutesFadeTimerRef.current !== null) {
            window.clearTimeout(favRoutesFadeTimerRef.current);
          }
          favRoutesFadeTimerRef.current = window.setTimeout(() => {
            favRoutesFadeTimerRef.current = null;
            if (favRoutesVisibleRef.current) return;
            const m = mapRef.current;
            if (!m) return;
            (m.getSource('fav-routes-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
          }, THRESHOLD_FADE_MS + 60);
        } else if (favRoutesFadeTimerRef.current === null) {
          favRoutesSrc.setData(EMPTY_FC);
        }
      }
    }

    // Regular stops (kept intact during 480ms fade-out; cleared only by post-fade timer when zoomed out)
    syncRegularStopsSource();
    syncRailStationsSource();

    // Selected route track + stops with smooth GPU fade-in on open/switch and fade-out on close
    const setSelectedRouteOpacity = (visible: boolean, instant = false) => {
      const dur = instant ? 0 : THRESHOLD_FADE_MS;
      const showLabels = visible && map.getZoom() >= SEL_ROUTE_LABELS_ZOOM;
      const apply = (
        layerId: string,
        prop: 'line-opacity' | 'icon-opacity' | 'text-opacity',
        val: number
      ) => {
        if (!map.getLayer(layerId)) return;
        map.setPaintProperty(layerId, `${prop}-transition`, { duration: dur });
        map.setPaintProperty(layerId, prop, val);
      };
      apply('selected-route-casing', 'line-opacity', visible ? 0.94 : 0);
      apply('selected-route-line', 'line-opacity', visible ? 1 : 0);
      apply('selected-route-arrows', 'icon-opacity', visible ? 0.94 : 0);
      apply('selected-route-stops-circle', 'icon-opacity', visible ? 1 : 0);
      apply('selected-route-stops-label', 'text-opacity', showLabels ? 1 : 0);
    };

    const selRouteSrc = map.getSource('selected-route-src') as maplibregl.GeoJSONSource | undefined;
    const selStopsSrc = map.getSource('selected-route-stops-src') as maplibregl.GeoJSONSource | undefined;
    const sel = selectedRouteRef.current;
    const selColor = sel
      ? getRouteDisplayColor(
          sel.type,
          {
            routeId: sel.routeId,
            number: sel.number,
            startStopName: sel.startStopName,
            finishStopName: sel.finishStopName,
          },
          s.vehicleIconMode
        )
      : TRANSPORT_META[0].minskColor;
    const selArrowIcon =
      sel && (sel.type === 0 || sel.type === 1 || sel.type === 3)
        ? 'route-arrow-dark'
        : 'route-arrow-light';

    const pts =
      sel && selectedTrackRef.current
        ? sel.direction === 'A'
          ? selectedTrackRef.current.PointsA
          : selectedTrackRef.current.PointsB
        : [];
    const favIds = new Set(favStopsRef.current.map((x) => String(x.stopId)));
    const stList =
      sel && selectedRouteStopsRef.current
        ? (sel.direction === 'A'
            ? selectedRouteStopsRef.current.StopsA
            : selectedRouteStopsRef.current.StopsB
          ).filter((st) => !favIds.has(String(st.StopId)))
        : [];
    const hasRouteGeom = sel !== null && (pts.length >= 2 || stList.length > 0);

    if (hasRouteGeom && sel) {
      if (selRouteFadeTimerRef.current !== null) {
        window.clearTimeout(selRouteFadeTimerRef.current);
        selRouteFadeTimerRef.current = null;
      }

      const routeKey = `${sel.routeId}|${sel.direction}|${selColor}`;
      const needsReveal = !selRouteVisibleRef.current || selRouteRenderedKeyRef.current !== routeKey;

      if (needsReveal) {
        // Ensure new geometry enters at opacity 0 first so MapLibre never flashes full color on frame 1
        setSelectedRouteOpacity(false, true);
      }

      if (selRouteSrc) {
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
                  color: selColor,
                  arrowIcon: selArrowIcon,
                },
              },
            ],
          });
        } else {
          selRouteSrc.setData(EMPTY_FC);
        }
      }

      if (selStopsSrc) {
        if (stList.length > 0) {
          const routeStopIcon =
            sel.type === 4
              ? 'metro-pin'
              : sel.type === 2
                ? 'tram-stop-pin'
                : sel.type === 1
                  ? 'route-stop-trolley'
                  : sel.type === 3
                    ? 'route-stop-minibus'
                    : 'route-stop-bus';
          selStopsSrc.setData({
            type: 'FeatureCollection',
            features: stList.map((st) => {
              const isMetro = sel.type === 4 || st.StopType === 2;
              const metroLine = isMetro ? resolveMetroStationLine(st.StopName) : null;
              const transfers = isMetro ? getMetroStationTransfers(st.StopName) : [];
              const transferIcon =
                transfers.length > 0 ? `metro-transfer-${transfers[0].targetLineId}` : '';
              const labelCategory = isMetro
                ? metroLine
                  ? `metro-${metroLine.lineId}`
                  : 'metro'
                : sel.type === 0
                  ? 'bus'
                  : sel.type === 1
                    ? 'trolley'
                    : sel.type === 2
                      ? 'tram'
                      : 'minibus';
              return {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [st.Point.Longitude, st.Point.Latitude] },
                properties: {
                  stopId: st.StopId,
                  stopName: st.StopName,
                  address: st.Address,
                  bearing: st.Bearing,
                  stopType: st.StopType,
                  color: selColor,
                  icon: st.StopType === 2 ? 'metro-pin' : routeStopIcon,
                  labelCategory,
                  transferIcon,
                },
              };
            }),
          });
        } else {
          selStopsSrc.setData(EMPTY_FC);
        }
      }

      selRouteRenderedKeyRef.current = routeKey;
      selRouteVisibleRef.current = true;

      if (needsReveal) {
        if (selRouteRevealRafRef.current !== null) {
          window.cancelAnimationFrame(selRouteRevealRafRef.current);
          selRouteRevealRafRef.current = null;
        }
        // Double-rAF guarantees MapLibre paints the uploaded source at opacity 0 before GPU fade-in begins
        const gen = styleGenRef.current;
        selRouteRevealRafRef.current = window.requestAnimationFrame(() => {
          selRouteRevealRafRef.current = window.requestAnimationFrame(() => {
            selRouteRevealRafRef.current = null;
            if (gen !== styleGenRef.current || !selRouteVisibleRef.current || mapRef.current !== map) return;
            setSelectedRouteOpacity(true, false);
          });
        });
      }
    } else if (!sel) {
      if (selRouteRevealRafRef.current !== null) {
        window.cancelAnimationFrame(selRouteRevealRafRef.current);
        selRouteRevealRafRef.current = null;
      }
      if (selRouteVisibleRef.current) {
        selRouteVisibleRef.current = false;
        selRouteRenderedKeyRef.current = null;
        // Fade out smoothly on GPU before clearing GeoJSON data & restoring regular stops beneath
        setSelectedRouteOpacity(false, false);
        if (selRouteFadeTimerRef.current !== null) {
          window.clearTimeout(selRouteFadeTimerRef.current);
        }
        selRouteFadeTimerRef.current = window.setTimeout(() => {
          selRouteFadeTimerRef.current = null;
          if (selectedRouteRef.current !== null || selRouteVisibleRef.current) return;
          selectedTrackRef.current = null;
          selectedRouteStopsRef.current = null;
          const m = mapRef.current;
          if (!m) return;
          (m.getSource('selected-route-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
          (m.getSource('selected-route-stops-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
          syncRegularStopsSource();
        }, THRESHOLD_FADE_MS + 60);
      } else if (selRouteFadeTimerRef.current === null) {
        selectedTrackRef.current = null;
        selectedRouteStopsRef.current = null;
        selRouteSrc?.setData(EMPTY_FC);
        selStopsSrc?.setData(EMPTY_FC);
      }
    } else {
      // Selected route changed, geometry still loading: hide & clear previous route immediately
      if (selRouteRevealRafRef.current !== null) {
        window.cancelAnimationFrame(selRouteRevealRafRef.current);
        selRouteRevealRafRef.current = null;
      }
      if (selRouteFadeTimerRef.current !== null) {
        window.clearTimeout(selRouteFadeTimerRef.current);
        selRouteFadeTimerRef.current = null;
      }
      selRouteVisibleRef.current = false;
      selRouteRenderedKeyRef.current = null;
      setSelectedRouteOpacity(false, true);
      selRouteSrc?.setData(EMPTY_FC);
      selStopsSrc?.setData(EMPTY_FC);
    }

    // Softly dim non-route background stops while an open route is focused on the map
    const curZ = map.getZoom();
    const hasSel = sel !== null;
    const regIconOp = curZ >= REG_STOPS_ZOOM ? (hasSel ? 0.46 : 1) : 0;
    const regTextOp = curZ >= REG_STOPS_LABELS_ZOOM ? (hasSel ? 0.4 : 1) : 0;
    if (map.getLayer('regular-stops-circle')) {
      map.setPaintProperty('regular-stops-circle', 'icon-opacity', regIconOp);
      map.setPaintProperty('regular-stops-circle', 'text-opacity', regTextOp);
    }
    if (map.getLayer('rail-stations-circle')) {
      map.setPaintProperty('rail-stations-circle', 'icon-opacity', regIconOp);
      map.setPaintProperty('rail-stations-circle', 'text-opacity', regTextOp);
    }

    const debugHeatmapSrc = map.getSource('brain-debug-heatmap-src') as maplibregl.GeoJSONSource | undefined;
    if (s.debugBrainOverlay) {
      debugHeatmapSrc?.setData(brainHeatmapDataRef.current);
    } else {
      debugHeatmapSrc?.setData(EMPTY_FC);
      (map.getSource('brain-debug-vectors-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
      (map.getSource('brain-debug-raw-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
    }
  }, [ensureCustomLayers, syncFavStopsSource, syncRegularStopsSource, syncRailStationsSource]);

  const railwayEnabled = settings.enabledTypes.includes(RAIL_STOP_TYPE);
  useEffect(() => {
    if (!mapReady || !railwayEnabled) {
      syncRailStationsSource();
      return;
    }
    if (railStationsRef.current.length > 0) {
      syncRailStationsSource();
      return;
    }
    let cancelled = false;
    getRailStations()
      .then((res) => {
        if (cancelled) return;
        railStationsRef.current = res.stations;
        syncRailStationsSource();
      })
      .catch(() => {
        // Search and station sheets surface any configuration/network error directly.
      });
    return () => {
      cancelled = true;
    };
  }, [mapReady, railwayEnabled, syncRailStationsSource]);

  // Load exact tram stop IDs for active settlements (instant from 24h cache, debounced background refresh)
  const [placesRev, setPlacesRev] = useState(0);
  useEffect(() => {
    const onPlaces = () => setPlacesRev((v) => v + 1);
    window.addEventListener(SETTLEMENTS_UPDATED_EVENT, onPlaces);
    return () => window.removeEventListener(SETTLEMENTS_UPDATED_EVENT, onPlaces);
  }, []);

  const settlementKey = settings.selectedSettlementIds.slice().sort().join(',');
  useEffect(() => {
    const ids = settingsRef.current.selectedSettlementIds;
    const cached = loadCachedTramStopIds(ids);
    if (cached) {
      tramStopIdsRef.current = new Set(cached);
      syncRegularStopsSource();
      return;
    }

    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      const settlements = getSelectedSettlements(ids);
      fetchSettlementTramStopIds(settlements, ac.signal)
        .then((stopIds) => {
          if (ac.signal.aborted || stopIds.length === 0) return;
          tramStopIdsRef.current = new Set(stopIds);
          saveCachedTramStopIds(ids, stopIds);
          syncRegularStopsSource();
        })
        .catch(() => {
          // Best-effort; stops still render as ground stops
        });
    }, 650);
    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [settlementKey, placesRev, syncRegularStopsSource]);

  const loadViewportStopsRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const settlements = getSelectedSettlements(settingsRef.current.selectedSettlementIds);
    const ac = new AbortController();
    void syncStopsForSettlements(settlements, ac.signal).then((ok) => {
      if (ok && !ac.signal.aborted) {
        loadViewportStopsRef.current?.();
      }
    });
    return () => ac.abort();
  }, [settlementKey, placesRev]);

  // Track in-flight background route-track fetches so regular buses snap to real roads
  const prefetchingRoutesRef = useRef<Set<string>>(new Set());

  const revealMarker = useCallback((entry: ManagedMarker) => {
    if (!entry.awaitingTrack) return;
    entry.awaitingTrack = false;
    if (entry.revealTimer !== null) {
      window.clearTimeout(entry.revealTimer);
      entry.revealTimer = null;
    }
    const id = String(entry.vehicle.VehicleId);
    if (markersRef.current.get(id) !== entry || entry.removeTimer !== null) return;

    const mapBrg = mapRef.current ? mapRef.current.getBearing() : mapBearingRef.current;
    mapBearingRef.current = mapBrg;
    const pose = motionEngine.evaluatePosition(
      id,
      performance.now(),
      settingsRef.current.motionPrediction,
      settingsRef.current.brainPrediction
    );
    if (pose) {
      entry.lastLng = pose.lng;
      entry.lastLat = pose.lat;
      entry.marker.setLngLat([pose.lng, pose.lat]);
      entry.lastGeoBearing = pose.bearing;
      if (entry.rotatorEl) {
        const screenBrg = (((pose.bearing - mapBrg) % 360) + 360) % 360;
        const brgStr = screenBrg.toFixed(3);
        entry.lastBearingStr = brgStr;
        entry.rotatorEl.style.transform = `rotate(${brgStr}deg)`;
      }
      if (pose.isLayover !== entry.lastLayover) {
        entry.lastLayover = pose.isLayover;
        entry.el.classList.toggle('is-layover', pose.isLayover);
      }
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (
          !entry.awaitingTrack &&
          entry.removeTimer === null &&
          markersRef.current.get(id) === entry
        ) {
          entry.el.classList.remove('is-entering');
        }
      });
    });
  }, []);

  const prefetchTracksForVehicles = useCallback(
    (items: Array<{ vehicle: ApiVehicle; resolvedDir: RouteDirection; isFav: boolean }>) => {
      const center = mapRef.current?.getCenter() ?? null;
      const selRouteId = selectedRouteRef.current?.routeId ?? null;
      const candidates = new Map<string, { rid: string; priority: number; dist2: number }>();

      for (const { vehicle, isFav } of items) {
        const rid = String(vehicle.RouteId);
        if (getCachedRouteTrack(rid) || prefetchingRoutesRef.current.has(rid)) continue;
        const prio = selRouteId === rid ? 0 : isFav ? 1 : 2;
        const dLat = center ? vehicle.Point.Latitude - center.lat : 0;
        const dLng = center ? vehicle.Point.Longitude - center.lng : 0;
        const dist2 = dLat * dLat + dLng * dLng;
        const prev = candidates.get(rid);
        if (!prev || prio < prev.priority || (prio === prev.priority && dist2 < prev.dist2)) {
          candidates.set(rid, { rid, priority: prio, dist2 });
        }
      }

      if (candidates.size === 0) return;

      const missingIds = Array.from(candidates.values())
        .sort((a, b) => a.priority - b.priority || a.dist2 - b.dist2)
        .slice(0, 64)
        .map((c) => c.rid);

      for (const rid of missingIds) prefetchingRoutesRef.current.add(rid);

      const CONCURRENCY = 6;
      let cursor = 0;
      async function worker() {
        while (cursor < missingIds.length) {
          const rid = missingIds[cursor++];
          try {
            const track = await getRouteTrack(rid);
            const now = performance.now();
            for (const entry of markersRef.current.values()) {
              if (String(entry.vehicle.RouteId) === rid) {
                const dir = resolveVehicleDirection(
                  entry.vehicle,
                  track,
                  motionEngine.getDirectionHint(String(entry.vehicle.VehicleId))
                );
                entry.resolvedDir = dir;
                motionEngine.ingestVehicle(entry.vehicle, dir, track, now, {
                  snapImmediately: entry.awaitingTrack,
                });
                if (entry.awaitingTrack) {
                  revealMarker(entry);
                }
              }
            }
          } catch {
            // Release any markers waiting on this failed track so they still appear promptly
            for (const entry of markersRef.current.values()) {
              if (String(entry.vehicle.RouteId) === rid && entry.awaitingTrack) {
                revealMarker(entry);
              }
            }
          } finally {
            prefetchingRoutesRef.current.delete(rid);
          }
        }
      }

      void Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, missingIds.length) }, worker)
      );
    },
    [revealMarker]
  );

  const syncMarkerRotations = useCallback((currentMapBearing: number) => {
    mapBearingRef.current = currentMapBearing;
    for (const m of markersRef.current.values()) {
      if (!m.rotatorEl) continue;
      const screenBrg = (((m.lastGeoBearing - currentMapBearing) % 360) + 360) % 360;
      const brgStr = screenBrg.toFixed(3);
      if (brgStr !== m.lastBearingStr) {
        m.lastBearingStr = brgStr;
        m.rotatorEl.style.transform = `rotate(${brgStr}deg)`;
      }
    }
  }, []);

  // Screen-space decluttering for clustered vehicle bubbles:
  // - Vehicle figures stay strictly at their true GPS/track coordinates (no pushing apart)
  // - Uses warm-started smooth radial ellipse separation (zero 90° axis-flip snaps)
  // - Frame-rate independent damping + max glide speed cap so bubbles drift imperceptibly
  const declutterVehicleMarkers = useCallback((map: maplibregl.Map, now: number) => {
    const stageEl = stageRef.current;
    if (!stageEl || markersRef.current.size === 0) return;

    const prevAt = lastDeclutterAtRef.current;
    lastDeclutterAtRef.current = now;
    const dt = prevAt > 0 ? Math.min(0.05, Math.max(0.004, (now - prevAt) / 1000)) : 1 / 60;

    const regHidden = stageEl.classList.contains('is-reg-hidden');
    const favHidden = stageEl.classList.contains('is-fav-hidden');
    const vmScale = Math.max(0.28, vmScaleRef.current);
    const badgeBoost = Math.max(0.8, badgeBoostRef.current);
    const badgeScale = vmScale * badgeBoost;
    const canvas = map.getCanvas();
    const viewW = canvas.clientWidth || window.innerWidth;
    const viewH = canvas.clientHeight || window.innerHeight;

    type Item = {
      id: string;
      m: ManagedMarker;
      bx0: number;
      by0: number;
      bx: number;
      by: number;
      hw: number;
      hh: number;
      baseLocalY: number;
    };

    const items: Item[] = [];
    const iconMode = settingsRef.current.vehicleIconMode;

    for (const [id, m] of markersRef.current.entries()) {
      if (m.awaitingTrack || m.removeTimer !== null) continue;
      if (m.tier === 'regular' && regHidden) continue;
      if (m.tier === 'fav' && favHidden) continue;

      const pt = map.project([m.lastLng, m.lastLat]);
      if (pt.x < -80 || pt.x > viewW + 80 || pt.y < -80 || pt.y > viewH + 80) continue;

      // Actual unscaled offset from figure center to badge center matching app.css (.vm-badge)
      const baseLocalY =
        iconMode === 'classic'
          ? 23.5
          : m.vehicle.Type === 2
            ? 34.5
            : m.vehicle.Type === 3
              ? 20.5
              : m.vehicle.Type === 1
                ? 30.5
                : 27.5;
      const numLen = String(m.vehicle.Number || '').length;
      const bw = Math.max(22, (numLen * 6.0 + (m.tier === 'fav' ? 17 : 11)) * badgeScale);
      const bh = 19.2 * badgeScale;
      // Warm-start from current settled offset with gentle pull toward natural anchor
      items.push({
        id,
        m,
        bx0: pt.x,
        by0: pt.y + baseLocalY * vmScale,
        bx: pt.x + m.badgeDx * 0.88,
        by: pt.y + baseLocalY * vmScale + m.badgeDy * 0.88,
        hw: bw * 0.5,
        hh: bh * 0.5,
        baseLocalY,
      });
    }

    const n = items.length;
    if (n === 0) return;

    // 1. Warm-started smooth radial ellipse separation (eliminates 90° X/Y snap-flips)
    const maxBadgeRadius = 24;
    if (n >= 2) {
      for (let iter = 0; iter < 3; iter++) {
        let movedAny = false;
        for (let i = 0; i < n; i++) {
          const a = items[i];
          for (let j = i + 1; j < n; j++) {
            const b = items[j];
            const rx = a.hw + b.hw;
            const ry = a.hh + b.hh;
            const dx = b.bx - a.bx;
            const dy = b.by - a.by;
            // Quick AABB reject
            if (Math.abs(dx) >= rx || Math.abs(dy) >= ry) continue;

            const nx = dx / rx;
            const ny = dy / ry;
            const d = Math.hypot(nx, ny);
            if (d >= 1) continue;

            movedAny = true;
            let ux: number;
            let uy: number;
            if (d < 0.002) {
              // Deterministic angle tie-breaker so coincident bubbles never mirror-flip
              const hash = (a.id < b.id ? 1 : -1) * 0.65;
              ux = Math.cos(hash);
              uy = Math.sin(hash);
            } else {
              ux = nx / d;
              uy = ny / d;
            }
            const push = (1 - d) * 0.34;
            const sx = ux * rx * push;
            const sy = uy * ry * push;
            a.bx -= sx;
            a.by -= sy;
            b.bx += sx;
            b.by += sy;
          }
        }
        // Soft anchor spring & tight leash radius
        for (const it of items) {
          it.bx += (it.bx0 - it.bx) * 0.06;
          it.by += (it.by0 - it.by) * 0.06;
          const ddx = it.bx - it.bx0;
          const ddy = it.by - it.by0;
          const r = Math.hypot(ddx, ddy);
          if (r > maxBadgeRadius) {
            it.bx = it.bx0 + (ddx / r) * maxBadgeRadius;
            it.by = it.by0 + (ddy / r) * maxBadgeRadius;
          }
        }
        if (!movedAny) break;
      }
    } else {
      items[0].bx = items[0].bx0;
      items[0].by = items[0].by0;
    }

    // 2. Frame-rate independent low-pass glide with max velocity cap (barely noticeable to the eye)
    const alpha = 1 - Math.exp(-dt * 4.2);
    const maxStep = 90 * dt;

    for (const it of items) {
      const m = it.m;
      const targetBdx = it.bx - it.bx0;
      const targetBdy = it.by - it.by0;

      let stepX = (targetBdx - m.badgeDx) * alpha;
      let stepY = (targetBdy - m.badgeDy) * alpha;
      const stepMag = Math.hypot(stepX, stepY);
      if (stepMag > maxStep && stepMag > 0) {
        const k = maxStep / stepMag;
        stepX *= k;
        stepY *= k;
      }

      m.badgeDx += stepX;
      m.badgeDy += stepY;

      if (Math.abs(m.badgeDx) < 0.06 && Math.abs(targetBdx) < 0.06) m.badgeDx = 0;
      if (Math.abs(m.badgeDy) < 0.06 && Math.abs(targetBdy) < 0.06) m.badgeDy = 0;

      // Convert screen-pixel badge offsets into .vm-root's local unscaled space
      const localBdx = m.badgeDx / vmScale;
      const localBdy = m.badgeDy / vmScale;
      const dispScreen = Math.hypot(m.badgeDx, m.badgeDy);
      const tetherOp = Math.min(0.62, Math.max(0, (dispScreen - 8) / 10) * 0.62);
      const showTether = tetherOp > 0.02;
      const tetherEndY = it.baseLocalY + localBdy;
      const tetherLen = showTether ? Math.max(0, Math.hypot(localBdx, tetherEndY) - 6) : 0;
      const tetherDeg = showTether ? (Math.atan2(tetherEndY, localBdx) * 180) / Math.PI : 90;

      const sig = `${localBdx.toFixed(1)}|${localBdy.toFixed(1)}|${tetherOp.toFixed(2)}`;
      if (sig === m.lastDeclutterSig) continue;
      m.lastDeclutterSig = sig;

      const s = m.el.style;
      s.setProperty('--badge-dx', `${localBdx.toFixed(2)}px`);
      s.setProperty('--badge-dy', `${localBdy.toFixed(2)}px`);
      s.setProperty('--tether-len', `${tetherLen.toFixed(1)}px`);
      s.setProperty('--tether-deg', `${tetherDeg.toFixed(1)}deg`);
      s.setProperty('--tether-op', tetherOp.toFixed(2));
    }
  }, []);

  // Continuous high-refresh (up to 120fps) conservative motion loop powered by motionEngine
  const startAnimationLoop = useCallback(() => {
    if (rafRef.current !== null) return;
    const tick = (now: number) => {
      const map = mapRef.current;
      if (document.hidden || markersRef.current.size === 0) {
        if (markersRef.current.size === 0 && map && lastDebugSyncAtRef.current > 0) {
          (map.getSource('brain-debug-vectors-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
          (map.getSource('brain-debug-raw-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
          lastDebugSyncAtRef.current = 0;
        }
        rafRef.current = null;
        return;
      }

      const predEnabled = settingsRef.current.motionPrediction;
      const useBrain = settingsRef.current.brainPrediction;
      const mapBrg = map ? map.getBearing() : mapBearingRef.current;
      mapBearingRef.current = mapBrg;

      for (const [id, m] of markersRef.current.entries()) {
        if (m.awaitingTrack) continue;
        const pose = motionEngine.evaluatePosition(id, now, predEnabled, useBrain);
        if (!pose) continue;
        if (
          Math.abs(pose.lng - m.lastLng) > 1e-9 ||
          Math.abs(pose.lat - m.lastLat) > 1e-9
        ) {
          m.lastLng = pose.lng;
          m.lastLat = pose.lat;
          m.marker.setLngLat([pose.lng, pose.lat]);
        }
        m.lastGeoBearing = pose.bearing;
        if (m.rotatorEl) {
          const screenBrg = (((pose.bearing - mapBrg) % 360) + 360) % 360;
          const brgStr = screenBrg.toFixed(3);
          if (brgStr !== m.lastBearingStr) {
            m.lastBearingStr = brgStr;
            m.rotatorEl.style.transform = `rotate(${brgStr}deg)`;
          }
        }
        if (pose.isLayover !== m.lastLayover) {
          m.lastLayover = pose.isLayover;
          m.el.classList.toggle('is-layover', pose.isLayover);
        }
      }

      if (map) {
        declutterVehicleMarkers(map, now);
        if (settingsRef.current.debugBrainOverlay && now - lastDebugSyncAtRef.current >= 200) {
          lastDebugSyncAtRef.current = now;
          const rawFeatures: GeoFeature[] = [];
          const vecFeatures: GeoFeature[] = [];
          for (const [id, m] of markersRef.current.entries()) {
            if (m.awaitingTrack) continue;
            const dp = motionEngine.getDebugPose(id);
            if (!dp) continue;
            rawFeatures.push({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [dp.rawLng, dp.rawLat] },
              properties: {
                isBrainActive: dp.isBrainActive,
                regime: dp.regime ?? '',
              },
            });
            if (
              distanceMeters(
                { Latitude: dp.rawLat, Longitude: dp.rawLng },
                { Latitude: dp.displayLat, Longitude: dp.displayLng }
              ) > 2
            ) {
              vecFeatures.push({
                type: 'Feature',
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [dp.rawLng, dp.rawLat],
                    [dp.displayLng, dp.displayLat],
                  ],
                },
                properties: {
                  regime: dp.regime ?? '',
                },
              });
            }
          }
          (map.getSource('brain-debug-raw-src') as maplibregl.GeoJSONSource | undefined)?.setData({
            type: 'FeatureCollection',
            features: rawFeatures,
          });
          (map.getSource('brain-debug-vectors-src') as maplibregl.GeoJSONSource | undefined)?.setData({
            type: 'FeatureCollection',
            features: vecFeatures,
          });
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [declutterVehicleMarkers]);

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
      const useBrain = settingsRef.current.brainPrediction;
      const selVehicleId = highlightedVehicleIdRef.current;
      const selRoute = selectedRouteRef.current;
      const mapBrg = map.getBearing();
      mapBearingRef.current = mapBrg;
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

        const existing = markersRef.current.get(id);

        motionEngine.ingestVehicle(vehicle, resolvedDir, track, now, {
          snapImmediately: existing?.awaitingTrack,
        });
        const pose = motionEngine.evaluatePosition(id, now, predEnabled, useBrain);
        const initLng = pose ? pose.lng : vehicle.Point.Longitude;
        const initLat = pose ? pose.lat : vehicle.Point.Latitude;
        const initGeoBearing = pose ? pose.bearing : vehicle.Bearing;
        const initScreenBearing = (((initGeoBearing - mapBrg) % 360) + 360) % 360;
        const initLayover = pose ? pose.isLayover : false;

        const isSelected =
          selVehicleId === id ||
          (selRoute !== null &&
            selRoute.routeId === rid &&
            selRoute.direction === resolvedDir);
        const tier: ManagedMarker['tier'] = isSelected ? 'selected' : isFav ? 'fav' : 'regular';
        const tierClass =
          tier === 'selected'
            ? 'is-selected-veh'
            : tier === 'fav'
            ? 'is-fav-only'
            : 'is-regular';

        const sig = `${mode}|${vehicle.Type}|${vehicle.Number}|${isFav ? 1 : 0}|${isSelected ? 1 : 0}`;

        if (existing) {
          if (existing.removeTimer !== null) {
            window.clearTimeout(existing.removeTimer);
            existing.removeTimer = null;
            existing.el.classList.remove('is-leaving');
          }
          existing.missedPolls = 0;
          existing.vehicle = vehicle;
          existing.resolvedDir = resolvedDir;
          existing.lastGeoBearing = initGeoBearing;
          if (existing.tier !== tier) {
            existing.tier = tier;
            existing.el.classList.remove('is-regular', 'is-fav-only', 'is-selected-veh');
            existing.el.classList.add(tierClass);
          }
          if (existing.lastLayover !== initLayover) {
            existing.lastLayover = initLayover;
            existing.el.classList.toggle('is-layover', initLayover);
          }

          if (existing.renderSig !== sig) {
            existing.renderSig = sig;
            existing.el.innerHTML = renderVehicleMarkerHtml({
              type: vehicle.Type,
              number: vehicle.Number,
              bearing: initScreenBearing,
              mode,
              isFavorite: isFav,
              isSelected,
            });
            existing.rotatorEl = existing.el.querySelector('.vm-rotator') as HTMLElement | null;
            existing.lastBearingStr = initScreenBearing.toFixed(3);
          }
          existing.el.style.zIndex = isSelected ? '30' : isFav ? '20' : '10';
          if (existing.awaitingTrack && track) {
            revealMarker(existing);
          }
        } else {
          const needsTrack = !track && vehicle.Type !== 4;
          const el = document.createElement('div');
          el.className = `vehicle-marker-shell ${tierClass} is-entering${initLayover ? ' is-layover' : ''}`;
          el.style.zIndex = isSelected ? '30' : isFav ? '20' : '10';
          el.innerHTML = renderVehicleMarkerHtml({
            type: vehicle.Type,
            number: vehicle.Number,
            bearing: initScreenBearing,
            mode,
            isFavorite: isFav,
            isSelected,
          });

          const entry: ManagedMarker = {
            // subpixelPositioning disables MapLibre's Math.round() on translate(x,y);
            // imperceptible 0.02deg rotation defeats Chrome/WebKit pure-2D-translation pixel snapping
            // so the GPU compositor uses continuous bilinear filtering across neighboring pixels.
            marker: new maplibregl.Marker({
              element: el,
              anchor: 'center',
              subpixelPositioning: true,
              rotation: 0.02,
            })
              .setLngLat([initLng, initLat])
              .addTo(map),
            el,
            rotatorEl: el.querySelector('.vm-rotator') as HTMLElement | null,
            renderSig: sig,
            vehicle,
            resolvedDir,
            lastLng: initLng,
            lastLat: initLat,
            lastGeoBearing: initGeoBearing,
            lastBearingStr: initScreenBearing.toFixed(3),
            lastLayover: initLayover,
            tier,
            missedPolls: 0,
            removeTimer: null,
            awaitingTrack: needsTrack,
            revealTimer: null,
            badgeDx: 0,
            badgeDy: 0,
            lastDeclutterSig: '',
          };

          el.addEventListener('click', (ev) => {
            if (entry.removeTimer !== null || entry.awaitingTrack) return;
            ev.stopPropagation();
            onSelectVehicleRef.current(entry.vehicle, entry.resolvedDir);
          });

          markersRef.current.set(id, entry);
          if (needsTrack) {
            entry.revealTimer = window.setTimeout(() => {
              entry.revealTimer = null;
              revealMarker(entry);
            }, TRACK_REVEAL_TIMEOUT_MS);
          } else {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                if (entry.removeTimer === null && markersRef.current.get(id) === entry) {
                  el.classList.remove('is-entering');
                }
              });
            });
          }
        }
      }

      const curZoom = map.getZoom();
      const enabledSet = new Set(settingsRef.current.enabledTypes);
      const favRouteKeySet = new Set(favRoutesRef.current.map((f) => f.key));
      const screenBounds = expandBoundsForQuery(map.getBounds(), 0.001, 0.0015, 0.12);

      for (const [id, entry] of markersRef.current.entries()) {
        if (!nextIds.has(id) && entry.removeTimer === null) {
          const rid = String(entry.vehicle.RouteId);
          const fKey = makeFavoriteRouteKey(rid, entry.resolvedDir);
          const stillSelected =
            selVehicleId === id ||
            (selRoute !== null &&
              selRoute.routeId === rid &&
              selRoute.direction === entry.resolvedDir);
          const stillFav =
            curZoom >= FAV_ROUTES_ZOOM &&
            enabledSet.has(entry.vehicle.Type) &&
            favRouteKeySet.has(fKey);
          const stillRegular =
            curZoom >= REG_VEHICLES_ZOOM && enabledSet.has(entry.vehicle.Type);

          const tierAllowedAtZoom =
            entry.tier === 'selected'
              ? stillSelected || stillFav || stillRegular
              : entry.tier === 'fav'
              ? stillFav || stillRegular
              : stillRegular;

          const inVisibleScreen =
            entry.lastLat >= screenBounds.south &&
            entry.lastLat <= screenBounds.north &&
            entry.lastLng >= screenBounds.west &&
            entry.lastLng <= screenBounds.east;

          // Hold visible vehicles smoothly across up to 2 transient missed polls (e.g. server GPS jitter)
          // before beginning the 480ms fade-out.
          if (tierAllowedAtZoom && inVisibleScreen && entry.missedPolls < 2) {
            entry.missedPolls += 1;
            continue;
          }

          if (entry.revealTimer !== null) {
            window.clearTimeout(entry.revealTimer);
            entry.revealTimer = null;
          }
          if (entry.awaitingTrack) {
            entry.awaitingTrack = false;
            entry.marker.remove();
            markersRef.current.delete(id);
            continue;
          }

          entry.el.classList.add('is-leaving');
          entry.removeTimer = window.setTimeout(() => {
            entry.marker.remove();
            if (markersRef.current.get(id) === entry) {
              markersRef.current.delete(id);
            }
          }, THRESHOLD_FADE_MS + 60);
        }
      }

      motionEngine.pruneStale(now);
      prefetchTracksForVehicles(items);
      if (markersRef.current.size > 0) {
        startAnimationLoop();
      }
    },
    [prefetchTracksForVehicles, revealMarker, startAnimationLoop]
  );

  // Single authoritative out-of-region computation shared by map moveend & settlement filter changes
  const recomputeOutOfRegion = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getZoom() < 11.2) {
      setOutOfRegion(false);
      return;
    }
    const qBounds = expandBoundsForQuery(map.getBounds(), 0.004, 0.006, 0.25);
    const settlements = getSelectedSettlements(settingsRef.current.selectedSettlementIds);
    const overlaps = doesViewportOverlapSettlements(
      qBounds.west,
      qBounds.south,
      qBounds.east,
      qBounds.north,
      settlements
    );
    setOutOfRegion(!overlaps);
  }, []);

  // Fetch regular stops in viewport when above REG_STOPS_ZOOM; keep existing stops intact while 480ms GPU fade-out runs
  const refreshRegularStops = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;

    const s = settingsRef.current;
    const hasSurfaceOrMetro = s.enabledTypes.some((t) => t !== RAIL_STOP_TYPE);
    if (!hasSurfaceOrMetro) {
      stopsAbortRef.current?.abort();
      stopTypesAbortRef.current?.abort();
      if (regularStopsRef.current.length > 0) {
        regularStopsRef.current = [];
        syncRegularStopsSource();
      }
      return;
    }

    const zoom = map.getZoom();
    if (zoom < REG_STOPS_ZOOM) {
      // Do not clear GeoJSON abruptly — wait until the 480ms fade-out completes
      if (stopsClearTimerRef.current === null && regularStopsRef.current.length > 0) {
        stopsClearTimerRef.current = window.setTimeout(() => {
          stopsClearTimerRef.current = null;
          if (mapRef.current && mapRef.current.getZoom() < REG_STOPS_ZOOM) {
            regularStopsRef.current = [];
            syncRegularStopsSource();
          }
        }, THRESHOLD_FADE_MS + 60);
      }
      return;
    }

    if (stopsClearTimerRef.current !== null) {
      window.clearTimeout(stopsClearTimerRef.current);
      stopsClearTimerRef.current = null;
    }

    const qBounds = expandBoundsForQuery(map.getBounds(), 0.0025, 0.004, 0.25);
    const settlements = getSelectedSettlements(s.selectedSettlementIds);
    const overlaps = doesViewportOverlapSettlements(
      qBounds.west,
      qBounds.south,
      qBounds.east,
      qBounds.north,
      settlements
    );
    if (!overlaps) {
      regularStopsRef.current = [];
      syncRegularStopsSource();
      return;
    }

    const nw = { Latitude: qBounds.north, Longitude: qBounds.west };
    const se = { Latitude: qBounds.south, Longitude: qBounds.east };

    const syncedStops = querySyncedStopsInRect(nw, se, settlements);
    if (syncedStops !== null) {
      stopsAbortRef.current?.abort();
      regularStopsRef.current = syncedStops.filter((st) =>
        isPointInSettlements(st.Point.Latitude, st.Point.Longitude, settlements)
      );
      syncRegularStopsSource();
      resolveVisibleStopTypes();
      return;
    }

    stopsAbortRef.current?.abort();
    const ac = new AbortController();
    stopsAbortRef.current = ac;

    try {
      const stops = await getStopsInRectangle(nw, se, ac.signal);
      if (ac.signal.aborted) return;
      regularStopsRef.current = stops.filter((st) =>
        isPointInSettlements(st.Point.Latitude, st.Point.Longitude, settlements)
      );
      syncRegularStopsSource();
      resolveVisibleStopTypes();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        // Soft fail; don't overwrite error if live poll handles it
      }
    }
  }, [resolveVisibleStopTypes, syncRegularStopsSource]);

  loadViewportStopsRef.current = () => {
    void refreshRegularStops();
  };

  // Poll live vehicles with crisp binary zoom thresholds (markers fade out over 480ms on threshold cross)
  const pollVehicles = useCallback(async (force = false) => {
    const map = mapRef.current;
    if (!map) return;

    const nowMs = performance.now();
    if (!force && nowMs - lastPollAtRef.current < 600) return;
    lastPollAtRef.current = nowMs;

    const s = settingsRef.current;
    const currentZoom = map.getZoom();
    const showFavRoutes = currentZoom >= FAV_ROUTES_ZOOM;
    const showRegularVehicles = currentZoom >= REG_VEHICLES_ZOOM;
    const sel = selectedRouteRef.current;
    const favRoutes = favRoutesRef.current;
    const enabledSet = new Set(s.enabledTypes);
    const settlements = getSelectedSettlements(s.selectedSettlementIds);

    if (!showFavRoutes && !sel) {
      updateVehicleMarkers([]);
      onActiveRouteVehiclesCountRef.current(0);
      vehiclePollFailuresRef.current = 0;
      return;
    }

    pollAbortRef.current?.abort();
    const ac = new AbortController();
    pollAbortRef.current = ac;

    try {
      const merged = new Map<
        string,
        { vehicle: ApiVehicle; resolvedDir: RouteDirection; isFav: boolean }
      >();

      const favRouteKeySet = new Set(favRoutes.map((f) => f.key));
      const favRouteIds =
        showFavRoutes && favRoutes.length > 0
          ? Array.from(
              new Set(
                favRoutes
                  .filter((f) => enabledSet.has(f.type))
                  .map((f) => f.routeId)
              )
            )
          : [];

      let rectQueryBounds: { north: number; south: number; west: number; east: number } | null = null;
      if (showRegularVehicles) {
        const qBounds = expandBoundsForQuery(map.getBounds(), 0.006, 0.010, 0.35);
        const overlaps = doesViewportOverlapSettlements(
          qBounds.west,
          qBounds.south,
          qBounds.east,
          qBounds.north,
          settlements
        );
        if (overlaps) {
          rectQueryBounds = qBounds;
        }
      }

      // Fire selected-route, favorite-routes, and viewport queries IN PARALLEL (cuts RTT 2-3x)
      const [selectedResult, favResult, rectResult] = await Promise.allSettled([
        sel ? getRouteVehicles(sel.routeId, ac.signal) : Promise.resolve([] as ApiVehicle[]),
        favRouteIds.length > 0
          ? Promise.all(
              favRouteIds.map((rid) =>
                getRouteVehicles(rid, ac.signal).catch(() => [] as ApiVehicle[])
              )
            )
          : Promise.resolve([] as ApiVehicle[][]),
        rectQueryBounds
          ? getRectangleVehicles(
              { Latitude: rectQueryBounds.north, Longitude: rectQueryBounds.west },
              { Latitude: rectQueryBounds.south, Longitude: rectQueryBounds.east },
              ac.signal,
              s.enabledTypes
            )
          : Promise.resolve([] as ApiVehicle[]),
      ]);

      if (ac.signal.aborted) return;

      const requiredResults = [
        ...(sel ? [selectedResult] : []),
        ...(rectQueryBounds ? [rectResult] : []),
      ];
      const failedResult = requiredResults.find((result) => result.status === 'rejected');
      if (
        failedResult &&
        requiredResults.every((result) => result.status === 'rejected')
      ) {
        throw failedResult.reason;
      }

      const selectedList = selectedResult.status === 'fulfilled' ? selectedResult.value : [];
      const favLists = favResult.status === 'fulfilled' ? favResult.value : [];
      const rectList = rectResult.status === 'fulfilled' ? rectResult.value : [];

      // Hydrate persisted route tracks from IndexedDB in one fast batch (~5-15ms)
      // BEFORE resolving directions or creating markers so repeat launches snap on frame 1.
      const neededRouteIds: string[] = [];
      const addNeededRoute = (rawId: string | number) => {
        const rid = String(rawId);
        if (!getCachedRouteTrack(rid)) neededRouteIds.push(rid);
      };
      if (sel) addNeededRoute(sel.routeId);
      for (const rid of favRouteIds) addNeededRoute(rid);
      for (const v of rectList) {
        if (enabledSet.has(v.Type)) addNeededRoute(v.RouteId);
      }
      if (neededRouteIds.length > 0) {
        await hydrateRouteTracksFromStorage(neededRouteIds);
        if (ac.signal.aborted) return;
      }

      // 1. Selected route vehicles
      let selectedCount = 0;
      if (sel) {
        const track = selectedTrackRef.current ?? getCachedRouteTrack(sel.routeId);
        for (const v of selectedList) {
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

      // 2. Favorite route vehicles
      for (let idx = 0; idx < favRouteIds.length; idx++) {
        const rid = favRouteIds[idx];
        const track = favTracksRef.current.get(rid) ?? getCachedRouteTrack(rid);
        if (track && !favTracksRef.current.has(rid)) {
          favTracksRef.current.set(rid, track);
        }
        for (const v of favLists[idx] ?? []) {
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

      // 3. Regular vehicles in viewport
      for (const v of rectList) {
        if (!enabledSet.has(v.Type)) continue;
        if (!isPointInSettlements(v.Point.Latitude, v.Point.Longitude, settlements)) {
          continue;
        }
        const id = String(v.VehicleId);
        if (merged.has(id)) continue;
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

      updateVehicleMarkers(Array.from(merged.values()));
      vehiclePollFailuresRef.current = 0;
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        vehiclePollFailuresRef.current += 1;
      }
    }
  }, [updateVehicleMarkers]);

  // Smoothly fade street names & house numbers via GPU text-opacity (zero style reload!)
  const applyLabelVisibility = useCallback((map: maplibregl.Map, instant = false) => {
    const s = settingsRef.current;
    const dur = instant ? 0 : 360;
    const streetOp = s.showStreetNames ? 1 : 0;
    const houseOp = s.showHouseNumbers ? 0.92 : 0;
    for (const id of STREET_LABEL_LAYER_IDS) {
      if (map.getLayer(id)) {
        map.setPaintProperty(id, 'text-opacity-transition', { duration: dur });
        map.setPaintProperty(id, 'text-opacity', streetOp);
      }
    }
    for (const id of HOUSE_NUMBER_LAYER_IDS) {
      if (map.getLayer(id)) {
        map.setPaintProperty(id, 'text-opacity-transition', { duration: dur });
        map.setPaintProperty(id, 'text-opacity', houseOp);
      }
    }
  }, []);

  // Initialize MapLibre instance directly at user's current geolocation (no Minsk-center jump)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let disposed = false;
    let map: maplibregl.Map | null = null;
    let moveDebounce: number | null = null;
    let interval: number | null = null;
    let prewarmTimer: number | null = null;
    let geoFallbackTimer: number | null = null;

    const scheduleNextPoll = () => {
      if (disposed) return;
      if (interval !== null) window.clearTimeout(interval);
      interval = window.setTimeout(() => {
        interval = null;
        if (!document.hidden && !disposed) {
          void pollVehicles().finally(scheduleNextPoll);
        } else {
          scheduleNextPoll();
        }
      }, POLL_INTERVAL_MS);
    };

    const initialSettlements = getSelectedSettlements(settingsRef.current.selectedSettlementIds);
    const primary = initialSettlements[0];
    const cachedGeo = loadLastGeo();

    const mountMap = (
      startCenter: [number, number],
      startZoom: number,
      initialUserCoords: [number, number] | null
    ) => {
      if (disposed || !containerRef.current || mapRef.current) return;

      const initialStyle = getMapStyleForSettings(
        settingsRef.current.mapBaseMode,
        settingsRef.current.satelliteProvider,
        resolvedThemeRef.current,
        settingsRef.current.showStreetNames,
        settingsRef.current.showHouseNumbers
      );
      lastStyleKeyRef.current = `${settingsRef.current.mapBaseMode}|${settingsRef.current.satelliteProvider}|${resolvedThemeRef.current}`;
      appliedStyleKeyRef.current = lastStyleKeyRef.current;

      try {
        map = new maplibregl.Map({
          container: containerRef.current,
          style: initialStyle,
          center: startCenter,
          zoom: startZoom,
          maxZoom: 19,
          minZoom: 6.5,
          attributionControl: false,
          pitchWithRotate: false,
          maxTileCacheSize: 450,
          maxTileCacheZoomLevels: 12,
          fadeDuration: 260,
        });
      } catch (err) {
        setMapInitError(
          err instanceof Error
            ? err.message
            : 'Браузер не поддерживает WebGL для отображения карты'
        );
        return;
      }

      mapRef.current = map;
      if (initialUserCoords) {
        setUserLocation(initialUserCoords);
      }

      let lastBodyStr = '';
      let lastBoostStr = '';
      let lastShowFavRoutes: boolean | null = null;
      let lastShowSelLabels: boolean | null = null;
      let lastShowRegStops: boolean | null = null;
      let lastShowRegStopLabels: boolean | null = null;
      let lastShowRegVehicles: boolean | null = null;

      const syncZoomScale = (forcePaint = false) => {
        const el = stageRef.current;
        if (!el || !map) return;
        const canvasHost = map.getCanvasContainer();
        const z = map.getZoom();
        const { bodyScale, badgeBoost } = computeMarkerScales(z);
        vmScaleRef.current = bodyScale;
        badgeBoostRef.current = badgeBoost;
        const nextLimit: 'min' | 'max' | null =
          z >= map.getMaxZoom() - 0.02 ? 'max' : z <= map.getMinZoom() + 0.02 ? 'min' : null;
        if (nextLimit !== zoomLimitRef.current) {
          zoomLimitRef.current = nextLimit;
          setZoomLimit(nextLimit);
        }
        const bodyStr = bodyScale.toFixed(3);
        const boostStr = badgeBoost.toFixed(3);
        if (bodyStr !== lastBodyStr) {
          lastBodyStr = bodyStr;
          canvasHost.style.setProperty('--vm-scale', bodyStr);
        }
        if (boostStr !== lastBoostStr) {
          lastBoostStr = boostStr;
          canvasHost.style.setProperty('--vm-badge-boost', boostStr);
        }

        const showFavRoutes = z >= FAV_ROUTES_ZOOM;
        const showSelLabels = z >= SEL_ROUTE_LABELS_ZOOM;
        const showRegStops = z >= REG_STOPS_ZOOM;
        const showRegStopLabels = z >= REG_STOPS_LABELS_ZOOM;
        const showRegVehicles = z >= REG_VEHICLES_ZOOM;

        if (forcePaint || showFavRoutes !== lastShowFavRoutes) {
          const prev = lastShowFavRoutes;
          lastShowFavRoutes = showFavRoutes;
          el.classList.toggle('is-fav-hidden', !showFavRoutes);
          const showFavLayers = showFavRoutes && favRoutesVisibleRef.current;
          if (map.getLayer('fav-routes-casing')) {
            map.setPaintProperty('fav-routes-casing', 'line-opacity', showFavLayers ? 0.78 : 0);
          }
          if (map.getLayer('fav-routes-line')) {
            map.setPaintProperty('fav-routes-line', 'line-opacity', showFavLayers ? 0.92 : 0);
          }
          if (map.getLayer('fav-routes-arrows')) {
            map.setPaintProperty('fav-routes-arrows', 'icon-opacity', showFavLayers ? 0.84 : 0);
          }
          if (prev === false && showFavRoutes && favRoutesRef.current.length > 0) {
            pollVehicles();
          }
        }

        if (forcePaint || showSelLabels !== lastShowSelLabels) {
          lastShowSelLabels = showSelLabels;
          if (map.getLayer('selected-route-stops-label')) {
            map.setPaintProperty('selected-route-stops-label', 'text-opacity-transition', {
              duration: THRESHOLD_FADE_MS,
            });
            map.setPaintProperty(
              'selected-route-stops-label',
              'text-opacity',
              selRouteVisibleRef.current && showSelLabels ? 1 : 0
            );
          }
        }

        if (forcePaint || showRegStops !== lastShowRegStops) {
          const prev = lastShowRegStops;
          lastShowRegStops = showRegStops;
          const regIconOp = showRegStops ? (selectedRouteRef.current !== null ? 0.46 : 1) : 0;
          if (map.getLayer('regular-stops-circle')) {
            map.setPaintProperty('regular-stops-circle', 'icon-opacity', regIconOp);
          }
          if (map.getLayer('rail-stations-circle')) {
            map.setPaintProperty('rail-stations-circle', 'icon-opacity', regIconOp);
          }
          if (showRegStops) {
            if (stopsClearTimerRef.current !== null) {
              window.clearTimeout(stopsClearTimerRef.current);
              stopsClearTimerRef.current = null;
            }
            if (prev === false) {
              refreshRegularStops();
            }
          } else if (prev === true && regularStopsRef.current.length > 0) {
            if (stopsClearTimerRef.current !== null) {
              window.clearTimeout(stopsClearTimerRef.current);
            }
            stopsClearTimerRef.current = window.setTimeout(() => {
              stopsClearTimerRef.current = null;
              if (mapRef.current && mapRef.current.getZoom() < REG_STOPS_ZOOM) {
                regularStopsRef.current = [];
                syncRegularStopsSource();
              }
            }, THRESHOLD_FADE_MS + 60);
          }
        }

        if (forcePaint || showRegStopLabels !== lastShowRegStopLabels) {
          lastShowRegStopLabels = showRegStopLabels;
          const regTextOp = showRegStopLabels ? (selectedRouteRef.current !== null ? 0.4 : 1) : 0;
          if (map.getLayer('regular-stops-circle')) {
            map.setPaintProperty('regular-stops-circle', 'text-opacity', regTextOp);
          }
          if (map.getLayer('rail-stations-circle')) {
            map.setPaintProperty('rail-stations-circle', 'text-opacity', regTextOp);
          }
        }

        if (forcePaint || showRegVehicles !== lastShowRegVehicles) {
          const prev = lastShowRegVehicles;
          lastShowRegVehicles = showRegVehicles;
          el.classList.toggle('is-reg-hidden', !showRegVehicles);
          if (prev === false && showRegVehicles) {
            pollVehicles();
          }
        }
      };
      syncZoomScale(true);
      map.on('zoom', () => syncZoomScale(false));

      const markUserInteracted = (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) {
          userInteractedRef.current = true;
          onMapInteractStartRef.current?.();
        }
      };
      map.on('dragstart', markUserInteracted);
      map.on('zoomstart', markUserInteracted);
      map.on('rotatestart', markUserInteracted);
      map.on('pitchstart', markUserInteracted);

      let lastReadyGen = -1;
      const handleStyleReady = () => {
        if (!map) return;
        const gen = styleGenRef.current;
        if (lastReadyGen === gen && map.getSource('regular-stops-src')) return;
        applyLabelVisibility(map, true);
        if (ensureCustomLayers(map)) {
          lastReadyGen = gen;
          styleReadyRef.current = true;
          syncGeoJsonSources();
          syncZoomScale(true);
        }
        map.once('render', () => {
          if (!disposed && styleGenRef.current === gen) {
            setStyleSwitching(false);
          }
        });
      };

      map.on('style.load', handleStyleReady);
      map.on('styledata', () => {
        if (map && !map.getSource('regular-stops-src')) {
          handleStyleReady();
        }
      });

      map.once('render', () => setMapReady(true));

      map.on('load', () => {
        setMapReady(true);
        handleStyleReady();
        recomputeOutOfRegion();
        refreshRegularStops();
        pollVehicles(true);
      });

      // Generous +-20px tap/click hit-box for effortless stop selection on mobile & desktop
      const STOP_LAYERS = [
        'fav-stops-circle',
        'selected-route-stops-circle',
        'selected-route-stops-label',
        'regular-stops-circle',
        'rail-stations-circle',
      ];

      const queryNearbyStop = (point: maplibregl.Point, pad: number) => {
        if (!map) return null;
        const zoom = map.getZoom();
        const activeLayers = STOP_LAYERS.filter(
          (id) =>
            Boolean(map?.getLayer(id)) &&
            (id !== 'selected-route-stops-circle' || selRouteVisibleRef.current) &&
            (id !== 'selected-route-stops-label' ||
              (selRouteVisibleRef.current && zoom >= SEL_ROUTE_LABELS_ZOOM)) &&
            ((id !== 'regular-stops-circle' && id !== 'rail-stations-circle') ||
              zoom >= REG_STOPS_ZOOM)
        );
        if (activeLayers.length === 0) return null;
        const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
          [point.x - pad, point.y - pad],
          [point.x + pad, point.y + pad],
        ];
        const features = map.queryRenderedFeatures(bbox, { layers: activeLayers });
        if (features.length === 0) return null;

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
        const f = queryNearbyStop(e.point, 20);
        if (!f || !f.properties || f.geometry.type !== 'Point') {
          onMapBlankClickRef.current?.();
          return;
        }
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
        if (!map) return;
        const hit = queryNearbyStop(e.point, 14);
        map.getCanvas().style.cursor = hit ? 'pointer' : '';
      });

      const syncCompass = (brg: number) => {
        if (compassIconRef.current) {
          compassIconRef.current.style.transform = `rotate(${(-brg).toFixed(2)}deg)`;
        }
        const shouldShow = Math.abs(brg) > 1.5;
        if (shouldShow !== showCompassRef.current) {
          showCompassRef.current = shouldShow;
          setShowCompass(shouldShow);
        }
      };

      const prewarmedUrls = new Set<string>();

      const scheduleTilePrewarm = () => {
        if (disposed || !map) return;
        if (prewarmTimer !== null) window.clearTimeout(prewarmTimer);
        prewarmTimer = window.setTimeout(() => {
          prewarmTimer = null;
          if (disposed || !map || document.hidden) return;
          const s = settingsRef.current;
          if (s.mapBaseMode !== 'satellite') return;
          const center = map.getCenter();
          const curZ = Math.round(map.getZoom());
          const latRad = (center.lat * Math.PI) / 180;
          // With HiDPI tileSize: 128, active tiles are curZ + 2 (clamped to 19), so prewarm curZ + 1 / curZ
          const targetZooms = [curZ + 1, curZ].filter((z) => z >= 10 && z <= 18);
          const urls: string[] = [];

          for (const z of targetZooms) {
            const n = 1 << z;
            const cx = Math.floor(((center.lng + 180) / 360) * n);
            const cy = Math.floor(
              ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
            );
            for (let dx = -1; dx <= 1; dx++) {
              for (let dy = -1; dy <= 1; dy++) {
                const tx = cx + dx;
                const ty = cy + dy;
                if (tx < 0 || ty < 0 || tx >= n || ty >= n) continue;
                const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`;
                if (!prewarmedUrls.has(url)) {
                  prewarmedUrls.add(url);
                  urls.push(url);
                }
              }
            }
          }

          // Gently warm up to 10 overview tiles through the Service Worker cache at low priority
          for (const u of urls.slice(0, 10)) {
            fetch(u).catch(() => {});
          }
        }, 700);
      };

      map.on('moveend', () => {
        if (!map) return;
        const brg = map.getBearing();
        syncCompass(brg);
        syncMarkerRotations(brg);

        if (moveDebounce !== null) window.clearTimeout(moveDebounce);
        moveDebounce = window.setTimeout(() => {
          recomputeOutOfRegion();
          refreshRegularStops();
          if (interval !== null) {
            window.clearTimeout(interval);
            interval = null;
          }
          void pollVehicles(true).finally(scheduleNextPoll);
        }, 110);
      });

      map.on('idle', scheduleTilePrewarm);

      map.on('rotate', () => {
        if (!map) return;
        const brg = map.getBearing();
        syncCompass(brg);
        syncMarkerRotations(brg);
      });

      scheduleNextPoll();
    };

    const onWake = () => {
      if (!document.hidden && mapRef.current && !disposed) {
        if (interval !== null) {
          window.clearTimeout(interval);
          interval = null;
        }
        void pollVehicles().finally(scheduleNextPoll);
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);

    if (
      !initialGeoDoneRef.current &&
      typeof navigator !== 'undefined' &&
      'geolocation' in navigator
    ) {
      initialGeoDoneRef.current = true;
      let mounted = false;

      // Fast probe: if OS cached GPS answers quickly (usually 15-80ms), mount directly there;
      // otherwise mount immediately at cached last geolocation (or settlement fallback) with zero fly-over.
      const waitMs = cachedGeo ? 250 : 1200;
      geoFallbackTimer = window.setTimeout(() => {
        if (mounted || disposed) return;
        mounted = true;
        mountMap(
          cachedGeo ?? primary.center,
          cachedGeo ? 15.4 : primary.defaultZoom,
          cachedGeo
        );
      }, waitMs);

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (disposed) return;
          const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
          saveLastGeo(coords);
          if (geoFallbackTimer !== null) {
            window.clearTimeout(geoFallbackTimer);
            geoFallbackTimer = null;
          }
          if (!mounted) {
            mounted = true;
            mountMap(coords, 15.4, coords);
          } else {
            setUserLocation(coords);
            if (!userInteractedRef.current && mapRef.current) {
              const cur = mapRef.current.getCenter();
              const movedFar =
                Math.abs(cur.lng - coords[0]) > 0.0012 ||
                Math.abs(cur.lat - coords[1]) > 0.0008;
              if (!cachedGeo || movedFar) {
                mapRef.current.jumpTo({ center: coords, zoom: 15.4 });
              }
            }
          }
        },
        () => {
          if (disposed) return;
          if (geoFallbackTimer !== null) {
            window.clearTimeout(geoFallbackTimer);
            geoFallbackTimer = null;
          }
          if (!mounted) {
            mounted = true;
            mountMap(
              cachedGeo ?? primary.center,
              cachedGeo ? 15.4 : primary.defaultZoom,
              cachedGeo
            );
          }
        },
        { enableHighAccuracy: true, timeout: 6500, maximumAge: 120_000 }
      );
    } else {
      mountMap(
        cachedGeo ?? primary.center,
        cachedGeo ? 15.4 : primary.defaultZoom,
        cachedGeo
      );
    }

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
      if (geoFallbackTimer !== null) window.clearTimeout(geoFallbackTimer);
      if (interval !== null) window.clearTimeout(interval);
      if (prewarmTimer !== null) window.clearTimeout(prewarmTimer);
      if (moveDebounce !== null) window.clearTimeout(moveDebounce);
      if (stopsClearTimerRef.current !== null) {
        window.clearTimeout(stopsClearTimerRef.current);
        stopsClearTimerRef.current = null;
      }
      if (selRouteFadeTimerRef.current !== null) {
        window.clearTimeout(selRouteFadeTimerRef.current);
        selRouteFadeTimerRef.current = null;
      }
      if (selRouteRevealRafRef.current !== null) {
        window.cancelAnimationFrame(selRouteRevealRafRef.current);
        selRouteRevealRafRef.current = null;
      }
      if (favStopsFadeTimerRef.current !== null) {
        window.clearTimeout(favStopsFadeTimerRef.current);
        favStopsFadeTimerRef.current = null;
      }
      if (favStopsRevealRafRef.current !== null) {
        window.cancelAnimationFrame(favStopsRevealRafRef.current);
        favStopsRevealRafRef.current = null;
      }
      if (favRoutesFadeTimerRef.current !== null) {
        window.clearTimeout(favRoutesFadeTimerRef.current);
        favRoutesFadeTimerRef.current = null;
      }
      if (favRoutesRevealRafRef.current !== null) {
        window.cancelAnimationFrame(favRoutesRevealRafRef.current);
        favRoutesRevealRafRef.current = null;
      }
      if (styleSwitchTimerRef.current !== null) {
        window.clearTimeout(styleSwitchTimerRef.current);
        styleSwitchTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      pollAbortRef.current?.abort();
      stopsAbortRef.current?.abort();
      stopTypesAbortRef.current?.abort();
      for (const m of markersRef.current.values()) {
        if (m.removeTimer !== null) window.clearTimeout(m.removeTimer);
        if (m.revealTimer !== null) window.clearTimeout(m.revealTimer);
        m.marker.remove();
      }
      markersRef.current.clear();
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      initialGeoDoneRef.current = false;
      lastStyleKeyRef.current = '';
      appliedStyleKeyRef.current = '';
      map?.remove();
      mapRef.current = null;
    };
  }, [applyLabelVisibility, ensureCustomLayers, pollVehicles, recomputeOutOfRegion, refreshRegularStops, syncGeoJsonSources, syncMarkerRotations, syncRegularStopsSource]);

  // Switch map base style (scheme light/dark <-> esri/google satellite) with soft canvas fade
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const styleKey = `${settings.mapBaseMode}|${settings.satelliteProvider}|${resolvedTheme}`;
    if (styleKey === lastStyleKeyRef.current) return;
    lastStyleKeyRef.current = styleKey;

    if (styleKey === appliedStyleKeyRef.current) {
      if (styleSwitchTimerRef.current !== null) {
        window.clearTimeout(styleSwitchTimerRef.current);
        styleSwitchTimerRef.current = null;
      }
      setStyleSwitching(false);
      return;
    }

    const nextStyle = getMapStyleForSettings(
      settings.mapBaseMode,
      settings.satelliteProvider,
      resolvedTheme,
      settings.showStreetNames,
      settings.showHouseNumbers
    );

    setStyleSwitching(true);
    if (styleSwitchTimerRef.current !== null) {
      window.clearTimeout(styleSwitchTimerRef.current);
    }
    styleSwitchTimerRef.current = window.setTimeout(() => {
      if (mapRef.current !== map) return;
      // Cancel all pending fade timers/RAFs and bump style generation right before replacing style
      styleGenRef.current += 1;
      const gen = styleGenRef.current;
      if (selRouteFadeTimerRef.current !== null) {
        window.clearTimeout(selRouteFadeTimerRef.current);
        selRouteFadeTimerRef.current = null;
      }
      if (selRouteRevealRafRef.current !== null) {
        window.cancelAnimationFrame(selRouteRevealRafRef.current);
        selRouteRevealRafRef.current = null;
      }
      if (favStopsFadeTimerRef.current !== null) {
        window.clearTimeout(favStopsFadeTimerRef.current);
        favStopsFadeTimerRef.current = null;
      }
      if (favStopsRevealRafRef.current !== null) {
        window.cancelAnimationFrame(favStopsRevealRafRef.current);
        favStopsRevealRafRef.current = null;
      }
      if (favRoutesFadeTimerRef.current !== null) {
        window.clearTimeout(favRoutesFadeTimerRef.current);
        favRoutesFadeTimerRef.current = null;
      }
      if (favRoutesRevealRafRef.current !== null) {
        window.cancelAnimationFrame(favRoutesRevealRafRef.current);
        favRoutesRevealRafRef.current = null;
      }
      styleReadyRef.current = false;
      selRouteVisibleRef.current = false;
      selRouteRenderedKeyRef.current = null;
      favStopsVisibleRef.current = false;
      favRoutesVisibleRef.current = false;

      appliedStyleKeyRef.current = styleKey;
      map.setStyle(nextStyle, { diff: false });
      styleSwitchTimerRef.current = window.setTimeout(() => {
        styleSwitchTimerRef.current = null;
        if (styleGenRef.current === gen) {
          setStyleSwitching(false);
        }
      }, 450);
    }, 140);
  }, [settings.mapBaseMode, settings.satelliteProvider, resolvedTheme, settings.showStreetNames, settings.showHouseNumbers]);

  // Instant toggle for street names & house numbers (zero style reload!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyLabelVisibility(map);
  }, [settings.showStreetNames, settings.showHouseNumbers, applyLabelVisibility]);

  // Load tracks for favorite routes whenever favoriteRoutes changes
  useEffect(() => {
    let cancelled = false;
    const uniqueIds = Array.from(new Set(favoriteRoutes.map((r) => r.routeId)));
    const missing = uniqueIds.filter((id) => !favTracksRef.current.has(id));

    if (missing.length === 0) {
      syncGeoJsonSources();
      pollVehicles(true);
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
      pollVehicles(true);
    });

    return () => {
      cancelled = true;
    };
  }, [favoriteRoutes, pollVehicles, syncGeoJsonSources]);

  // Load track & stops for selectedRoute (NEVER auto-unzoom; fitBounds only on explicit 'fitRoute' command)
  useEffect(() => {
    let cancelled = false;
    if (!selectedRoute) {
      lastSelectedRouteIdRef.current = null;
      // Keep refs alive during 480ms close fade; syncGeoJsonSources clears them after fade finishes
      syncGeoJsonSources();
      pollVehicles(true);
      return;
    }

    const switchingRouteId = lastSelectedRouteIdRef.current !== selectedRoute.routeId;
    lastSelectedRouteIdRef.current = selectedRoute.routeId;
    if (switchingRouteId) {
      // Clear stale previous route geometry immediately so route A never flashes in route B's color
      selectedTrackRef.current = null;
      selectedRouteStopsRef.current = null;
      syncGeoJsonSources();
    }

    Promise.all([
      getRouteTrack(selectedRoute.routeId).catch(() => null),
      getRouteStops(selectedRoute.routeId).catch(() => null),
    ]).then(([track, stops]) => {
      if (cancelled || selectedRouteRef.current?.routeId !== selectedRoute.routeId) return;
      selectedTrackRef.current = track;
      selectedRouteStopsRef.current = stops;
      syncGeoJsonSources();
      pollVehicles(true);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedRoute, pollVehicles, syncGeoJsonSources]);

  // Sync favorite stops + settings changes
  useEffect(() => {
    syncGeoJsonSources();
    recomputeOutOfRegion();
    resolveVisibleStopTypes();
    refreshRegularStops();
    pollVehicles(true);
  }, [
    favoriteStops,
    settings.vehicleIconMode,
    settings.motionPrediction,
    settings.brainPrediction,
    settings.enabledTypes,
    settings.selectedSettlementIds,
    settings.lod,
    highlightedVehicleId,
    pollVehicles,
    recomputeOutOfRegion,
    refreshRegularStops,
    resolveVisibleStopTypes,
    syncGeoJsonSources,
  ]);

  // Poll Brain heatmap (live slow corridors & traffic-light candidates) only while hidden debug overlay is ON
  useEffect(() => {
    if (!settings.debugBrainOverlay) {
      brainHeatmapDataRef.current = EMPTY_FC;
      lastDebugSyncAtRef.current = 0;
      const m = mapRef.current;
      if (m) {
        (m.getSource('brain-debug-heatmap-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        (m.getSource('brain-debug-vectors-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
        (m.getSource('brain-debug-raw-src') as maplibregl.GeoJSONSource | undefined)?.setData(EMPTY_FC);
      }
      return;
    }
    if (!mapReady) return;

    let disposed = false;
    const ctrl = new AbortController();

    const fetchHeatmap = async () => {
      const res = await getBrainHeatmap(180, ctrl.signal);
      if (disposed || ctrl.signal.aborted || !res) return;
      const features: GeoFeature[] = [];
      for (const c of res.liveSlowCells) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
          properties: {
            kind: 'slow',
            label: `${Math.round(c.speedKmh)} км/ч`,
          },
        });
      }
      for (const c of res.trafficLightCells) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
          properties: {
            kind: 'light',
            label: '',
          },
        });
      }
      const fc: GeoFeatureCollection = { type: 'FeatureCollection', features };
      brainHeatmapDataRef.current = fc;
      const m = mapRef.current;
      if (m) {
        (m.getSource('brain-debug-heatmap-src') as maplibregl.GeoJSONSource | undefined)?.setData(fc);
      }
    };

    void fetchHeatmap();
    const timer = window.setInterval(() => {
      void fetchHeatmap();
    }, 20_000);

    return () => {
      disposed = true;
      ctrl.abort();
      window.clearInterval(timer);
    };
  }, [settings.debugBrainOverlay, mapReady]);

  // Execute external camera commands (focus without unzooming, or explicit fitRoute)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraCommand) return;
    userInteractedRef.current = true;

    if (cameraCommand.kind === 'restore') {
      const { snapshot } = cameraCommand;
      const curCenter = map.getCenter();
      const curZoom = map.getZoom();
      const curBearing = map.getBearing();
      const unchanged =
        Math.abs(curCenter.lng - snapshot.center[0]) < 1e-5 &&
        Math.abs(curCenter.lat - snapshot.center[1]) < 1e-5 &&
        Math.abs(curZoom - snapshot.zoom) < 0.03 &&
        Math.abs(curBearing - snapshot.bearing) < 0.5;
      if (!unchanged) {
        map.easeTo({
          center: snapshot.center,
          zoom: snapshot.zoom,
          bearing: snapshot.bearing,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          duration: 560,
          easing: easeOutQuart,
          essential: true,
        });
      }
      return;
    }

    if (cameraCommand.kind === 'fitRoute') {
      const sel = selectedRouteRef.current;
      if (!sel) return;
      const fitWithTrack = (track: ApiRouteTrack | null) => {
        if (!track || !mapRef.current) return;
        const pts = sel.direction === 'A' ? track.PointsA : track.PointsB;
        if (pts.length < 2) return;
        const b = new maplibregl.LngLatBounds();
        for (const p of pts) b.extend([p.Point.Longitude, p.Point.Latitude]);
        mapRef.current.fitBounds(b, {
          padding: {
            top: 76,
            right: 48,
            bottom: window.innerWidth < 640 ? 270 : 60,
            left: window.innerWidth < 640 ? 48 : 440,
          },
          maxZoom: 15.2,
          duration: 720,
          easing: easeOutQuart,
        });
      };

      if (selectedTrackRef.current) {
        fitWithTrack(selectedTrackRef.current);
      } else {
        getRouteTrack(sel.routeId)
          .then((tr) => {
            if (selectedRouteRef.current?.routeId !== sel.routeId) return;
            selectedTrackRef.current = tr;
            fitWithTrack(tr);
          })
          .catch(() => {});
      }
      return;
    }

    const currentZoom = map.getZoom();
    if (cameraCommand.exactZoom !== undefined) {
      map.flyTo({
        center: [cameraCommand.lng, cameraCommand.lat],
        zoom: cameraCommand.exactZoom,
        duration: 720,
        curve: 1.32,
        easing: easeOutQuart,
        essential: true,
      });
    } else if (cameraCommand.minZoom !== undefined) {
      map.flyTo({
        center: [cameraCommand.lng, cameraCommand.lat],
        zoom: Math.max(currentZoom, cameraCommand.minZoom),
        duration: 660,
        curve: 1.28,
        easing: easeOutQuart,
        essential: true,
      });
    } else {
      // Tapped stop directly on map: preserve current zoom (NEVER unzoom!), pan gently above compact sheet
      map.easeTo({
        center: [cameraCommand.lng, cameraCommand.lat],
        zoom: currentZoom,
        padding: {
          top: 0,
          right: 0,
          bottom: window.innerWidth < 640 ? 165 : 0,
          left: 0,
        },
        duration: 520,
        easing: easeOutQuart,
        essential: true,
      });
    }
  }, [cameraCommand]);

  // Render user GPS location dot inside a separate shell so CSS enter scale animation never overrides MapLibre translate(x,y)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userLocation) return;
    if (!userMarkerRef.current) {
      const shell = document.createElement('div');
      shell.className = 'user-loc-shell';
      const dot = document.createElement('div');
      dot.className = 'user-loc-dot';
      shell.appendChild(dot);
      userMarkerRef.current = new maplibregl.Marker({
        element: shell,
        anchor: 'center',
        subpixelPositioning: true,
      })
        .setLngLat(userLocation)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userLocation);
    }
  }, [userLocation, mapReady]);

  const handleLocateMe = () => {
    onMapInteractStartRef.current?.();
    if (!navigator.geolocation || locateInFlightRef.current) return;
    locateInFlightRef.current = true;
    userInteractedRef.current = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locateInFlightRef.current = false;
        if (!mountedRef.current) return;
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        saveLastGeo(coords);
        setUserLocation(coords);
        const curZ = mapRef.current?.getZoom() ?? 15.4;
        mapRef.current?.flyTo({
          center: coords,
          zoom: Math.max(curZ, 15.4),
          duration: 780,
          curve: 1.32,
          easing: easeOutQuart,
        });
      },
      () => {
        locateInFlightRef.current = false;
        if (!mountedRef.current) return;
        const primary = getSelectedSettlements(settingsRef.current.selectedSettlementIds)[0];
        mapRef.current?.flyTo({
          center: primary.center,
          zoom: primary.defaultZoom,
          duration: 740,
          curve: 1.32,
          easing: easeOutQuart,
        });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15_000 }
    );
  };

  const handleReturnToRegion = () => {
    triggerHaptic('selection');
    onMapInteractStartRef.current?.();
    const primary = getSelectedSettlements(settings.selectedSettlementIds)[0];
    mapRef.current?.flyTo({
      center: primary.center,
      zoom: primary.defaultZoom,
      duration: 740,
      curve: 1.32,
      easing: easeOutQuart,
    });
  };

  return (
    <div ref={stageRef} className="map-stage">
      <div
        ref={containerRef}
        className={`map-canvas ${mapReady ? 'is-ready' : ''} ${
          styleSwitching ? 'is-style-switching' : ''
        }`}
      />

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

      {/* Top-left out-of-region pill — kept mounted for smooth fade-in and fade-out */}
      <div className="map-status-stack" aria-hidden={!outOfRegion}>
        <button
          type="button"
          className={`map-region-pill ${outOfRegion ? 'is-visible' : ''}`}
          tabIndex={outOfRegion ? 0 : -1}
          onClick={handleReturnToRegion}
        >
          Вне выбранных населённых пунктов · Вернуться
        </button>
      </div>

      {/* Bottom-right liquid-glass map controls (compass, zoom, locate) */}
      <div className="map-controls">
        <div
          className={`compass-slot ${showCompass ? 'is-visible' : ''}`}
          aria-hidden={!showCompass}
        >
          <button
            type="button"
            className="map-ctrl-btn"
            tabIndex={showCompass ? 0 : -1}
            onClick={(e) => {
              if (e.detail > 0) e.currentTarget.blur();
              triggerHaptic('selection');
              onMapInteractStartRef.current?.();
              mapRef.current?.easeTo({
                bearing: 0,
                duration: 500,
                easing: easeOutQuart,
              });
            }}
            title="На север"
            aria-label="Выровнять карту на север"
          >
            <span ref={compassIconRef} className="compass-rot-wrap">
              <IconCompass size={19} />
            </span>
          </button>
        </div>

        <div className="map-zoom-group">
          <button
            type="button"
            className="map-ctrl-btn"
            disabled={!mapReady || zoomLimit === 'max'}
            onClick={(e) => {
              if (!mapReady || zoomLimitRef.current === 'max') return;
              if (e.detail > 0) e.currentTarget.blur();
              triggerHaptic('selection');
              onMapInteractStartRef.current?.();
              mapRef.current?.zoomIn({ duration: 380, easing: easeOutQuart });
            }}
            aria-label="Приблизить"
          >
            <IconPlus size={19} />
          </button>
          <button
            type="button"
            className="map-ctrl-btn"
            disabled={!mapReady || zoomLimit === 'min'}
            onClick={(e) => {
              if (!mapReady || zoomLimitRef.current === 'min') return;
              if (e.detail > 0) e.currentTarget.blur();
              triggerHaptic('selection');
              onMapInteractStartRef.current?.();
              mapRef.current?.zoomOut({ duration: 380, easing: easeOutQuart });
            }}
            aria-label="Отдалить"
          >
            <IconMinus size={19} />
          </button>
        </div>

        <button
          type="button"
          className="map-ctrl-btn map-ctrl-locate"
          onClick={(e) => {
            if (e.detail > 0) e.currentTarget.blur();
            triggerHaptic('light');
            handleLocateMe();
          }}
          title="Моё местоположение"
          aria-label="Моё местоположение"
        >
          <IconLocate size={19} />
        </button>
      </div>
    </div>
  );
}
