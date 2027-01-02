import type {
  ApiPlace,
  ApiRouteScoreboard,
  ApiRouteStops,
  ApiRouteSummary,
  ApiRouteTrack,
  ApiScheduleItem,
  ApiScheduleResponse,
  ApiScoreboardItem,
  ApiStop,
  ApiTrackPoint,
  ApiTripInfo,
  ApiVehicle,
  ApiVehicleTripInfo,
  BrainHeatmapResponse,
  BrainStatusResponse,
  CatalogRouteEntry,
  GeoPoint,
  RouteDirection,
  SearchAddressHit,
  SearchResult,
  Settlement,
  TransportType,
} from '../types/transport';
import {
  abbreviateAddressTerms,
  normalizeTransportType,
  normalizeTypographyQuotes,
} from '../types/transport';
import {
  applySyncedPlaces,
  getCombinedSearchCircle,
  hasFreshCachedPlaces,
  isPointInSettlements,
} from '../data/settlements';
import {
  loadCachedTrack,
  loadCachedTracksBatch,
  saveCachedTrack,
} from '../utils/trackCache';
import {
  loadPersistedPlaceStops,
  loadPersistedRouteStops,
  loadPersistedSchedule,
  loadPersistedSchedulesForStop,
  loadPersistedStopRoutes,
  loadPersistedStopsInRect,
  savePersistedPlaceStops,
  savePersistedRouteStops,
  savePersistedSchedule,
  savePersistedStopRoutes,
  savePersistedStopsBatch,
} from '../utils/transitCache';
import { touchLastScheduleSyncAt } from '../utils/storage';
import { nativeApiFetch } from '../utils/nativeBridge';
import {
  recordApiError,
  recordApiSuccess,
  recordFallbackActivated,
  recordSchemaAnomaly,
} from '../utils/upstreamMonitor';

// Browsers cannot forge Origin/Referer/User-Agent, so production always uses the
// VPS relay. The local Vite proxy provides the same behaviour in development.
const env = (import.meta as unknown as {
  env?: { DEV?: boolean; VITE_API_PROXY_URL?: string };
}).env;
const PROXY_API_BASE = (
  env?.VITE_API_PROXY_URL || (env?.DEV ? '/api' : 'https://api.31.76.16.80.sslip.io/api')
).replace(/\/+$/, '');

// In-memory caches for static/semi-static responses
const routeTrackCache = new Map<string, ApiRouteTrack>();
const inFlightRouteTracks = new Map<string, Promise<ApiRouteTrack>>();
const routeStopsCache = new Map<string, ApiRouteStops>();
const stopInfoCache = new Map<string, ApiStop>();

function parseNdjson<T>(raw: string): T[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Try plain JSON array or single object first
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        return arr.map((item) => (item && typeof item === 'object' && 'result' in item ? item.result : item));
      }
    } catch {
      // fall through to line parsing
    }
  }

  const out: T[] = [];
  const lines = trimmed.split('\n');
  for (const line of lines) {
    const clean = line.trim();
    if (!clean) continue;
    try {
      const parsed = JSON.parse(clean);
      if (parsed && typeof parsed === 'object' && 'result' in parsed) {
        if (parsed.result) out.push(parsed.result as T);
      } else if (parsed) {
        out.push(parsed as T);
      }
    } catch {
      // Some responses concatenate {"result":...}{"result":...} without newlines
      const chunks = clean.split(/(?=\{"result":)/);
      for (const ch of chunks) {
        if (!ch.trim()) continue;
        try {
          const p = JSON.parse(ch);
          if (p && p.result) out.push(p.result as T);
        } catch {
          // ignore malformed fragment
        }
      }
    }
  }
  return out;
}

class ApiHttpError extends Error {
  status: number | null;
  detail: string;
  constructor(method: string, status: number | null, detail = '') {
    super(`API ${method} failed${status ? ` (${status})` : ''}`);
    this.name = 'ApiHttpError';
    this.status = status;
    this.detail = detail;
  }
}

async function postRaw(
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  opts?: { suppressErrorAlert?: boolean }
): Promise<string> {
  const payload = JSON.stringify(body);
  const url = `${PROXY_API_BASE}/${method}`;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
  };
  const startedAt = performance.now();

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const nativeRes = await nativeApiFetch(url, {
        method: 'POST',
        headers,
        body: payload,
        signal,
      });
      if (nativeRes) {
        if (nativeRes.ok) {
          recordApiSuccess(method, performance.now() - startedAt);
          return nativeRes.text;
        }
        if (attempt === 0 && [502, 503, 504].includes(nativeRes.status)) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        if (!opts?.suppressErrorAlert) {
          recordApiError(method, nativeRes.status, nativeRes.text.slice(0, 140));
        }
        throw new ApiHttpError(method, nativeRes.status, nativeRes.text.slice(0, 140));
      }

      const response = await fetch(url, {
        method: 'POST',
        cache: 'no-store',
        headers,
        body: payload,
        signal,
      });
      if (response.ok) {
        const text = await response.text();
        recordApiSuccess(method, performance.now() - startedAt);
        return text;
      }
      if (attempt === 0 && [502, 503, 504].includes(response.status)) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      const errBody = await response.text().catch(() => '');
      if (!opts?.suppressErrorAlert) {
        recordApiError(method, response.status, errBody.slice(0, 140));
      }
      throw new ApiHttpError(method, response.status, errBody.slice(0, 140));
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      if (err instanceof ApiHttpError) throw err;
      if (attempt === 0 && (err instanceof TypeError || /network|timed out|offline/i.test(String(err)))) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      if (!opts?.suppressErrorAlert) {
        recordApiError(method, null, err instanceof Error ? err.message : String(err));
      }
      throw err;
    }
  }
  throw new ApiHttpError(method, null);
}

async function postJson<T>(
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  opts?: { suppressErrorAlert?: boolean }
): Promise<T> {
  const txt = await postRaw(method, body, signal, opts);
  try {
    return JSON.parse(txt) as T;
  } catch {
    recordSchemaAnomaly(
      method,
      `Сервер вернул невалидный JSON вместо ожидаемого объекта.`,
      txt
    );
    throw new Error(`Invalid JSON from ${method}`);
  }
}

async function postNdjson<T>(
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  opts?: { suppressErrorAlert?: boolean }
): Promise<T[]> {
  const txt = await postRaw(method, body, signal, opts);
  const parsed = parseNdjson<T>(txt);
  if (parsed.length === 0 && txt.trim().length > 20 && !txt.includes('"No data"')) {
    recordSchemaAnomaly(
      method,
      `Не удалось разобрать поток NDJSON — возможно, изменилась обёртка ответа.`,
      txt
    );
  }
  return parsed;
}

function normalizeVehicle(v: ApiVehicle): ApiVehicle {
  return { ...v, Type: normalizeTransportType(v?.Type) };
}

function normalizeStop(st: ApiStop): ApiStop {
  return {
    ...st,
    StopName: normalizeTypographyQuotes(st?.StopName),
    Address: normalizeTypographyQuotes(st?.Address),
  };
}

function normalizeRouteSummary(r: ApiRouteSummary): ApiRouteSummary {
  return {
    ...r,
    Type: normalizeTransportType(r?.Type),
    StartStopName: normalizeTypographyQuotes(r?.StartStopName),
    FinishStopName: normalizeTypographyQuotes(r?.FinishStopName),
  };
}

function normalizeScoreboardItem(it: ApiScoreboardItem): ApiScoreboardItem {
  return {
    ...it,
    Type: normalizeTransportType(it?.Type),
    EndStop: normalizeTypographyQuotes(it?.EndStop),
  };
}

/**
 * Live vehicles on a specific route (returns both directions).
 */
export async function getRouteVehicles(
  routeId: string | number,
  signal?: AbortSignal
): Promise<ApiVehicle[]> {
  const numId = Number(routeId);
  const data = await postJson<{ Vehicles?: ApiVehicle[]; error?: string }>(
    'GetRouteVehicles',
    { RouteId: Number.isFinite(numId) ? numId : routeId },
    signal
  );
  if (data && !Array.isArray(data.Vehicles) && !('error' in data)) {
    recordSchemaAnomaly(
      'GetRouteVehicles',
      'В ответе отсутствует массив Vehicles — формат данных о транспорте мог измениться.',
      JSON.stringify(data)
    );
  }
  return Array.isArray(data?.Vehicles) ? data.Vehicles.map(normalizeVehicle) : [];
}

