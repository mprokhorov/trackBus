import type { StyleSpecification } from 'maplibre-gl';
import type { MapBaseMode, SatelliteProvider } from '../types/transport';

/**
 * Fast retina road map scheme rendered on MapLibre GL WebGL canvas.
 * MapLibre retains parent-zoom tiles in GPU memory while zooming/panning,
 * eliminating white-square flicker, while 4 HTTP/2 shards + Service Worker
 * cache ensure instant loading across Minsk and all of Belarus.
 */
export function buildSchemeStyle(): StyleSpecification {
  return {
    version: 8,
    name: 'Схема (Беларусь)',
    sources: {
      'scheme-tiles': {
        type: 'raster',
        tiles: [
          'https://mt0.google.com/vt/lyrs=m&hl=ru&scale=2&x={x}&y={y}&z={z}',
          'https://mt1.google.com/vt/lyrs=m&hl=ru&scale=2&x={x}&y={y}&z={z}',
          'https://mt2.google.com/vt/lyrs=m&hl=ru&scale=2&x={x}&y={y}&z={z}',
          'https://mt3.google.com/vt/lyrs=m&hl=ru&scale=2&x={x}&y={y}&z={z}',
        ],
        tileSize: 256,
        maxzoom: 20,
        attribution: 'Map data © Google',
      },
    },
    layers: [
      {
        id: 'scheme-layer',
        type: 'raster',
        source: 'scheme-tiles',
        paint: {
          'raster-fade-duration': 80,
        },
      },
    ],
  };
}

/**
 * High-resolution satellite styles:
 *  - 'esri' (default): Lush snow-free summer Maxar/Esri imagery across Belarus,
 *    optionally paired with crisp Cyrillic transparent street/house labels (lyrs=h).
 *  - 'google': Google Satellite / Hybrid (lyrs=s / lyrs=y).
 */
export function buildSatelliteStyle(
  provider: SatelliteProvider,
  showLabels: boolean
): StyleSpecification {
  if (provider === 'google') {
    const lyrs = showLabels ? 'y' : 's';
    return {
      version: 8,
      name: showLabels ? 'Google Hybrid' : 'Google Satellite',
      sources: {
        'sat-tiles': {
          type: 'raster',
          tiles: [
            `https://mt0.google.com/vt/lyrs=${lyrs}&hl=ru&scale=2&x={x}&y={y}&z={z}`,
            `https://mt1.google.com/vt/lyrs=${lyrs}&hl=ru&scale=2&x={x}&y={y}&z={z}`,
            `https://mt2.google.com/vt/lyrs=${lyrs}&hl=ru&scale=2&x={x}&y={y}&z={z}`,
            `https://mt3.google.com/vt/lyrs=${lyrs}&hl=ru&scale=2&x={x}&y={y}&z={z}`,
          ],
          tileSize: 256,
          maxzoom: 20,
          attribution: 'Satellite imagery © Google',
        },
      },
      layers: [
        {
          id: 'sat-layer',
          type: 'raster',
          source: 'sat-tiles',
          paint: {
            'raster-fade-duration': 100,
          },
        },
      ],
    };
  }

  // Esri World Imagery (summer snow-free Minsk/Belarus imagery)
  // + transparent Cyrillic street/house/metro overlay when labels are enabled
  const sources: StyleSpecification['sources'] = {
    'sat-tiles': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
  };

  const layers: StyleSpecification['layers'] = [
    {
      id: 'sat-layer',
      type: 'raster',
      source: 'sat-tiles',
      paint: {
        'raster-fade-duration': 100,
      },
    },
  ];

  if (showLabels) {
    sources['labels-tiles'] = {
      type: 'raster',
      tiles: [
        'https://mt0.google.com/vt/lyrs=h&hl=ru&scale=2&x={x}&y={y}&z={z}',
        'https://mt1.google.com/vt/lyrs=h&hl=ru&scale=2&x={x}&y={y}&z={z}',
        'https://mt2.google.com/vt/lyrs=h&hl=ru&scale=2&x={x}&y={y}&z={z}',
        'https://mt3.google.com/vt/lyrs=h&hl=ru&scale=2&x={x}&y={y}&z={z}',
      ],
      tileSize: 256,
      maxzoom: 20,
      attribution: 'Labels © Google',
    };
    layers.push({
      id: 'labels-layer',
      type: 'raster',
      source: 'labels-tiles',
      paint: {
        'raster-fade-duration': 80,
      },
    });
  }

  return {
    version: 8,
    name: showLabels ? 'Esri Летняя + Подписи' : 'Esri Летняя',
    sources,
    layers,
  };
}

export function getMapStyleForSettings(
  baseMode: MapBaseMode,
  satelliteProvider: SatelliteProvider,
  satelliteLabels: boolean
): StyleSpecification {
  if (baseMode === 'scheme') {
    return buildSchemeStyle();
  }
  return buildSatelliteStyle(satelliteProvider, satelliteLabels);
}
