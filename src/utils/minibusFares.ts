import type { ApiStop, ApiTrackPoint } from '../types/transport';

export type MinibusPaymentMethod = 'cash' | 'card' | 'oplati' | 'cashew';

export interface MinibusFareZone {
  id: string;
  label: string;
  stopKeywords: string[];
}

export interface MinibusFareRecord {
  mode: 'flat' | 'range' | 'zones';
  min: number;
  max: number;
  carrier?: string;
  payment?: MinibusPaymentMethod[];
  source: 'verified' | 'wikiroutes';
  verifiedAt?: string;
  url?: string;
  note?: string;
  zones?: MinibusFareZone[];
  /** Optional zone-to-zone matrix keyed as `${fromId}->${toId}` */
  matrix?: Record<string, number>;
}

export interface StatutoryRates {
  currency: 'BYN';
  expressPerKm: number;
  fastPerKm: number;
  regularPerKm: number;
  source: string;
}

export interface MinibusFaresDataset {
  updatedAt: string;
  statutory: StatutoryRates;
  routes: Record<string, Record<string, MinibusFareRecord>>;
}

export interface ResolvedMinibusFare {
  city: string;
  routeKey: string;
  record: MinibusFareRecord | null;
  statutory: StatutoryRates;
  updatedAt: string;
}

const LS_KEY = 'tby_minibus_fares_v1';

const DEFAULT_STATUTORY: StatutoryRates = {
  currency: 'BYN',
  expressPerKm: 0.17,
  fastPerKm: 0.16,
  regularPerKm: 0.14,
  source: 'minsktrans.by / minoblavtotrans.by',
};

const CITY_CENTERS: Array<{ id: string; lat: number; lng: number }> = [
  { id: 'minsk', lat: 53.9006, lng: 27.559 },
  { id: 'brest', lat: 52.0976, lng: 23.7341 },
  { id: 'grodno', lat: 53.6694, lng: 23.8131 },
  { id: 'gomel', lat: 52.4345, lng: 30.9754 },
  { id: 'vitebsk', lat: 55.1904, lng: 30.2049 },
  { id: 'mogilev', lat: 53.8981, lng: 30.3325 },
  { id: 'baranovichi', lat: 53.1327, lng: 26.0139 },
  { id: 'borisov', lat: 54.2279, lng: 28.505 },
  { id: 'pinsk', lat: 52.1153, lng: 26.1027 },
  { id: 'orsha', lat: 54.5081, lng: 30.4172 },
  { id: 'mozyr', lat: 52.0495, lng: 29.2456 },
  { id: 'lida', lat: 53.887, lng: 25.2997 },
  { id: 'soligorsk', lat: 52.7876, lng: 27.5415 },
  { id: 'molodechno', lat: 54.3167, lng: 26.854 },
];

let memoryDataset: MinibusFaresDataset | null = null;
let inFlightLoad: Promise<MinibusFaresDataset> | null = null;

function readCachedDataset(): MinibusFaresDataset | null {
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MinibusFaresDataset;
    if (parsed && typeof parsed === 'object' && parsed.routes && parsed.statutory) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export async function loadMinibusFares(): Promise<MinibusFaresDataset> {
  if (memoryDataset) return memoryDataset;
  if (inFlightLoad) return inFlightLoad;

  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  const url = `${base.replace(/\/+$/, '')}/data/minibus-fares.json`;

  inFlightLoad = fetch(url, { cache: 'default' })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as MinibusFaresDataset;
      memoryDataset = data;
      try {
        window.localStorage.setItem(LS_KEY, JSON.stringify(data));
      } catch {
        // ignore quota errors
      }
      return data;
    })
    .catch(() => {
      const cached = readCachedDataset();
      if (cached) {
        memoryDataset = cached;
        return cached;
      }
      const fallback: MinibusFaresDataset = {
        updatedAt: '2026-12-15',
        statutory: DEFAULT_STATUTORY,
        routes: {},
      };
      memoryDataset = fallback;
      return fallback;
    })
    .finally(() => {
      inFlightLoad = null;
    });

  return inFlightLoad;
}

export function normalizeMinibusRouteKey(routeNumber: string): string {
  const cleaned = routeNumber
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^№\s*/i, '')
    .trim();
  const firstToken = cleaned.split(/\s+/)[0] ?? '';
  return firstToken
    .toLowerCase()
    .replace(/[-–—]?(тк|tk|мт|mt)$/i, '')
    .replace(/[-–—]+$/, '')
    .trim();
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function inferCityFromStops(stops: ApiStop[]): string {
  const valid = stops.filter(
    (s) =>
      s.Point &&
      Number.isFinite(s.Point.Latitude) &&
      Number.isFinite(s.Point.Longitude) &&
      s.Point.Latitude !== 0
  );
  if (valid.length === 0) return 'minsk';
  const mid = valid[Math.floor(valid.length / 2)];
  let bestCity = 'minsk';
  let bestDist = Infinity;
  for (const c of CITY_CENTERS) {
    const d = haversineKm(mid.Point.Latitude, mid.Point.Longitude, c.lat, c.lng);
    if (d < bestDist) {
      bestDist = d;
      bestCity = c.id;
    }
  }
  return bestCity;
}

