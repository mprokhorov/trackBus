#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

function arg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
}

const version = arg('version', '1.0.0');
const buildVersion = arg('build', '1');
const size = Number(arg('size', '0')) || 0;
const date = arg('date', new Date().toISOString());
const sha = arg('sha', '');
const notes =
  arg('notes', '') ||
  `Автоматическая сборка trackBus #${buildVersion}${sha ? ` (${sha.slice(0, 7)})` : ''}. 120 Гц ProMotion, нативный Taptic Engine, CoreLocation и HTTP/2 без CORS.`;
const outPath = arg('out', 'sidestore.json');

const source = {
  name: 'trackBus',
  subtitle: 'Общественный транспорт Беларуси',
  description: 'Официальный источник SideStore / AltStore для приложения trackBus.',
  iconURL: 'https://mprokhorov.github.io/trackBus/icons/icon-512.png',
  headerURL: 'https://mprokhorov.github.io/trackBus/icons/icon-maskable-512.png',
  website: 'https://mprokhorov.github.io/trackBus/',
  tintColor: '#126DF7',
  featuredApps: ['by.mprokhorov.trackbus'],
  apps: [
    {
      name: 'trackBus',
      bundleIdentifier: 'by.mprokhorov.trackbus',
      developerName: 'Mikhail Prokhorov',
      subtitle: 'Транспорт Беларуси в реальном времени',
      localizedDescription:
        'Быстрая карта общественного транспорта Беларуси: автобусы, троллейбусы, трамваи, маршрутки, метро и электрички БЖД в реальном времени. Поддержка 120 Гц ProMotion, нативного Taptic Engine, CoreLocation и летнего спутника.',
      iconURL: 'https://mprokhorov.github.io/trackBus/icons/icon-512.png',
      tintColor: '#126DF7',
      category: 'navigation',
      versions: [
        {
          version,
          buildVersion: String(buildVersion),
          date,
          localizedDescription: notes,
          downloadURL:
            'https://github.com/mprokhorov/trackBus/releases/download/ios-latest/trackBus-ios.ipa',
          size,
          minOSVersion: '16.0',
        },
      ],
      appPermissions: {
        entitlements: [],
        privacy: {
          NSLocationWhenInUseUsageDescription:
            'Геолокация нужна, чтобы показать ваше местоположение и ближайшие остановки транспорта на карте.',
        },
      },
    },
  ],
  news: [],
};

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(source, null, 2)}\n`, 'utf8');
console.log(`Wrote ${outPath} (version=${version}, build=${buildVersion}, size=${size})`);
