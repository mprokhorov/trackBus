// Cloudflare Pages Function: /api/:method -> https://transport-by.app/api/:method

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

const STATIC_CACHE_METHODS = new Set([
  'GetRouteTrack',
  'GetRouteStops',
  'GetSchedule',
  'GetStopSchedule',
  'GetStopInfo',
]);

interface Env {}

interface PagesContext {
  request: Request;
  params: { method?: string };
  env: Env;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept-Language',
};

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const method = context.params.method;
  if (!method || !ALLOWED_METHODS.has(method)) {
    return new Response(JSON.stringify({ error: 'Unknown API method' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
    });
  }

  const body = await context.request.text();
  const lang = context.request.headers.get('Accept-Language') || 'ru-RU,ru;q=0.9';

  try {
    const upstream = await fetch(`https://transport-by.app/api/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': lang,
        Origin: 'https://transport-by.app',
        Referer: 'https://transport-by.app/maps',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
      },
      body,
    });

    const contentType = upstream.headers.get('Content-Type') || 'application/json; charset=utf-8';
    const cacheHeader = STATIC_CACHE_METHODS.has(method)
      ? 'public, max-age=180'
      : 'no-store';

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': cacheHeader,
        ...CORS_HEADERS,
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: 'Upstream transport-by.app request failed',
        detail: err instanceof Error ? err.message : String(err),
      }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      }
    );
  }
}
