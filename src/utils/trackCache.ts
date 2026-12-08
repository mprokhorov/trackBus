import type { ApiRouteTrack } from '../types/transport';

const DB_NAME = 'tby-tracks-v1';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';
const TRACK_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_CACHED_TRACKS = 300;
const TRIM_EVERY_N_WRITES = 20;
const TOUCH_INTERVAL_MS = 12 * 60 * 60 * 1000; // Refresh LRU timestamp at most every 12h

interface StoredRouteTrack {
  routeId: string;
  track: ApiRouteTrack;
  updatedAt: number;
  accessedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let writesSinceTrim = 0;

function openTrackDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'routeId' });
          store.createIndex('accessedAt', 'accessedAt', { unique: false });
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
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function isValidTrack(track: unknown): track is ApiRouteTrack {
  if (!track || typeof track !== 'object') return false;
  const t = track as ApiRouteTrack;
  return (
    Array.isArray(t.PointsA) &&
    Array.isArray(t.PointsB) &&
    (t.PointsA.length > 1 || t.PointsB.length > 1)
  );
}

function touchEntries(db: IDBDatabase, entries: StoredRouteTrack[], now: number): void {
  if (entries.length === 0) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const item of entries) {
      store.put({ ...item, accessedAt: now });
    }
  } catch {
    // Best-effort LRU touch
  }
}

async function trimTrackStore(db: IDBDatabase): Promise<void> {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const countReq = store.count();

    await new Promise<void>((resolve) => {
      countReq.onsuccess = () => {
        const total = countReq.result;
        if (total <= MAX_CACHED_TRACKS) {
          resolve();
          return;
        }
        let toDelete = total - (MAX_CACHED_TRACKS - 30);
        const idx = store.index('accessedAt');
        const cursorReq = idx.openCursor();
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

/**
 * Loads multiple cached route tracks from IndexedDB in a single readonly transaction.
 * Never throws; returns an empty map if IndexedDB is unavailable or fails.
 */
export async function loadCachedTracksBatch(
  routeIds: string[]
): Promise<Map<string, ApiRouteTrack>> {
  const result = new Map<string, ApiRouteTrack>();
  if (routeIds.length === 0) return result;

  const db = await openTrackDb();
  if (!db) return result;

  const uniqueIds = Array.from(new Set(routeIds.map(String)));
  const now = Date.now();
  const staleTouch: StoredRouteTrack[] = [];

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);

      for (const id of uniqueIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const rec = req.result as StoredRouteTrack | undefined;
          if (!rec) return;
          if (now - rec.updatedAt > TRACK_TTL_MS) return;
          if (!isValidTrack(rec.track)) return;
          result.set(id, rec.track);
          if (now - rec.accessedAt > TOUCH_INTERVAL_MS) {
            staleTouch.push(rec);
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

  if (staleTouch.length > 0) {
    touchEntries(db, staleTouch, now);
  }

  return result;
}

export async function loadCachedTrack(routeId: string): Promise<ApiRouteTrack | null> {
  const map = await loadCachedTracksBatch([routeId]);
  return map.get(String(routeId)) ?? null;
}

/**
 * Persists a route track into IndexedDB asynchronously (fire-and-forget).
 */
export function saveCachedTrack(routeId: string, track: ApiRouteTrack): void {
  if (!isValidTrack(track)) return;
  const id = String(routeId);

  void openTrackDb().then((db) => {
    if (!db) return;
    try {
      const now = Date.now();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        routeId: id,
        track,
        updatedAt: now,
        accessedAt: now,
      } satisfies StoredRouteTrack);
      tx.oncomplete = () => {
        writesSinceTrim += 1;
        if (writesSinceTrim >= TRIM_EVERY_N_WRITES) {
          writesSinceTrim = 0;
          void trimTrackStore(db);
        }
      };
    } catch {
      // Ignore quota / private mode errors
    }
  });
}
