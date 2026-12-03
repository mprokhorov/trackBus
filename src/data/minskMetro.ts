import type { TransportType } from '../types/transport';
import { TRANSPORT_META } from '../types/transport';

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
  directions: [
    { routeId: string; number: string; startStopName: string; finishStopName: string },
    { routeId: string; number: string; startStopName: string; finishStopName: string },
  ];
}

/**
 * Official Minsk Metro lines, names, and traditional map colors (metropoliten.by):
 *  - Московская линия (1-я): синяя #167ABC (Уручье ↔ Малиновка)
 *  - Автозаводская линия (2-я): красная #DA1E4C (Каменная Горка ↔ Могилёвская)
 *  - Зеленолужская линия (3-я): зелёная #168E44 (Юбилейная площадь ↔ Слуцкий Гостинец)
 *
 * transport-by.app encodes each direction of the 3 non-circular lines as a separate one-way RouteId
 * numbered 1..6. We never display those raw internal numbers to users — we always display the line name.
 */
export const MINSK_METRO_LINES: MinskMetroLineGroup[] = [
  {
    lineId: 'moskovskaya',
    lineName: 'Московская линия',
    shortName: 'Московская',
    color: '#167ABC',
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
  type: TransportType,
  mode: 'figures' | 'classic' = 'figures',
  params?: {
    routeId?: string | number;
    number?: string | number;
    startStopName?: string;
    finishStopName?: string;
  }
): RoutePillStyle {
  if (type === 4) {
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
    switch (type) {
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

  const classic = (TRANSPORT_META[type] ?? TRANSPORT_META[0]).classicColor;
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
