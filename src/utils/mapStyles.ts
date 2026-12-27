import type {
  ExpressionSpecification,
  LayerSpecification,
  StyleSpecification,
} from 'maplibre-gl';
import type { MapBaseMode, SatelliteProvider } from '../types/transport';

export type ResolvedTheme = 'light' | 'dark';

const OPENFREEMAP_SOURCE_URL = 'https://tiles.openfreemap.org/planet';
const MAP_GLYPHS_URL =
  'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf';

/** Prefer Russian Cyrillic label, falling back to local name or Belarusian */
const RU_NAME: ExpressionSpecification = [
  'coalesce',
  ['get', 'name:ru'],
  ['get', 'name'],
  ['get', 'name:be'],
];

export const STREET_LABEL_LAYER_IDS = [
  'ofm-road-name-major',
  'ofm-road-name-minor',
] as const;

export const HOUSE_NUMBER_LAYER_IDS = ['ofm-house-number'] as const;

interface SchemePalette {
  bg: string;
  park: string;
  wood: string;
  grass: string;
  water: string;
  residential: string;
  industrial: string;
  hospital: string;
  school: string;
  pitch: string;
  building: string;
  buildingOutline: string;
  motorway: string;
  motorwayCasing: string;
  primary: string;
  primaryCasing: string;
  secondary: string;
  secondaryCasing: string;
  minor: string;
  minorCasing: string;
  path: string;
  rail: string;
  tramRail: string;
  boundary: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textWater: string;
  textPark: string;
  textHouse: string;
  halo: string;
}

const YANDEX_LIGHT: SchemePalette = {
  bg: '#F2EFE9',
  park: '#D4ECC5',
  wood: '#C3E3B3',
  grass: '#DDEFD1',
  water: '#A8D3F4',
  residential: '#EFECE5',
  industrial: '#E5E2DA',
  hospital: '#F6E5E5',
  school: '#EFE9D9',
  pitch: '#CBE7BC',
  building: '#E3DFD6',
  buildingOutline: '#CCC7BC',
  motorway: '#FFCC57',
  motorwayCasing: '#DCA22E',
  primary: '#FFE37D',
  primaryCasing: '#DFBC53',
  secondary: '#FFFFFF',
  secondaryCasing: '#D6D1C6',
  minor: '#FCFBF8',
  minorCasing: '#DDD9CE',
  path: '#DFDBD0',
  rail: '#A8A39A',
  tramRail: '#C4635C',
  boundary: '#C8C3B8',
  textPrimary: '#1E2229',
  textSecondary: '#3E444F',
  textMuted: '#6A707C',
  textWater: '#2F6DA3',
  textPark: '#3A7440',
  textHouse: '#5D6169',
  halo: 'rgba(255, 255, 255, 0.94)',
};

const YANDEX_DARK: SchemePalette = {
  bg: '#181C23',
  park: '#1B2D25',
  wood: '#182A22',
  grass: '#1D2E27',
  water: '#152B42',
  residential: '#1B2028',
  industrial: '#1F232C',
  hospital: '#292027',
  school: '#242529',
  pitch: '#1D3229',
  building: '#252B36',
  buildingOutline: '#323A49',
  motorway: '#7C5D24',
  motorwayCasing: '#4A3714',
  primary: '#594A2A',
  primaryCasing: '#372E1B',
  secondary: '#313948',
  secondaryCasing: '#202631',
  minor: '#272E3B',
  minorCasing: '#1D222C',
  path: '#2E3542',
  rail: '#4B5566',
  tramRail: '#8E4340',
  boundary: '#333C4B',
  textPrimary: '#EAEEF5',
  textSecondary: '#C5CDD9',
  textMuted: '#8B95A6',
  textWater: '#6BA7DD',
  textPark: '#6BB280',
  textHouse: '#9CA6B7',
  halo: 'rgba(18, 22, 29, 0.92)',
};

