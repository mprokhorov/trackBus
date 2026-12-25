// Vercel Node.js Function: /api/:method -> https://transport-by.app/api/:method
// Uses native HTTP/2 gRPC on port 1444 for GetRectangleVehicles with REST fallback.

import http2 from 'node:http2';
import zlib from 'node:zlib';

const GRPC_UPSTREAM_ORIGIN = 'https://transport-by.app:1444';
const GRPC_RECTANGLE_VEHICLES_PATH = '/v1.AvmMobile/GetRectangleVehicles';
const GRPC_TIMEOUT_MS = 8_000;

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

let grpcSession = null;

function resetGrpcSession(target) {
  const toDestroy = target ?? grpcSession;
  if (!target || grpcSession === target) {
    grpcSession = null;
  }
  if (toDestroy && !toDestroy.destroyed) {
    try {
      toDestroy.destroy();
    } catch {
      // ignore destroy errors
    }
  }
}

function getGrpcSession() {
  if (!grpcSession || grpcSession.closed || grpcSession.destroyed) {
    const session = http2.connect(GRPC_UPSTREAM_ORIGIN);
    session.on('error', () => resetGrpcSession(session));
    session.on('goaway', () => resetGrpcSession(session));
    session.on('close', () => {
      if (grpcSession === session) grpcSession = null;
    });
    session.unref();
    grpcSession = session;
  }
  return grpcSession;
}

function encodeVarint(n) {
  const out = [];
  let v = BigInt(n);
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function encodeDoubleField(tag, value) {
  const b = Buffer.allocUnsafe(9);
  b[0] = (tag << 3) | 1;
  b.writeDoubleLE(value, 1);
  return b;
}

function encodeLengthField(tag, buf) {
  return Buffer.concat([encodeVarint((tag << 3) | 2), encodeVarint(buf.length), buf]);
}

function encodeRectangleInfo(p1, p2) {
  const b1 = Buffer.concat([encodeDoubleField(1, p1.Latitude), encodeDoubleField(2, p1.Longitude)]);
  const b2 = Buffer.concat([encodeDoubleField(1, p2.Latitude), encodeDoubleField(2, p2.Longitude)]);
  return Buffer.concat([encodeLengthField(1, b1), encodeLengthField(2, b2)]);
}

function decodeVarint(buf, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.length && shift < 70n) {
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [result, pos];
    shift += 7n;
  }
  return null;
}

