import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyRailService,
  clearRailCache,
  handleRailMethod,
  normalizeRailSchedule,
  normalizeRailStations,
  normalizeRailThread,
} from './rail.js';

test('normalizeRailStations keeps Belarus train/suburban stations, excludes bus/plane, deduplicates', () => {
  const raw = {
    countries: [
      {
        title: 'Россия',
        regions: [{ title: 'Москва', settlements: [{ title: 'Москва', stations: [
          { title: 'Москва', transport_type: 'train', station_type: 'train_station', latitude: 55.7, longitude: 37.6, codes: { yandex_code: 's1' } },
        ] }] }],
      },
      {
        title: 'Беларусь',
        regions: [{ title: 'Минская область', settlements: [{ title: 'Минск', stations: [
          { title: 'Минск-Пасс.', transport_type: 'train', station_type: 'train_station', latitude: 53.89, longitude: 27.55, codes: { yandex_code: 's9614011' } },
          { title: 'Дубль', transport_type: 'suburban', station_type: 'stop', latitude: 53.89, longitude: 27.55, codes: { yandex_code: 's9614011' } },
          { title: 'Масюковщина', transport_type: 'train', station_type: 'platform', latitude: 53.93, longitude: 27.49, codes: { yandex_code: 's9614696' } },
          { title: 'АВ Центральный', transport_type: 'bus', station_type: 'bus_station', latitude: 53.89, longitude: 27.55, codes: { yandex_code: 's3' } },
        ] }] }],
      },
    ],
  };
  const out = normalizeRailStations(raw);
  assert.equal(out.length, 2);
  assert.equal(out[0].title, 'Масюковщина');
  assert.equal(out[1].title, 'Минск-Пасс.');
});

test('classifyRailService distinguishes ГЛ, РЛЭ and business class by subtype and BCh number', () => {
  assert.equal(classifyRailService('Городские линии', '7509'), 'city');
  assert.equal(classifyRailService('Пригородный поезд', '7516'), 'city');
  assert.equal(classifyRailService('Пригородный поезд', '6103'), 'regional_economy');
  assert.equal(classifyRailService('Региональные линии бизнес-класса', '735'), 'regional_business');
});

test('normalizeRailSchedule excludes business class and sorts by departure', () => {
  const out = normalizeRailSchedule(
    {
      schedule: [
        { departure: '2026-12-15T13:00:00+03:00', thread: { uid: 'b', number: '735', title: 'Минск — Брест', transport_subtype: { title: 'Региональные линии бизнес-класса' } } },
        { departure: '2026-12-15T12:30:00+03:00', platform: '3 путь', thread: { uid: 'a', number: '7509', title: 'Руденск — Беларусь', transport_subtype: { title: 'Пригородный поезд' } } },
      ],
    },
    '2026-12-15'
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].category, 'city');
  assert.equal(out[0].platform, '3 путь');
});

test('normalizeRailThread preserves stops, platforms and delays', () => {
  const out = normalizeRailThread(
    {
      uid: '6103_0',
      number: '6103',
      title: 'Минск-Пасс. — Гудогай',
      transport_subtype: { title: 'Пригородный поезд' },
      stops: [
        { station: { code: 's1', title: 'Минск-Пасс.' }, departure: '2026-12-15 04:30:00', platform: '3 путь' },
        { station: { code: 's2', title: 'Беларусь' }, arrival: '2026-12-15 05:06:00', delay_minutes: 5 },
      ],
    },
    '2026-12-15'
  );
  assert.equal(out.category, 'regional_economy');
  assert.equal(out.stops.length, 2);
  assert.equal(out.stops[1].delayMinutes, 5);
});

test('handleRailMethod caches non-empty stations and skips caching empty lists', async () => {
  clearRailCache();
  let calls = 0;
  const fetchEmpty = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ countries: [] }) };
  };
  await handleRailMethod('RailStations', {}, { apiKey: 'k', fetchImpl: fetchEmpty });
  await handleRailMethod('RailStations', {}, { apiKey: 'k', fetchImpl: fetchEmpty });
  assert.equal(calls, 2);

  clearRailCache();
  calls = 0;
  const fetchReal = async (_url, init) => {
    calls += 1;
    assert.equal(init.headers.Authorization, 'k');
    return {
      ok: true,
      json: async () => ({
        countries: [{ title: 'Беларусь', regions: [{ title: 'Минск', settlements: [{ title: 'Минск', stations: [
          { title: 'Минск-Пасс.', transport_type: 'train', station_type: 'train_station', latitude: 53.89, longitude: 27.55, codes: { yandex_code: 's9614011' } },
        ] }] }] }],
      }),
    };
  };
  await handleRailMethod('RailStations', {}, { apiKey: 'k', fetchImpl: fetchReal });
  await handleRailMethod('RailStations', {}, { apiKey: 'k', fetchImpl: fetchReal });
  assert.equal(calls, 1);
});