/**
 * Muted earth-toned vector backdrop rendered UNDER satellite tiles.
 * Eliminates harsh blank square flashes while raster satellite imagery streams in,
 * letting each satellite tile cross-fade smoothly over continuous real geography.
 */
function buildSatelliteUnderlayLayers(): LayerSpecification[] {
  return [
    {
      id: 'sat-bg',
      type: 'background',
      paint: { 'background-color': '#232C25' },
    },
    {
      id: 'sat-under-park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'grass']]],
      paint: { 'fill-color': '#1F3124' },
    },
    {
      id: 'sat-under-water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': '#182F44' },
    },
    {
      id: 'sat-under-building',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13,
      paint: { 'fill-color': '#323941', 'fill-opacity': 0.85 },
    },
    {
      id: 'sat-under-road',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: [
        'in',
        ['get', 'class'],
        ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']],
      ],
      paint: {
        'line-color': '#3F464F',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 6],
      },
    },
  ];
}

function buildOverlayLabelLayers(opts: {
  isSatellite: boolean;
  palette: SchemePalette;
  showStreetNames: boolean;
  showHouseNumbers: boolean;
}): LayerSpecification[] {
  const { isSatellite, palette, showStreetNames, showHouseNumbers } = opts;
  const streetOp = showStreetNames ? 1 : 0;
  const houseOp = showHouseNumbers ? 0.92 : 0;

  const labelColor = isSatellite ? '#FFFFFF' : palette.textPrimary;
  const subLabelColor = isSatellite ? '#E8EEF5' : palette.textSecondary;
  const houseColor = isSatellite ? '#F4F7FA' : palette.textHouse;
  const haloColor = isSatellite ? 'rgba(12, 16, 22, 0.88)' : palette.halo;

  const layers: LayerSpecification[] = [];

  // House numbers (optional in settings, works identically on Scheme and Satellite)
  layers.push({
    id: 'ofm-house-number',
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'housenumber',
    minzoom: 15,
    layout: {
      visibility: 'visible',
      'text-field': ['to-string', ['get', 'housenumber']],
      'text-font': ['Noto Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 15, 9.5, 17, 11.5],
      'text-allow-overlap': false,
      'text-padding': 2,
    },
    paint: {
      'text-color': houseColor,
      'text-halo-color': haloColor,
      'text-halo-width': isSatellite ? 1.0 : 0.75,
      'text-halo-blur': 0.35,
      'text-opacity': houseOp,
      'text-opacity-transition': { duration: 360 },
    },
  });

  // Major street names (avenues, primary, secondary, tertiary)
  layers.push({
    id: 'ofm-road-name-major',
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'transportation_name',
    minzoom: 12,
    filter: [
      'in',
      ['get', 'class'],
      ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']],
    ],
    layout: {
      visibility: 'visible',
      'symbol-placement': 'line',
      'symbol-spacing': 320,
      'text-field': RU_NAME,
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10.5, 16, 13],
      'text-max-angle': 30,
      'text-padding': 4,
    },
    paint: {
      'text-color': labelColor,
      'text-halo-color': haloColor,
      'text-halo-width': isSatellite ? 1.15 : 0.9,
      'text-halo-blur': 0.35,
      'text-opacity': streetOp,
      'text-opacity-transition': { duration: 360 },
    },
  });

  // Local / residential street names
  layers.push({
    id: 'ofm-road-name-minor',
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'transportation_name',
    minzoom: 14.5,
    filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track']]],
    layout: {
      visibility: 'visible',
      'symbol-placement': 'line',
      'symbol-spacing': 280,
      'text-field': RU_NAME,
      'text-font': ['Noto Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 14.5, 10, 17, 12],
      'text-max-angle': 30,
      'text-padding': 4,
    },
    paint: {
      'text-color': subLabelColor,
      'text-halo-color': haloColor,
      'text-halo-width': isSatellite ? 1.05 : 0.8,
      'text-halo-blur': 0.35,
      'text-opacity': streetOp,
      'text-opacity-transition': { duration: 360 },
    },
  });

  // Water & park labels (Scheme only; keep Satellite pure streets + houses + districts)
  if (!isSatellite) {
    layers.push(
      {
        id: 'ofm-water-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'water_name',
        minzoom: 11,
        layout: {
          'text-field': RU_NAME,
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 15, 13],
          'text-max-width': 8,
        },
        paint: {
          'text-color': palette.textWater,
          'text-halo-color': palette.halo,
          'text-halo-width': 0.85,
          'text-halo-blur': 0.35,
        },
      },
      {
        id: 'ofm-park-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'park',
        minzoom: 13,
        filter: ['has', 'name'],
        layout: {
          'text-field': RU_NAME,
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10.5, 16, 12.5],
          'text-max-width': 9,
        },
        paint: {
          'text-color': palette.textPark,
          'text-halo-color': palette.halo,
          'text-halo-width': 0.85,
          'text-halo-blur': 0.35,
        },
      }
    );
  }

  // City districts / neighbourhoods / towns / capital (always crisp Cyrillic)
  layers.push(
    {
      id: 'ofm-place-suburb',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 11,
      maxzoom: 15.5,
      filter: ['in', ['get', 'class'], ['literal', ['suburb', 'quarter', 'neighbourhood']]],
      layout: {
        'text-field': RU_NAME,
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 14, 12.5],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.04,
        'text-max-width': 9,
      },
      paint: {
        'text-color': isSatellite ? 'rgba(255, 255, 255, 0.88)' : palette.textMuted,
        'text-halo-color': haloColor,
        'text-halo-width': isSatellite ? 1.1 : 0.85,
        'text-halo-blur': 0.4,
      },
    },
    {
      id: 'ofm-place-town',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 7,
      maxzoom: 13.5,
      filter: ['in', ['get', 'class'], ['literal', ['town', 'village']]],
      layout: {
        'text-field': RU_NAME,
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, 10.5, 12, 13],
      },
      paint: {
        'text-color': subLabelColor,
        'text-halo-color': haloColor,
        'text-halo-width': 0.95,
        'text-halo-blur': 0.4,
      },
    },
    {
      id: 'ofm-place-city',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 5,
      maxzoom: 13,
      filter: ['==', ['get', 'class'], 'city'],
      layout: {
        'text-field': RU_NAME,
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 11, 17],
      },
      paint: {
        'text-color': labelColor,
        'text-halo-color': haloColor,
        'text-halo-width': 1.15,
        'text-halo-blur': 0.45,
      },
    }
  );

  return layers;
}

