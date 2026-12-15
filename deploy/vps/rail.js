/**
 * Belarus Railway (БЖД) suburban & city lines adapter for Yandex Rasp v3.0 API.
 * Keeps YANDEX_RASP_API_KEY strictly server-side (Authorization header only).
 */

const YANDEX_API_BASE = 'https://api.rasp.yandex-net.ru/v3.0';
const MINSK_TZ = 'Europe/Minsk';
const STATIONS_TTL_MS = 7 * 24 * 60 * 60_000;
const SCHEDULE_TTL_MS = 15 * 60_000;
const DEFAULT_DAILY_LIMIT = 450;

export const RAIL_METHODS = new Set(['RailStations', 'RailSchedule', 'RailThread']);

const NON_RAIL_STATION_TYPES = new Set([
  'bus_station',
  'bus_stop',
  'airport',
  'river_port',
  'marine_station',
  'helicopter_pad',
  'port',
  'checkpoint',
  'post',
]);

const NON_PASSENGER_STATION_RE = /\(город\)|\(мджд\)|сортировочн|товарный двор|^пост\s/i;

const cache = new Map();
const inFlight = new Map();
const dailyCounter = { date: '', count: 0 };

export class RailError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const clean = (v) => (typeof v === 'string' ? v.trim() : '');

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function todayMinsk(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MINSK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (t) => parts.find((p) => p.type === t)?.value;
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

function sanitizeDate(raw) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return todayMinsk();
  const d = new Date(`${raw}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === raw ? raw : todayMinsk();
}

function parseDelay(...values) {
  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    const n = typeof v === 'string' ? Number(v.match(/-?\d+/)?.[0]) : Number(v);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

export function classifyRailService(subtypeTitle, trainNumber = '') {
  const title = clean(subtypeTitle).toLowerCase();
  const num = clean(trainNumber);
  if (/бизнес|business/.test(title)) return 'regional_business';
  if (/городск|city/.test(title)) return 'city';
  if (/региональн.*эконом|экономкласс|эконом класс/.test(title)) return 'regional_economy';
  // BCh numbering: 72xx-75xx are City Lines (ГЛ), 6xxx & 71xx are Regional Economy (РЛЭ)
  if (/^7[2-5]\d{2}/.test(num)) return 'city';
  if (/^(6\d{3}|71\d{2})/.test(num)) return 'regional_economy';
  return 'suburban';
}

export function normalizeRailStations(payload) {
  const out = [];
  const seen = new Set();
  for (const country of payload?.countries ?? []) {
    if (!/беларус|белорус|belarus/i.test(clean(country?.title))) continue;
    for (const region of country?.regions ?? []) {
      for (const settlement of region?.settlements ?? []) {
        for (const st of settlement?.stations ?? []) {
          const code = clean(st?.codes?.yandex_code);
          const title = clean(st?.title);
          const lat = numOrNull(st?.latitude);
          const lng = numOrNull(st?.longitude);
          const ttype = clean(st?.transport_type).toLowerCase();
          const stype = clean(st?.station_type).toLowerCase();
          // Yandex stations_list uses transport_type='train' for all rail stations/halts
          if (
            !code ||
            !title ||
            lat === null ||
            lng === null ||
            (ttype !== 'train' && ttype !== 'suburban') ||
            NON_RAIL_STATION_TYPES.has(stype) ||
            NON_PASSENGER_STATION_RE.test(title) ||
            seen.has(code)
          ) {
            continue;
          }
          seen.add(code);
          out.push({
            id: `yandex:${code}`,
            code,
            title,
            settlement: clean(settlement?.title),
            region: clean(region?.title),
            lat,
            lng,
            stationType: stype,
            direction: clean(st?.direction),
          });
        }
      }
    }
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
}

export function normalizeRailSchedule(payload, date) {
  const out = [];
  for (const item of payload?.schedule ?? []) {
    const thread = item?.thread ?? {};
    const number = clean(thread?.number);
    const subtype = clean(thread?.transport_subtype?.title);
    const category = classifyRailService(subtype, number);
    if (category === 'regional_business') continue;
    const departure = clean(item?.departure) || null;
    if (!departure || !thread?.uid || !Number.isFinite(Date.parse(departure))) continue;
    out.push({
      uid: clean(thread.uid),
      date,
      number,
      title: clean(thread?.title) || clean(thread?.short_title),
      shortTitle: clean(thread?.short_title),
      category,
      subtype,
      departure,
      arrival: clean(item?.arrival) || null,
      platform: clean(item?.platform),
      stops: clean(item?.stops),
      days: clean(item?.days),
      exceptDays: clean(item?.except_days),
      delayMinutes: parseDelay(item?.delay_minutes, item?.departure_delay, item?.delay),
      cancelled: item?.cancelled === true || item?.is_cancelled === true,
      isFuzzy: item?.is_fuzzy === true,
    });
  }
  return out.sort((a, b) => Date.parse(a.departure) - Date.parse(b.departure));
}

export function normalizeRailThread(payload, date) {
  const number = clean(payload?.number);
  const subtype = clean(payload?.transport_subtype?.title);
  return {
    uid: clean(payload?.uid),
    date,
    number,
    title: clean(payload?.title) || clean(payload?.short_title),
    category: classifyRailService(subtype, number),
    subtype,
    days: clean(payload?.days),
    exceptDays: clean(payload?.except_days),
    stops: (payload?.stops ?? []).map((s) => ({
      code: clean(s?.station?.codes?.yandex) || clean(s?.station?.code),
      title: clean(s?.station?.title),
      arrival: clean(s?.arrival) || null,
      departure: clean(s?.departure) || null,
      platform: clean(s?.platform),
      delayMinutes: parseDelay(s?.delay_minutes, s?.arrival_delay, s?.departure_delay, s?.delay),
    })),
  };
}

function withSource(data) {
  return {
    ...data,
    source: {
      name: 'Яндекс Расписания',
      text: 'Данные предоставлены сервисом Яндекс Расписания',
      url: 'https://rasp.yandex.by/',
      realtime: false,
    },
  };
}

async function fetchYandex(path, params, apiKey, fetchImpl, timeoutMs, dailyLimit) {
  if (!apiKey) {
    throw new RailError(503, 'RAIL_NOT_CONFIGURED', 'Серверный ключ Яндекс Расписаний не настроен');
  }
  const today = todayMinsk();
  if (dailyCounter.date !== today) {
    dailyCounter.date = today;
    dailyCounter.count = 0;
  }
  if (dailyCounter.count >= dailyLimit) {
    throw new RailError(429, 'RAIL_DAILY_LIMIT', 'Суточный лимит запросов к расписанию исчерпан');
  }
  dailyCounter.count += 1;

  const qs = new URLSearchParams({ ...params, lang: 'ru_RU', format: 'json' });
  let res;
  try {
    res = await fetchImpl(`${YANDEX_API_BASE}/${path}/?${qs}`, {
      headers: { Authorization: apiKey, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new RailError(502, 'RAIL_UPSTREAM_UNAVAILABLE', err instanceof Error ? err.message : String(err));
  }
  if (!res.ok) {
    throw new RailError(502, 'RAIL_UPSTREAM_ERROR', `Yandex Rasp HTTP ${res.status}`);
  }
  return res.json();
}

async function cached(key, ttlMs, loader, shouldCache = () => true) {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = loader()
      .then((value) => {
        if (shouldCache(value)) {
          if (cache.size >= 500) cache.delete(cache.keys().next().value);
          cache.set(key, { value, expiresAt: Date.now() + ttlMs });
        }
        return value;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

export async function handleRailMethod(method, body, options) {
  const apiKey = options.apiKey;
  const fetchImpl = options.fetchImpl ?? fetch;
  const limitRaw = Number(options.dailyLimit ?? process.env.RAIL_DAILY_UPSTREAM_LIMIT);
  const dailyLimit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : DEFAULT_DAILY_LIMIT;

  if (!RAIL_METHODS.has(method)) {
    throw new RailError(404, 'RAIL_UNKNOWN_METHOD', 'Unknown rail API method');
  }

  if (method === 'RailStations') {
    const stations = await cached(
      'stations',
      STATIONS_TTL_MS,
      async () =>
        normalizeRailStations(
          await fetchYandex('stations_list', {}, apiKey, fetchImpl, 30_000, dailyLimit)
        ),
      (list) => Array.isArray(list) && list.length > 0
    );
    return withSource({ stations });
  }

  if (method === 'RailSchedule') {
    const stationCode = clean(body?.stationCode);
    if (!stationCode) throw new RailError(400, 'RAIL_STATION_REQUIRED', 'stationCode is required');
    const date = sanitizeDate(body?.date);
    const data = await cached(`schedule\0${stationCode}\0${date}`, SCHEDULE_TTL_MS, async () => {
      const raw = await fetchYandex(
        'schedule',
        {
          station: stationCode,
          date,
          transport_types: 'suburban',
          event: 'departure',
          result_timezone: MINSK_TZ,
          show_systems: 'yandex',
        },
        apiKey,
        fetchImpl,
        12_000,
        dailyLimit
      );
      return { stationCode, date, departures: normalizeRailSchedule(raw, date) };
    });
    return withSource(data);
  }

  const uid = clean(body?.uid);
  if (!uid) throw new RailError(400, 'RAIL_THREAD_REQUIRED', 'uid is required');
  const date = sanitizeDate(body?.date);
  const data = await cached(`thread\0${uid}\0${date}`, SCHEDULE_TTL_MS, async () => {
    const raw = await fetchYandex(
      'thread',
      { uid, date, show_systems: 'yandex' },
      apiKey,
      fetchImpl,
      12_000,
      dailyLimit
    );
    return normalizeRailThread(raw, date);
  });
  return withSource(data);
}

export function clearRailCache() {
  cache.clear();
  inFlight.clear();
  dailyCounter.date = '';
  dailyCounter.count = 0;
}
