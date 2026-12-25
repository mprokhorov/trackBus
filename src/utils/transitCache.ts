import type {
  ApiRouteStops,
  ApiRouteSummary,
  ApiScheduleResponse,
  ApiStop,
  GeoPoint,
} from '../types/transport';

const DB_NAME = 'tby-transit-v1';
const DB_VERSION = 2;
const STORE_STOP_ROUTES = 'stopRoutes';
const STORE_SCHEDULES = 'schedules';
const STORE_ROUTE_STOPS = 'routeStops';
const STORE_STOPS = 'stops';
const STORE_PLACE_STOPS = 'placeStops';

const MAX_STOP_ROUTES = 400;
const MAX_SCHEDULES = 1200;
const MAX_ROUTE_STOPS = 400;
const MAX_STOPS = 2500;

interface CacheRecord<T> {
  key: string;
  data: T;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let writeCount = 0;

function openTransitDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of [
          STORE_STOP_ROUTES,
          STORE_SCHEDULES,
          STORE_ROUTE_STOPS,
          STORE_STOPS,
          STORE_PLACE_STOPS,
        ]) {
          if (!db.objectStoreNames.contains(name)) {
            const store = db.createObjectStore(name, { keyPath: 'key' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

async function getOne<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openTransitDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => {
        const rec = req.result as CacheRecord<T> | undefined;
        resolve(rec ? rec.data : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function trimStore(db: IDBDatabase, storeName: string, maxEntries: number): Promise<void> {
  try {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const countReq = store.count();
    await new Promise<void>((resolve) => {
      countReq.onsuccess = () => {
        const total = countReq.result;
        if (total <= maxEntries) {
          resolve();
          return;
        }
        let toDelete = total - Math.floor(maxEntries * 0.85);
        const cursorReq = store.index('updatedAt').openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || toDelete <= 0) {
            resolve();
            return;
          }
          cursor.delete();
          toDelete -= 1;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      };
      countReq.onerror = () => resolve();
    });
  } catch {
    // Ignore eviction errors
  }
}

async function putOne<T>(storeName: string, key: string, data: T, maxEntries: number): Promise<void> {
  const db = await openTransitDb();
  if (!db) return;
  const now = Date.now();
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put({ key, data, updatedAt: now } satisfies CacheRecord<T>);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  writeCount += 1;
  if (writeCount % 30 === 0) {
    void trimStore(db, storeName, maxEntries);
  }
}

export function loadPersistedStopRoutes(stopId: string): Promise<ApiRouteSummary[] | null> {
  return getOne<ApiRouteSummary[]>(STORE_STOP_ROUTES, String(stopId));
}

export function savePersistedStopRoutes(stopId: string, routes: ApiRouteSummary[]): Promise<void> {
  return putOne(STORE_STOP_ROUTES, String(stopId), routes, MAX_STOP_ROUTES);
}

export function loadPersistedSchedule(
  stopId: string,
  routeId: string | number
): Promise<ApiScheduleResponse | null> {
  return getOne<ApiScheduleResponse>(STORE_SCHEDULES, `${stopId}|${routeId}`);
}

export function savePersistedSchedule(
  stopId: string,
  routeId: string | number,
  schedule: ApiScheduleResponse
): Promise<void> {
  return putOne(STORE_SCHEDULES, `${stopId}|${routeId}`, schedule, MAX_SCHEDULES);
}

export async function loadPersistedSchedulesForStop(
  stopId: string,
  routeIds: string[]
): Promise<Map<string, ApiScheduleResponse>> {
  const out = new Map<string, ApiScheduleResponse>();
  if (routeIds.length === 0) return out;
  const db = await openTransitDb();
  if (!db) return out;

  const unique = Array.from(new Set(routeIds.map(String)));
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_SCHEDULES, 'readonly');
      const store = tx.objectStore(STORE_SCHEDULES);
      for (const rid of unique) {
        const req = store.get(`${stopId}|${rid}`);
        req.onsuccess = () => {
          const rec = req.result as CacheRecord<ApiScheduleResponse> | undefined;
          if (rec?.data) {
            out.set(rid, rec.data);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  return out;
}

export function loadPersistedRouteStops(routeId: string | number): Promise<ApiRouteStops | null> {
  return getOne<ApiRouteStops>(STORE_ROUTE_STOPS, String(routeId));
}

export function savePersistedRouteStops(
  routeId: string | number,
  data: ApiRouteStops
): Promise<void> {
  return putOne(STORE_ROUTE_STOPS, String(routeId), data, MAX_ROUTE_STOPS);
}

export async function savePersistedStopsBatch(stops: ApiStop[]): Promise<void> {
  if (stops.length === 0) return;
  const db = await openTransitDb();
  if (!db) return;
  const now = Date.now();
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_STOPS, 'readwrite');
      const store = tx.objectStore(STORE_STOPS);
      for (const st of stops) {
        if (!st?.StopId) continue;
        store.put({ key: String(st.StopId), data: st, updatedAt: now } satisfies CacheRecord<ApiStop>);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  writeCount += 1;
  if (writeCount % 25 === 0) {
    void trimStore(db, STORE_STOPS, MAX_STOPS);
  }
}

export async function loadPersistedStopsInRect(nw: GeoPoint, se: GeoPoint): Promise<ApiStop[]> {
  const db = await openTransitDb();
  if (!db) return [];
  const minLat = Math.min(nw.Latitude, se.Latitude);
  const maxLat = Math.max(nw.Latitude, se.Latitude);
  const minLng = Math.min(nw.Longitude, se.Longitude);
  const maxLng = Math.max(nw.Longitude, se.Longitude);

  const out: ApiStop[] = [];
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_STOPS, 'readonly');
      const req = tx.objectStore(STORE_STOPS).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const rec = cursor.value as CacheRecord<ApiStop>;
        const pt = rec?.data?.Point;
        if (
          pt &&
          pt.Latitude >= minLat &&
          pt.Latitude <= maxLat &&
          pt.Longitude >= minLng &&
          pt.Longitude <= maxLng
        ) {
          out.push(rec.data);
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  return out;
}

export async function loadPersistedPlaceStops(
  placeId: string
): Promise<{ stops: ApiStop[]; updatedAt: number } | null> {
  const db = await openTransitDb();
  if (!db) return null;
  return new Promise<{ stops: ApiStop[]; updatedAt: number } | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_PLACE_STOPS, 'readonly');
      const req = tx.objectStore(STORE_PLACE_STOPS).get(String(placeId));
      req.onsuccess = () => {
        const rec = req.result as CacheRecord<ApiStop[]> | undefined;
        if (rec && Array.isArray(rec.data)) {
          resolve({ stops: rec.data, updatedAt: rec.updatedAt || 0 });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function savePersistedPlaceStops(placeId: string, stops: ApiStop[]): Promise<void> {
  const db = await openTransitDb();
  if (!db) return;
  const now = Date.now();
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PLACE_STOPS, 'readwrite');
      tx.objectStore(STORE_PLACE_STOPS).put({
        key: String(placeId),
        data: stops,
        updatedAt: now,
      } satisfies CacheRecord<ApiStop[]>);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

