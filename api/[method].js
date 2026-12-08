// Vercel Node.js Function: /api/:method -> https://transport-by.app/api/:method
// This intentionally uses a different egress provider than the Cloudflare Pages Function.

export const config = {
  regions: ['cdg1'],
  maxDuration: 30,
};

const ALLOWED_METHODS = new Set([
  'GetMap',
  'GetStops',
  'GetRectangleRoutes',
  'GetVehiclePosition',
  'GetRectangleVehicles',
  'GetRectangleClusterVehicles',
  'GetOptimumRoutes',
  'GetTopologyRoutes',
  'GetOptimumRoutesWithStopNames',
  'GetRouteTrack',
  'GetRouteStops',
  'GetScoreboard',
  'GetStopRouts',
  'GetSchedule',
  'GetStopSchedule',
  'GetRouteVehicles',
  'GetStopInfo',
  'Search',
]);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept-Language',
};

// Shared per-instance cache and request coalescing reduce upstream load and avoid
// triggering its network-level rate limits when several clients request the same data.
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

function sendJson(res, status, payload) {
  res.writeHead(status, {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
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

export default async function handler(req, res) {
  Object.entries(CORS_HEADERS).forEach(([name, value]) => res.setHeader(name, value));

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const method = req.query?.method;
  if (typeof method !== 'string' || !ALLOWED_METHODS.has(method)) {
    sendJson(res, 400, { error: 'Unknown API method' });
    return;
  }

  try {
    const body = await readBody(req);
    const language = req.headers['accept-language'] || 'ru-RU,ru;q=0.9';
    const cacheKey = `${method}\0${language}\0${body.toString('utf8')}`;
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.writeHead(cached.status, {
        ...CORS_HEADERS,
        'Content-Type': cached.contentType,
        'Cache-Control': 'no-store',
      });
      res.end(cached.body);
      return;
    }
    responseCache.delete(cacheKey);

    let pending = pendingRequests.get(cacheKey);
    if (!pending) {
      pending = loadUpstream(method, body, language);
      pendingRequests.set(cacheKey, pending);
    }

    try {
      const result = await pending;
      const ttl = CACHE_TTL_MS[method] || 0;
      if (result.status >= 200 && result.status < 300 && ttl > 0) {
        if (responseCache.size >= 200) responseCache.delete(responseCache.keys().next().value);
        responseCache.set(cacheKey, { ...result, expiresAt: Date.now() + ttl });
      }
      res.writeHead(result.status, {
        ...CORS_HEADERS,
        'Content-Type': result.contentType,
        'Cache-Control': 'no-store',
      });
      res.end(result.body);
    } finally {
      pendingRequests.delete(cacheKey);
    }
  } catch (error) {
    sendJson(res, 502, {
      error: 'Upstream transport-by.app request failed',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}
