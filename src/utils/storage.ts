import type {
  AppSettings,
  CatalogRouteEntry,
  FavoriteRoute,
  FavoriteStop,
} from '../types/transport';
import {
  ALL_TRANSPORT_TYPES,
  normalizeTransportType,
  normalizeTypographyQuotes,
} from '../types/transport';
import { DEFAULT_SETTLEMENT_IDS, migrateSettlementIds } from '../data/settlements';

const KEYS = {
  FAV_STOPS: 'tby_fav_stops_v1',
  FAV_ROUTES: 'tby_fav_routes_v1',
  SETTINGS: 'tby_settings_v1',
  CATALOG: 'tby_route_catalog_v1',
  LAST_GEO: 'tby_last_geo_v1',
};

export const DEFAULT_LOD = {
  favoriteRoutesZoom: 11.4,
  regularStopsZoom: 13.4,
  regularVehiclesZoom: 14.7,
};

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: 'system',
  vehicleIconMode: 'figures',
  motionPrediction: true,
  enabledTypes: [...ALL_TRANSPORT_TYPES],
  mapBaseMode: 'scheme',
  satelliteProvider: 'esri',
  showStreetNames: true,
  showHouseNumbers: true,
  showLowFloorBadge: false,
  showPaymentBadge: false,
  showGpsAgeBadge: false,
  brainPrediction: true,
  debugBrainOverlay: false,
  selectedSettlementIds: [...DEFAULT_SETTLEMENT_IDS],
  lod: { ...DEFAULT_LOD },
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function loadFavoriteStops(): FavoriteStop[] {
  const list = safeRead<FavoriteStop[]>(KEYS.FAV_STOPS, []);
  if (!Array.isArray(list)) return [];
  return list.map((s) => ({
    ...s,
    stopName: normalizeTypographyQuotes(s?.stopName),
    address: normalizeTypographyQuotes(s?.address),
  }));
}

export function saveFavoriteStops(stops: FavoriteStop[]): void {
  safeWrite(KEYS.FAV_STOPS, stops);
}

export function loadFavoriteRoutes(): FavoriteRoute[] {
  const list = safeRead<FavoriteRoute[]>(KEYS.FAV_ROUTES, []);
  if (!Array.isArray(list)) return [];
  return list.map((r) => ({
    ...r,
    type: normalizeTransportType(r?.type),
    startStopName: normalizeTypographyQuotes(r?.startStopName),
    finishStopName: normalizeTypographyQuotes(r?.finishStopName),
  }));
}

export function saveFavoriteRoutes(routes: FavoriteRoute[]): void {
  safeWrite(KEYS.FAV_ROUTES, routes);
}

type LegacySettings = Partial<AppSettings> & { satelliteLabels?: boolean };

function normalizeSettings(raw: LegacySettings | undefined): AppSettings {
  const src = raw ?? {};
  const legacyLabels = typeof src.satelliteLabels === 'boolean' ? src.satelliteLabels : undefined;
  const labelsEnabled =
    typeof src.showStreetNames === 'boolean'
      ? src.showStreetNames
      : typeof src.showHouseNumbers === 'boolean'
      ? src.showHouseNumbers
      : legacyLabels ?? DEFAULT_SETTINGS.showStreetNames;
  return {
    ...DEFAULT_SETTINGS,
    ...src,
    themeMode:
      src.themeMode === 'light' || src.themeMode === 'dark' || src.themeMode === 'system'
        ? src.themeMode
        : DEFAULT_SETTINGS.themeMode,
    // Always use summer high-resolution Esri World Imagery for satellite mode (never winter imagery)
    satelliteProvider: 'esri',
    showStreetNames: labelsEnabled,
    showHouseNumbers: labelsEnabled,
    showLowFloorBadge:
      typeof src.showLowFloorBadge === 'boolean'
        ? src.showLowFloorBadge
        : DEFAULT_SETTINGS.showLowFloorBadge,
    showPaymentBadge:
      typeof src.showPaymentBadge === 'boolean'
        ? src.showPaymentBadge
        : DEFAULT_SETTINGS.showPaymentBadge,
    showGpsAgeBadge:
      typeof src.showGpsAgeBadge === 'boolean'
        ? src.showGpsAgeBadge
        : DEFAULT_SETTINGS.showGpsAgeBadge,
    brainPrediction:
      typeof src.brainPrediction === 'boolean'
        ? src.brainPrediction
        : DEFAULT_SETTINGS.brainPrediction,
    debugBrainOverlay:
      typeof src.debugBrainOverlay === 'boolean'
        ? src.debugBrainOverlay
        : DEFAULT_SETTINGS.debugBrainOverlay,
    // Always use curated LOD defaults (no user-facing LOD sliders)
    lod: { ...DEFAULT_LOD },
    enabledTypes:
      Array.isArray(src.enabledTypes) && src.enabledTypes.length > 0
        ? Array.from(new Set(src.enabledTypes.map((t) => normalizeTransportType(t))))
        : [...ALL_TRANSPORT_TYPES],
    selectedSettlementIds:
      Array.isArray(src.selectedSettlementIds) && src.selectedSettlementIds.length > 0
        ? migrateSettlementIds(src.selectedSettlementIds)
        : [...DEFAULT_SETTLEMENT_IDS],
  };
}

