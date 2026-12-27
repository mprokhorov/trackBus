import type { CSSProperties } from 'react';
import type { TransportType } from '../types/transport';
import { TRANSPORT_META, normalizeTransportType } from '../types/transport';

export type MinskMetroLineId = 'moskovskaya' | 'avtozavodskaya' | 'zelenoluzhskaya';

export interface MinskMetroDirectionInfo {
  lineId: MinskMetroLineId;
  lineName: string;
  shortName: string;
  color: string;
  textColorLight: string;
  textColorDark: string;
  routeId: string;
  oppositeRouteId: string;
  startStopName: string;
  finishStopName: string;
  oppositeStartStopName: string;
  oppositeFinishStopName: string;
}

export interface MinskMetroLineGroup {
  lineId: MinskMetroLineId;
  lineName: string;
  shortName: string;
  color: string;
  textColorLight: string;
  textColorDark: string;
  /** Ordered stations matching directions[0] (start -> finish); directions[1] is the exact reverse */
  stations: string[];
  directions: [
    { routeId: string; number: string; startStopName: string; finishStopName: string },
    { routeId: string; number: string; startStopName: string; finishStopName: string },
  ];
}

export function getMetroLineCssVars(line: {
  color: string;
  textColorLight?: string;
  textColorDark?: string;
}): CSSProperties {
  return {
    '--metro-color': line.color,
    '--metro-ink-light': line.textColorLight ?? line.color,
    '--metro-ink-dark': line.textColorDark ?? line.color,
  } as CSSProperties;
}

/**
 * Official Minsk Metro lines, names, ordered stations (2026: 36 stations), and official scheme colors:
 *  - Московская линия (1-я): синяя #393186 / RGB(57,49,134) (Уручье ↔ Малиновка, 15 станций)
 *  - Автозаводская линия (2-я): красная #E31E25 / RGB(227,30,37) (Каменная Горка ↔ Могилёвская, 14 станций)
 *  - Зеленолужская линия (3-я): зелёная #009746 / RGB(0,151,70) (Юбилейная площадь ↔ Слуцкий Гостинец, 7 станций)
 *
 * Each direction of the 3 non-circular lines is encoded upstream as a separate one-way RouteId
 * numbered 1..6. We never display those raw internal numbers to users — we always display the line name.
 */
export const MINSK_METRO_LINES: MinskMetroLineGroup[] = [
  {
    lineId: 'moskovskaya',
    lineName: 'Московская линия',
    shortName: 'Московская',
    color: '#393186',
    textColorLight: '#393186',
    textColorDark: '#9E98FF',
    stations: [
      'Уручье',
      'Борисовский тракт',
      'Восток',
      'Московская',
      'Парк Челюскинцев',
      'Академия наук',
      'Площадь Якуба Коласа',
      'Площадь Победы',
      'Октябрьская',
      'Площадь Ленина',
      'Институт культуры',
      'Грушевка',
      'Михалово',
      'Петровщина',
      'Малиновка',
    ],
    directions: [
      {
        routeId: '3094',
        number: '3',
        startStopName: 'Уручье',
        finishStopName: 'Малиновка',
      },
      {
        routeId: '4118',
        number: '4',
        startStopName: 'Малиновка',
        finishStopName: 'Уручье',
      },
    ],
  },
  {
    lineId: 'avtozavodskaya',
    lineName: 'Автозаводская линия',
    shortName: 'Автозаводская',
    color: '#E31E25',
    textColorLight: '#C81920',
    textColorDark: '#FF7B86',
    stations: [
      'Каменная Горка',
      'Кунцевщина',
      'Спортивная',
      'Пушкинская',
      'Молодёжная',
      'Фрунзенская',
      'Немига',
      'Купаловская',
      'Первомайская',
      'Пролетарская',
      'Тракторный завод',
      'Партизанская',
      'Автозаводская',
      'Могилёвская',
    ],
    directions: [
      {
        routeId: '1046',
        number: '1',
        startStopName: 'Каменная Горка',
        finishStopName: 'Могилёвская',
      },
      {
        routeId: '2070',
        number: '2',
        startStopName: 'Могилёвская',
        finishStopName: 'Каменная Горка',
      },
    ],
  },
  {
    lineId: 'zelenoluzhskaya',
    lineName: 'Зеленолужская линия',
    shortName: 'Зеленолужская',
    color: '#009746',
    textColorLight: '#008A40',
    textColorDark: '#38E086',
    stations: [
      'Юбилейная площадь',
      'Площадь Франтишка Богушевича',
      'Вокзальная',
      'Ковальская Слобода',
      'Аэродромная',
      'Неморшанский сад',
      'Слуцкий Гостинец',
    ],
    directions: [
      {
        routeId: '5142',
        number: '5',
        startStopName: 'Юбилейная площадь',
        finishStopName: 'Слуцкий Гостинец',
      },
      {
        routeId: '6166',
        number: '6',
        startStopName: 'Слуцкий Гостинец',
        finishStopName: 'Юбилейная площадь',
      },
    ],
  },
];