// Circuit-breaker for GetRectangleVehicles: when transport-by.app breaks this endpoint (e.g. 502),
// automatically fall back to GetRectangleRoutes + parallel GetRouteVehicles for 60s before re-probing.
const RECT_VEHICLES_COOLDOWN_MS = 60_000;
const RECT_ROUTES_CACHE_TTL_MS = 120_000;
const RECT_FALLBACK_MAX_ROUTES = 28;
let rectVehiclesDownUntil = 0;
const rectFallbackRoutesCache = new Map<string, { routeIds: string[]; fetchedAt: number }>();

function makeRectRoutesCacheKey(
  nw: GeoPoint,
  se: GeoPoint,
  enabledTypes?: TransportType[]
): string {
  const q = (n: number) => Math.round(n * 100) / 100;
  const typesKey = enabledTypes ? enabledTypes.slice().sort().join(',') : 'all';
  return `${q(nw.Latitude)},${q(nw.Longitude)}|${q(se.Latitude)},${q(se.Longitude)}|${typesKey}`;
}

async function fetchRectangleVehiclesViaRoutes(
  nw: GeoPoint,
  se: GeoPoint,
  signal?: AbortSignal,
  enabledTypes?: TransportType[]
): Promise<ApiVehicle[]> {
  const cacheKey = makeRectRoutesCacheKey(nw, se, enabledTypes);
  const cached = rectFallbackRoutesCache.get(cacheKey);
  let routeIds: string[];

  if (cached && Date.now() - cached.fetchedAt < RECT_ROUTES_CACHE_TTL_MS) {
    routeIds = cached.routeIds;
  } else {
    const rawRoutes = await postNdjson<ApiRouteSummary>(
      'GetRectangleRoutes',
      { Point1: nw, Point2: se },
      signal
    );
    const enabledSet = enabledTypes ? new Set(enabledTypes) : null;
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const r of rawRoutes) {
      if (!r?.RouteId) continue;
      const type = normalizeTransportType(r.Type);
      if (type === 4) continue; // metro has no GPS vehicle positions
      if (enabledSet && !enabledSet.has(type)) continue;
      const rid = String(r.RouteId);
      if (seen.has(rid)) continue;
      seen.add(rid);
      ids.push(rid);
      if (ids.length >= RECT_FALLBACK_MAX_ROUTES) break;
    }
    routeIds = ids;
    rectFallbackRoutesCache.set(cacheKey, { routeIds, fetchedAt: Date.now() });
    if (rectFallbackRoutesCache.size > 40) {
      const oldestKey = rectFallbackRoutesCache.keys().next().value;
      if (oldestKey) rectFallbackRoutesCache.delete(oldestKey);
    }
  }

  if (routeIds.length === 0) return [];

  const minLat = Math.min(nw.Latitude, se.Latitude) - 0.002;
  const maxLat = Math.max(nw.Latitude, se.Latitude) + 0.002;
  const minLng = Math.min(nw.Longitude, se.Longitude) - 0.003;
  const maxLng = Math.max(nw.Longitude, se.Longitude) + 0.003;

  const byVehicleId = new Map<string, ApiVehicle>();
  let cursor = 0;

  const worker = async () => {
    while (!signal?.aborted && cursor < routeIds.length) {
      const rid = routeIds[cursor++];
      try {
        const list = await getRouteVehicles(rid, signal);
        for (const v of list) {
          if (!v?.Point) continue;
          const lat = v.Point.Latitude;
          const lng = v.Point.Longitude;
          if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) continue;
          byVehicleId.set(String(v.VehicleId), v);
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        // Skip individual failed route so the rest of the map stays live
      }
    }
  };

  const concurrency = Math.min(6, routeIds.length);
  await Promise.all(Array.from({ length: concurrency }, worker));
  return Array.from(byVehicleId.values());
}

/**
 * Live vehicles inside a bounding box (NW Point1 -> SE Point2).
 * Automatically falls back to GetRectangleRoutes + GetRouteVehicles when GetRectangleVehicles fails.
 */
export async function getRectangleVehicles(
  nw: GeoPoint,
  se: GeoPoint,
  signal?: AbortSignal,
  enabledTypes?: TransportType[]
): Promise<ApiVehicle[]> {
  if (Date.now() < rectVehiclesDownUntil) {
    return fetchRectangleVehiclesViaRoutes(nw, se, signal, enabledTypes);
  }

  try {
    const list = await postNdjson<ApiVehicle>(
      'GetRectangleVehicles',
      { Point1: nw, Point2: se },
      signal,
      { suppressErrorAlert: true }
    );
    rectVehiclesDownUntil = 0;
    const normalized = list.map(normalizeVehicle);
    if (normalized.length > 0 && (!normalized[0].VehicleId || !normalized[0].Point)) {
      recordSchemaAnomaly(
        'GetRectangleVehicles',
        'У записей транспорта отсутствуют поля VehicleId или Point.',
        JSON.stringify(normalized[0])
      );
    }
    return normalized;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    const status = err instanceof ApiHttpError ? err.status : null;
    rectVehiclesDownUntil = Date.now() + RECT_VEHICLES_COOLDOWN_MS;
    recordFallbackActivated(
      'GetRectangleVehicles',
      status,
      'Включён резервный режим: маршруты в кадре берутся через GetRectangleRoutes, а координаты ТС — через GetRouteVehicles. Повторная проверка штатного метода через 60 сек.'
    );
    return fetchRectangleVehiclesViaRoutes(nw, se, signal, enabledTypes);
  }
}

/**
 * Runs an active diagnostic check of the key transport-by.app endpoints on demand.
 */
export async function runUpstreamHealthProbe(): Promise<void> {
  const nw: GeoPoint = { Latitude: 53.91, Longitude: 27.55 };
  const se: GeoPoint = { Latitude: 53.9, Longitude: 27.57 };
  rectVehiclesDownUntil = 0;

  await Promise.allSettled([
    postNdjson<ApiVehicle>('GetRectangleVehicles', { Point1: nw, Point2: se }, undefined, {
      suppressErrorAlert: true,
    }).catch((err) => {
      const status = err instanceof ApiHttpError ? err.status : null;
      rectVehiclesDownUntil = Date.now() + RECT_VEHICLES_COOLDOWN_MS;
      recordFallbackActivated(
        'GetRectangleVehicles',
        status,
        'Штатный метод недоступен — активен резервный режим через GetRectangleRoutes + GetRouteVehicles.'
      );
    }),
    postNdjson<ApiStop>('GetStops', { Point1: nw, Point2: se }),
    postNdjson<ApiRouteSummary>('GetRectangleRoutes', { Point1: nw, Point2: se }).then(
      async (routes) => {
        const first = routes.find((r) => r?.RouteId && normalizeTransportType(r.Type) !== 4);
        if (first) {
          await getRouteVehicles(first.RouteId);
        }
      }
    ),
  ]);
}

/**
 * Position of a single vehicle by VehicleId.
 */
export async function getVehiclePosition(
  vehicleId: string | number,
  signal?: AbortSignal
): Promise<ApiVehicle | null> {
  const items = await postNdjson<ApiVehicle>(
    'GetVehiclePosition',
    { id: Number(vehicleId) },
    signal
  );
  return items[0] ? normalizeVehicle(items[0]) : null;
}

/**
 * Stops inside a bounding box (NW Point1 -> SE Point2).
 */
export async function getStopsInRectangle(
  nw: GeoPoint,
  se: GeoPoint,
  signal?: AbortSignal
): Promise<ApiStop[]> {
  try {
    const list = await postNdjson<ApiStop>('GetStops', { Point1: nw, Point2: se }, signal);
    const normalized = list.map(normalizeStop);
    if (normalized.length > 0) {
      void savePersistedStopsBatch(normalized);
    }
    return normalized;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    const offline = await loadPersistedStopsInRect(nw, se);
    return offline.map(normalizeStop);
  }
}

