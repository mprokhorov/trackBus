import type { ApiPlace, Settlement } from '../types/transport';

export const SETTLEMENTS_UPDATED_EVENT = 'tby-settlements-updated';

const PLACES_STORAGE_KEY = 'tby_places_v1';
const PLACES_TTL_MS = 24 * 60 * 60 * 1000;

export const LEGACY_SETTLEMENT_ID_MAP: Record<string, string[]> = {
  minsk: ['100'],
  'minsk-district': ['613'],
  'dzerzhinsk-fanipol': ['606'],
  'smolevichi-zhodino': ['619', '661'],
  borisov: ['603'],
  molodechno: ['614'],
  soligorsk: ['621'],
  brest: ['200', '204'],
  baranovichi: ['241', '202'],
  pinsk: ['271', '216'],
  vitebsk: ['300', '305'],
  'polotsk-novopolotsk': ['351', '314'],
  orsha: ['313'],
  gomel: ['400', '405'],
  mozyr: ['415', '411'],
  grodno: ['500', '505'],
  lida: ['511'],
  mogilev: ['700', '716'],
  bobruisk: ['741', '703'],
};

const CURATED_SUBTITLES: Record<string, string> = {
  '100': 'Город в пределах МКАД и микрорайоны',
  '613': 'Боровляны, Лесной, Колодищи, Ждановичи, Заславль, Мачулищи, Сеница',
};

