import type {
  RailScheduleResponse,
  RailStationsResponse,
  RailThread,
} from '../types/rail';
import { nativeApiFetch } from '../utils/nativeBridge';

const env = (import.meta as unknown as {
  env?: { DEV?: boolean; VITE_API_PROXY_URL?: string };
}).env;
const API_BASE = (
  env?.VITE_API_PROXY_URL || (env?.DEV ? '/api' : 'https://api.31.76.16.80.sslip.io/api')
).replace(/\/+$/, '');

const STATIONS_LS_KEY = 'tby_rail_stations_v5';
const STATIONS_LS_TTL_MS = 24 * 60 * 60_000;
const NON_PASSENGER_RE = /\(город\)|\(мджд\)|сортировочн|товарный двор|^пост\s/i;
const NON_PASSENGER_TYPES = new Set(['checkpoint', 'post']);

function filterPassengerStations(data: RailStationsResponse): RailStationsResponse {
  return {
    ...data,
    stations: (data.stations ?? []).filter(
      (st) => !NON_PASSENGER_TYPES.has(st.stationType) && !NON_PASSENGER_RE.test(st.title)
    ),
  };
}

let stationsPromise: Promise<RailStationsResponse> | null = null;
let stationsByCode: Map<string, RailStationsResponse['stations'][number]> | null = null;

function readCachedStations(): RailStationsResponse | null {
  try {
    const raw = window.localStorage.getItem(STATIONS_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: RailStationsResponse };
    if (
      parsed &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < STATIONS_LS_TTL_MS &&
      parsed.data &&
      Array.isArray(parsed.data.stations) &&
      parsed.data.stations.length > 0
    ) {
      return filterPassengerStations(parsed.data);
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function indexStations(data: RailStationsResponse): void {
  const map = new Map<string, RailStationsResponse['stations'][number]>();
  for (const st of data.stations) map.set(st.code, st);
  stationsByCode = map;
}

function writeCachedStations(data: RailStationsResponse): void {
  if (!Array.isArray(data.stations) || data.stations.length === 0) return;
  try {
    window.localStorage.setItem(STATIONS_LS_KEY, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // ignore quota errors
  }
}

async function postRail<T>(
  method: string,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const url = `${API_BASE}/${method}`;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const bodyStr = JSON.stringify(body);

  const nativeRes = await nativeApiFetch(url, {
    method: 'POST',
    headers,
    body: bodyStr,
    signal,
  });

  let ok: boolean;
  let status: number;
  let raw: string;

  if (nativeRes) {
    ok = nativeRes.ok;
    status = nativeRes.status;
    raw = nativeRes.text;
  } else {
    const response = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      headers,
      body: bodyStr,
      signal,
    });
    ok = response.ok;
    status = response.status;
    raw = await response.text();
  }

  let payload: { code?: string; error?: string } | T;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error(`Rail API ${method} HTTP ${status}`);
  }
  if (!ok) {
    const err = payload as { code?: string; error?: string };
    if (err.code === 'RAIL_NOT_CONFIGURED') throw new Error('RAIL_NOT_CONFIGURED');
    throw new Error(err.error || `Rail API ${method} failed (${status})`);
  }
  return payload as T;
}

export function getRailStationByCode(code: string) {
  return stationsByCode?.get(code) ?? null;
}

export function getRailStations(): Promise<RailStationsResponse> {
  if (!stationsPromise) {
    const cached = readCachedStations();
    if (cached) {
      indexStations(cached);
      stationsPromise = Promise.resolve(cached);
      return stationsPromise;
    }
    stationsPromise = postRail<RailStationsResponse>('RailStations', {})
      .then((raw) => {
        const res = filterPassengerStations(raw);
        if (res.stations.length === 0) {
          stationsPromise = null;
        } else {
          indexStations(res);
          writeCachedStations(res);
        }
        return res;
      })
      .catch((err) => {
        stationsPromise = null;
        throw err;
      });
  }
  return stationsPromise;
}

export function getRailSchedule(
  stationCode: string,
  date?: string,
  signal?: AbortSignal
): Promise<RailScheduleResponse> {
  return postRail<RailScheduleResponse>('RailSchedule', { stationCode, date }, signal);
}

export async function getRailThread(
  uid: string,
  date?: string,
  signal?: AbortSignal
): Promise<{ thread: RailThread; source: RailScheduleResponse['source'] }> {
  const res = await postRail<RailThread & { source: RailScheduleResponse['source'] }>(
    'RailThread',
    { uid, date },
    signal
  );
  return { thread: res, source: res.source };
}