const PLACE_STOPS_TTL_MS = 24 * 60 * 60 * 1000;
const placeStopsMemoryCache = new Map<string, { stops: ApiStop[]; updatedAt: number }>();
const placeStopsByIdLookup = new Map<string, ApiStop>();
const inFlightPlaceSync = new Map<string, Promise<boolean>>();

function indexPlaceStopsInMemory(placeId: string, stops: ApiStop[], updatedAt: number): void {
  placeStopsMemoryCache.set(placeId, { stops, updatedAt });
  for (const st of stops) {
    if (st?.StopId) {
      placeStopsByIdLookup.set(String(st.StopId), st);
    }
  }
}

/**
 * Fetches all Belarus settlements from the relay's SyncPlaces directory.
 */
export async function getPlaces(signal?: AbortSignal): Promise<ApiPlace[]> {
  const data = await postJson<{ Places?: ApiPlace[] }>(
    'GetPlaces',
    {},
    signal,
    { suppressErrorAlert: true }
  );
  return Array.isArray(data?.Places) ? data.Places : [];
}

/**
 * Background refresh of all 126 Belarus settlements into localStorage (24h TTL).
 */
let placesRefreshPromise: Promise<void> | null = null;
export function refreshBelarusPlaces(): Promise<void> {
  if (hasFreshCachedPlaces()) return Promise.resolve();
  if (placesRefreshPromise) return placesRefreshPromise;
  placesRefreshPromise = getPlaces()
    .then((places) => {
      if (places.length > 0) {
        applySyncedPlaces(places);
      }
    })
    .catch(() => {
      // Silently keep fallback / cached settlements if VPS hasn't updated yet
    })
    .finally(() => {
      placesRefreshPromise = null;
    });
  return placesRefreshPromise;
}

/**
 * Fetches routes serving the specified Belarus PlaceIds from the relay's RAM directory.
 */
export async function getRoutesByPlaces(
  placeIds: number[],
  signal?: AbortSignal
): Promise<ApiRouteSummary[]> {
  if (placeIds.length === 0) return [];
  const data = await postJson<{ Routes?: ApiRouteSummary[] }>(
    'GetRoutesByPlaces',
    { PlaceIds: placeIds },
    signal,
    { suppressErrorAlert: true }
  );
  return Array.isArray(data?.Routes) ? data.Routes.map(normalizeRouteSummary) : [];
}

/**
 * Syncs all stops for the selected settlements into RAM + IndexedDB via a single GetStopsByPlaces call.
 * Returns true if every selected settlement is available in local RAM cache, false otherwise.
 */
export async function syncStopsForSettlements(
  settlements: Settlement[],
  signal?: AbortSignal
): Promise<boolean> {
  const placeIds: number[] = [];
  for (const s of settlements) {
    if (typeof s.placeId === 'number' && Number.isFinite(s.placeId) && s.placeId > 0) {
      if (!placeIds.includes(s.placeId)) placeIds.push(s.placeId);
    } else {
      return false;
    }
  }
  if (placeIds.length === 0) return false;

  const key = [...placeIds].sort((a, b) => a - b).join(',');
  const existingPromise = inFlightPlaceSync.get(key);
  if (existingPromise) return awaitWithSignal(existingPromise, signal);

  const task = (async (): Promise<boolean> => {
    const now = Date.now();
    const needNetwork: number[] = [];

    // 1. Hydrate from IndexedDB when missing in RAM
    await Promise.all(
      placeIds.map(async (pid) => {
        const pidStr = String(pid);
        const mem = placeStopsMemoryCache.get(pidStr);
        if (mem && now - mem.updatedAt < PLACE_STOPS_TTL_MS) return;
        const persisted = await loadPersistedPlaceStops(pidStr);
        if (persisted && persisted.stops.length > 0 && now - persisted.updatedAt < PLACE_STOPS_TTL_MS) {
          indexPlaceStopsInMemory(pidStr, persisted.stops.map(normalizeStop), persisted.updatedAt);
          return;
        }
        if (persisted && persisted.stops.length > 0 && !mem) {
          // Keep stale stops in RAM for instant display while refreshing
          indexPlaceStopsInMemory(pidStr, persisted.stops.map(normalizeStop), persisted.updatedAt);
        }
        needNetwork.push(pid);
      })
    );

    if (needNetwork.length === 0) return true;

    try {
      const data = await postJson<{ Stops?: ApiStop[] }>(
        'GetStopsByPlaces',
        { PlaceIds: needNetwork },
        undefined,
        { suppressErrorAlert: true }
      );
      if (!Array.isArray(data?.Stops)) {
        return placeIds.every((pid) => placeStopsMemoryCache.has(String(pid)));
      }
      const grouped = new Map<string, ApiStop[]>();
      for (const pid of needNetwork) grouped.set(String(pid), []);
      for (const rawStop of data.Stops) {
        if (!rawStop?.StopId) continue;
        const norm = normalizeStop(rawStop);
        const pidStr = String(norm.PlaceId ?? '');
        let bucket = grouped.get(pidStr);
        if (!bucket) {
          bucket = [];
          grouped.set(pidStr, bucket);
        }
        bucket.push(norm);
      }
      const syncedAt = Date.now();
      for (const pid of needNetwork) {
        const pidStr = String(pid);
        const list = grouped.get(pidStr) ?? [];
        indexPlaceStopsInMemory(pidStr, list, syncedAt);
        void savePersistedPlaceStops(pidStr, list);
      }
      return true;
    } catch {
      return placeIds.every((pid) => placeStopsMemoryCache.has(String(pid)));
    }
  })().finally(() => {
    inFlightPlaceSync.delete(key);
  });

  inFlightPlaceSync.set(key, task);
  return awaitWithSignal(task, signal);
}

/**
 * Synchronously queries synced stops in RAM for the given bounding box.
 * Returns null if any selected settlement is not yet synced locally.
 */
export function querySyncedStopsInRect(
  nw: GeoPoint,
  se: GeoPoint,
  settlements: Settlement[]
): ApiStop[] | null {
  if (settlements.length === 0) return null;
  const buckets: ApiStop[][] = [];
  for (const s of settlements) {
    if (typeof s.placeId !== 'number' || s.placeId <= 0) return null;
    const entry = placeStopsMemoryCache.get(String(s.placeId));
    if (!entry) return null;
    buckets.push(entry.stops);
  }

  const minLat = Math.min(nw.Latitude, se.Latitude);
  const maxLat = Math.max(nw.Latitude, se.Latitude);
  const minLng = Math.min(nw.Longitude, se.Longitude);
  const maxLng = Math.max(nw.Longitude, se.Longitude);

  const seen = new Set<string>();
  const out: ApiStop[] = [];
  for (const list of buckets) {
    for (const st of list) {
      const lat = st.Point?.Latitude;
      const lng = st.Point?.Longitude;
      if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) continue;
      const sid = String(st.StopId);
      if (seen.has(sid)) continue;
      seen.add(sid);
      out.push(st);
    }
  }
  return out;
}

/**
 * Instant local/offline stop search across synced settlements in RAM.
 */
export function searchSyncedStopsLocally(
  query: string,
  settlements: Settlement[],
  limit = 30
): ApiStop[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const prefix: ApiStop[] = [];
  const substr: ApiStop[] = [];
  const seen = new Set<string>();

  for (const s of settlements) {
    if (typeof s.placeId !== 'number' || s.placeId <= 0) continue;
    const entry = placeStopsMemoryCache.get(String(s.placeId));
    if (!entry) continue;
    for (const st of entry.stops) {
      const sid = String(st.StopId);
      if (seen.has(sid)) continue;
      const name = st.StopName.toLowerCase();
      if (name.startsWith(q)) {
        seen.add(sid);
        prefix.push(st);
      } else if (name.includes(q) || (st.Address && st.Address.toLowerCase().includes(q))) {
        seen.add(sid);
        substr.push(st);
      }
    }
  }

  return prefix.concat(substr).slice(0, limit);
}

