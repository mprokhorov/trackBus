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
    let upstream;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        upstream = await fetch(`https://transport-by.app/api/${method}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': req.headers['accept-language'] || 'ru-RU,ru;q=0.9',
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

    const contentType = upstream.headers.get('Content-Type') || 'application/json; charset=utf-8';
    res.writeHead(upstream.status, {
      ...CORS_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    sendJson(res, 502, {
      error: 'Upstream transport-by.app request failed',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}