const RAIL_MIGRATED_KEY = 'tby_rail_enabled_migrated_v1';

export function loadSettings(): AppSettings {
  const raw = safeRead<LegacySettings>(KEYS.SETTINGS, {});
  const settings = normalizeSettings(raw);
  try {
    if (!window.localStorage.getItem(RAIL_MIGRATED_KEY)) {
      window.localStorage.setItem(RAIL_MIGRATED_KEY, '1');
      if (!settings.enabledTypes.includes(5)) {
        const next: AppSettings = {
          ...settings,
          enabledTypes: ([...settings.enabledTypes, 5] as AppSettings['enabledTypes']).sort(
            (a, b) => a - b
          ),
        };
        saveSettings(next);
        return next;
      }
    }
  } catch {
    // ignore storage errors
  }
  return settings;
}

export function saveSettings(settings: AppSettings): void {
  safeWrite(KEYS.SETTINGS, settings);
}

interface CachedCatalog {
  settlementKey: string;
  updatedAt: number;
  routes: CatalogRouteEntry[];
}

const CATALOG_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const TRAM_STOPS_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const TRAM_STOPS_KEY = 'tby_tram_stops_v1';

interface CachedTramStops {
  settlementKey: string;
  updatedAt: number;
  stopIds: string[];
}

export function loadCachedTramStopIds(settlementIds: string[]): string[] | null {
  const key = [...settlementIds].sort().join(',');
  const cached = safeRead<CachedTramStops | null>(TRAM_STOPS_KEY, null);
  if (!cached || cached.settlementKey !== key) return null;
  if (Date.now() - cached.updatedAt > TRAM_STOPS_TTL_MS) return null;
  return Array.isArray(cached.stopIds) ? cached.stopIds : null;
}

export function saveCachedTramStopIds(settlementIds: string[], stopIds: string[]): void {
  const key = [...settlementIds].sort().join(',');
  safeWrite(TRAM_STOPS_KEY, {
    settlementKey: key,
    updatedAt: Date.now(),
    stopIds,
  } satisfies CachedTramStops);
}

const SCHEDULE_SYNC_KEY = 'tby_schedule_sync_at_v1';

export function getLastScheduleSyncAt(): number | null {
  const raw = safeRead<number | null>(SCHEDULE_SYNC_KEY, null);
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
}

export function touchLastScheduleSyncAt(ts = Date.now()): void {
  safeWrite(SCHEDULE_SYNC_KEY, ts);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('tby-schedule-sync'));
  }
}

export function loadCachedCatalog(
  settlementIds: string[],
  allowStale = false
): CatalogRouteEntry[] | null {
  const key = [...settlementIds].sort().join(',');
  const cached = safeRead<CachedCatalog | null>(KEYS.CATALOG, null);
  if (!cached || cached.settlementKey !== key) return null;
  if (!allowStale && Date.now() - cached.updatedAt > CATALOG_TTL_MS) return null;
  if (!Array.isArray(cached.routes)) return null;
  return cached.routes.map((r) => ({
    ...r,
    type: normalizeTransportType(r?.type),
    startStopName: normalizeTypographyQuotes(r?.startStopName),
    finishStopName: normalizeTypographyQuotes(r?.finishStopName),
  }));
}

export function saveCachedCatalog(settlementIds: string[], routes: CatalogRouteEntry[]): void {
  const key = [...settlementIds].sort().join(',');
  const now = Date.now();
  safeWrite(KEYS.CATALOG, {
    settlementKey: key,
    updatedAt: now,
    routes,
  } satisfies CachedCatalog);
  touchLastScheduleSyncAt(now);
}

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  settings: AppSettings;
}

export function createBackupJson(
  favoriteStops: FavoriteStop[],
  favoriteRoutes: FavoriteRoute[],
  settings: AppSettings
): string {
  const payload: BackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    favoriteStops,
    favoriteRoutes,
    settings,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseBackupJson(raw: string): BackupPayload | null {
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return null;
    if (!Array.isArray(p.favoriteStops) || !Array.isArray(p.favoriteRoutes)) return null;
    return {
      version: 1,
      exportedAt: typeof p.exportedAt === 'string' ? p.exportedAt : new Date().toISOString(),
      favoriteStops: p.favoriteStops,
      favoriteRoutes: p.favoriteRoutes,
      settings: normalizeSettings(p.settings as LegacySettings | undefined),
    };
  } catch {
    return null;
  }
}

interface StoredGeo {
  lng: number;
  lat: number;
  ts: number;
}

const LAST_GEO_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function loadLastGeo(): [number, number] | null {
  const g = safeRead<StoredGeo | null>(KEYS.LAST_GEO, null);
  if (
    !g ||
    typeof g.lng !== 'number' ||
    typeof g.lat !== 'number' ||
    !Number.isFinite(g.lng) ||
    !Number.isFinite(g.lat)
  ) {
    return null;
  }
  if (Date.now() - (g.ts || 0) > LAST_GEO_MAX_AGE_MS) return null;
  return [g.lng, g.lat];
}

export function saveLastGeo(coords: [number, number]): void {
  safeWrite(KEYS.LAST_GEO, { lng: coords[0], lat: coords[1], ts: Date.now() });
}