export const FALLBACK_SETTLEMENTS: Settlement[] = [
  {
    id: '100',
    placeId: 100,
    name: 'Минск',
    subtitle: CURATED_SUBTITLES['100'],
    region: 'Минск',
    center: [27.562, 53.902],
    defaultZoom: 12.2,
    radiusKm: 18,
    bbox: [27.38, 53.81, 27.73, 53.98],
  },
  {
    id: '613',
    placeId: 613,
    name: 'Минский район',
    subtitle: CURATED_SUBTITLES['613'],
    region: 'Минская область',
    center: [27.523, 54.002],
    defaultZoom: 11.4,
    radiusKm: 36,
    bbox: [27.1, 53.65, 28.05, 54.18],
  },
  {
    id: '200',
    placeId: 200,
    name: 'Брест',
    subtitle: 'Брестская область',
    region: 'Брестская область',
    center: [23.685, 52.094],
    defaultZoom: 12.4,
    radiusKm: 16,
    bbox: [23.56, 52.02, 23.84, 52.18],
  },
  {
    id: '300',
    placeId: 300,
    name: 'Витебск',
    subtitle: 'Витебская область',
    region: 'Витебская область',
    center: [30.203, 55.184],
    defaultZoom: 12.4,
    radiusKm: 16,
    bbox: [30.08, 55.12, 30.34, 55.26],
  },
  {
    id: '400',
    placeId: 400,
    name: 'Гомель',
    subtitle: 'Гомельская область',
    region: 'Гомельская область',
    center: [31.014, 52.424],
    defaultZoom: 12.4,
    radiusKm: 16,
    bbox: [30.86, 52.34, 31.14, 52.52],
  },
  {
    id: '500',
    placeId: 500,
    name: 'Гродно',
    subtitle: 'Гродненская область',
    region: 'Гродненская область',
    center: [23.83, 53.678],
    defaultZoom: 12.4,
    radiusKm: 16,
    bbox: [23.72, 53.6, 23.95, 53.76],
  },
  {
    id: '700',
    placeId: 700,
    name: 'Могилёв',
    subtitle: 'Могилевская область',
    region: 'Могилевская область',
    center: [30.331, 53.895],
    defaultZoom: 12.4,
    radiusKm: 16,
    bbox: [30.2, 53.82, 30.46, 53.97],
  },
  {
    id: '241',
    placeId: 241,
    name: 'Барановичи',
    subtitle: 'Брестская область',
    region: 'Брестская область',
    center: [26.018, 53.132],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [25.88, 53.05, 26.16, 53.21],
  },
  {
    id: '202',
    placeId: 202,
    name: 'Барановичский район',
    subtitle: 'Брестская область',
    region: 'Брестская область',
    center: [25.913, 53.151],
    defaultZoom: 11.4,
    radiusKm: 28,
    bbox: [25.6, 52.9, 26.25, 53.35],
  },
  {
    id: '741',
    placeId: 741,
    name: 'Бобруйск',
    subtitle: 'Могилевская область',
    region: 'Могилевская область',
    center: [29.226, 53.146],
    defaultZoom: 12.5,
    radiusKm: 15,
    bbox: [29.08, 53.05, 29.36, 53.23],
  },
  {
    id: '703',
    placeId: 703,
    name: 'Бобруйский район',
    subtitle: 'Могилевская область',
    region: 'Могилевская область',
    center: [29.24, 53.036],
    defaultZoom: 11.4,
    radiusKm: 28,
    bbox: [28.9, 52.85, 29.55, 53.3],
  },
  {
    id: '603',
    placeId: 603,
    name: 'Борисовский район',
    subtitle: 'Минская область',
    region: 'Минская область',
    center: [28.547, 54.303],
    defaultZoom: 11.8,
    radiusKm: 24,
    bbox: [28.25, 54.05, 28.85, 54.5],
  },
  {
    id: '204',
    placeId: 204,
    name: 'Брестский район',
    subtitle: 'Брестская область',
    region: 'Брестская область',
    center: [23.797, 51.983],
    defaultZoom: 11.4,
    radiusKm: 28,
    bbox: [23.45, 51.75, 24.1, 52.25],
  },
  {
    id: '305',
    placeId: 305,
    name: 'Витебский район',
    subtitle: 'Витебская область',
    region: 'Витебская область',
    center: [30.446, 55.3],
    defaultZoom: 11.4,
    radiusKm: 30,
    bbox: [29.95, 55.0, 30.85, 55.6],
  },
  {
    id: '405',
    placeId: 405,
    name: 'Гомельский район',
    subtitle: 'Гомельская область',
    region: 'Гомельская область',
    center: [30.95, 52.326],
    defaultZoom: 11.4,
    radiusKm: 30,
    bbox: [30.55, 52.05, 31.4, 52.65],
  },
  {
    id: '505',
    placeId: 505,
    name: 'Гродненский район',
    subtitle: 'Гродненская область',
    region: 'Гродненская область',
    center: [24.021, 53.688],
    defaultZoom: 11.4,
    radiusKm: 30,
    bbox: [23.6, 53.45, 24.4, 53.95],
  },
  {
    id: '606',
    placeId: 606,
    name: 'Дзержинский район',
    subtitle: 'Минская область',
    region: 'Минская область',
    center: [27.129, 53.755],
    defaultZoom: 11.8,
    radiusKm: 22,
    bbox: [26.85, 53.55, 27.45, 53.92],
  },
  {
    id: '661',
    placeId: 661,
    name: 'Жодино',
    subtitle: 'Минская область',
    region: 'Минская область',
    center: [28.322, 54.094],
    defaultZoom: 12.6,
    radiusKm: 12,
    bbox: [28.22, 54.04, 28.42, 54.16],
  },
  {
    id: '411',
    placeId: 411,
    name: 'Калинковичский район',
    subtitle: 'Гомельская область',
    region: 'Гомельская область',
    center: [29.452, 52.215],
    defaultZoom: 11.4,
    radiusKm: 28,
    bbox: [29.1, 52.0, 29.8, 52.45],
  },
  {
    id: '511',
    placeId: 511,
    name: 'Лидский район',
    subtitle: 'Гродненская область',
    region: 'Гродненская область',
    center: [25.279, 53.806],
    defaultZoom: 12.0,
    radiusKm: 22,
    bbox: [25.05, 53.65, 25.55, 54.02],
  },
  {
    id: '716',
    placeId: 716,
    name: 'Могилёвский район',
    subtitle: 'Могилевская область',
    region: 'Могилевская область',
    center: [30.293, 53.813],
    defaultZoom: 11.4,
    radiusKm: 28,
    bbox: [29.9, 53.6, 30.7, 54.1],
  },
  {
    id: '415',
    placeId: 415,
    name: 'Мозырский район',
    subtitle: 'Гомельская область',
    region: 'Гомельская область',
    center: [29.024, 51.996],
    defaultZoom: 11.8,
    radiusKm: 24,
    bbox: [28.75, 51.8, 29.45, 52.18],
  },
  {
    id: '614',
    placeId: 614,
    name: 'Молодечненский район',
    subtitle: 'Минская область',
    region: 'Минская область',
    center: [26.898, 54.243],
    defaultZoom: 12.0,
    radiusKm: 22,
    bbox: [26.62, 54.05, 27.18, 54.45],
  },
  {
    id: '351',
    placeId: 351,
    name: 'Новополоцк',
    subtitle: 'Витебская область',
    region: 'Витебская область',
    center: [28.646, 55.535],
    defaultZoom: 12.4,
    radiusKm: 14,
    bbox: [28.5, 55.45, 28.78, 55.6],
  },
  {
    id: '313',
    placeId: 313,
    name: 'Оршанский район',
    subtitle: 'Витебская область',
    region: 'Витебская область',
    center: [30.349, 54.546],
    defaultZoom: 12.0,
    radiusKm: 22,
    bbox: [30.05, 54.35, 30.65, 54.72],
  },
  {
    id: '271',
    placeId: 271,
    name: 'Пинск',
    subtitle: 'Брестская область',
    region: 'Брестская область',
    center: [26.102, 52.111],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [25.96, 52.05, 26.24, 52.2],
  },
  {
    id: '216',
    placeId: 216,
    name: 'Пинский район',
    subtitle: 'Брестская область',
    region: 'Брестская область',
    center: [26.186, 52.202],
    defaultZoom: 11.2,
    radiusKm: 32,
    bbox: [25.75, 51.9, 26.6, 52.45],
  },
  {
    id: '314',
    placeId: 314,
    name: 'Полоцкий район',
    subtitle: 'Витебская область',
    region: 'Витебская область',
    center: [28.899, 55.534],
    defaultZoom: 11.4,
    radiusKm: 28,
    bbox: [28.55, 55.3, 29.25, 55.75],
  },
  {
    id: '619',
    placeId: 619,
    name: 'Смолевичский район',
    subtitle: 'Минская область',
    region: 'Минская область',
    center: [28.166, 53.994],
    defaultZoom: 11.6,
    radiusKm: 24,
    bbox: [27.85, 53.78, 28.45, 54.2],
  },
  {
    id: '621',
    placeId: 621,
    name: 'Солигорский район',
    subtitle: 'Минская область',
    region: 'Минская область',
    center: [27.448, 52.696],
    defaultZoom: 11.8,
    radiusKm: 24,
    bbox: [27.15, 52.48, 27.78, 52.92],
  },
];

