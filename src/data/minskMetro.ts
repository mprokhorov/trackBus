import type { TransportType } from '../types/transport';
import { TRANSPORT_META, normalizeTransportType } from '../types/transport';

export type MinskMetroLineId = 'moskovskaya' | 'avtozavodskaya' | 'zelenoluzhskaya';

export interface MinskMetroDirectionInfo {
  lineId: MinskMetroLineId;
  lineName: string;
  shortName: string;
  color: string;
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
  /** Ordered stations matching directions[0] (start -> finish); directions[1] is the exact reverse */
  stations: string[];
  directions: [
    { routeId: string; number: string; startStopName: string; finishStopName: string },
    { routeId: string; number: string; startStopName: string; finishStopName: string },
  ];
}

/**
 * Official Minsk Metro lines, names, ordered stations (2026: 36 stations), and traditional map colors (metropoliten.by):
 *  - Московская линия (1-я): синяя #167ABC (Уручье ↔ Малиновка, 15 станций)
 *  - Автозаводская линия (2-я): красная #DA1E4C (Каменная Горка ↔ Могилёвская, 14 станций)
 *  - Зеленолужская линия (3-я): зелёная #168E44 (Юбилейная площадь ↔ Слуцкий Гостинец, 7 станций)
 *
 * Each direction of the 3 non-circular lines is encoded upstream as a separate one-way RouteId
 * numbered 1..6. We never display those raw internal numbers to users — we always display the line name.
 */
export const MINSK_METRO_LINES: MinskMetroLineGroup[] = [
  {
    lineId: 'moskovskaya',
    lineName: 'Московская линия',
    shortName: 'Московская',
    color: '#167ABC',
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
    color: '#DA1E4C',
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
    color: '#168E44',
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
 * - Metro (4): official Minsk Metro line colors (blue / red / green)
 * - Figures mode: Minsk livery (yellow MAZ bus, green trolleybus, cyan tram, white+amber minibus)
 * - Classic mode: classic map scheme (green bus, blue trolleybus, red tram, orange minibus)
 */
export function getRoutePillStyle(
  type: TransportType | number | string | undefined | null,
  mode: 'figures' | 'classic' = 'figures',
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

  if (mode === 'figures') {
    switch (t) {
      case 0: // Yellow Minsk MAZ bus
        return {
          backgroundColor: '#F5C400',
          color: '#1A1500',
          borderColor: '#CA9A00',
          cutoutColor: '#FEF08A',
          lineColor: '#E5AE00',
        };
      case 1: // Green Minsk BKM trolleybus
        return {
          backgroundColor: '#43B02A',
          color: '#FFFFFF',
          cutoutColor: '#14532D',
          lineColor: '#3FA626',
        };
      case 2: // Cyan Minsk BKM tram
        return {
          backgroundColor: '#00A8B5',
          color: '#FFFFFF',
          cutoutColor: '#134E4A',
          lineColor: '#00A8B5',
        };
      case 3: // White marshrutka with amber stripe
        return {
          backgroundColor: '#FFFFFF',
          color: '#111827',
          borderColor: '#F59E0B',
          cutoutColor: '#FDE68A',
          lineColor: '#F59E0B',
        };
    }
  }

  const classic = (TRANSPORT_META[t] ?? TRANSPORT_META[0]).classicColor;
  return {
    backgroundColor: classic,
    color: '#FFFFFF',
    cutoutColor: '#171715',
    lineColor: classic,
  };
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
