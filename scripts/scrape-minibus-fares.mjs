#!/usr/bin/env node
/**
 * Scrapes Belarus minibus (маршрутки) fare data from WikiRoutes + official statutory
 * suburban per-km rates from minsktrans.by / minoblavtotrans.by, merges manual
 * verified overrides from scripts/minibus-fares-overrides.json, and writes
 * public/data/minibus-fares.json.
 *
 * Zero external dependencies (Node 22+ native fetch).
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OVERRIDES_PATH = resolve(__dirname, 'minibus-fares-overrides.json');
const OUT_PATH = resolve(ROOT, 'public/data/minibus-fares.json');

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CITIES = [
  'minsk',
  'brest',
  'grodno',
  'gomel',
  'vitebsk',
  'mogilev',
  'baranovichi',
  'borisov',
  'pinsk',
  'orsha',
  'mozyr',
  'lida',
  'soligorsk',
  'molodechno',
];

function decodeHtmlEntities(str) {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;|&#034;|&#34;/gi, '"')
    .replace(/&#039;|&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeQuotes(str) {
  let out = str;
  out = out.replace(/"([^"]+)"/g, '«$1»');
  return out.trim();
}

/**
 * Normalizes a marshrutka route number to a canonical lookup key:
 * "1064-ТК" -> "1064", "1548Б-ТК" -> "1548б", "15т (Вокзал)" -> "15т".
 */
function normalizeRouteKey(rawLabel) {
  const cleaned = decodeHtmlEntities(rawLabel)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^№\s*/i, '')
    .trim();
  const firstToken = cleaned.split(/\s+/)[0] ?? '';
  const key = firstToken
    .toLowerCase()
    .replace(/[-–—]?(тк|tk|мт|mt)$/i, '')
    .replace(/[-–—]+$/, '')
    .trim();
  if (!key || !/\d/.test(key)) return null;
  return key;
}