export const BELARUS_SETTLEMENTS: Settlement[] = FALLBACK_SETTLEMENTS;

export const DEFAULT_SETTLEMENT_IDS = ['100', '613'];

export function migrateSettlementIds(ids: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    const key = String(raw ?? '').trim();
    if (!key) continue;
    const mapped = LEGACY_SETTLEMENT_ID_MAP[key];
    const targets = mapped ?? [key];
    for (const id of targets) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out.length > 0 ? out : [...DEFAULT_SETTLEMENT_IDS];
}

interface StoredPlacesPayload {
  updatedAt: number;
  places: Settlement[];
}

function apiPlaceToSettlement(p: ApiPlace): Settlement {
  const id = String(p.placeId);
  const curated = CURATED_SUBTITLES[id];
  const stopsPart =
    typeof p.stopsCount === 'number' && p.stopsCount > 0 ? ` · ${p.stopsCount} ост.` : '';
  const subtitle = curated ?? `${p.region || 'Беларусь'}${stopsPart}`;
  return {
    id,
    placeId: p.placeId,
    name: p.name,
    subtitle,
    region: p.region || 'Беларусь',
    center: p.center,
    defaultZoom: p.defaultZoom,
    radiusKm: p.radiusKm,
    bbox: p.bbox,
    stopsCount: p.stopsCount,
    routesCount: p.routesCount,
  };
}