export function resolveMinibusFare(
  dataset: MinibusFaresDataset,
  routeNumber: string,
  stops: ApiStop[]
): ResolvedMinibusFare {
  const routeKey = normalizeMinibusRouteKey(routeNumber);
  const city = inferCityFromStops(stops);
  const cityMap = dataset.routes[city];
  let record: MinibusFareRecord | null = (routeKey && cityMap?.[routeKey]) || null;

  // For Minsk-area suburban routes (e.g. near Borisov/Molodechno/Dzerzhinsk), also check Minsk catalog
  if (!record && city !== 'minsk' && routeKey) {
    record = dataset.routes.minsk?.[routeKey] ?? null;
  }

  return {
    city,
    routeKey,
    record,
    statutory: dataset.statutory ?? DEFAULT_STATUTORY,
    updatedAt: dataset.updatedAt,
  };
}

/**
 * Computes cumulative distance (in km) from the first stop to each stop index.
 * Uses the actual route track polyline when available for much better road-length accuracy.
 */
export function computeStopCumulativeKm(
  stops: ApiStop[],
  trackPoints?: ApiTrackPoint[] | null
): number[] {
  if (stops.length === 0) return [];
  if (trackPoints && trackPoints.length >= 2) {
    const cumTrack: number[] = [0];
    for (let i = 1; i < trackPoints.length; i++) {
      const prev = trackPoints[i - 1].Point;
      const cur = trackPoints[i].Point;
      cumTrack.push(
        cumTrack[i - 1] + haversineKm(prev.Latitude, prev.Longitude, cur.Latitude, cur.Longitude)
      );
    }
    const stopKm: number[] = [];
    let searchStart = 0;
    for (let s = 0; s < stops.length; s++) {
      const sp = stops[s].Point;
      let bestIdx = searchStart;
      let bestDist = Infinity;
      for (let i = searchStart; i < trackPoints.length; i++) {
        const tp = trackPoints[i].Point;
        const d = haversineKm(sp.Latitude, sp.Longitude, tp.Latitude, tp.Longitude);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      searchStart = bestIdx;
      stopKm.push(cumTrack[bestIdx]);
    }
    return stopKm;
  }

  // Fallback: cumulative straight-line distance * 1.18 road-winding factor
  const out: number[] = [0];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1].Point;
    const b = stops[i].Point;
    out.push(out[i - 1] + haversineKm(a.Latitude, a.Longitude, b.Latitude, b.Longitude) * 1.18);
  }
  return out;
}

export function roundByn(value: number): number {
  return Math.round(value * 20) / 20; // nearest 0.05 BYN
}

export function formatByn(value: number): string {
  return `${value.toFixed(2).replace('.', ',')} Br`;
}

export function estimateStopToStopFare(
  resolved: ResolvedMinibusFare,
  fromIdx: number,
  toIdx: number,
  cumKm: number[]
): { price: number; distanceKm: number; isEstimated: boolean } | null {
  if (fromIdx < 0 || toIdx <= fromIdx || toIdx >= cumKm.length) return null;
  const distanceKm = Math.max(0.2, cumKm[toIdx] - cumKm[fromIdx]);
  const rec = resolved.record;

  if (rec && rec.mode === 'flat') {
    return { price: rec.min, distanceKm, isEstimated: false };
  }

  const rawByKm = Math.max(1.5, distanceKm * resolved.statutory.expressPerKm);
  if (rec && rec.mode === 'range') {
    const totalKm = Math.max(1, cumKm[cumKm.length - 1] || distanceKm);
    const ratio = Math.min(1, distanceKm / totalKm);
    const interp = rec.min + (rec.max - rec.min) * ratio;
    const clamped = Math.min(rec.max, Math.max(rec.min, interp));
    return { price: roundByn(clamped), distanceKm, isEstimated: true };
  }

  return { price: roundByn(rawByKm), distanceKm, isEstimated: true };
}

export function buildFareReportUrl(routeNumber: string, city: string, directionLabel: string): string {
  const title = `Прейскурант маршрутки ${routeNumber} (${city})`;
  const body = [
    `Маршрут: **${routeNumber}** (${directionLabel})`,
    `Город/регион: ${city}`,
    '',
    'Укажите актуальную стоимость проезда (или прикрепите фото прейскуранта из салона):',
    '- Цена (Br): ',
    '- Способы оплаты (наличные / Оплати / Cashew / карта): ',
    '- Примечание (например, зонный тариф): ',
  ].join('\n');
  const params = new URLSearchParams({ title, body });
  return `https://github.com/mprokhorov/trackBus/issues/new?${params.toString()}`;
}