function parsePriceValue(rawHtml) {
  const text = decodeHtmlEntities(rawHtml).replace(/,/g, '.');
  const nums = [...text.matchAll(/\d+(?:\.\d{1,2})?/g)]
    .map((m) => Number.parseFloat(m[0]))
    .filter((n) => Number.isFinite(n) && n >= 0.5 && n <= 120);
  if (nums.length === 0) return null;
  if (nums.length === 1) {
    return { mode: 'flat', min: nums[0], max: nums[0] };
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return { mode: min === max ? 'flat' : 'range', min, max };
}

async function fetchText(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function scrapeStatutoryRates() {
  const fallback = {
    currency: 'BYN',
    expressPerKm: 0.17,
    fastPerKm: 0.16,
    regularPerKm: 0.14,
    source: 'minsktrans.by / minoblavtotrans.by',
  };
  try {
    const html = await fetchText('https://minsktrans.by/oplata-proezda/tarify/');
    const text = decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '));
    const regular = text.match(/обычном регулярном сообщении[^0-9]{0,20}(\d+[.,]\d{2})/i);
    const fast = text.match(/скоростном регулярном сообщении[^0-9]{0,20}(\d+[.,]\d{2})/i);
    const express = text.match(/экспрессном регулярном сообщении[^0-9]{0,20}(\d+[.,]\d{2})/i);
    return {
      currency: 'BYN',
      expressPerKm: express ? Number.parseFloat(express[1].replace(',', '.')) : fallback.expressPerKm,
      fastPerKm: fast ? Number.parseFloat(fast[1].replace(',', '.')) : fallback.fastPerKm,
      regularPerKm: regular ? Number.parseFloat(regular[1].replace(',', '.')) : fallback.regularPerKm,
      source: 'minsktrans.by / minoblavtotrans.by',
    };
  } catch (err) {
    console.warn('[statutory] fallback used:', err.message);
    return fallback;
  }
}

function extractMinibusCatalogLinks(html, city) {
  const headerRe = /<span class="typeHeader-name">([^<]+)<\/span>/gi;
  const headers = [];
  let m;
  while ((m = headerRe.exec(html)) !== null) {
    headers.push({ name: m[1].trim(), idx: m.index });
  }
  const mbIdx = headers.findIndex((h) => /маршрутк/i.test(h.name));
  if (mbIdx === -1) return [];
  const start = headers[mbIdx].idx;
  const end = mbIdx + 1 < headers.length ? headers[mbIdx + 1].idx : html.length;
  const slice = html.slice(start, end);

  const linkRe = new RegExp(`href="(/${city}\\?routes=(\\d+))"[^>]*>\\s*([^<]+?)\\s*<`, 'gi');
  const seen = new Set();
  const out = [];
  while ((m = linkRe.exec(slice)) !== null) {
    const [, path, routeId, label] = m;
    const key = normalizeRouteKey(label);
    if (!key || seen.has(routeId)) continue;
    seen.add(routeId);
    out.push({ routeId, path, key, label: decodeHtmlEntities(label) });
  }
  return out;
}

async function scrapeRoutePage(city, item) {
  const url = `https://ru.wikiroutes.info${item.path}`;
  try {
    const html = await fetchText(url, 10000);
    const priceMatch = html.match(/class="[^"]*wr-route-price-value[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const price = priceMatch ? parsePriceValue(priceMatch[1]) : null;
    if (!price) return null;

    const carrierBlock = html.match(/class="[^"]*wr-route-agency-list[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    let carrier;
    if (carrierBlock) {
      const names = [...carrierBlock[1].matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)]
        .map((x) => normalizeQuotes(decodeHtmlEntities(x[1])))
        .filter(Boolean);
      if (names.length > 0) {
        carrier = [...new Set(names)].slice(0, 2).join(', ');
      }
    }

    return {
      key: item.key,
      entry: {
        mode: price.mode,
        min: price.min,
        max: price.max,
        ...(carrier ? { carrier } : {}),
        source: 'wikiroutes',
        url,
      },
    };
  } catch {
    return null;
  }
}

async function runPool(items, concurrency, worker) {
  const results = Array.from({ length: items.length });
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

async function loadOverrides() {
  try {
    const raw = await readFile(OVERRIDES_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function main() {
  const statutory = await scrapeStatutoryRates();
  console.log('[statutory]', statutory);

  const routesByCity = {};
  let totalRoutes = 0;

  for (const city of CITIES) {
    try {
      const html = await fetchText(`https://ru.wikiroutes.info/${city}/catalog`, 12000);
      const links = extractMinibusCatalogLinks(html, city);
      if (links.length === 0) continue;

      const parsed = await runPool(links, 6, (item) => scrapeRoutePage(city, item));
      const cityMap = {};
      for (const row of parsed) {
        if (!row) continue;
        // Prefer flat or wider range if duplicate route key exists
        const prev = cityMap[row.key];
        if (!prev || row.entry.max > prev.max) {
          cityMap[row.key] = row.entry;
        }
      }
      const count = Object.keys(cityMap).length;
      if (count > 0) {
        routesByCity[city] = cityMap;
        totalRoutes += count;
      }
      console.log(`[${city}] catalog=${links.length}, priced=${count}`);
    } catch (err) {
      console.warn(`[${city}] skipped:`, err.message);
    }
  }

  // Merge verified manual overrides (always win over scraped data)
  const overrides = await loadOverrides();
  for (const [city, cityOverrides] of Object.entries(overrides)) {
    if (!cityOverrides || typeof cityOverrides !== 'object' || city.startsWith('_')) continue;
    routesByCity[city] = {
      ...routesByCity[city],
      ...cityOverrides,
    };
  }

  const output = {
    updatedAt: new Date().toISOString().slice(0, 10),
    statutory,
    routes: routesByCity,
  };

  await mkdir(dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`Done: wrote ${totalRoutes} scraped routes (+ overrides) to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
