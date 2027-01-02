export type TransportType = 0 | 1 | 2 | 3 | 4 | 5;
// 0 = Автобус, 1 = Троллейбус, 2 = Трамвай, 3 = Маршрутка, 4 = Метро, 5 = Электричка

export type RouteDirection = 'A' | 'B';

export interface GeoPoint {
  Latitude: number;
  Longitude: number;
}

export interface ApiVehicleBrainHint {
  ts: number;
  age: number;
  cad: number;
  s: number;
  v: number;
  capM: number;
  winS: number;
  sig: number;
  r: 'c' | 'a' | 'd' | 'w' | 'l';
  lat: number;
  lng: number;
  cv?: number;
  dw?: number;
  sp?: number;
}

export interface ApiVehicle {
  VehicleId: string;
  Point: GeoPoint;
  Bearing: number;
  Speed: number;
  Type: TransportType;
  Number: string;
  Equipment: number;
  RouteId: string;
  PaymentSystems?: number;
  TrafficCategory?: number;
  RouteCategory?: number;
  Direction: boolean;
  TripId?: string;
  IsTransfer?: boolean;
  Brain?: ApiVehicleBrainHint;
}

export interface ApiStop {
  StopId: string;
  StopName: string;
  Point: GeoPoint;
  Bearing: number;
  StopType: number;
  Address: string;
  PlaceId?: string;
}

export interface ApiPlace {
  placeId: number;
  name: string;
  region: string;
  center: [number, number];
  bbox: [number, number, number, number];
  defaultZoom: number;
  radiusKm: number;
  stopsCount?: number;
  routesCount?: number;
}

export interface ApiTripInfoItem {
  Hour: string;
  Minutes: string;
  StopId: string;
  StopName: string;
  SortedId: number;
  TargetTime?: string;
}

export interface ApiTripInfo {
  Items: ApiTripInfoItem[];
  StartStopId?: string;
  StartStopName?: string;
  FinishStopId?: string;
  FinishStopName?: string;
}

export interface ApiRouteScoreboardStop {
  StopId: string;
  Info: number[];
  InfoM: number[];
  IsScheduled1: boolean;
  IsScheduled2: boolean;
  Depart?: string;
}

export interface ApiRouteScoreboard {
  StopsA: ApiRouteScoreboardStop[];
  StopsB: ApiRouteScoreboardStop[];
}

export interface ApiVehicleTripStop {
  RouteId: string;
  StopId: string;
  Time: number;
}

export interface ApiVehicleTripInfo {
  VehicleId: string;
  RouteId: string;
  StartStopName: string;
  FinishStopName: string;
  stopinfo: ApiVehicleTripStop[];
  IsFinish: boolean;
  TripId: string;
  Bearing: number;
}

export interface ApiRouteSummary {
  RouteId: string;
  Type: TransportType;
  Number: string;
  Direction: boolean;
  StartStopName: string;
  FinishStopName: string;
  TrafficCategory?: number;
  RouteCategory?: number;
}

export interface ApiTrackPoint {
  StopId: string;
  Point: GeoPoint;
}

export interface ApiRouteTrack {
  PointsA: ApiTrackPoint[];
  PointsB: ApiTrackPoint[];
}

export interface ApiRouteStops {
  Route: ApiRouteSummary;
  StopsA: ApiStop[];
  StopsB: ApiStop[];
}

export interface ApiScoreboardItem {
  Type: TransportType;
  Number: string;
  EndStop: string;
  RouteId: string;
  Info: number[];
  InfoM: number[];
  IsScheduled1: boolean;
  IsScheduled2: boolean;
  IdVehicle1: string;
  IdVehicle2: string;
  TrafficCategory?: number;
  RouteCategory?: number;
  Depart?: string;
}

export interface ApiScheduleItem {
  Days: string; // '1'..'7' (1=Пн .. 7=Вс)
  Hour: string;
  Minutes: string;
  IsDirect: boolean;
  StopIdFirst: string;
  StopIdLast: string;
  TripId: string;
  StopId: string;
  StopName: string;
  Arrivals: boolean;
}

export interface ApiScheduleResponse {
  Id: { StopId: string; RouteId: string };
  Items: ApiScheduleItem[];
  TrafficCategory?: number;
  RouteCategory?: number;
}