/**
 * Single stop details.
 */
export async function getStopInfo(
  stopId: string,
  signal?: AbortSignal
): Promise<ApiStop | null> {
  const sid = String(stopId);
  if (stopInfoCache.has(sid)) return stopInfoCache.get(sid)!;
  const synced = placeStopsByIdLookup.get(sid);
  if (synced) {
    stopInfoCache.set(sid, synced);
    return synced;
  }
  try {
    const data = await postJson<ApiStop>('GetStopInfo', { id: sid }, signal);
    if (data && data.StopId) {
      const clean = normalizeStop(data);
      stopInfoCache.set(sid, clean);
      return clean;
    }
    return null;
  } catch {
    return null;
  }
}

const stopRoutesCache = new Map<string, ApiRouteSummary[]>();
const stopServedTypesCache = new Map<string, Set<TransportType>>();
const ALL_STOP_ROUTE_TYPES: TransportType[] = [0, 1, 2, 3, 4];
const scheduleCache = new Map<string, ApiScheduleResponse>();
const scoreboardRecentCache = new Map<
  string,
  { items: ApiScoreboardItem[]; fetchedAt: number }
>();
const SCOREBOARD_RECENT_TTL_MS = 15_000;

function makeStopKey(stopId: string, types: TransportType[]): string {
  return `${stopId}|${types.slice().sort().join(',')}`;
}

export function getCachedStopRoutes(
  stopId: string,
  types: TransportType[] = [0, 1, 2, 3, 4]
): ApiRouteSummary[] | undefined {
  return stopRoutesCache.get(makeStopKey(String(stopId), types));
}

export function getCachedStopServedTypes(stopId: string): Set<TransportType> | undefined {
  const sid = String(stopId);
  const direct = stopServedTypesCache.get(sid);
  if (direct) return direct;
  const cachedAll = stopRoutesCache.get(makeStopKey(sid, ALL_STOP_ROUTE_TYPES));
  if (cachedAll) {
    const typesSet = new Set<TransportType>(cachedAll.map((r) => r.Type));
    stopServedTypesCache.set(sid, typesSet);
    return typesSet;
  }
  return undefined;
}

/**
 * Resolves the exact set of TransportTypes serving a stop (RAM -> IndexedDB -> GetStopRouts).
 * Returns null if aborted or unreachable (without caching a false empty result).
 */
export async function resolveStopServedTypes(
  stopId: string,
  signal?: AbortSignal
): Promise<Set<TransportType> | null> {
  const sid = String(stopId);
  const cached = getCachedStopServedTypes(sid);
  if (cached) return cached;

  const persisted = await loadPersistedStopRoutes(sid);
  if (signal?.aborted) return null;
  if (persisted) {
    const normalized = persisted.map(normalizeRouteSummary);
    stopRoutesCache.set(makeStopKey(sid, ALL_STOP_ROUTE_TYPES), normalized);
    const typesSet = new Set<TransportType>(normalized.map((r) => r.Type));
    stopServedTypesCache.set(sid, typesSet);
    return typesSet;
  }

  try {
    const rawList = await postNdjson<ApiRouteSummary>(
      'GetStopRouts',
      { StopId: sid, Types: ALL_STOP_ROUTE_TYPES },
      signal
    );
    const list = rawList.map(normalizeRouteSummary);
    stopRoutesCache.set(makeStopKey(sid, ALL_STOP_ROUTE_TYPES), list);
    void savePersistedStopRoutes(sid, list);
    const typesSet = new Set<TransportType>(list.map((r) => r.Type));
    stopServedTypesCache.set(sid, typesSet);
    return typesSet;
  } catch {
    return null;
  }
}

export function getCachedSchedule(
  stopId: string,
  routeId: string | number
): ApiScheduleResponse | undefined {
  return scheduleCache.get(`${stopId}|${routeId}`);
}

export function getRecentScoreboard(
  stopId: string,
  types: TransportType[] = [0, 1, 2, 3, 4]
): { items: ApiScoreboardItem[]; fetchedAt: number } | undefined {
  const entry = scoreboardRecentCache.get(makeStopKey(String(stopId), types));
  if (!entry) return undefined;
  if (Date.now() - entry.fetchedAt > SCOREBOARD_RECENT_TTL_MS) return undefined;
  return entry;
}

/**
 * Routes passing through a stop (endpoint name has upstream spelling GetStopRouts).
 */
export async function getStopRoutes(
  stopId: string,
  types: TransportType[] = [0, 1, 2, 3, 4],
  signal?: AbortSignal
): Promise<ApiRouteSummary[]> {
  const cacheKey = makeStopKey(String(stopId), types);
  const cached = stopRoutesCache.get(cacheKey);
  if (cached) return cached;

  try {
    const rawList = await postNdjson<ApiRouteSummary>(
      'GetStopRouts',
      { StopId: String(stopId), Types: types },
      signal
    );
    const list = rawList.map(normalizeRouteSummary);
    stopRoutesCache.set(cacheKey, list);
    if (types.length >= 5) {
      stopServedTypesCache.set(String(stopId), new Set(list.map((r) => r.Type)));
      void savePersistedStopRoutes(String(stopId), list);
    }
    if (list.length > 0) touchLastScheduleSyncAt();
    return list;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    const persisted = await loadPersistedStopRoutes(String(stopId));
    if (persisted) {
      const normalized = persisted.map(normalizeRouteSummary);
      stopServedTypesCache.set(String(stopId), new Set(normalized.map((r) => r.Type)));
      const allowed = new Set(types);
      const filtered = normalized.filter((r) => allowed.has(r.Type));
      stopRoutesCache.set(cacheKey, filtered);
      return filtered;
    }
    return [];
  }
}

/**
 * Live arrival predictions for a stop (always network-fresh; updates short SWR snapshot for Back navigation).
 */
export async function getScoreboard(
  stopId: string,
  types: TransportType[] = [0, 1, 2, 3, 4],
  signal?: AbortSignal
): Promise<ApiScoreboardItem[]> {
  const rawItems = await postNdjson<ApiScoreboardItem>(
    'GetScoreboard',
    { StopId: String(stopId), Types: types },
    signal
  );
  const items = rawItems.map(normalizeScoreboardItem);
  scoreboardRecentCache.set(makeStopKey(String(stopId), types), {
    items,
    fetchedAt: Date.now(),
  });
  return items;
}

/**
 * Full timetable for a specific stop + route (cached in memory + IndexedDB for offline fallback).
 */
export async function getSchedule(
  stopId: string,
  routeId: string | number,
  signal?: AbortSignal
): Promise<ApiScheduleResponse> {
  const cacheKey = `${stopId}|${routeId}`;
  const cached = scheduleCache.get(cacheKey);
  if (cached) return cached;

  try {
    const numRoute = Number(routeId);
    const raw = await postJson<ApiScheduleResponse>(
      'GetSchedule',
      {
        StopId: String(stopId),
        RouteId: Number.isFinite(numRoute) ? numRoute : routeId,
      },
      signal
    );
    const data: ApiScheduleResponse = {
      ...raw,
      Items: Array.isArray(raw?.Items)
        ? raw.Items.map((it) => ({
            ...it,
            StopName: normalizeTypographyQuotes(it?.StopName),
          }))
        : [],
    };
    scheduleCache.set(cacheKey, data);
    void savePersistedSchedule(String(stopId), routeId, data);
    if (data.Items.length > 0) touchLastScheduleSyncAt();
    return data;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    const persisted = await loadPersistedSchedule(String(stopId), routeId);
    if (persisted) {
      scheduleCache.set(cacheKey, persisted);
      return persisted;
    }
    return { Id: { StopId: String(stopId), RouteId: String(routeId) }, Items: [] };
  }
}

/**
 * Synthesizes upcoming scheduled departures for a stop from locally cached routes & timetables
 * when the live scoreboard server is unreachable or slow (seamless offline timetable fallback).
 */