/**
 * Custom Yandex-Maps-inspired vector style powered by OpenFreeMap OpenMapTiles.
 * - Zero raster tile squares: vector tiles overzoom smoothly to z20 at 60fps.
 * - Full Light and Dark modes with crisp Russian labels, buildings, parks, water,
 *   warm arterial roads, optional street names & house numbers.
 * - Base-map bus/tram stops are intentionally omitted so only interactive trackBus stops appear.
 */
export function buildSchemeStyle(
  theme: ResolvedTheme,
  showStreetNames: boolean,
  showHouseNumbers: boolean
): StyleSpecification {
  const p = theme === 'dark' ? YANDEX_DARK : YANDEX_LIGHT;

  const roadLayers: LayerSpecification[] = [
    // Footpaths & pedestrian zones
    {
      id: 'ofm-road-path',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 14.5,
      filter: ['in', ['get', 'class'], ['literal', ['path', 'pedestrian']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.path,
        'line-width': ['interpolate', ['linear'], ['zoom'], 14.5, 0.8, 18, 2.6],
        'line-dasharray': [2, 1.5],
      },
    },
    // Service / courtyard roads
    {
      id: 'ofm-road-service-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 14,
      filter: ['in', ['get', 'class'], ['literal', ['service', 'track']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.minorCasing,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 14, 1.8, 18, 7.5],
      },
    },
    {
      id: 'ofm-road-service',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 14,
      filter: ['in', ['get', 'class'], ['literal', ['service', 'track']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.minor,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 14, 1.1, 18, 5.5],
      },
    },
    // Minor residential streets
    {
      id: 'ofm-road-minor-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12.5,
      filter: ['==', ['get', 'class'], 'minor'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.minorCasing,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12.5, 1.8, 18, 13],
      },
    },
    {
      id: 'ofm-road-minor',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12.5,
      filter: ['==', ['get', 'class'], 'minor'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.minor,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12.5, 1.1, 18, 10.5],
      },
    },
    // Secondary & tertiary streets
    {
      id: 'ofm-road-secondary-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 10,
      filter: ['in', ['get', 'class'], ['literal', ['secondary', 'tertiary']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.secondaryCasing,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 10, 1.8, 18, 19],
      },
    },
    {
      id: 'ofm-road-secondary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 10,
      filter: ['in', ['get', 'class'], ['literal', ['secondary', 'tertiary']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.secondary,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 10, 1.1, 18, 16],
      },
    },
    // Primary & trunk avenues (Yandex signature warm yellow)
    {
      id: 'ofm-road-primary-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 8,
      filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.primaryCasing,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 8, 1.8, 18, 25],
      },
    },
    {
      id: 'ofm-road-primary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 8,
      filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.primary,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 8, 1.1, 18, 21],
      },
    },
    // Motorways & MKAD (Yandex amber-gold)
    {
      id: 'ofm-road-motorway-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 6,
      filter: ['==', ['get', 'class'], 'motorway'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.motorwayCasing,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 6, 1.8, 18, 29],
      },
    },
    {
      id: 'ofm-road-motorway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 6,
      filter: ['==', ['get', 'class'], 'motorway'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.motorway,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 6, 1.1, 18, 25],
      },
    },
    // Railways & Tram tracks
    {
      id: 'ofm-rail',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 11,
      filter: ['==', ['get', 'class'], 'rail'],
      paint: {
        'line-color': p.rail,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.9, 16, 2],
      },
    },
    {
      id: 'ofm-rail-dash',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['==', ['get', 'class'], 'rail'],
      paint: {
        'line-color': p.bg,
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 1.4],
        'line-dasharray': [3, 3],
      },
    },
    {
      id: 'ofm-tram-rail',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12.5,
      filter: ['==', ['get', 'class'], 'transit'],
      paint: {
        'line-color': p.tramRail,
        'line-width': ['interpolate', ['linear'], ['zoom'], 12.5, 0.9, 16, 1.6],
        'line-opacity': 0.55,
      },
    },
  ];

  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': p.bg } },
    {
      id: 'ofm-landuse-residential',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['==', ['get', 'class'], 'residential'],
      paint: { 'fill-color': p.residential },
    },
    {
      id: 'ofm-landuse-industrial',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['in', ['get', 'class'], ['literal', ['industrial', 'commercial', 'railway']]],
      paint: { 'fill-color': p.industrial },
    },
    {
      id: 'ofm-landuse-hospital',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['==', ['get', 'class'], 'hospital'],
      paint: { 'fill-color': p.hospital },
    },
    {
      id: 'ofm-landuse-school',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['in', ['get', 'class'], ['literal', ['school', 'university', 'college']]],
      paint: { 'fill-color': p.school },
    },
    {
      id: 'ofm-landcover-grass',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['grass', 'wetland']]],
      paint: { 'fill-color': p.grass },
    },
    {
      id: 'ofm-park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'park',
      paint: { 'fill-color': p.park },
    },
    {
      id: 'ofm-landcover-wood',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest']]],
      paint: { 'fill-color': p.wood, 'fill-opacity': 0.85 },
    },
    {
      id: 'ofm-landuse-pitch',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['in', ['get', 'class'], ['literal', ['pitch', 'stadium', 'playground']]],
      paint: { 'fill-color': p.pitch },
    },
    {
      id: 'ofm-waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: {
        'line-color': p.water,
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 15, 4.5],
      },
    },
    {
      id: 'ofm-water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': p.water },
    },
    {
      id: 'ofm-boundary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['<=', ['get', 'admin_level'], 4],
      paint: {
        'line-color': p.boundary,
        'line-width': 1.2,
        'line-dasharray': [4, 3],
      },
    },
    // Crisp Yandex-style architectural building footprints + subtle outlines
    {
      id: 'ofm-building',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 12.8,
      paint: {
        'fill-color': p.building,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 12.8, 0, 13.6, 0.55, 14.5, 0.96],
      },
    },
    {
      id: 'ofm-building-outline',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 14,
      paint: {
        'line-color': p.buildingOutline,
        'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 17, 1.1],
      },
    },
    ...roadLayers,
    ...buildOverlayLabelLayers({
      isSatellite: false,
      palette: p,
      showStreetNames,
      showHouseNumbers,
    }),
  ];

  return {
    version: 8,
    name: theme === 'dark' ? 'Схема (тёмная)' : 'Схема (светлая)',
    glyphs: MAP_GLYPHS_URL,
    sources: {
      openmaptiles: {
        type: 'vector',
        url: OPENFREEMAP_SOURCE_URL,
      },
    },
    layers,
  };
}

