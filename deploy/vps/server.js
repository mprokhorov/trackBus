import http from 'node:http';
import { RAIL_METHODS, RailError, handleRailMethod } from './rail.js';

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'https://track-bus-seven.vercel.app';
const ALLOWED_ORIGINS = new Set([
  ALLOWED_ORIGIN,
  'https://track-bus-seven.vercel.app',
  'https://mprokhorov.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:4179',
  'trackbus://localhost',
]);
const ALLOWED_METHODS = new Set([
  'GetMap', 'GetStops', 'GetRectangleRoutes', 'GetVehiclePosition',
  'GetRectangleVehicles', 'GetRectangleClusterVehicles', 'GetOptimumRoutes',
  'GetTopologyRoutes', 'GetOptimumRoutesWithStopNames', 'GetRouteTrack',
  'GetRouteStops', 'GetScoreboard', 'GetStopRouts', 'GetSchedule',
  'GetStopSchedule', 'GetRouteVehicles', 'GetStopInfo', 'Search',
]);
const CACHE_TTL_MS = {
  GetRouteTrack: 6 * 60 * 60_000,
  GetRouteStops: 6 * 60 * 60_000,
  GetSchedule: 6 * 60 * 60_000,
  GetStopSchedule: 6 * 60 * 60_000,
  GetStopInfo: 6 * 60 * 60_000,
  GetStopRouts: 10 * 60_000,
  GetStops: 5 * 60_000,
  GetRectangleRoutes: 5 * 60_000,
  GetScoreboard: 5_000,
  GetRouteVehicles: 2_000,
  GetRectangleVehicles: 2_000,
  GetVehiclePosition: 2_000,
};

const responseCache = new Map();
const pendingRequests = new Map();
const requestRates = new Map();

function getCorsHeaders(req) {
  const origin = req?.headers?.origin;
  const allowOrigin = origin && ALLOWED_ORIGINS.has(origin) ? origin : ALLOWED_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept-Language',
    Vary: 'Origin',
  };
}

function sendJson(req, res, status, payload) {
  res.writeHead(status, {
    ...getCorsHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function isRateLimited(ip) {
  const now = Date.now();
  const current = requestRates.get(ip);
  if (!current || now - current.startedAt >= 10_000) {
    requestRates.set(ip, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > 120;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of responseCache) {
    if (entry.expiresAt <= now) responseCache.delete(key);
  }
  for (const [ip, entry] of requestRates) {
    if (now - entry.startedAt >= 10_000) requestRates.delete(ip);
  }
}, 60_000).unref();

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error('Request body is too large');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function loadUpstream(method, body, language) {
  let upstream;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      upstream = await fetch(`https://transport-by.app/api/${method}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': language,
          Origin: 'https://transport-by.app',
          Referer: 'https://transport-by.app/maps',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
          'Sec-Fetch-Dest': 'empty',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Site': 'same-origin',
        },
        body,
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
      if (upstream.ok || attempt === 2 || ![502, 503, 504].includes(upstream.status)) break;
    } catch (error) {
      if (attempt === 2) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
  }
  return {
    status: upstream.status,
    contentType: upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
    body: Buffer.from(await upstream.arrayBuffer()),
  };
}

function sendUpstream(req, res, result, cacheState) {
  res.writeHead(result.status, {
    ...getCorsHeaders(req),
    'Content-Type': result.contentType,
    'Cache-Control': 'no-store',
    'X-Relay-Cache': cacheState,
  });
  res.end(result.body);
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    sendJson(req, res, 200, { ok: true });
    return;
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, getCorsHeaders(req));
    res.end();
    return;
  }

  const match = req.url?.match(/^\/api\/([A-Za-z]+)\/?$/);
  const method = match?.[1];
  const isRail = Boolean(method && RAIL_METHODS.has(method));
  if (req.method !== 'POST' || !method || (!ALLOWED_METHODS.has(method) && !isRail)) {
    sendJson(req, res, 404, { error: 'Unknown API endpoint' });
    return;
  }
  const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
    .split(',')[0]
    .trim();
  if (isRateLimited(clientIp)) {
    sendJson(req, res, 429, { error: 'Too many requests' });
    return;
  }

  if (isRail) {
    try {
      const rawBody = await readBody(req);
      let parsed = {};
      if (rawBody.length > 0) {
        try {
          parsed = JSON.parse(rawBody.toString('utf8'));
        } catch {
          sendJson(req, res, 400, { error: 'Invalid JSON body' });
          return;
        }
      }
      const data = await handleRailMethod(method, parsed, {
        apiKey: process.env.YANDEX_RASP_API_KEY || '',
        dailyLimit: process.env.RAIL_DAILY_UPSTREAM_LIMIT,
      });
      sendJson(req, res, 200, data);
    } catch (error) {
      if (error instanceof RailError) {
        sendJson(req, res, error.status, { code: error.code, error: error.message });
      } else {
        sendJson(req, res, 502, {
          error: 'Rail API request failed',
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return;
  }

  try {
    const body = await readBody(req);
    const language = req.headers['accept-language'] || 'ru-RU,ru;q=0.9';
    const cacheKey = `${method}\0${language}\0${body.toString('utf8')}`;
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      sendUpstream(req, res, cached, 'HIT');
      return;
    }
    responseCache.delete(cacheKey);

    let pending = pendingRequests.get(cacheKey);
    let cacheState = 'HIT';
    if (!pending) {
      pending = loadUpstream(method, body, language);
      pendingRequests.set(cacheKey, pending);
      cacheState = 'MISS';
    }

    try {
      const result = await pending;
      const ttl = CACHE_TTL_MS[method] || 0;
      if (result.status >= 200 && result.status < 300 && ttl > 0) {
        if (responseCache.size >= 200) responseCache.delete(responseCache.keys().next().value);
        responseCache.set(cacheKey, { ...result, expiresAt: Date.now() + ttl });
      }
      sendUpstream(req, res, result, ttl > 0 ? cacheState : 'BYPASS');
    } finally {
      pendingRequests.delete(cacheKey);
    }
  } catch (error) {
    sendJson(req, res, 502, {
      error: 'Upstream transport-by.app request failed',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`trackBus API relay listening on ${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
