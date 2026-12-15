import type { ApiStop } from './transport';

export const RAIL_STOP_TYPE = 5;

export type RailServiceCategory = 'city' | 'regional_economy' | 'suburban';

export interface RailStation {
  id: string;
  code: string;
  title: string;
  settlement: string;
  region: string;
  lat: number;
  lng: number;
  stationType: string;
  direction: string;
}

export interface RailDeparture {
  uid: string;
  date: string;
  number: string;
  title: string;
  shortTitle: string;
  category: RailServiceCategory;
  subtype: string;
  departure: string;
  arrival: string | null;
  platform: string;
  stops: string;
  days: string;
  exceptDays: string;
  delayMinutes: number | null;
  cancelled: boolean;
  isFuzzy: boolean;
}

export interface RailThreadStop {
  code: string;
  title: string;
  arrival: string | null;
  departure: string | null;
  platform: string;
  delayMinutes: number | null;
}

export interface RailThread {
  uid: string;
  date: string;
  number: string;
  title: string;
  category: RailServiceCategory;
  subtype: string;
  days: string;
  exceptDays: string;
  stops: RailThreadStop[];
}

export interface RailSource {
  name: string;
  text: string;
  url: string;
  realtime: false;
}

export interface RailScheduleResponse {
  stationCode: string;
  date: string;
  departures: RailDeparture[];
  source: RailSource;
}

export interface RailStationsResponse {
  stations: RailStation[];
  source: RailSource;
}

export function railStationToStop(station: RailStation): ApiStop {
  return {
    StopId: station.id,
    StopName: station.title,
    Address: [station.settlement, station.region].filter(Boolean).join(', '),
    Bearing: 0,
    StopType: RAIL_STOP_TYPE,
    Point: { Latitude: station.lat, Longitude: station.lng },
  };
}

export function railStopCode(stop: ApiStop): string {
  return stop.StopType === RAIL_STOP_TYPE && stop.StopId.startsWith('yandex:')
    ? stop.StopId.slice('yandex:'.length)
    : '';
}

export function railCategoryLabel(category: RailServiceCategory): string {
  if (category === 'city') return 'ГЛ';
  if (category === 'regional_economy') return 'РЛЭ';
  return 'ЭЛ';
}

export function railCategoryName(category: RailServiceCategory): string {
  if (category === 'city') return 'Городские линии';
  if (category === 'regional_economy') return 'Региональные линии экономкласса';
  return 'Пригородная электричка';
}