export interface SearchAddressHit {
  id: string;
  name: string;
  label: string;
  lat: number;
  lng: number;
}

export interface SearchResult {
  stops: ApiStop[];
  addresses: SearchAddressHit[];
}

// --- App domain models ---

export interface FavoriteStop {
  stopId: string;
  stopName: string;
  address: string;
  lat: number;
  lng: number;
  bearing: number;
  stopType?: number;
}

/**
 * Directional favorite route:
 * Direction 'A' (StopsA/PointsA) and 'B' (StopsB/PointsB) are stored as two distinct favorites.
 */
export interface FavoriteRoute {
  key: string; // `${routeId}_${direction}`
  routeId: string;
  direction: RouteDirection;
  number: string;
  type: TransportType;
  startStopName: string;
  finishStopName: string;
}

export interface CatalogRouteEntry {
  routeId: string;
  type: TransportType;
  number: string;
  startStopName: string;
  finishStopName: string;
}

export type VehicleIconMode = 'figures' | 'classic';
export type MapBaseMode = 'scheme' | 'satellite';
export type SatelliteProvider = 'esri';
export type ThemeMode = 'system' | 'light' | 'dark';

export interface LodThresholds {
  favoriteRoutesZoom: number;
  regularStopsZoom: number;
  regularVehiclesZoom: number;
}

export interface AppSettings {
  themeMode: ThemeMode;
  vehicleIconMode: VehicleIconMode;
  motionPrediction: boolean;
  enabledTypes: TransportType[];
  mapBaseMode: MapBaseMode;
  satelliteProvider: SatelliteProvider;
  showStreetNames: boolean;
  showHouseNumbers: boolean;
  showLowFloorBadge: boolean;
  showPaymentBadge: boolean;
  showGpsAgeBadge: boolean;
  brainPrediction: boolean;
  debugBrainOverlay: boolean;
  selectedSettlementIds: string[];
  lod: LodThresholds;
}

export interface BrainStatusResponse {
  ok: boolean;
  mode: string;
  uptimeSec: number;
  collector: {
    mode: string;
    window: string;
    paused: boolean;
    pollsOk: number;
    pollsFailed: number;
    consecutiveErrors: number;
    lastPollMs: number | null;
    lastVehicleCount: number;
    tracksFetched: number;
    snapshotAgeMs: number | null;
    lastError: string | null;
  };
  world: {
    worldCells: number;
    worldStops: number;
    vehiclePassports: number;
    activeVehicles: number;
    liveCorridorCells: number;
    trackedRoutes: number;
    totalFixesProcessed: number;
    totalDwellsProcessed: number;
    cadenceClasses: { fast: number; medium: number; slow: number };
  };
  disk: {
    dbBytes: number;
    walBytes: number;
    archiveFiles: number;
    archiveBytes: number;
    fixRows: number;
    dwellRows: number;
  };
  memory: {
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
  };
}

export interface BrainHeatmapSlowCell {
  cellKey: string;
  lat: number;
  lng: number;
  modeGroup: string;
  hBin: number;
  speedKmh: number;
  vehicleCount: number;
  sampleCount: number;
  ageSec: number;
}

export interface BrainHeatmapLightCell {
  cellKey: string;
  lat: number;
  lng: number;
  modeGroup: string;
  hBin: number;
  slowRatio: number;
  avgSpeedKmh: number;
  fastSpeedKmh: number;
  samples: number;
}

export interface BrainHeatmapResponse {
  ok: boolean;
  generatedAtMs: number;
  liveSlowCells: BrainHeatmapSlowCell[];
  trafficLightCells: BrainHeatmapLightCell[];
  longDwellStops: Array<{
    stopId: string;
    avgDwellSec: number;
    stopProb: number;
    samples: number;
    routes: number;
  }>;
}

export interface Settlement {
  id: string;
  placeId?: number;
  name: string;
  subtitle: string;
  region: string;
  center: [number, number]; // [lng, lat]
  defaultZoom: number;
  radiusKm: number;
  /** [minLng, minLat, maxLng, maxLat] */
  bbox: [number, number, number, number];
  stopsCount?: number;
  routesCount?: number;
}