const ESRI_WORLD_IMAGERY_BASE =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/';
const ESRI_PLACEHOLDER_BYTES = 2521;
const ESRI_PLACEHOLDER_ETAG = '"vvvvvvvvvvvvf"';

let summerProtocolRegistered = false;

function isEsriPlaceholderResponse(resp: Response): boolean {
  return (
    resp.status === 404 ||
    resp.headers.get('etag') === ESRI_PLACEHOLDER_ETAG ||
    resp.headers.get('content-length') === String(ESRI_PLACEHOLDER_BYTES)
  );
}

async function fetchRealEsriTile(
  z: number,
  y: number,
  x: number,
  signal?: AbortSignal
): Promise<ArrayBuffer | null> {
  const url = `${ESRI_WORLD_IMAGERY_BASE}${z}/${y}/${x}`;
  const resp = await fetch(url, signal ? { signal } : undefined);
  if (isEsriPlaceholderResponse(resp)) return null;
  if (!resp.ok) {
    throw new Error(`Esri tile HTTP ${resp.status}`);
  }
  const buf = await resp.arrayBuffer();
  if (buf.byteLength === ESRI_PLACEHOLDER_BYTES) return null;
  return buf;
}

async function cropQuadrantTile(
  parentBuf: ArrayBuffer,
  qx: number,
  qy: number
): Promise<ArrayBuffer | null> {
  if (typeof createImageBitmap !== 'function') return null;
  const bmp = await createImageBitmap(new Blob([parentBuf], { type: 'image/jpeg' }));
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(256, 256);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, qx, qy, 128, 128, 0, 0, 256, 256);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      return await blob.arrayBuffer();
    }
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, qx, qy, 128, 128, 0, 0, 256, 256);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.92)
      );
      if (!blob) return null;
      return await blob.arrayBuffer();
    }
    return null;
  } finally {
    bmp.close();
  }
}