export async function buildOfflineScoreboardFromCache(
  stopId: string,
  enabledTypes: TransportType[],
  now = new Date()
): Promise<ApiScoreboardItem[]> {
  const sid = String(stopId);
  const allowed = new Set(enabledTypes);

  let routes =
    stopRoutesCache.get(makeStopKey(sid, [0, 1, 2, 3, 4])) ??
    stopRoutesCache.get(makeStopKey(sid, enabledTypes));
  if (!routes) {
    const persisted = await loadPersistedStopRoutes(sid);
    if (persisted) {
      routes = persisted.map(normalizeRouteSummary);
    }
  }
  if (!routes || routes.length === 0) return [];

  const filteredRoutes = routes.filter((r) => allowed.has(r.Type));
  if (filteredRoutes.length === 0) return [];

  const routeIds = Array.from(new Set(filteredRoutes.map((r) => String(r.RouteId))));
  const persistedSchedules = await loadPersistedSchedulesForStop(sid, routeIds);

  // JS getDay(): 0=Sun..6=Sat -> API Days uses '1'=Mon..'7'=Sun
  const jsDay = now.getDay();
  const todayApiDay = String(jsDay === 0 ? 7 : jsDay);
  const tomorrowApiDay = String(jsDay === 6 ? 7 : jsDay === 0 ? 1 : jsDay + 1);
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();

  const out: ApiScoreboardItem[] = [];
  const seenKeys = new Set<string>();

  for (const r of filteredRoutes) {
    const rid = String(r.RouteId);
    const key = `${rid}|${r.FinishStopName}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const sched = scheduleCache.get(`${sid}|${rid}`) ?? persistedSchedules.get(rid);
    if (!sched || !Array.isArray(sched.Items) || sched.Items.length === 0) continue;

    const deltas: number[] = [];
    for (const it of sched.Items) {
      const h = Number(it.Hour);
      const m = Number(it.Minutes);
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue;
      const itemSec = h * 3600 + m * 60;
      const daysStr = String(it.Days || '');
      if (!daysStr || daysStr.includes(todayApiDay)) {
        const d = itemSec - nowSec;
        if (d >= -30) deltas.push(Math.max(0, d));
      }
      if (!daysStr || daysStr.includes(tomorrowApiDay)) {
        const dNext = itemSec + 86400 - nowSec;
        if (dNext >= 0 && dNext <= 86400) deltas.push(dNext);
      }
    }

    if (deltas.length === 0) continue;
    deltas.sort((a, b) => a - b);
    // Deduplicate identical departure times
    const uniq: number[] = [];
    for (const d of deltas) {
      if (uniq.length === 0 || d - uniq[uniq.length - 1] >= 30) {
        uniq.push(d);
        if (uniq.length >= 2) break;
      }
    }

    out.push({
      Type: r.Type,
      Number: r.Number,
      EndStop: r.FinishStopName,
      RouteId: rid,
      Info: uniq,
      InfoM: [],
      IsScheduled1: true,
      IsScheduled2: true,
      IdVehicle1: '',
      IdVehicle2: '',
      TrafficCategory: r.TrafficCategory,
      RouteCategory: r.RouteCategory,
    });
  }

  out.sort((a, b) => (a.Info[0] ?? 999999) - (b.Info[0] ?? 999999));
  return out;
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Hydrates in-memory routeTrackCache from IndexedDB in a single batch transaction
 * for any requested routeIds not yet loaded in RAM.
 */
export async function hydrateRouteTracksFromStorage(routeIds: string[]): Promise<void> {
  const missing: string[] = [];
  for (const rawId of routeIds) {
    const key = String(rawId);
    if (!routeTrackCache.has(key) && !missing.includes(key)) {
      missing.push(key);
    }
  }
  if (missing.length === 0) return;

  const cached = await loadCachedTracksBatch(missing);
  for (const [key, track] of cached.entries()) {
    if (!routeTrackCache.has(key)) {
      routeTrackCache.set(key, track);
    }
  }
}

/**
 * Route geometry track for both directions (PointsA and PointsB).
 * Uses in-memory cache, IndexedDB persistence (7d TTL), and in-flight deduplication.
 */
export async function getRouteTrack(
  routeId: string | number,
  signal?: AbortSignal
): Promise<ApiRouteTrack> {
  const key = String(routeId);
  const mem = routeTrackCache.get(key);
  if (mem) return mem;

  let pending = inFlightRouteTracks.get(key);
  if (!pending) {
    const numId = Number(routeId);
    pending = (async () => {
      try {
        const persisted = await loadCachedTrack(key);
        if (persisted) {
          routeTrackCache.set(key, persisted);
          return persisted;
        }

        const data = await postJson<ApiRouteTrack>('GetRouteTrack', {
          RouteId: Number.isFinite(numId) ? numId : routeId,
        });
        const normalized: ApiRouteTrack = {
          PointsA: Array.isArray(data?.PointsA) ? data.PointsA : [],
          PointsB: Array.isArray(data?.PointsB) ? data.PointsB : [],
        };
        routeTrackCache.set(key, normalized);
        saveCachedTrack(key, normalized);
        return normalized;
      } finally {
        inFlightRouteTracks.delete(key);
      }
    })();

    inFlightRouteTracks.set(key, pending);
  }

  return awaitWithSignal(pending, signal);
}

/**
 * Ordered stop lists for both directions (StopsA and StopsB).
 */
export async function getRouteStops(
  routeId: string | number,
  signal?: AbortSignal
): Promise<ApiRouteStops> {
  const key = String(routeId);
  if (routeStopsCache.has(key)) return routeStopsCache.get(key)!;
  const numId = Number(routeId);
  try {
    const data = await postJson<ApiRouteStops>(
      'GetRouteStops',
      { RouteId: Number.isFinite(numId) ? numId : routeId },
      signal
    );
    const normalized: ApiRouteStops = {
      Route: data?.Route ? normalizeRouteSummary(data.Route) : data.Route,
      StopsA: Array.isArray(data?.StopsA) ? data.StopsA.map(normalizeStop) : [],
      StopsB: Array.isArray(data?.StopsB) ? data.StopsB.map(normalizeStop) : [],
    };
    routeStopsCache.set(key, normalized);
    void savePersistedRouteStops(key, normalized);
    if (normalized.StopsA.length > 0 || normalized.StopsB.length > 0) {
      touchLastScheduleSyncAt();
    }
    return normalized;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    const persisted = await loadPersistedRouteStops(key);
    if (persisted) {
      routeStopsCache.set(key, persisted);
      return persisted;
    }
    return {
      Route: {
        RouteId: key,
        Type: 0,
        Number: '',
        Direction: false,
        StartStopName: '',
        FinishStopName: '',
      },
      StopsA: [],
      StopsB: [],
    };
  }
}

export function getCachedRouteTrack(routeId: string): ApiRouteTrack | undefined {
  return routeTrackCache.get(String(routeId));
}

export function getCachedRouteStops(routeId: string): ApiRouteStops | undefined {
  return routeStopsCache.get(String(routeId));
}

/**
 * Routes inside a bounding rectangle (NW Point1 -> SE Point2).
 */
export async function getRectangleRoutes(
  nw: GeoPoint,
  se: GeoPoint,
  signal?: AbortSignal
): Promise<ApiRouteSummary[]> {
  const list = await postNdjson<ApiRouteSummary>(
    'GetRectangleRoutes',
    { Point1: nw, Point2: se },
    signal
  );
  return list.map(normalizeRouteSummary);
}

/**
 * Decode UTF-8 Base64 Pelias GeoJSON string returned in Search.Streets.
 */
function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Search stops and places filtered to the user's selected settlements.
 */
export async function searchStopsAndPlaces(
  query: string,
  settlements: Settlement[],
  signal?: AbortSignal
): Promise<SearchResult> {
  const circle = getCombinedSearchCircle(settlements);
  const data = await postJson<{
    Streets?: string;
    Stops?: ApiStop[];
  }>(
    'Search',
    {
      Text: query,
      BoundaryCircle: circle,
      AdditionalParams: 'layers=venue,address&lang=ru',
    },
    signal
  );

  const rawStops = Array.isArray(data?.Stops) ? data.Stops : [];
  const filteredStops = rawStops
    .filter((s) => isPointInSettlements(s.Point.Latitude, s.Point.Longitude, settlements))
    .map(normalizeStop);

  const addresses: SearchAddressHit[] = [];
  if (typeof data?.Streets === 'string' && data.Streets.length > 0) {
    try {
      const geo = JSON.parse(decodeBase64Utf8(data.Streets));
      if (Array.isArray(geo?.features)) {
        for (const f of geo.features) {
          const coords = f?.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const [lng, lat] = coords;
          if (!isPointInSettlements(lat, lng, settlements)) continue;
          addresses.push({
            id: String(f?.properties?.id ?? `${lng},${lat}`),
            name: abbreviateAddressTerms(
              normalizeTypographyQuotes(String(f?.properties?.name ?? ''))
            ),
            label: abbreviateAddressTerms(
              normalizeTypographyQuotes(
                String(f?.properties?.label ?? f?.properties?.name ?? '')
              )
            ),
            lat,
            lng,
          });
        }
      }
    } catch {
      // ignore malformed geocoder payload
    }
  }

  return {
    stops: filteredStops,
    addresses: addresses.slice(0, 6),
  };
}

/**
 * Helper: extracts valid PlaceIds when every settlement in the array has one.
 */
function extractAllPlaceIds(settlements: Settlement[]): number[] | null {
  if (settlements.length === 0) return null;
  const ids: number[] = [];
  for (const s of settlements) {
    if (typeof s.placeId === 'number' && Number.isFinite(s.placeId) && s.placeId > 0) {
      if (!ids.includes(s.placeId)) ids.push(s.placeId);
    } else {
      return null;
    }
  }
  return ids;
}

/**
 * Fetch route catalog for selected settlements via single GetRoutesByPlaces call
 * (falling back to GetRectangleRoutes sub-tiles if relay isn't upgraded yet).
 */
export async function fetchSettlementsRouteCatalog(
  settlements: Settlement[],
  signal?: AbortSignal
): Promise<CatalogRouteEntry[]> {
  const map = new Map<string, CatalogRouteEntry>();
  const placeIds = extractAllPlaceIds(settlements);

  if (placeIds) {
    try {
      const list = await getRoutesByPlaces(placeIds, signal);
      for (const r of list) {
        if (!r?.RouteId || !r?.Number) continue;
        if (!map.has(r.RouteId)) {
          map.set(r.RouteId, {
            routeId: String(r.RouteId),
            type: (r.Type ?? 0) as TransportType,
            number: String(r.Number),
            startStopName: r.StartStopName || '',
            finishStopName: r.FinishStopName || '',
          });
        }
      }
      if (map.size > 0) {
        return Array.from(map.values()).sort((a, b) => {
          const na = parseInt(a.number, 10);
          const nb = parseInt(b.number, 10);
          if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
          return a.number.localeCompare(b.number, 'ru');
        });
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      // Fall back to GetRectangleRoutes grid below
    }
  }

  const queries: Array<{ nw: GeoPoint; se: GeoPoint }> = [];
  for (const s of settlements) {
    const [minLng, minLat, maxLng, maxLat] = s.bbox;
    // Subdivide into 2x2 grid for dense areas like Minsk
    const steps =
      s.id === 'minsk' || s.id === 'minsk-district' || s.id === '100' || s.id === '613' ? 2 : 1;
    const dLat = (maxLat - minLat) / steps;
    const dLng = (maxLng - minLng) / steps;
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        queries.push({
          nw: { Latitude: maxLat - i * dLat, Longitude: minLng + j * dLng },
          se: { Latitude: maxLat - (i + 1) * dLat, Longitude: minLng + (j + 1) * dLng },
        });
      }
    }
  }

  // Run with gentle bounded concurrency so adding many regions never saturates the relay
  const CONCURRENCY = 2;
  let cursor = 0;
  async function worker() {
    while (cursor < queries.length) {
      if (signal?.aborted) return;
      const q = queries[cursor++];
      try {
        const list = await getRectangleRoutes(q.nw, q.se, signal);
        for (const r of list) {
          if (!r?.RouteId || !r?.Number) continue;
          if (!map.has(r.RouteId)) {
            map.set(r.RouteId, {
              routeId: String(r.RouteId),
              type: (r.Type ?? 0) as TransportType,
              number: String(r.Number),
              startStopName: r.StartStopName || '',
              finishStopName: r.FinishStopName || '',
            });
          }
        }
      } catch {
        // ignore partial tile errors
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queries.length) }, worker));

  return Array.from(map.values()).sort((a, b) => {
    const na = parseInt(a.number, 10);
    const nb = parseInt(b.number, 10);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    return a.number.localeCompare(b.number, 'ru');
  });
}

/**
 * Resolves the exact set of StopIds served by tram routes (Type === 2) in the active settlements.
 * Uses GetRoutesByPlaces first, falling back to GetRectangleRoutes.
 */
export async function fetchSettlementTramStopIds(
  settlements: Settlement[],
  signal?: AbortSignal
): Promise<string[]> {
  const tramRouteIds = new Set<string>();
  const placeIds = extractAllPlaceIds(settlements);
  let loadedByPlaces = false;

  if (placeIds) {
    try {
      const list = await getRoutesByPlaces(placeIds, signal);
      for (const r of list) {
        if (r?.Type === 2 && r?.RouteId) {
          tramRouteIds.add(String(r.RouteId));
        }
      }
      loadedByPlaces = list.length > 0;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
    }
  }

  if (!loadedByPlaces) {
    let sCursor = 0;

    async function settlementWorker() {
      while (sCursor < settlements.length) {
        if (signal?.aborted) return;
        const s = settlements[sCursor++];
        const [minLng, minLat, maxLng, maxLat] = s.bbox;
        try {
          const list = await getRectangleRoutes(
            { Latitude: maxLat, Longitude: minLng },
            { Latitude: minLat, Longitude: maxLng },
            signal
          );
          for (const r of list) {
            if (r?.Type === 2 && r?.RouteId) {
              tramRouteIds.add(String(r.RouteId));
            }
          }
        } catch {
          // ignore individual settlement failure
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(2, settlements.length) }, settlementWorker)
    );
  }

  if (tramRouteIds.size === 0 || signal?.aborted) return [];

  const stopIds = new Set<string>();
  const ids = Array.from(tramRouteIds);
  const CONCURRENCY = 2;
  let cursor = 0;

  async function worker() {
    while (cursor < ids.length) {
      if (signal?.aborted) return;
      const rid = ids[cursor++];
      try {
        const rs = await getRouteStops(rid, signal);
        for (const st of rs.StopsA) stopIds.add(String(st.StopId));
        for (const st of rs.StopsB) stopIds.add(String(st.StopId));
      } catch {
        // ignore single route error
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));
  return Array.from(stopIds);
}

// --- Direction resolution helpers ---

function segmentBearingDeg(a: GeoPoint, b: GeoPoint): number {
  const lat1 = (a.Latitude * Math.PI) / 180;
  const lat2 = (b.Latitude * Math.PI) / 180;
  const dLng = ((b.Longitude - a.Longitude) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angularDiff(a: number, b: number): number {
  const d = Math.abs(((a - b + 540) % 360) - 180);
  return d;
}

function trackMatchScore(
  point: GeoPoint,
  bearing: number,
  useBearing: boolean,
  track: ApiTrackPoint[]
): number {
  if (track.length < 2) return Infinity;
  let best = Infinity;
  const mPerLng = 111320 * Math.cos((point.Latitude * Math.PI) / 180);

  for (let i = 0; i < track.length - 1; i++) {
    const p1 = track[i].Point;
    const p2 = track[i + 1].Point;
    const abx = (p2.Longitude - p1.Longitude) * mPerLng;
    const aby = (p2.Latitude - p1.Latitude) * 111132;
    const len2 = abx * abx + aby * aby;
    if (len2 < 0.04) continue; // skip duplicate 0m vertices

    const apx = (point.Longitude - p1.Longitude) * mPerLng;
    const apy = (point.Latitude - p1.Latitude) * 111132;
    const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / len2));
    const distMeters = Math.hypot(apx - abx * t, apy - aby * t);

    let penalty = distMeters;
    if (useBearing) {
      const segAngle = segmentBearingDeg(p1, p2);
      const diff = angularDiff(bearing, segAngle);
      // Heavy penalty if moving opposite to track direction
      penalty += diff * 1.4;
    }
    if (penalty < best) best = penalty;
  }
  return best;
}

/**
 * Reliably resolves whether a vehicle is currently travelling on direction 'A' (PointsA/StopsA)
 * or 'B' (PointsB/StopsB).
 * Uses track geometry + trusted heading (only when moving >= 5 km/h or observed displacement),
 * divided-carriageway lane distance, and temporal direction hysteresis before falling back to Direction flag.
 */
export function resolveVehicleDirection(
  vehicle: ApiVehicle,
  track?: ApiRouteTrack | null,
  hint?: { observedHeadingDeg?: number | null; prevDirection?: RouteDirection | null }
): RouteDirection {
  const t = track ?? routeTrackCache.get(String(vehicle.RouteId));
  if (t && t.PointsA.length > 1 && t.PointsB.length > 1) {
    const speedKmh = Number(vehicle.Speed) || 0;
    const rawHeadingTrusted = speedKmh >= 5;
    const heading = rawHeadingTrusted
      ? Number(vehicle.Bearing) || 0
      : hint?.observedHeadingDeg ?? null;
    const useHeading = heading !== null;

    const scoreA = trackMatchScore(vehicle.Point, heading ?? 0, useHeading, t.PointsA);
    const scoreB = trackMatchScore(vehicle.Point, heading ?? 0, useHeading, t.PointsB);

    const threshold = useHeading ? 22 : 10;
    if (Math.abs(scoreA - scoreB) > threshold) {
      return scoreA <= scoreB ? 'A' : 'B';
    }
    if (hint?.prevDirection) {
      return hint.prevDirection;
    }
  }
  // Fallback observed from transport-by.app payload:
  // IsDirect=false corresponds to StopsA/PointsA, IsDirect=true to StopsB/PointsB.
  return vehicle.Direction ? 'B' : 'A';
}

/**
 * Given StopsA and StopsB, determines which direction ('A' | 'B') goes toward finishStopName or passes stopId.
 */
export function resolveDirectionFromRouteStops(
  stopsData: ApiRouteStops,
  hint?: { stopId?: string; finishStopName?: string; upstreamDirection?: boolean }
): RouteDirection {
  if (stopsData.StopsA.length > 0 && stopsData.StopsB.length === 0) return 'A';
  if (stopsData.StopsB.length > 0 && stopsData.StopsA.length === 0) return 'B';

  if (hint?.finishStopName) {
    const target = hint.finishStopName.trim().toLowerCase();
    const lastA = stopsData.StopsA[stopsData.StopsA.length - 1]?.StopName.trim().toLowerCase();
    const lastB = stopsData.StopsB[stopsData.StopsB.length - 1]?.StopName.trim().toLowerCase();
    if (lastA && lastA === target) return 'A';
    if (lastB && lastB === target) return 'B';
    if (lastA && lastA.includes(target)) return 'A';
    if (lastB && lastB.includes(target)) return 'B';
  }
  if (hint?.stopId) {
    const inA = stopsData.StopsA.some((s) => s.StopId === hint.stopId);
    const inB = stopsData.StopsB.some((s) => s.StopId === hint.stopId);
    if (inA && !inB) return 'A';
    if (inB && !inA) return 'B';
  }
  return hint?.upstreamDirection ? 'B' : 'A';
}

export interface TripStopArrival {
  stop: ApiStop;
  time: string | null;
  minutesTotal: number | null;
  isCurrentStop: boolean;
}

function padTwo(v: string | number): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v).padStart(2, '0');
  return String(Math.floor(n)).padStart(2, '0');
}

function scheduleItemMinutes(item: ApiScheduleItem): number {
  return (Number(item.Hour) || 0) * 60 + (Number(item.Minutes) || 0);
}

function scheduleItemTimeLabel(item: ApiScheduleItem): string {
  return `${padTwo(item.Hour)}:${padTwo(item.Minutes)}`;
}

function circularMinuteDelta(fromMin: number, toMin: number): number {
  let d = toMin - fromMin;
  if (d < -720) d += 1440;
  if (d > 720) d -= 1440;
  return d;
}

const tripScheduleCache = new Map<string, ApiTripInfo>();

/**
 * Full stop-by-stop timetable for a specific trip in a single gRPC call.
 */
export async function getTripSchedule(
  tripId: string | number,
  signal?: AbortSignal
): Promise<ApiTripInfo> {
  const key = String(tripId).trim();
  const cached = tripScheduleCache.get(key);
  if (cached) return cached;
  const numId = Number(key);
  const data = await postJson<ApiTripInfo>(
    'GetTripSchedule',
    { id: Number.isFinite(numId) ? numId : key },
    signal,
    { suppressErrorAlert: true }
  );
  const normalized: ApiTripInfo = {
    ...data,
    Items: Array.isArray(data?.Items)
      ? data.Items.map((it) => ({
          ...it,
          StopName: normalizeTypographyQuotes(it?.StopName),
        }))
      : [],
  };
  if (normalized.Items.length > 0) {
    tripScheduleCache.set(key, normalized);
    if (tripScheduleCache.size > 200) {
      const oldest = tripScheduleCache.keys().next().value;
      if (oldest) tripScheduleCache.delete(oldest);
    }
  }
  return normalized;
}

/**
 * Exact server-computed ETAs for all stops of a route (both directions).
 */
export async function getScoreboardByRoute(
  routeId: string | number,
  signal?: AbortSignal
): Promise<ApiRouteScoreboard> {
  const numId = Number(routeId);
  const data = await postJson<ApiRouteScoreboard>(
    'GetScoreboardByRoute',
    { RouteId: Number.isFinite(numId) ? numId : routeId },
    signal,
    { suppressErrorAlert: true }
  );
  return {
    StopsA: Array.isArray(data?.StopsA) ? data.StopsA : [],
    StopsB: Array.isArray(data?.StopsB) ? data.StopsB : [],
  };
}

/**
 * Exact server-computed countdown (in seconds) for upcoming stops of a specific vehicle.
 */
export async function getVehicleTripInfo(
  vehicleId: string | number,
  routeId: string | number,
  stopId: string | number = 0,
  signal?: AbortSignal
): Promise<ApiVehicleTripInfo[]> {
  const numVid = Number(vehicleId);
  const numRid = Number(routeId);
  const numSid = Number(stopId);
  const data = await postJson<{ Items?: ApiVehicleTripInfo[] }>(
    'GetVehicleTripInfo',
    {
      VehicleId: Number.isFinite(numVid) ? numVid : vehicleId,
      StopId: Number.isFinite(numSid) ? numSid : stopId,
      EndStopName: '',
      RouteId: Number.isFinite(numRid) ? numRid : routeId,
    },
    signal,
    { suppressErrorAlert: true }
  );
  return Array.isArray(data?.Items) ? data.Items : [];
}

/**
 * Resolves the full list of stops and exact arrival times for a specific scheduled trip
 * clicked inside a stop's timetable. Tries 1-call GetTripSchedule first and falls back
 * seamlessly to parallel cached GetSchedule stitching if TripId is missing or unavailable.
 */
export async function getTripStopSchedule(params: {
  routeId: string;
  currentStopId: string;
  clickedItem: ApiScheduleItem;
  finishStopName?: string;
  matchesDay: (daysStr: string) => boolean;
  signal?: AbortSignal;
}): Promise<{
  direction: RouteDirection;
  stops: TripStopArrival[];
}> {
  const { routeId, currentStopId, clickedItem, finishStopName, matchesDay, signal } = params;
  const clickedTripId = clickedItem.TripId ? String(clickedItem.TripId).trim() : '';
  const hasRealTripId = clickedTripId !== '' && clickedTripId !== '0' && clickedTripId !== '-1';

  const [rs, tripInfo] = await Promise.all([
    getRouteStops(routeId, signal),
    hasRealTripId
      ? getTripSchedule(clickedTripId, signal).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (tripInfo && tripInfo.Items.length >= 2) {
    const stopLookup = new Map<string, ApiStop>();
    for (const st of rs.StopsA) stopLookup.set(String(st.StopId), st);
    for (const st of rs.StopsB) stopLookup.set(String(st.StopId), st);

    let overlapA = 0;
    let overlapB = 0;
    const setA = new Set(rs.StopsA.map((s) => String(s.StopId)));
    const setB = new Set(rs.StopsB.map((s) => String(s.StopId)));
    for (const it of tripInfo.Items) {
      const sid = String(it.StopId);
      if (setA.has(sid)) overlapA++;
      if (setB.has(sid)) overlapB++;
    }

    const direction: RouteDirection =
      overlapA > overlapB
        ? 'A'
        : overlapB > overlapA
        ? 'B'
        : resolveDirectionFromRouteStops(rs, {
            stopId: currentStopId,
            finishStopName,
            upstreamDirection: clickedItem.IsDirect,
          });

    const hasSortedId = tripInfo.Items.some((it) => (it.SortedId ?? 0) > 0);
    const orderedItems = hasSortedId
      ? [...tripInfo.Items].sort((a, b) => (a.SortedId ?? 0) - (b.SortedId ?? 0))
      : tripInfo.Items;

    const mappedStops: TripStopArrival[] = orderedItems.map((it) => {
      const sid = String(it.StopId);
      const found = stopLookup.get(sid) ?? placeStopsByIdLookup.get(sid);
      const stop: ApiStop = found ?? {
        StopId: sid,
        StopName: it.StopName || '',
        Point: { Latitude: 0, Longitude: 0 },
        Bearing: 0,
        StopType: 0,
        Address: '',
      };
      const hasTime = it.Hour !== '' && it.Minutes !== '';
      return {
        stop,
        time: hasTime ? `${padTwo(it.Hour)}:${padTwo(it.Minutes)}` : null,
        minutesTotal: hasTime ? (Number(it.Hour) || 0) * 60 + (Number(it.Minutes) || 0) : null,
        isCurrentStop: sid === String(currentStopId),
      };
    });

    if (mappedStops.length >= 2) {
      return { direction, stops: mappedStops };
    }
  }

  const direction = resolveDirectionFromRouteStops(rs, {
    stopId: currentStopId,
    finishStopName,
    upstreamDirection: clickedItem.IsDirect,
  });

  let orderedStops = direction === 'A' ? rs.StopsA : rs.StopsB;
  if (orderedStops.length === 0) {
    orderedStops = rs.StopsA.length > 0 ? rs.StopsA : rs.StopsB;
  }

  // Respect shortened / depot trips when StopIdFirst / StopIdLast appear in the route's stop list
  if (clickedItem.StopIdFirst || clickedItem.StopIdLast) {
    const firstIdx = clickedItem.StopIdFirst
      ? orderedStops.findIndex((s) => String(s.StopId) === String(clickedItem.StopIdFirst))
      : -1;
    const lastIdx = clickedItem.StopIdLast
      ? orderedStops.findIndex((s) => String(s.StopId) === String(clickedItem.StopIdLast))
      : -1;
    const curIdx = orderedStops.findIndex((s) => String(s.StopId) === String(currentStopId));
    const sliceStart = firstIdx >= 0 ? firstIdx : 0;
    const sliceEnd = lastIdx >= 0 ? lastIdx : orderedStops.length - 1;
    if (
      sliceStart < sliceEnd &&
      (curIdx < 0 || (curIdx >= sliceStart && curIdx <= sliceEnd))
    ) {
      orderedStops = orderedStops.slice(sliceStart, sliceEnd + 1);
    }
  }

  const perStopItems: ApiScheduleItem[][] = Array.from(
    { length: orderedStops.length },
    () => []
  );
  const CONCURRENCY = 8;
  let cursor = 0;

  async function worker() {
    while (cursor < orderedStops.length) {
      if (signal?.aborted) return;
      const idx = cursor++;
      const st = orderedStops[idx];
      try {
        const res = await getSchedule(st.StopId, routeId, signal);
        perStopItems[idx] = Array.isArray(res?.Items) ? res.Items : [];
      } catch {
        perStopItems[idx] = [];
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, orderedStops.length) }, worker)
  );

  const anchorMinutes = scheduleItemMinutes(clickedItem);
  const currentIdx = orderedStops.findIndex(
    (s) => String(s.StopId) === String(currentStopId)
  );

  const matched: Array<ApiScheduleItem | null> = orderedStops.map((st, idx) => {
    if (String(st.StopId) === String(currentStopId)) {
      return clickedItem;
    }
    const items = perStopItems[idx];
    if (!items || items.length === 0) return null;

    const dayItems = items.filter((it) => matchesDay(String(it.Days || '')));
    const pool = dayItems.length > 0 ? dayItems : items;

    if (hasRealTripId) {
      const byTrip = pool.filter((it) => String(it.TripId || '').trim() === clickedTripId);
      if (byTrip.length === 1) return byTrip[0];
      if (byTrip.length > 1) {
        return byTrip.reduce((best, cand) =>
          Math.abs(circularMinuteDelta(anchorMinutes, scheduleItemMinutes(cand))) <
          Math.abs(circularMinuteDelta(anchorMinutes, scheduleItemMinutes(best)))
            ? cand
            : best
        );
      }
    }
    return null;
  });

  // Fill any unmatched stops via monotonic arrival-time progression from the clicked anchor stop
  if (currentIdx >= 0) {
    let refMin = anchorMinutes;
    for (let i = currentIdx + 1; i < orderedStops.length; i++) {
      if (matched[i]) {
        refMin = scheduleItemMinutes(matched[i]!);
        continue;
      }
      const items = perStopItems[i].filter((it) => matchesDay(String(it.Days || '')));
      let best: ApiScheduleItem | null = null;
      let bestDelta = Infinity;
      for (const cand of items) {
        const d = circularMinuteDelta(refMin, scheduleItemMinutes(cand));
        if (d >= 0 && d <= 20 && d < bestDelta) {
          bestDelta = d;
          best = cand;
        }
      }
      if (best) {
        matched[i] = best;
        refMin = scheduleItemMinutes(best);
      }
    }

    refMin = anchorMinutes;
    for (let i = currentIdx - 1; i >= 0; i--) {
      if (matched[i]) {
        refMin = scheduleItemMinutes(matched[i]!);
        continue;
      }
      const items = perStopItems[i].filter((it) => matchesDay(String(it.Days || '')));
      let best: ApiScheduleItem | null = null;
      let bestDelta = Infinity;
      for (const cand of items) {
        const d = circularMinuteDelta(scheduleItemMinutes(cand), refMin);
        if (d >= 0 && d <= 20 && d < bestDelta) {
          bestDelta = d;
          best = cand;
        }
      }
      if (best) {
        matched[i] = best;
        refMin = scheduleItemMinutes(best);
      }
    }
  }

  return {
    direction,
    stops: orderedStops.map((stop, idx) => {
      const m = matched[idx];
      return {
        stop,
        time: m ? scheduleItemTimeLabel(m) : null,
        minutesTotal: m ? scheduleItemMinutes(m) : null,
        isCurrentStop: String(stop.StopId) === String(currentStopId),
      };
    }),
  };
}

/**
 * Fetches live telemetry-brain status from the VPS proxy without raising user-facing alerts.
 */
export async function getBrainStatus(signal?: AbortSignal): Promise<BrainStatusResponse | null> {
  try {
    const res = await fetch(`${PROXY_API_BASE}/BrainStatus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as BrainStatusResponse;
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}

/**
 * Fetches learned live slow corridors and traffic-light candidates for the hidden debug map overlay.
 */
export async function getBrainHeatmap(
  limit = 180,
  signal?: AbortSignal
): Promise<BrainHeatmapResponse | null> {
  try {
    const res = await fetch(`${PROXY_API_BASE}/BrainHeatmap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit }),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as BrainHeatmapResponse;
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}