function decodeProtoFields(buf) {
  const fields = new Map();
  let pos = 0;
  while (pos < buf.length) {
    const keyRes = decodeVarint(buf, pos);
    if (!keyRes) break;
    const [key, nextPos] = keyRes;
    pos = nextPos;
    const tag = Number(key >> 3n);
    const wireType = Number(key & 7n);
    if (wireType === 0) {
      const valRes = decodeVarint(buf, pos);
      if (!valRes) break;
      fields.set(tag, valRes[0]);
      pos = valRes[1];
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) break;
      fields.set(tag, buf.readDoubleLE(pos));
      pos += 8;
    } else if (wireType === 2) {
      const lenRes = decodeVarint(buf, pos);
      if (!lenRes) break;
      const len = Number(lenRes[0]);
      pos = lenRes[1];
      if (len < 0 || pos + len > buf.length) break;
      fields.set(tag, buf.subarray(pos, pos + len));
      pos += len;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) break;
      fields.set(tag, buf.readFloatLE(pos));
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function asBigInt(value) {
  return typeof value === 'bigint' ? value : 0n;
}

function asNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function decodeTrackVehicleInfo(buf) {
  const f = decodeProtoFields(buf);
  const ptBuf = f.get(2);
  const pt = Buffer.isBuffer(ptBuf) ? decodeProtoFields(ptBuf) : new Map();
  const numBuf = f.get(6);
  return {
    VehicleId: String(BigInt.asIntN(64, asBigInt(f.get(1)))),
    Point: {
      Latitude: asNumber(pt.get(1)),
      Longitude: asNumber(pt.get(2)),
    },
    Bearing: Number(BigInt.asIntN(32, asBigInt(f.get(3)))),
    Speed: Number(BigInt.asIntN(32, asBigInt(f.get(4)))),
    Type: Number(BigInt.asIntN(32, asBigInt(f.get(5)))),
    Number: Buffer.isBuffer(numBuf) ? numBuf.toString('utf8') : '',
    Equipment: Number(BigInt.asUintN(32, asBigInt(f.get(7)))),
    RouteId: String(BigInt.asIntN(64, asBigInt(f.get(8)))),
    PaymentSystems: Number(BigInt.asIntN(32, asBigInt(f.get(9)))),
    TrafficCategory: Number(BigInt.asIntN(32, asBigInt(f.get(10)))),
    RouteCategory: Number(BigInt.asIntN(32, asBigInt(f.get(11)))),
    Direction: Boolean(asBigInt(f.get(12))),
    TripId: String(BigInt.asIntN(64, asBigInt(f.get(13)))),
    IsTransfer: Boolean(asBigInt(f.get(14))),
  };
}

function parseShortLang(acceptLanguage) {
  const raw = String(acceptLanguage || '').trim();
  if (/^be/i.test(raw)) return 'be';
  if (/^en/i.test(raw)) return 'en';
  return 'ru';
}

function callRectangleVehiclesGrpcOnce(p1, p2, lang) {
  return new Promise((resolve, reject) => {
    let req;
    let settled = false;
    const finishResolve = (val) => {
      if (settled) return;
      settled = true;
      try {
        req?.setTimeout(0);
      } catch {
        // ignore
      }
      resolve(val);
    };
    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      try {
        req?.setTimeout(0);
      } catch {
        // ignore
      }
      reject(err);
    };

    try {
      const session = getGrpcSession();
      const payload = encodeRectangleInfo(p1, p2);
      const frame = Buffer.allocUnsafe(5 + payload.length);
      frame[0] = 0;
      frame.writeUInt32BE(payload.length, 1);
      payload.copy(frame, 5);

      req = session.request({
        ':method': 'POST',
        ':path': GRPC_RECTANGLE_VEHICLES_PATH,
        'content-type': 'application/grpc',
        te: 'trailers',
        'grpc-encoding': 'identity',
        'grpc-accept-encoding': 'identity',
        lang,
        'app-os': 'Android',
        'app-version': '5.8.1',
      });

      const chunks = [];
      let responseHeaders = {};
      let responseTrailers = {};

      req.setTimeout(GRPC_TIMEOUT_MS, () => {
        try {
          req.close(http2.constants.NGHTTP2_CANCEL);
        } catch {
          // ignore
        }
        finishReject(new Error('gRPC GetRectangleVehicles timed out'));
      });

      req.on('response', (headers) => {
        responseHeaders = headers;
      });
      req.on('trailers', (trailers) => {
        responseTrailers = trailers;
      });
      req.on('data', (chunk) => {
        chunks.push(chunk);
      });
      req.on('error', (err) => {
        finishReject(err);
      });
      req.on('end', () => {
        try {
          const httpStatus = Number(responseHeaders[':status'] || 200);
          const rawGrpcStatus = responseTrailers['grpc-status'] ?? responseHeaders['grpc-status'];
          if (rawGrpcStatus !== undefined && String(rawGrpcStatus) !== '0') {
            const msg = responseTrailers['grpc-message'] || responseHeaders['grpc-message'] || '';
            finishReject(new Error(`gRPC status ${rawGrpcStatus}${msg ? `: ${msg}` : ''}`));
            return;
          }
          if (rawGrpcStatus === undefined && httpStatus !== 200) {
            finishReject(new Error(`gRPC HTTP status ${httpStatus}`));
            return;
          }

          const raw = Buffer.concat(chunks);
          const vehicles = [];
          let pos = 0;
          while (pos + 5 <= raw.length) {
            const flag = raw[pos];
            const len = raw.readUInt32BE(pos + 1);
            pos += 5;
            if (pos + len > raw.length) break;
            let msgBuf = raw.subarray(pos, pos + len);
            pos += len;
            if (flag === 1) {
              msgBuf = zlib.gunzipSync(msgBuf);
            } else if (flag !== 0) {
              throw new Error(`Unsupported gRPC compression flag: ${flag}`);
            }
            vehicles.push(decodeTrackVehicleInfo(msgBuf));
          }

          if (rawGrpcStatus === undefined && vehicles.length === 0 && raw.length > 0) {
            finishReject(new Error('Unexpected non-gRPC response without grpc-status'));
            return;
          }

          const ndjson =
            vehicles.map((v) => JSON.stringify({ result: v })).join('\n') +
            (vehicles.length > 0 ? '\n' : '');
          finishResolve(ndjson);
        } catch (err) {
          finishReject(err);
        }
      });

      req.end(frame);
    } catch (err) {
      finishReject(err);
    }
  });
}

function isValidGeoPoint(pt) {
  return (
    pt &&
    typeof pt === 'object' &&
    typeof pt.Latitude === 'number' &&
    Number.isFinite(pt.Latitude) &&
    typeof pt.Longitude === 'number' &&
    Number.isFinite(pt.Longitude)
  );
}

async function loadRectangleVehiclesGrpc(body, language) {
  let parsed;
  try {
    parsed = JSON.parse(body.toString('utf8'));
  } catch {
    return {
      status: 400,
      contentType: 'application/json; charset=utf-8',
      body: Buffer.from(JSON.stringify({ error: 'Invalid rectangle points' })),
      upstream: 'grpc-1444',
    };
  }
  const p1 = parsed?.Point1;
  const p2 = parsed?.Point2;
  if (!isValidGeoPoint(p1) || !isValidGeoPoint(p2)) {
    return {
      status: 400,
      contentType: 'application/json; charset=utf-8',
      body: Buffer.from(JSON.stringify({ error: 'Invalid rectangle points' })),
      upstream: 'grpc-1444',
    };
  }

  const lang = parseShortLang(language);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ndjson = await callRectangleVehiclesGrpcOnce(p1, p2, lang);
      return {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: Buffer.from(ndjson, 'utf8'),
        upstream: 'grpc-1444',
      };
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        resetGrpcSession();
      }
    }
  }
  throw lastError;
}

async function loadUpstream(method, body, language) {
  if (method === 'GetRectangleVehicles') {
    try {
      return await loadRectangleVehiclesGrpc(body, language);
    } catch (error) {
      console.warn(
        `[vercel-relay] gRPC GetRectangleVehicles failed, falling back to REST: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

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
    upstream: 'rest-443',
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
        'X-Relay-Upstream': cached.upstream || 'rest-443',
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
        'X-Relay-Upstream': result.upstream || 'rest-443',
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