/**
 * Registers the `esri-summer://` MapLibre protocol that fetches crisp summer Esri World Imagery
 * up to z19 (via normal CORS fetch so the PWA Service Worker caches every real tile) and seamlessly
 * crops the matching z18 parent quadrant whenever Esri returns its 2521-byte gray placeholder tile,
 * preventing blank holes in regions where z19 isn't published (especially in HiDPI tileSize: 128 mode).
 */
export function registerSummerSatelliteProtocol(maplibregl: {
  addProtocol: (
    protocol: string,
    loadFn: (
      params: { url: string },
      abortController: AbortController
    ) => Promise<{ data: ArrayBuffer }>
  ) => void;
}): void {
  if (summerProtocolRegistered) return;
  summerProtocolRegistered = true;

  const inFlightParents = new Map<string, Promise<ArrayBuffer | null>>();

  const getParentTile = (z: number, y: number, x: number): Promise<ArrayBuffer | null> => {
    const key = `${z}/${y}/${x}`;
    const existing = inFlightParents.get(key);
    if (existing) return existing;
    const p = fetchRealEsriTile(z, y, x).finally(() => {
      inFlightParents.delete(key);
    });
    inFlightParents.set(key, p);
    return p;
  };

  maplibregl.addProtocol('esri-summer', async (params, abortController) => {
    const tilePath = params.url.replace(/^esri-summer:\/\/tile\//, '');
    const parts = tilePath.split('/').map(Number);
    const [z, y, x] = parts;

    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
      throw Object.assign(new Error(`Invalid Esri tile path: ${tilePath}`), { status: 404 });
    }

    const buf = await fetchRealEsriTile(z, y, x, abortController.signal);
    if (buf) {
      return { data: buf };
    }

    if (z >= 19) {
      const parentBuf = await getParentTile(z - 1, Math.floor(y / 2), Math.floor(x / 2));
      if (abortController.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (parentBuf) {
        const qx = (x % 2) * 128;
        const qy = (y % 2) * 128;
        const cropped = await cropQuadrantTile(parentBuf, qx, qy);
        if (cropped) {
          return { data: cropped };
        }
      }
    }

    throw Object.assign(new Error('Esri placeholder tile'), { status: 404 });
  });
}

/**
 * Pure summer high-resolution satellite imagery (Esri World Imagery unlocked to z19 in Minsk/Brest
 * with seamless z18 quadrant fallback elsewhere) paired with:
 *  - Earth-toned vector backdrop underneath (prevents square-tile popping!)
 *  - Clean OpenFreeMap vector overlay on top (ONLY street names + optional house numbers + districts;
 *    ZERO third-party bus stops, ZERO POI clutter, ZERO watermarks).
 */
export function buildSatelliteStyle(
  _provider: SatelliteProvider,
  theme: ResolvedTheme,
  showStreetNames: boolean,
  showHouseNumbers: boolean
): StyleSpecification {
  const satTiles = ['esri-summer://tile/{z}/{y}/{x}'];

  // HiDPI Retina (tileSize: 128) fetches 256px tiles one zoom deeper (z19 active from ~16.5);
  // esri-summer:// seamlessly crops z18 parent quadrants where Esri hasn't published z19.
  const satMaxZoom = 19;
  const p = theme === 'dark' ? YANDEX_DARK : YANDEX_LIGHT;

  const layers: LayerSpecification[] = [
    ...buildSatelliteUnderlayLayers(),
    {
      id: 'sat-layer',
      type: 'raster',
      source: 'sat-tiles',
      paint: {
        'raster-fade-duration': 420,
        'raster-brightness-max': theme === 'dark' ? 0.88 : 1.0,
      },
    },
    ...buildOverlayLabelLayers({
      isSatellite: true,
      palette: p,
      showStreetNames,
      showHouseNumbers,
    }),
  ];

  return {
    version: 8,
    name: 'Спутник (Лето HD)',
    glyphs: MAP_GLYPHS_URL,
    sources: {
      openmaptiles: {
        type: 'vector',
        url: OPENFREEMAP_SOURCE_URL,
      },
      'sat-tiles': {
        type: 'raster',
        tiles: satTiles,
        tileSize: 128,
        maxzoom: satMaxZoom,
      },
    },
    layers,
  };
}

export function getMapStyleForSettings(
  baseMode: MapBaseMode,
  satelliteProvider: SatelliteProvider,
  theme: ResolvedTheme,
  showStreetNames: boolean,
  showHouseNumbers: boolean
): StyleSpecification {
  if (baseMode === 'scheme') {
    return buildSchemeStyle(theme, showStreetNames, showHouseNumbers);
  }
  return buildSatelliteStyle(satelliteProvider, theme, showStreetNames, showHouseNumbers);
}