function readStoredPlaces(): StoredPlacesPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PLACES_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPlacesPayload;
    if (!parsed || !Array.isArray(parsed.places) || parsed.places.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

let cachedDynamicSettlements: Settlement[] | null = null;
let cachedDynamicUpdatedAt = 0;

function ensurePlacesLoaded(): void {
  if (cachedDynamicSettlements !== null) return;
  const stored = readStoredPlaces();
  if (stored) {
    cachedDynamicSettlements = stored.places;
    cachedDynamicUpdatedAt = stored.updatedAt || 0;
  }
}

export function getAllSettlements(): Settlement[] {
  ensurePlacesLoaded();
  return cachedDynamicSettlements && cachedDynamicSettlements.length > 0
    ? cachedDynamicSettlements
    : FALLBACK_SETTLEMENTS;
}

export function hasFreshCachedPlaces(): boolean {
  ensurePlacesLoaded();
  return Boolean(
    cachedDynamicSettlements &&
      cachedDynamicSettlements.length > 30 &&
      Date.now() - cachedDynamicUpdatedAt < PLACES_TTL_MS
  );
}

export function applySyncedPlaces(places: ApiPlace[]): Settlement[] {
  const valid = places.filter(
    (p) =>
      p &&
      Number.isFinite(p.placeId) &&
      p.placeId > 0 &&
      typeof p.name === 'string' &&
      p.name.length > 0 &&
      Array.isArray(p.center) &&
      p.center.length === 2 &&
      Array.isArray(p.bbox) &&
      p.bbox.length === 4
  );
  if (valid.length === 0) return getAllSettlements();

  const mapped = valid.map(apiPlaceToSettlement);
  const now = Date.now();
  cachedDynamicSettlements = mapped;
  cachedDynamicUpdatedAt = now;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        PLACES_STORAGE_KEY,
        JSON.stringify({ updatedAt: now, places: mapped } satisfies StoredPlacesPayload)
      );
    } catch {
      // ignore storage quota errors
    }
    window.dispatchEvent(new CustomEvent(SETTLEMENTS_UPDATED_EVENT));
  }
  return mapped;
}

export function getSelectedSettlements(ids: string[]): Settlement[] {
  const normalizedIds = migrateSettlementIds(ids);
  const idSet = new Set(normalizedIds);
  const all = getAllSettlements();
  const picked = all.filter((s) => idSet.has(s.id));
  if (picked.length > 0) return picked;
  const fallback = FALLBACK_SETTLEMENTS.filter((s) => idSet.has(s.id));
  return fallback.length > 0 ? fallback : FALLBACK_SETTLEMENTS.slice(0, 2);
}

/**
 * Checks whether a coordinate falls inside at least one of the user's chosen settlements.
 */
export function isPointInSettlements(
  lat: number,
  lng: number,
  settlements: Settlement[]
): boolean {
  if (settlements.length === 0) return true;
  return settlements.some(
    (s) =>
      lng >= s.bbox[0] &&
      lng <= s.bbox[2] &&
      lat >= s.bbox[1] &&
      lat <= s.bbox[3]
  );
}

/**
 * Checks whether a map viewport overlaps any chosen settlement.
 */
export function doesViewportOverlapSettlements(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
  settlements: Settlement[]
): boolean {
  if (settlements.length === 0) return true;
  return settlements.some(
    (s) =>
      maxLng >= s.bbox[0] &&
      minLng <= s.bbox[2] &&
      maxLat >= s.bbox[1] &&
      minLat <= s.bbox[3]
  );
}

/**
 * Computes combined center and search radius covering all chosen settlements.
 */
export function getCombinedSearchCircle(settlements: Settlement[]): {
  Latitude: number;
  Longitude: number;
  Radius: number;
} {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const s of settlements) {
    minLng = Math.min(minLng, s.bbox[0]);
    minLat = Math.min(minLat, s.bbox[1]);
    maxLng = Math.max(maxLng, s.bbox[2]);
    maxLat = Math.max(maxLat, s.bbox[3]);
  }
  const lat = (minLat + maxLat) / 2;
  const lng = (minLng + maxLng) / 2;
  const dLatKm = ((maxLat - minLat) * 111) / 2;
  const dLngKm = ((maxLng - minLng) * 111 * Math.cos((lat * Math.PI) / 180)) / 2;
  const radius = Math.min(350, Math.max(20, Math.ceil(Math.hypot(dLatKm, dLngKm) * 1.15)));
  return { Latitude: lat, Longitude: lng, Radius: radius };
}