export interface SelectedRouteState {
  routeId: string;
  direction: RouteDirection;
  number: string;
  type: TransportType;
  startStopName?: string;
  finishStopName?: string;
}

export type LodStage =
  | 'fav-stops'
  | 'fav-routes'
  | 'all-stops'
  | 'all-vehicles';

export const TRANSPORT_META: Record<
  TransportType,
  {
    label: string;
    pluralLabel: string;
    shortLabel: string;
    classicColor: string;
    minskColor: string;
    minskAccent: string;
    inkOnColor: string;
  }
> = {
  0: {
    label: 'Автобус',
    pluralLabel: 'Автобусы',
    shortLabel: 'Автобусы',
    classicColor: '#FFDD00',
    minskColor: '#FFDD00',
    minskAccent: '#D4B000',
    inkOnColor: '#171400',
  },
  1: {
    label: 'Троллейбус',
    pluralLabel: 'Троллейбусы',
    shortLabel: 'Троллейбусы',
    classicColor: '#64DC85',
    minskColor: '#64DC85',
    minskAccent: '#3CA85C',
    inkOnColor: '#0B2614',
  },
  2: {
    label: 'Трамвай',
    pluralLabel: 'Трамваи',
    shortLabel: 'Трамваи',
    classicColor: '#00BAC9',
    minskColor: '#00BAC9',
    minskAccent: '#008F9C',
    inkOnColor: '#FFFFFF',
  },
  3: {
    label: 'Маршрутка',
    pluralLabel: 'Маршрутки',
    shortLabel: 'Маршрутки',
    classicColor: '#E5E7EB',
    minskColor: '#E5E7EB',
    minskAccent: '#94A3B8',
    inkOnColor: '#1F2937',
  },
  4: {
    label: 'Метро',
    pluralLabel: 'Метро',
    shortLabel: 'Метро',
    classicColor: '#393186',
    minskColor: '#393186',
    minskAccent: '#2A2368',
    inkOnColor: '#FFFFFF',
  },
  5: {
    label: 'Электричка',
    pluralLabel: 'Электрички',
    shortLabel: 'Электрички',
    classicColor: '#B9382C',
    minskColor: '#B9382C',
    minskAccent: '#8A251C',
    inkOnColor: '#FFFFFF',
  },
};

export const ALL_TRANSPORT_TYPES: TransportType[] = [0, 1, 2, 3, 4, 5];

/**
 * Safely coerces upstream transport Type values (Protobuf3 JSON omits default enum 0 for buses).
 */
export function normalizeTransportType(raw: unknown): TransportType {
  if (raw === 1 || raw === '1') return 1;
  if (raw === 2 || raw === '2') return 2;
  if (raw === 3 || raw === '3') return 3;
  if (raw === 4 || raw === '4') return 4;
  if (raw === 5 || raw === '5') return 5;
  return 0;
}

export type EtaStatus = 'arriving' | 'under_min' | 'minutes';

/**
 * Formats ETA minutes into concise Russian durations:
 * прибывает -> <1 мин -> N мин -> H ч [M мин] -> D д [H ч].
 */
export function formatEtaMinutes(
  minutes: number,
  isArriving = false,
  status?: EtaStatus
): string {
  if (status === 'arriving') {
    return 'прибывает';
  }
  if (status === 'under_min' || isArriving || !Number.isFinite(minutes) || minutes <= 0) {
    return '<1 мин';
  }
  const total = Math.round(minutes);
  if (total < 60) {
    return `${total} мин`;
  }
  if (total < 1440) {
    const h = Math.floor(total / 60);
    const m = total % 60;
    return m > 0 ? `${h} ч ${m} мин` : `${h} ч`;
  }
  const d = Math.floor(total / 1440);
  const remH = Math.floor((total % 1440) / 60);
  return remH > 0 ? `${d} д ${remH} ч` : `${d} д`;
}

export function makeFavoriteRouteKey(routeId: string, direction: RouteDirection): string {
  return `${routeId}_${direction}`;
}

/**
 * Converts all ASCII, doubled-apostrophe, curly, low-high, prime, and mixed quotation
 * marks into balanced Russian guillemets «...», while preserving intra-word apostrophes.
 */