function normalizeMetroStationName(name: string): string {
  return name
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\bст\.?\s*м\.?\b/g, '')
    .replace(/\bметро\b/g, '')
    .replace(/\bстанция\b/g, '')
    .replace(/\bпл\./g, 'площадь')
    .replace(/\bим\./g, '')
    .replace(/[«»"'.,()\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves which Minsk Metro line a metro station belongs to by its name.
 * Every one of the 36 Minsk Metro stations has a distinct name tied to one exact line.
 */
export function resolveMetroStationLine(stopName?: string | null): MinskMetroLineGroup | null {
  if (!stopName) return null;
  const target = normalizeMetroStationName(stopName);
  if (!target) return null;

  for (const line of MINSK_METRO_LINES) {
    if (line.stations.some((st) => normalizeMetroStationName(st) === target)) {
      return line;
    }
  }
  for (const line of MINSK_METRO_LINES) {
    if (
      line.stations.some((st) => {
        const n = normalizeMetroStationName(st);
        return n.includes(target) || target.includes(n);
      })
    ) {
      return line;
    }
  }
  const targetWords = target.split(' ').filter((w) => w.length >= 4);
  if (targetWords.length > 0) {
    for (const line of MINSK_METRO_LINES) {
      if (
        line.stations.some((st) => {
          const n = normalizeMetroStationName(st);
          return targetWords.some((w) => n.includes(w));
        })
      ) {
        return line;
      }
    }
  }
  return null;
}

export interface MinskMetroTransferInfo {
  targetLineId: MinskMetroLineId;
  targetLineName: string;
  targetStationName: string;
  color: string;
}

const MINSK_METRO_TRANSFERS: Array<{
  station: string;
  transfers: MinskMetroTransferInfo[];
}> = [
  {
    station: 'Октябрьская',
    transfers: [
      {
        targetLineId: 'avtozavodskaya',
        targetLineName: 'Автозаводская линия',
        targetStationName: 'Купаловская',
        color: '#E31E25',
      },
    ],
  },
  {
    station: 'Купаловская',
    transfers: [
      {
        targetLineId: 'moskovskaya',
        targetLineName: 'Московская линия',
        targetStationName: 'Октябрьская',
        color: '#393186',
      },
    ],
  },
  {
    station: 'Площадь Ленина',
    transfers: [
      {
        targetLineId: 'zelenoluzhskaya',
        targetLineName: 'Зеленолужская линия',
        targetStationName: 'Вокзальная',
        color: '#009746',
      },
    ],
  },
  {
    station: 'Вокзальная',
    transfers: [
      {
        targetLineId: 'moskovskaya',
        targetLineName: 'Московская линия',
        targetStationName: 'Площадь Ленина',
        color: '#393186',
      },
    ],
  },
  {
    station: 'Фрунзенская',
    transfers: [
      {
        targetLineId: 'zelenoluzhskaya',
        targetLineName: 'Зеленолужская линия',
        targetStationName: 'Юбилейная площадь',
        color: '#009746',
      },
    ],
  },
  {
    station: 'Юбилейная площадь',
    transfers: [
      {
        targetLineId: 'avtozavodskaya',
        targetLineName: 'Автозаводская линия',
        targetStationName: 'Фрунзенская',
        color: '#E31E25',
      },
    ],
  },
];

/**
 * Returns transfer line badge metadata for Minsk Metro interchange stations
 * (Октябрьская ↔ Купаловская, Площадь Ленина ↔ Вокзальная, Фрунзенская ↔ Юбилейная площадь).
 */
export function getMetroStationTransfers(stopName?: string | null): MinskMetroTransferInfo[] {
  if (!stopName) return [];
  const target = normalizeMetroStationName(stopName);
  if (!target) return [];
  for (const entry of MINSK_METRO_TRANSFERS) {
    const norm = normalizeMetroStationName(entry.station);
    if (target === norm || target.includes(norm) || norm.includes(target)) {
      return entry.transfers;
    }
  }
  return [];
}

/**
 * Returns the ordered stations for a Minsk Metro direction starting at `currentStopName`
 * through to the direction's terminus (inclusive).
 */
export function getRemainingMetroStations(
  metro: MinskMetroDirectionInfo,
  currentStopName: string
): string[] {
  const line = MINSK_METRO_LINES.find((l) => l.lineId === metro.lineId);
  if (!line) {
    return currentStopName ? [currentStopName, metro.finishStopName] : [metro.finishStopName];
  }

  const isForward = metro.routeId === line.directions[0].routeId;
  const ordered = isForward ? line.stations : [...line.stations].reverse();

  const target = normalizeMetroStationName(currentStopName);
  if (!target) return ordered;

  let idx = ordered.findIndex((st) => normalizeMetroStationName(st) === target);
  if (idx < 0) {
    idx = ordered.findIndex((st) => {
      const n = normalizeMetroStationName(st);
      return n.includes(target) || target.includes(n);
    });
  }
  if (idx < 0) {
    // Word-overlap fallback (e.g. "Я. Коласа" -> "Площадь Якуба Коласа", "Богушевича" -> "Площадь Франтишка Богушевича")
    const targetWords = target.split(' ').filter((w) => w.length >= 4);
    if (targetWords.length > 0) {
      idx = ordered.findIndex((st) => {
        const n = normalizeMetroStationName(st);
        return targetWords.some((w) => n.includes(w));
      });
    }
  }

  if (idx >= 0) {
    return ordered.slice(idx);
  }
  return ordered;
}

export function resolveMinskMetroLine(params: {
  routeId?: string | number;
  number?: string | number;
  startStopName?: string;
  finishStopName?: string;
}): MinskMetroDirectionInfo | null {
  const rid = params.routeId !== undefined ? String(params.routeId) : '';
  const num = params.number !== undefined ? String(params.number).trim() : '';
  const startLow = (params.startStopName || '').toLowerCase();
  const finishLow = (params.finishStopName || '').toLowerCase();

  for (const line of MINSK_METRO_LINES) {
    const [d0, d1] = line.directions;

    // 1. Exact RouteId match
    if (rid && rid === d0.routeId) {
      return {
        lineId: line.lineId,
        lineName: line.lineName,
        shortName: line.shortName,
        color: line.color,
        textColorLight: line.textColorLight,
        textColorDark: line.textColorDark,
        routeId: d0.routeId,
        oppositeRouteId: d1.routeId,
        startStopName: params.startStopName || d0.startStopName,
        finishStopName: params.finishStopName || d0.finishStopName,
        oppositeStartStopName: d1.startStopName,
        oppositeFinishStopName: d1.finishStopName,
      };
    }
    if (rid && rid === d1.routeId) {
      return {
        lineId: line.lineId,
        lineName: line.lineName,
        shortName: line.shortName,
        color: line.color,
        textColorLight: line.textColorLight,
        textColorDark: line.textColorDark,
        routeId: d1.routeId,
        oppositeRouteId: d0.routeId,
        startStopName: params.startStopName || d1.startStopName,
        finishStopName: params.finishStopName || d1.finishStopName,
        oppositeStartStopName: d0.startStopName,
        oppositeFinishStopName: d0.finishStopName,
      };
    }

    // 2. Fallback by upstream internal metro number (1..6)
    if (num && num === d0.number) {
      return {
        lineId: line.lineId,
        lineName: line.lineName,
        shortName: line.shortName,
        color: line.color,
        textColorLight: line.textColorLight,
        textColorDark: line.textColorDark,
        routeId: rid || d0.routeId,
        oppositeRouteId: d1.routeId,
        startStopName: params.startStopName || d0.startStopName,
        finishStopName: params.finishStopName || d0.finishStopName,
        oppositeStartStopName: d1.startStopName,
        oppositeFinishStopName: d1.finishStopName,
      };
    }
    if (num && num === d1.number) {
      return {
        lineId: line.lineId,
        lineName: line.lineName,
        shortName: line.shortName,
        color: line.color,
        textColorLight: line.textColorLight,
        textColorDark: line.textColorDark,
        routeId: rid || d1.routeId,
        oppositeRouteId: d0.routeId,
        startStopName: params.startStopName || d1.startStopName,
        finishStopName: params.finishStopName || d1.finishStopName,
        oppositeStartStopName: d0.startStopName,
        oppositeFinishStopName: d0.finishStopName,
      };
    }

    // 3. Fallback by terminal station names
    const d0Fin = d0.finishStopName.toLowerCase();
    const d1Fin = d1.finishStopName.toLowerCase();
    if (
      (finishLow && finishLow.includes(d0Fin)) ||
      (startLow && startLow.includes(d1Fin))
    ) {
      return {
        lineId: line.lineId,
        lineName: line.lineName,
        shortName: line.shortName,
        color: line.color,
        textColorLight: line.textColorLight,
        textColorDark: line.textColorDark,
        routeId: rid || d0.routeId,
        oppositeRouteId: d1.routeId,
        startStopName: params.startStopName || d0.startStopName,
        finishStopName: params.finishStopName || d0.finishStopName,
        oppositeStartStopName: d1.startStopName,
        oppositeFinishStopName: d1.finishStopName,
      };
    }
    if (
      (finishLow && finishLow.includes(d1Fin)) ||
      (startLow && startLow.includes(d0Fin))
    ) {
      return {
        lineId: line.lineId,
        lineName: line.lineName,
        shortName: line.shortName,
        color: line.color,
        textColorLight: line.textColorLight,
        textColorDark: line.textColorDark,
        routeId: rid || d1.routeId,
        oppositeRouteId: d0.routeId,
        startStopName: params.startStopName || d1.startStopName,
        finishStopName: params.finishStopName || d1.finishStopName,
        oppositeStartStopName: d0.startStopName,
        oppositeFinishStopName: d0.finishStopName,
      };
    }
  }

  return null;
}

export interface RoutePillStyle {
  backgroundColor: string;
  color: string;
  borderColor?: string;
  cutoutColor: string;
  /** High-contrast color for polylines & dots on map/timeline */
  lineColor: string;
}

/**
 * Returns consistent pill/badge colors across the entire UI:
 * - Metro (4): official Minsk Metro line colors (#393186, #E31E25, #009746)
 * - Unified canonical palette for both Models and Icons modes:
 *   yellow bus (#FFDD00), rich mint-pistachio trolleybus (#64DC85), rich turquoise tram (#00BAC9), white-gray minibus (#E5E7EB)
 */
export function getRoutePillStyle(
  type: TransportType | number | string | undefined | null,
  _mode: 'figures' | 'classic' = 'figures',
  params?: {
    routeId?: string | number;
    number?: string | number;
    startStopName?: string;
    finishStopName?: string;
  }
): RoutePillStyle {
  const t = normalizeTransportType(type);

  if (t === 4) {
    const line = params ? resolveMinskMetroLine(params) : null;
    const c = line?.color ?? TRANSPORT_META[4].minskColor;
    return {
      backgroundColor: c,
      color: '#FFFFFF',
      cutoutColor: '#0F172A',
      lineColor: c,
    };
  }

  switch (t) {
    case 0: // Bright Sunny Yellow Bus
      return {
        backgroundColor: '#FFDD00',
        color: '#171400',
        borderColor: '#D4B000',
        cutoutColor: '#FFF59D',
        lineColor: '#F7CE00',
      };
    case 1: // Rich Mint-Pistachio Minsk Trolleybus
      return {
        backgroundColor: '#64DC85',
        color: '#0B2614',
        borderColor: '#3CA85C',
        cutoutColor: '#CEF7D9',
        lineColor: '#4BD172',
      };
    case 2: // Rich Turquoise Tram
      return {
        backgroundColor: '#00BAC9',
        color: '#FFFFFF',
        borderColor: '#008F9C',
        cutoutColor: '#0E4B52',
        lineColor: '#00BAC9',
      };
    case 5: // Belarus Railway (ГЛ / РЛЭ)
      return {
        backgroundColor: '#B9382C',
        color: '#FFFFFF',
        borderColor: '#8A251C',
        cutoutColor: '#FDECEC',
        lineColor: '#B9382C',
      };
    case 3: // White-Gray Marshrutka
    default:
      return {
        backgroundColor: '#E5E7EB',
        color: '#1F2937',
        borderColor: '#94A3B8',
        cutoutColor: '#F8FAFC',
        lineColor: '#94A3B8',
      };
  }
}

/**
 * Returns the route's display line color: official Minsk Metro line color for Type === 4,
 * or mode-matched transport color for surface routes.
 */
export function getRouteDisplayColor(
  type: TransportType,
  params?: {
    routeId?: string | number;
    number?: string | number;
    startStopName?: string;
    finishStopName?: string;
  },
  mode: 'figures' | 'classic' = 'figures'
): string {
  return getRoutePillStyle(type, mode, params).lineColor;
}
