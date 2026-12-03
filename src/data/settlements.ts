import type { Settlement } from '../types/transport';

export const BELARUS_SETTLEMENTS: Settlement[] = [
  {
    id: 'minsk',
    name: 'Минск',
    subtitle: 'Город в пределах МКАД и микрорайоны',
    region: 'Минская область',
    center: [27.559, 53.9006],
    defaultZoom: 12.2,
    radiusKm: 18,
    bbox: [27.38, 53.81, 27.73, 53.98],
  },
  {
    id: 'minsk-district',
    name: 'Минский район',
    subtitle: 'Боровляны, Лесной, Колодищи, Ждановичи, Заславль, Мачулищи, Сеница',
    region: 'Минская область',
    center: [27.62, 53.95],
    defaultZoom: 11.4,
    radiusKm: 36,
    bbox: [27.10, 53.65, 28.05, 54.18],
  },
  {
    id: 'dzerzhinsk-fanipol',
    name: 'Фаниполь и Дзержинск',
    subtitle: 'Юго-западный пригород Минска',
    region: 'Минская область',
    center: [27.24, 53.72],
    defaultZoom: 11.8,
    radiusKm: 18,
    bbox: [27.02, 53.62, 27.42, 53.82],
  },
  {
    id: 'smolevichi-zhodino',
    name: 'Смолевичи и Жодино',
    subtitle: 'Северо-восточное направление (М1/Р53)',
    region: 'Минская область',
    center: [28.20, 54.06],
    defaultZoom: 11.6,
    radiusKm: 24,
    bbox: [27.95, 53.95, 28.45, 54.18],
  },
  {
    id: 'borisov',
    name: 'Борисов',
    subtitle: 'Город и ближайшие пригороды',
    region: 'Минская область',
    center: [28.505, 54.228],
    defaultZoom: 12.5,
    radiusKm: 16,
    bbox: [28.35, 54.14, 28.66, 54.32],
  },
  {
    id: 'molodechno',
    name: 'Молодечно',
    subtitle: 'Город и район',
    region: 'Минская область',
    center: [26.854, 54.316],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [26.72, 54.24, 26.98, 54.39],
  },
  {
    id: 'soligorsk',
    name: 'Солигорск',
    subtitle: 'Город и ближайший район',
    region: 'Минская область',
    center: [27.542, 52.788],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [27.42, 52.70, 27.68, 52.87],
  },
  {
    id: 'brest',
    name: 'Брест',
    subtitle: 'Город и Брестский район',
    region: 'Брестская область',
    center: [23.688, 52.098],
    defaultZoom: 12.4,
    radiusKm: 22,
    bbox: [23.52, 51.98, 23.92, 52.22],
  },
  {
    id: 'baranovichi',
    name: 'Барановичи',
    subtitle: 'Город и ближайший пригород',
    region: 'Брестская область',
    center: [26.014, 53.133],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [25.88, 53.05, 26.16, 53.21],
  },
  {
    id: 'pinsk',
    name: 'Пинск',
    subtitle: 'Город и ближайший пригород',
    region: 'Брестская область',
    center: [26.102, 52.122],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [25.96, 52.05, 26.24, 52.20],
  },
  {
    id: 'vitebsk',
    name: 'Витебск',
    subtitle: 'Город и Витебский район',
    region: 'Витебская область',
    center: [30.204, 55.190],
    defaultZoom: 12.4,
    radiusKm: 22,
    bbox: [30.02, 55.08, 30.38, 55.34],
  },
  {
    id: 'polotsk-novopolotsk',
    name: 'Полоцк и Новополоцк',
    subtitle: 'Агломерация двух городов',
    region: 'Витебская область',
    center: [28.70, 55.51],
    defaultZoom: 12.0,
    radiusKm: 18,
    bbox: [28.50, 55.43, 28.92, 55.60],
  },
  {
    id: 'orsha',
    name: 'Орша',
    subtitle: 'Город и пригород',
    region: 'Витебская область',
    center: [30.425, 54.508],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [30.30, 54.42, 30.56, 54.60],
  },
  {
    id: 'gomel',
    name: 'Гомель',
    subtitle: 'Город и Гомельский район',
    region: 'Гомельская область',
    center: [30.975, 52.434],
    defaultZoom: 12.4,
    radiusKm: 22,
    bbox: [30.78, 52.31, 31.18, 52.56],
  },
  {
    id: 'mozyr',
    name: 'Мозырь и Калинковичи',
    subtitle: 'Мозырская агломерация',
    region: 'Гомельская область',
    center: [29.26, 52.06],
    defaultZoom: 12.0,
    radiusKm: 18,
    bbox: [29.10, 51.96, 29.45, 52.18],
  },
  {
    id: 'grodno',
    name: 'Гродно',
    subtitle: 'Город и Гродненский район',
    region: 'Гродненская область',
    center: [23.825, 53.688],
    defaultZoom: 12.4,
    radiusKm: 20,
    bbox: [23.66, 53.56, 24.02, 53.80],
  },
  {
    id: 'lida',
    name: 'Лида',
    subtitle: 'Город и пригород',
    region: 'Гродненская область',
    center: [25.299, 53.888],
    defaultZoom: 12.6,
    radiusKm: 14,
    bbox: [25.18, 53.81, 25.43, 53.97],
  },
  {
    id: 'mogilev',
    name: 'Могилёв',
    subtitle: 'Город и Могилёвский район',
    region: 'Могилёвская область',
    center: [30.335, 53.900],
    defaultZoom: 12.4,
    radiusKm: 20,
    bbox: [30.16, 53.78, 30.52, 54.02],
  },
  {
    id: 'bobruisk',
    name: 'Бобруйск',
    subtitle: 'Город и пригород',
    region: 'Могилёвская область',
    center: [29.221, 53.138],
    defaultZoom: 12.5,
    radiusKm: 15,
    bbox: [29.08, 53.05, 29.36, 53.23],
  },
];

export const DEFAULT_SETTLEMENT_IDS = ['minsk', 'minsk-district'];

export function getSelectedSettlements(ids: string[]): Settlement[] {
  const picked = BELARUS_SETTLEMENTS.filter((s) => ids.includes(s.id));
  return picked.length > 0 ? picked : BELARUS_SETTLEMENTS.slice(0, 2);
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