export function normalizeTypographyQuotes(raw?: string | null): string {
  if (!raw) return '';
  let s = String(raw);

  // 1. Normalize doubled single quotes/primes/backticks, single guillemets, and all double-quote variants
  s = s.replace(/''|’’|‘‘|``|′′|″|“|”|„|‟|＂/g, '"');
  s = s.replace(/‹/g, '«').replace(/›/g, '»');

  // 2. Fix single quotes mixed directly with guillemets or double quotes
  s = s.replace(/«([^»\n]*?)['‘’`′](?=$|[\s)\]}\-–—.,;:!?])/g, '«$1»');
  s = s.replace(/(^|[\s([{\-–—:,;/])['‘’`′]([^«\n]*?)»/g, '$1«$2»');
  s = s.replace(/"([^"\n]*?)['‘’`′](?=$|[\s)\]}\-–—.,;:!?])/g, '"$1"');
  s = s.replace(/(^|[\s([{\-–—:,;/])['‘’`′]([^"\n]*?)"/g, '$1"$2"');

  // 3. Convert paired single quotes / curly single quotes / backticks wrapping tokens into `"`
  //    without touching intra-word apostrophes (e.g. Мак'Дональдс, д'Артаньян).
  s = s.replace(
    /(^|[\s([{\-–—:,;/])['‘’`′]([^'‘’`′\n]+?)['‘’`′](?=$|[\s)\]}\-–—.,;:!?])/g,
    '$1"$2"'
  );

  // 4. Pair all `"` (including strings that mixed `«`/`»` with `"`) into balanced «...»
  if (s.includes('"')) {
    s = s.replace(/[«»]/g, '"');
    let out = '';
    let open = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '"') {
        const prev = i > 0 ? s[i - 1] : '';
        const next = i + 1 < s.length ? s[i + 1] : '';
        const prevIsBoundary = i === 0 || /[\s([{\-–—:,;/]/.test(prev);
        const nextIsBoundary = i + 1 === s.length || /[\s)\]}\-–—.,;:!?/]/.test(next);

        if (!open) {
          out += '«';
          open = true;
        } else if (nextIsBoundary || !prevIsBoundary) {
          out += '»';
          open = false;
        } else {
          out += '«';
          open = true;
        }
      } else {
        out += ch;
      }
    }
    s = out;
  }

  // 5. Remove accidental spaces just inside guillemets
  s = s.replace(/«\s+/g, '«').replace(/\s+»/g, '»');
  return s;
}

const ADDRESS_ABBREVIATIONS: ReadonlyArray<[RegExp, string]> = [
  // Multi-word administrative & settlement terms first
  [/(^|[\s,(«\-–—])(?:сельский\s+совет|сельскі\s+савет|сельсовет)(?=$|[\s,.)»\-–—])/giu, '$1с/с'],
  [/(^|[\s,(«\-–—])(?:поселковый\s+совет|пасялковы\s+савет)(?=$|[\s,.)»\-–—])/giu, '$1п/с'],
  [/(^|[\s,(«\-–—])(?:городской\s+совет|гарадскі\s+савет)(?=$|[\s,.)»\-–—])/giu, '$1г/с'],
  [/(^|[\s,(«\-–—])(?:городской\s+пос[ёе]лок|гарадскі\s+пасёлак)(?=$|[\s,.)»\-–—])/giu, '$1г.п.'],
  [/(^|[\s,(«\-–—])(?:курортный\s+пос[ёе]лок|курортны\s+пасёлак)(?=$|[\s,.)»\-–—])/giu, '$1к.п.'],
  [/(^|[\s,(«\-–—])(?:рабочий\s+пос[ёе]лок|рабочы\s+пасёлак)(?=$|[\s,.)»\-–—])/giu, '$1р.п.'],
  [/(^|[\s,(«\-–—])(?:садоводческое\s+товарищество|садовое\s+товарищество|садаводчае\s+таварыства)(?=$|[\s,.)»\-–—])/giu, '$1с/т'],
  // Thoroughfare & place designators
  [/(^|[\s,(«\-–—])(?:улица|вуліца)(?=$|[\s,.)»\-–—])/giu, '$1ул.'],
  [/(^|[\s,(«\-–—])(?:проспект|праспект)(?=$|[\s,.)»\-–—])/giu, '$1пр.'],
  [/(^|[\s,(«\-–—])(?:переулок|завулак)(?=$|[\s,.)»\-–—])/giu, '$1пер.'],
  [/(^|[\s,(«\-–—])(?:бульвар)(?=$|[\s,.)»\-–—])/giu, '$1бул.'],
  [/(^|[\s,(«\-–—])(?:площадь|плошча)(?=$|[\s,.)»\-–—])/giu, '$1пл.'],
  [/(^|[\s,(«\-–—])(?:проезд|праезд)(?=$|[\s,.)»\-–—])/giu, '$1пр-д'],
  [/(^|[\s,(«\-–—])(?:шоссе|шаша)(?=$|[\s,.)»\-–—])/giu, '$1ш.'],
  [/(^|[\s,(«\-–—])(?:тракт)(?=$|[\s,.)»\-–—])/giu, '$1тр.'],
  [/(^|[\s,(«\-–—])(?:набережная|набярэжная)(?=$|[\s,.)»\-–—])/giu, '$1наб.'],
  [/(^|[\s,(«\-–—])(?:тупик)(?=$|[\s,.)»\-–—])/giu, '$1туп.'],
  [/(^|[\s,(«\-–—])(?:аллея|алея)(?=$|[\s,.)»\-–—])/giu, '$1ал.'],
  [/(^|[\s,(«\-–—])(?:микрорайон|мікрараён)(?=$|[\s,.)»\-–—])/giu, '$1мкр.'],
  [/(^|[\s,(«\-–—])(?:город|горад)(?=$|[\s,.)»\-–—])/giu, '$1г.'],
  [/(^|[\s,(«\-–—])(?:деревня|вёска)(?=$|[\s,.)»\-–—])/giu, '$1д.'],
  [/(^|[\s,(«\-–—])(?:пос[ёе]лок|пасёлак)(?=$|[\s,.)»\-–—])/giu, '$1пос.'],
  [/(^|[\s,(«\-–—])(?:агрогородок|аграгарадок)(?=$|[\s,.)»\-–—])/giu, '$1аг.'],
  [/(^|[\s,(«\-–—])(?:хутор|хутар)(?=$|[\s,.)»\-–—])/giu, '$1х.'],
  [/(^|[\s,(«\-–—])(?:район|раён)(?=$|[\s,.)»\-–—])/giu, '$1р-н'],
  [/(^|[\s,(«\-–—])(?:область|вобласць)(?=$|[\s,.)»\-–—])/giu, '$1обл.'],
];

// Official settlement type prefixes for bare Belarusian locality names returned by API without a type word
const SETTLEMENT_PREFIX_BY_NAME: ReadonlyMap<string, string> = new Map<string, string>([
  // Cities (г.)
  ...[
    'минск', 'брест', 'витебск', 'гомель', 'гродно', 'могилёв', 'могилев',
    'заславль', 'фаниполь', 'дзержинск', 'смолевичи', 'жодино', 'борисов',
    'молодечно', 'солигорск', 'слуцк', 'барановичи', 'пинск', 'кобрин',
    'полоцк', 'новополоцк', 'орша', 'мозырь', 'жлобин', 'речица', 'светлогорск',
    'лида', 'слоним', 'волковыск', 'бобруйск', 'осиповичи', 'горки', 'логойск',
    'марьина горка', 'столбцы', 'несвиж', 'клецк', 'березино', 'червень',
    'узда', 'вилейка', 'мядель', 'воложин', 'крупки', 'любань', 'старые дороги',
    'копыль', 'берёза', 'береза', 'ивацевичи', 'лунинец', 'пружаны', 'столин',
    'глубокое', 'лепель', 'поставы', 'браслав', 'калинковичи', 'рогачёв', 'рогачев',
    'добруш', 'сморгонь', 'новогрудок', 'островец', 'ошмяны', 'мосты', 'щучин',
    'кричев', 'быхов', 'климовичи', 'шклов', 'костюковичи',
  ].map((n): [string, string] => [n, 'г.']),
  // Urban-type settlements (г.п.)
  ...[
    'мачулищи', 'смиловичи', 'руденск', 'радошковичи', 'плещеницы', 'ивенец',
    'мир', 'кореличи', 'зельва', 'россь', 'красносельский', 'бешенковичи',
    'шумилино', 'лиозно', 'ушачи', 'шарковщина', 'октябрьский', 'лельчицы',
    'лоев', 'брагин', 'корма', 'телеханы', 'ружаны', 'логишин', 'белыничи',
    'глуск', 'дрибин', 'краснополье', 'круглое', 'хотимск', 'свислочь',
  ].map((n): [string, string] => [n, 'г.п.']),
  // Agro-towns (аг.)
  ...[
    'колодищи', 'лесной', 'ждановичи', 'сеница', 'гатово', 'прилуки',
    'михановичи', 'острошицкий городок', 'ратомка', 'хатежино', 'щомыслица',
    'самохваловичи', 'новый двор', 'большевик', 'лошаны', 'петришки',
    'сёмково', 'семково', 'чуриловичи', 'атолино', 'луговослободской', 'замосточье',
  ].map((n): [string, string] => [n, 'аг.']),
  // Villages (д.)
  ...[
    'боровляны', 'валерьяново', 'дроздово', 'копище', 'тарасово', 'богатырёво',
    'богатырево', 'озерцо', 'королёв стан', 'королев стан', 'юхновка', 'глебковичи',
    'цнянка', 'зацень', 'ярково', 'дегтярёвка', 'дегтяревка', 'качино', 'паперня',
    'дубовляны', 'боровцы', 'лесковка',
  ].map((n): [string, string] => [n, 'д.']),
  // Settlements (пос.)
  ...[
    'опытный', 'юбилейный', 'дружный', 'солнечный', 'привольный', 'энергетиков',
  ].map((n): [string, string] => [n, 'пос.']),
]);

// Natural Russian word order:
// - Prefix types go BEFORE the name: "ул. Волгоградская", "пр. Независимости", "пер. Козлова", "пл. Победы", "бул. Шевченко", "наб. Свислочи", "мкр. Уручье"
// - Suffix types go AFTER the name: "Долгиновский тр.", "Минское ш.", "Заводской туп.", "Боровлянский с/с", "Минский р-н", "Минская обл."
const PREFIX_TYPE_GROUP =
  'ул\\.|пр\\.|пер\\.|бул\\.|пл\\.|пр-д|наб\\.|ал\\.|мкр\\.|г\\.п\\.|к\\.п\\.|р\\.п\\.|г\\.|д\\.|пос\\.|аг\\.|х\\.|с\\/т';
const SUFFIX_TYPE_GROUP = 'тр\\.|ш\\.|туп\\.|с\\/с|п\\/с|г\\/с|р-н|обл\\.';

const TRAILING_PREFIX_TYPE_RE = new RegExp(
  `^(.+?)\\s+(${PREFIX_TYPE_GROUP})(\\s+(?:д\\.\\s*)?\\d+[\\dа-яА-Яa-zA-Z/\\-]*)?$`,
  'iu'
);
const LEADING_SUFFIX_TYPE_RE = new RegExp(
  `^(${SUFFIX_TYPE_GROUP})\\s+(.+?)(\\s+(?:д\\.\\s*)?\\d+[\\dа-яА-Яa-zA-Z/\\-]*)?$`,
  'iu'
);

// Official Belarus highway/road classification (СТБ 1291 / Постановление Совмина РБ):
//   М1..М14 (incl. Latin M) -> магистральная трасса ("трасса М1")
//   Р1..Р150 (incl. Latin P) -> республиканская автодорога ("дорога Р40")
//   Н1..Н99999 (incl. Latin H) -> местная автодорога ("дорога Н9031")
//   E1..E999 (incl. Cyrillic Е) -> европейский маршрут ("трасса E30")
const ROAD_PREFIX_GUARD_RE =
  /(?:автодорог[аеиу]|дорог[аеиу]|а\/д|трасс[аеиу]|магистрал[ьи]|шоссе|ш\.|маршрут)\s*$/iu;
const ROAD_CODE_RE =
  /(^|[\s,(«\-–—])([МMРPНHЕE])-?(\d{1,5}(?:[а-яА-Яa-zA-Z]|\/\d+)?)(?=$|[\s,.)»\-–—])/gu;

function expandRoadCodes(segment: string): string {
  return segment.replace(ROAD_CODE_RE, (full, lead: string, rawLetter: string, num: string, offset: number) => {
    const before = segment.slice(0, offset + lead.length);
    if (ROAD_PREFIX_GUARD_RE.test(before)) return full;

    const upper = rawLetter.toUpperCase();
    if (upper === 'М' || upper === 'M') {
      return `${lead}трасса М${num}`;
    }
    if (upper === 'Р' || upper === 'P') {
      return `${lead}дорога Р${num}`;
    }
    if (upper === 'Н' || upper === 'H') {
      return `${lead}дорога Н${num}`;
    }
    if (upper === 'Е' || upper === 'E') {
      return `${lead}трасса E${num}`;
    }
    return full;
  });
}

function normalizeAddressSegment(rawSegment: string): string {
  let s = rawSegment.trim();
  if (!s) return '';

  // 1. Abbreviate administrative, settlement & street designators
  for (const [pattern, replacement] of ADDRESS_ABBREVIATIONS) {
    s = s.replace(pattern, replacement);
  }
  s = s.replace(/\.\.(?=\s|$|,)/g, '.').replace(/\s{2,}/g, ' ').trim();

  // 2. Add official settlement prefix for bare known Belarusian locality names (e.g. "Минск" -> "г. Минск", "Боровляны" -> "д. Боровляны")
  const knownPrefix = SETTLEMENT_PREFIX_BY_NAME.get(s.toLowerCase());
  if (knownPrefix) {
    return `${knownPrefix} ${s}`;
  }

  // 3. Enforce fixed natural Russian word order:
  //    "Волгоградская ул." -> "ул. Волгоградская"
  //    "Независимости пр. 50" -> "пр. Независимости 50"
  const trailMatch = s.match(TRAILING_PREFIX_TYPE_RE);
  if (trailMatch) {
    const name = trailMatch[1].trim();
    const typeToken = trailMatch[2].toLowerCase();
    const house = (trailMatch[3] || '').trim();
    if (name && !new RegExp(`^(?:${PREFIX_TYPE_GROUP})\\b`, 'iu').test(name)) {
      s = house ? `${typeToken} ${name} ${house}` : `${typeToken} ${name}`;
    }
  } else {
    // "тр. Борисовский" -> "Борисовский тр.", "ш. Минское" -> "Минское ш."
    const leadMatch = s.match(LEADING_SUFFIX_TYPE_RE);
    if (leadMatch) {
      const typeToken = leadMatch[1].toLowerCase();
      const name = leadMatch[2].trim();
      const house = (leadMatch[3] || '').trim();
      if (name) {
        s = house ? `${name} ${typeToken} ${house}` : `${name} ${typeToken}`;
      }
    }
  }

  // 4. Classify bare Belarus road/highway codes ("P40" -> "дорога Р40", "M1" -> "трасса М1")
  s = expandRoadCodes(s);
  return s;
}

/**
 * Abbreviates street & administrative terms ("сельский Совет" -> "с/с", "улица" -> "ул.", etc.),
 * prepends official settlement prefixes ("Минск" -> "г. Минск", "Боровляны" -> "д. Боровляны"),
 * enforces natural Russian word order, and expands bare Belarus road codes ("Р40" -> "дорога Р40").
 */
export function abbreviateAddressTerms(text: string): string {
  if (!text) return '';
  return text
    .split(',')
    .map((part) => normalizeAddressSegment(part))
    .filter(Boolean)
    .join(', ');
}

/**
 * Strips leading/trailing commas, collapses empty segments, normalizes guillemet quotes,
 * enforces natural Russian street word order, abbreviates councils/settlements, and expands road codes.
 */
export function formatStopAddress(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = normalizeTypographyQuotes(
    raw
      .split(',')
      .map((part) => part.replace(/^[\s;·–—-]+|[\s;·–—-]+$/g, '').trim())
      .filter(Boolean)
      .join(', ')
  );
  return abbreviateAddressTerms(cleaned);
}
