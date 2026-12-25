// Vercel Node.js Function: /api/:method -> native HTTP/2 gRPC :1444 (with REST :443 fallback)

import http2 from 'node:http2';
import zlib from 'node:zlib';

const GRPC_UPSTREAM_ORIGIN = 'https://transport-by.app:1444';
const GRPC_TIMEOUT_MS = 8_000;
const GRPC_SYNC_TIMEOUT_MS = 20_000;
const PRIORITY_PLACE_IDS = ['100', '613', '200', '300', '400', '500', '700'];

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
  'GetPlaces',
  'GetTripSchedule',
  'GetScoreboardByRoute',
  'GetVehicleTripInfo',
]);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept-Language',
};

const CACHE_TTL_MS = {
  GetPlaces: 30 * 60_000,
  GetRouteTrack: 6 * 60 * 60_000,
  GetRouteStops: 6 * 60 * 60_000,
  GetSchedule: 6 * 60 * 60_000,
  GetStopSchedule: 6 * 60 * 60_000,
  GetTripSchedule: 6 * 60 * 60_000,
  GetStopInfo: 6 * 60 * 60_000,
  GetStopRouts: 10 * 60_000,
  GetStops: 5 * 60_000,
  GetRectangleRoutes: 5 * 60_000,
  GetScoreboard: 5_000,
  GetScoreboardByRoute: 5_000,
  GetVehicleTripInfo: 3_000,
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

// ===== Protobuf Wire Codec =====

function parseBigIntSafe(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0n;
    return BigInt(Math.trunc(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+$/.test(trimmed)) return BigInt(trimmed);
  }
  return 0n;
}

function encodeVarint(n) {
  const out = [];
  let v = BigInt.asUintN(64, parseBigIntSafe(n));
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function encodeIntField(tag, n) {
  const v = parseBigIntSafe(n);
  if (v === 0n) return Buffer.alloc(0);
  return Buffer.concat([encodeVarint((tag << 3) | 0), encodeVarint(v)]);
}

function encodeDoubleField(tag, value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return Buffer.alloc(0);
  const b = Buffer.allocUnsafe(9);
  b[0] = (tag << 3) | 1;
  b.writeDoubleLE(num, 1);
  return b;
}

function encodeLengthField(tag, buf) {
  return Buffer.concat([encodeVarint((tag << 3) | 2), encodeVarint(buf.length), buf]);
}

function encodeStringField(tag, str) {
  if (!str) return Buffer.alloc(0);
  const buf = Buffer.from(String(str), 'utf8');
  if (buf.length === 0) return Buffer.alloc(0);
  return encodeLengthField(tag, buf);
}

function encodePackedVarintField(tag, nums) {
  if (!Array.isArray(nums) || nums.length === 0) return Buffer.alloc(0);
  return encodeLengthField(tag, Buffer.concat(nums.map((n) => encodeVarint(n))));
}

function encodePointInfo(pt) {
  return Buffer.concat([encodeDoubleField(1, pt.Latitude), encodeDoubleField(2, pt.Longitude)]);
}

function encodeRectangleInfo(p1, p2) {
  return Buffer.concat([
    encodeLengthField(1, encodePointInfo(p1)),
    encodeLengthField(2, encodePointInfo(p2)),
  ]);
}

function encodeBoundaryCircle(circle) {
  return Buffer.concat([
    encodeDoubleField(1, circle.Latitude),
    encodeDoubleField(2, circle.Longitude),
    encodeDoubleField(3, circle.Radius),
  ]);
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

function decodeProtoMulti(buf) {
  const fields = new Map();
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) return fields;
  let pos = 0;
  while (pos < buf.length) {
    const keyRes = decodeVarint(buf, pos);
    if (!keyRes) break;
    const [key, nextPos] = keyRes;
    pos = nextPos;
    const tag = Number(key >> 3n);
    const wireType = Number(key & 7n);
    let val;
    if (wireType === 0) {
      const valRes = decodeVarint(buf, pos);
      if (!valRes) break;
      val = valRes[0];
      pos = valRes[1];
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) break;
      val = buf.readDoubleLE(pos);
      pos += 8;
    } else if (wireType === 2) {
      const lenRes = decodeVarint(buf, pos);
      if (!lenRes) break;
      const len = Number(lenRes[0]);
      pos = lenRes[1];
      if (len < 0 || pos + len > buf.length) break;
      val = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) break;
      val = buf.readFloatLE(pos);
      pos += 4;
    } else {
      break;
    }
    let list = fields.get(tag);
    if (!list) {
      list = [];
      fields.set(tag, list);
    }
    list.push(val);
  }
  return fields;
}

function lastBigInt(m, tag) {
  const arr = m.get(tag);
  if (!arr || arr.length === 0) return 0n;
  const v = arr[arr.length - 1];
  return typeof v === 'bigint' ? v : 0n;
}

function firstInt64Str(m, tag) {
  return String(BigInt.asIntN(64, lastBigInt(m, tag)));
}

function firstInt32(m, tag) {
  return Number(BigInt.asIntN(32, lastBigInt(m, tag)));
}

function firstUint32(m, tag) {
  return Number(BigInt.asUintN(32, lastBigInt(m, tag)));
}

function firstBool(m, tag) {
  return lastBigInt(m, tag) !== 0n;
}

function firstDouble(m, tag) {
  const arr = m.get(tag);
  if (!arr || arr.length === 0) return 0;
  const v = arr[arr.length - 1];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function firstBuf(m, tag) {
  const arr = m.get(tag);
  if (!arr || arr.length === 0) return null;
  const v = arr[arr.length - 1];
  return Buffer.isBuffer(v) || v instanceof Uint8Array ? Buffer.from(v) : null;
}

function firstString(m, tag) {
  const b = firstBuf(m, tag);
  return b ? b.toString('utf8') : '';
}

function allBufs(m, tag) {
  const arr = m.get(tag);
  if (!arr) return [];
  const out = [];
  for (const v of arr) {
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) out.push(v);
  }
  return out;
}

function allPackedInt32(m, tag) {
  const arr = m.get(tag);
  if (!arr) return [];
  const out = [];
  for (const v of arr) {
    if (typeof v === 'bigint') {
      out.push(Number(BigInt.asIntN(32, v)));
    } else if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
      let pos = 0;
      while (pos < v.length) {
        const res = decodeVarint(v, pos);
        if (!res) break;
        out.push(Number(BigInt.asIntN(32, res[0])));
        pos = res[1];
      }
    }
  }
  return out;
}

// ===== Message Decoders =====

function decodePointInfo(buf) {
  const m = decodeProtoMulti(buf);
  return { Latitude: firstDouble(m, 1), Longitude: firstDouble(m, 2) };
}

function decodeStopInfo(buf) {
  const m = decodeProtoMulti(buf);
  const ptBuf = firstBuf(m, 3);
  return {
    StopId: firstInt64Str(m, 1),
    StopName: firstString(m, 2),
    Point: ptBuf ? decodePointInfo(ptBuf) : { Latitude: 0, Longitude: 0 },
    Bearing: firstInt32(m, 4),
    StopType: firstInt32(m, 5),
    Address: firstString(m, 6),
    PlaceId: firstInt64Str(m, 9),
  };
}

function decodeRouteInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    RouteId: firstInt64Str(m, 1),
    Type: firstInt32(m, 2),
    Number: firstString(m, 3),
    Direction: firstBool(m, 4),
    StartStopName: firstString(m, 5),
    FinishStopName: firstString(m, 6),
    TrafficCategory: firstInt32(m, 7),
    RouteCategory: firstInt32(m, 8),
  };
}

function decodeTrackVehicleInfo(buf) {
  const m = decodeProtoMulti(buf);
  const ptBuf = firstBuf(m, 2);
  return {
    VehicleId: firstInt64Str(m, 1),
    Point: ptBuf ? decodePointInfo(ptBuf) : { Latitude: 0, Longitude: 0 },
    Bearing: firstInt32(m, 3),
    Speed: firstInt32(m, 4),
    Type: firstInt32(m, 5),
    Number: firstString(m, 6),
    Equipment: firstUint32(m, 7),
    RouteId: firstInt64Str(m, 8),
    PaymentSystems: firstInt32(m, 9),
    TrafficCategory: firstInt32(m, 10),
    RouteCategory: firstInt32(m, 11),
    Direction: firstBool(m, 12),
    TripId: firstInt64Str(m, 13),
    IsTransfer: firstBool(m, 14),
  };
}

function decodeTrackPointInfo(buf) {
  const m = decodeProtoMulti(buf);
  const ptBuf = firstBuf(m, 2);
  return {
    StopId: firstInt64Str(m, 1),
    Point: ptBuf ? decodePointInfo(ptBuf) : { Latitude: 0, Longitude: 0 },
  };
}

function decodeScoreboardRouteInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    Type: firstInt32(m, 1),
    Number: firstString(m, 2),
    EndStop: firstString(m, 3),
    RouteId: firstInt64Str(m, 4),
    Info: allPackedInt32(m, 5),
    IsScheduled1: firstBool(m, 6),
    IsScheduled2: firstBool(m, 7),
    IdVehicle1: firstInt64Str(m, 8),
    IdVehicle2: firstInt64Str(m, 9),
    InfoM: allPackedInt32(m, 10),
    TrafficCategory: firstInt32(m, 11),
    RouteCategory: firstInt32(m, 12),
    Depart: firstString(m, 13),
    Direction: firstBool(m, 14),
  };
}

function decodeScheduleInfo(buf) {
  const m = decodeProtoMulti(buf);
  const idBuf = firstBuf(m, 1);
  const idMap = idBuf ? decodeProtoMulti(idBuf) : new Map();
  return {
    Id: { StopId: firstInt64Str(idMap, 1), RouteId: firstInt64Str(idMap, 2) },
    Items: allBufs(m, 2).map((itemBuf) => {
      const im = decodeProtoMulti(itemBuf);
      return {
        Days: firstString(im, 1),
        Hour: firstString(im, 2),
        Minutes: firstString(im, 3),
        IsDirect: firstBool(im, 4),
        StopIdFirst: firstInt64Str(im, 5),
        StopIdLast: firstInt64Str(im, 6),
        TripId: firstInt64Str(im, 7),
        StopId: firstInt64Str(im, 8),
        StopName: firstString(im, 9),
        Arrivals: firstBool(im, 10),
      };
    }),
    TrafficCategory: firstInt32(m, 3),
    RouteCategory: firstInt32(m, 4),
    StartStopId: firstInt64Str(m, 5),
    StartStopName: firstString(m, 6),
    FinishStopId: firstInt64Str(m, 7),
    FinishStopName: firstString(m, 8),
  };
}

function decodeTripInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    Items: allBufs(m, 1).map((itemBuf) => {
      const im = decodeProtoMulti(itemBuf);
      return {
        Hour: firstString(im, 1),
        Minutes: firstString(im, 2),
        StopId: firstInt64Str(im, 3),
        StopName: firstString(im, 4),
        SortedId: firstInt32(im, 5),
        TargetTime: firstInt64Str(im, 6),
      };
    }),
    StartStopId: firstInt64Str(m, 2),
    StartStopName: firstString(m, 3),
    FinishStopId: firstInt64Str(m, 4),
    FinishStopName: firstString(m, 5),
  };
}

function decodeScoreboardRouteStopInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    StopId: firstInt64Str(m, 1),
    Info: allPackedInt32(m, 2),
    IsScheduled1: firstBool(m, 6),
    IsScheduled2: firstBool(m, 7),
    InfoM: allPackedInt32(m, 10),
    Depart: firstString(m, 11),
  };
}

function decodeVehicleStopsInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    VehicleId: firstInt64Str(m, 1),
    RouteId: firstInt64Str(m, 2),
    StartStopName: firstString(m, 3),
    FinishStopName: firstString(m, 4),
    stopinfo: allBufs(m, 5).map((sb) => {
      const sm = decodeProtoMulti(sb);
      return {
        RouteId: firstInt64Str(sm, 1),
        StopId: firstInt64Str(sm, 2),
        Time: firstInt32(sm, 3),
      };
    }),
    IsFinish: firstBool(m, 6),
    TripId: firstInt64Str(m, 7),
    Bearing: firstInt32(m, 8),
  };
}

function decodePlaceInfo(buf) {
  const m = decodeProtoMulti(buf);
  const ptBuf = firstBuf(m, 7);
  return {
    PlaceId: firstInt64Str(m, 1),
    PlaceName: firstString(m, 2),
    RgnName: firstString(m, 5),
    Country: firstString(m, 6),
    PlaceCenterPoint: ptBuf ? decodePointInfo(ptBuf) : { Latitude: 0, Longitude: 0 },
  };
}

// ===== Generic gRPC Caller =====

function parseShortLang(acceptLanguage) {
  const raw = String(acceptLanguage || '').trim();
  if (/^be/i.test(raw)) return 'be';
  if (/^en/i.test(raw)) return 'en';
  return 'ru';
}

function safeDecodeGrpcMessage(raw) {
  if (!raw) return '';
  try {
    return decodeURIComponent(String(raw));
  } catch {
    return String(raw);
  }
}

function callGrpcOnce(path, payloadBuf, lang, opts = {}) {
  const timeoutMs = opts.timeoutMs || GRPC_TIMEOUT_MS;
  const emptyOnNoData = Boolean(opts.emptyOnNoData);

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
      const payload = payloadBuf || Buffer.alloc(0);
      const frame = Buffer.allocUnsafe(5 + payload.length);
      frame[0] = 0;
      frame.writeUInt32BE(payload.length, 1);
      if (payload.length > 0) payload.copy(frame, 5);

      req = session.request({
        ':method': 'POST',
        ':path': path,
        'content-type': 'application/grpc',
        te: 'trailers',
        'grpc-encoding': 'identity',
        'grpc-accept-encoding': 'identity',
        lang: lang || 'ru',
        'app-os': 'Android',
        'app-version': '5.8.1',
      });

      const chunks = [];
      let responseHeaders = {};
      let responseTrailers = {};

      req.setTimeout(timeoutMs, () => {
        try {
          req.close(http2.constants.NGHTTP2_CANCEL);
        } catch {
          // ignore
        }
        finishReject(new Error(`gRPC ${path} timed out`));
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
            const msg = safeDecodeGrpcMessage(
              responseTrailers['grpc-message'] || responseHeaders['grpc-message'] || ''
            );
            if (emptyOnNoData && String(rawGrpcStatus) === '2' && /no\s*data/i.test(msg)) {
              finishResolve([]);
              return;
            }
            finishReject(new Error(`gRPC ${path} status ${rawGrpcStatus}${msg ? `: ${msg}` : ''}`));
            return;
          }
          if (rawGrpcStatus === undefined && httpStatus !== 200) {
            finishReject(new Error(`gRPC ${path} HTTP status ${httpStatus}`));
            return;
          }

          const raw = Buffer.concat(chunks);
          const messages = [];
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
            messages.push(msgBuf);
          }

          if (rawGrpcStatus === undefined && messages.length === 0 && raw.length > 0) {
            finishReject(new Error(`Unexpected non-gRPC response from ${path}`));
            return;
          }

          finishResolve(messages);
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

async function callGrpc(path, payloadBuf, lang, opts = {}) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await callGrpcOnce(path, payloadBuf, lang, opts);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/status \d+/.test(msg) || /HTTP status 4\d\d/.test(msg)) {
        throw err;
      }
      if (attempt === 0) resetGrpcSession();
    }
  }
  throw lastError;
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

function parseJsonObject(body) {
  try {
    const val = JSON.parse(body.toString('utf8'));
    return val && typeof val === 'object' ? val : null;
  } catch {
    return null;
  }
}

function jsonResult(status, obj, upstream) {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: Buffer.from(JSON.stringify(obj), 'utf8'),
    upstream,
  };
}

function ndjsonResult(items, upstream) {
  const ndjson =
    items.map((item) => JSON.stringify({ result: item })).join('\n') +
    (items.length > 0 ? '\n' : '');
  return {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: Buffer.from(ndjson, 'utf8'),
    upstream,
  };
}

async function handleGrpcMethod(method, parsed, language) {
  const lang = parseShortLang(language);

  if (method === 'GetPlaces') {
    const frames = await callGrpc('/v1.AvmMobile/SyncPlaces', Buffer.alloc(0), lang, {
      timeoutMs: GRPC_SYNC_TIMEOUT_MS,
    });
    const byId = new Map();
    for (const frame of frames) {
      const msg = decodeProtoMulti(frame);
      for (const batchBuf of allBufs(msg, 2)) {
        const batch = decodeProtoMulti(batchBuf);
        for (const pBuf of allBufs(batch, 1)) {
          const place = decodePlaceInfo(pBuf);
          if (place.Country !== 'Беларусь' || !place.PlaceId || place.PlaceId === '0') continue;
          const lat = place.PlaceCenterPoint.Latitude;
          const lng = place.PlaceCenterPoint.Longitude;
          if (lat < 51.0 || lat > 56.5 || lng < 23.0 || lng > 33.0) continue;
          byId.set(place.PlaceId, {
            placeId: Number(place.PlaceId),
            name: place.PlaceName,
            region: place.RgnName || place.PlaceName,
            center: [Number(lng.toFixed(5)), Number(lat.toFixed(5))],
            bbox: [
              Number((lng - 0.14).toFixed(5)),
              Number((lat - 0.1).toFixed(5)),
              Number((lng + 0.14).toFixed(5)),
              Number((lat + 0.1).toFixed(5)),
            ],
            defaultZoom: 12.2,
            radiusKm: 18,
          });
        }
      }
    }
    const places = Array.from(byId.values()).sort((a, b) => {
      const ia = PRIORITY_PLACE_IDS.indexOf(String(a.placeId));
      const ib = PRIORITY_PLACE_IDS.indexOf(String(b.placeId));
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      }
      return a.name.localeCompare(b.name, 'ru');
    });
    return jsonResult(200, { Places: places }, 'grpc-1444-sync');
  }

  if (method === 'GetRectangleVehicles') {
    const p1 = parsed?.Point1;
    const p2 = parsed?.Point2;
    if (!isValidGeoPoint(p1) || !isValidGeoPoint(p2)) {
      return jsonResult(400, { error: 'Invalid rectangle points' }, 'grpc-1444');
    }
    const frames = await callGrpc(
      '/v1.AvmMobile/GetRectangleVehicles',
      encodeRectangleInfo(p1, p2),
      lang,
      { emptyOnNoData: true }
    );
    return ndjsonResult(frames.map(decodeTrackVehicleInfo), 'grpc-1444');
  }

  if (method === 'GetRouteVehicles') {
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (rid === 0n) return jsonResult(400, { error: 'Invalid RouteId' }, 'grpc-1444');
    const frames = await callGrpc('/v1.AvmMobile/GetRouteVehicles', encodeIntField(1, rid), lang, {
      emptyOnNoData: true,
    });
    const m = frames[0] ? decodeProtoMulti(frames[0]) : new Map();
    return jsonResult(200, { Vehicles: allBufs(m, 1).map(decodeTrackVehicleInfo) }, 'grpc-1444');
  }

  if (method === 'GetVehiclePosition') {
    const vid = parseBigIntSafe(parsed?.id ?? parsed?.VehicleId);
    if (vid === 0n) return jsonResult(400, { error: 'Invalid VehicleId' }, 'grpc-1444');
    const frames = await callGrpc(
      '/v1.AvmMobile/GetVehiclePosition',
      encodeIntField(1, vid),
      lang,
      { emptyOnNoData: true }
    );
    return ndjsonResult(frames.map(decodeTrackVehicleInfo), 'grpc-1444');
  }

  if (method === 'GetRouteTrack') {
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (rid === 0n) return jsonResult(400, { error: 'Invalid RouteId' }, 'grpc-1444');
    const frames = await callGrpc('/v1.AvmMobile/GetRouteTrack', encodeIntField(1, rid), lang, {
      emptyOnNoData: true,
    });
    const m = frames[0] ? decodeProtoMulti(frames[0]) : new Map();
    return jsonResult(
      200,
      {
        PointsA: allBufs(m, 1).map(decodeTrackPointInfo),
        PointsB: allBufs(m, 2).map(decodeTrackPointInfo),
      },
      'grpc-1444'
    );
  }

  if (method === 'GetRouteStops') {
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (rid === 0n) return jsonResult(400, { error: 'Invalid RouteId' }, 'grpc-1444');
    const frames = await callGrpc('/v1.AvmMobile/GetRouteStops', encodeIntField(1, rid), lang, {
      emptyOnNoData: true,
    });
    const m = frames[0] ? decodeProtoMulti(frames[0]) : new Map();
    const routeBuf = firstBuf(m, 1);
    return jsonResult(
      200,
      {
        Route: routeBuf ? decodeRouteInfo(routeBuf) : null,
        StopsA: allBufs(m, 2).map(decodeStopInfo),
        StopsB: allBufs(m, 3).map(decodeStopInfo),
      },
      'grpc-1444'
    );
  }

  if (method === 'GetStopInfo') {
    const sid = parseBigIntSafe(parsed?.id ?? parsed?.StopId);
    if (sid === 0n) return jsonResult(400, { error: 'Invalid StopId' }, 'grpc-1444');
    const frames = await callGrpc('/v1.AvmMobile/GetStopInfo', encodeIntField(1, sid), lang, {
      emptyOnNoData: true,
    });
    return jsonResult(200, frames[0] ? decodeStopInfo(frames[0]) : null, 'grpc-1444');
  }

  if (method === 'GetStopRouts') {
    const sid = parseBigIntSafe(parsed?.StopId);
    if (sid === 0n) return jsonResult(400, { error: 'Invalid StopId' }, 'grpc-1444');
    const types = Array.isArray(parsed?.Types) ? parsed.Types : [0, 1, 2, 3, 4];
    const reqBuf = Buffer.concat([encodeIntField(1, sid), encodePackedVarintField(2, types)]);
    const frames = await callGrpc('/v1.AvmMobile/GetStopRouts', reqBuf, lang, {
      emptyOnNoData: true,
    });
    return ndjsonResult(frames.map(decodeRouteInfo), 'grpc-1444');
  }

  if (method === 'GetScoreboard') {
    const sid = parseBigIntSafe(parsed?.StopId);
    if (sid === 0n) return jsonResult(400, { error: 'Invalid StopId' }, 'grpc-1444');
    const types = Array.isArray(parsed?.Types) ? parsed.Types : [0, 1, 2, 3, 4];
    const reqBuf = Buffer.concat([encodeIntField(1, sid), encodePackedVarintField(2, types)]);
    const frames = await callGrpc('/v1.AvmMobile/GetScoreboard', reqBuf, lang, {
      emptyOnNoData: true,
    });
    return ndjsonResult(frames.map(decodeScoreboardRouteInfo), 'grpc-1444');
  }

  if (method === 'GetSchedule') {
    const sid = parseBigIntSafe(parsed?.StopId);
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (sid === 0n || rid === 0n) {
      return jsonResult(400, { error: 'Invalid StopId or RouteId' }, 'grpc-1444');
    }
    const reqBuf = Buffer.concat([encodeIntField(1, sid), encodeIntField(2, rid)]);
    const frames = await callGrpc('/v1.AvmMobile/GetSchedule', reqBuf, lang, {
      emptyOnNoData: true,
    });
    return jsonResult(
      200,
      frames[0]
        ? decodeScheduleInfo(frames[0])
        : { Id: { StopId: String(sid), RouteId: String(rid) }, Items: [] },
      'grpc-1444'
    );
  }

  if (method === 'GetTripSchedule') {
    const tripId = parseBigIntSafe(parsed?.id ?? parsed?.TripId);
    if (tripId === 0n) return jsonResult(400, { error: 'Invalid TripId' }, 'grpc-1444');
    const frames = await callGrpc(
      '/v1.AvmMobile/GetTripSchedule',
      encodeIntField(1, tripId),
      lang,
      { emptyOnNoData: true }
    );
    return jsonResult(200, frames[0] ? decodeTripInfo(frames[0]) : { Items: [] }, 'grpc-1444');
  }

  if (method === 'GetScoreboardByRoute') {
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (rid === 0n) return jsonResult(400, { error: 'Invalid RouteId' }, 'grpc-1444');
    const frames = await callGrpc(
      '/v1.AvmMobile/GetScoreboardByRoute',
      encodeIntField(1, rid),
      lang,
      { emptyOnNoData: true }
    );
    const m = frames[0] ? decodeProtoMulti(frames[0]) : new Map();
    return jsonResult(
      200,
      {
        StopsA: allBufs(m, 1).map(decodeScoreboardRouteStopInfo),
        StopsB: allBufs(m, 2).map(decodeScoreboardRouteStopInfo),
      },
      'grpc-1444'
    );
  }

  if (method === 'GetVehicleTripInfo') {
    const vid = parseBigIntSafe(parsed?.VehicleId);
    const sid = parseBigIntSafe(parsed?.StopId);
    const endStopName = typeof parsed?.EndStopName === 'string' ? parsed.EndStopName : '';
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (vid === 0n) return jsonResult(400, { error: 'Invalid VehicleId' }, 'grpc-1444');
    const reqBuf = Buffer.concat([
      encodeIntField(1, vid),
      encodeIntField(2, sid),
      encodeStringField(3, endStopName),
      encodeIntField(4, rid),
    ]);
    const frames = await callGrpc('/v1.AvmMobile/GetVehicleTripInfo', reqBuf, lang, {
      emptyOnNoData: true,
    });
    return jsonResult(200, { Items: frames.map(decodeVehicleStopsInfo) }, 'grpc-1444');
  }

  if (method === 'Search') {
    const text = typeof parsed?.Text === 'string' ? parsed.Text : '';
    const rawCircle = parsed?.BoundaryCircle;
    const circle =
      rawCircle &&
      typeof rawCircle.Latitude === 'number' &&
      Number.isFinite(rawCircle.Latitude) &&
      typeof rawCircle.Longitude === 'number' &&
      Number.isFinite(rawCircle.Longitude) &&
      typeof rawCircle.Radius === 'number' &&
      Number.isFinite(rawCircle.Radius)
        ? rawCircle
        : { Latitude: 53.9, Longitude: 27.56, Radius: 350 };
    const additionalParams =
      typeof parsed?.AdditionalParams === 'string' ? parsed.AdditionalParams : '';
    const reqBuf = Buffer.concat([
      encodeStringField(1, text),
      encodeLengthField(2, encodeBoundaryCircle(circle)),
      encodeStringField(3, additionalParams),
    ]);
    const frames = await callGrpc('/v1.AvmMobile/Search', reqBuf, lang, { emptyOnNoData: true });
    const m = frames[0] ? decodeProtoMulti(frames[0]) : new Map();
    const streetsBuf = firstBuf(m, 1);
    return jsonResult(
      200,
      {
        Streets: streetsBuf && streetsBuf.length > 0 ? streetsBuf.toString('base64') : '',
        Stops: allBufs(m, 2).map(decodeStopInfo),
        Routes: allBufs(m, 3).map(decodeRouteInfo),
      },
      'grpc-1444'
    );
  }

  return null;
}

const GRPC_ONLY_METHODS = new Set([
  'GetPlaces',
  'GetTripSchedule',
  'GetScoreboardByRoute',
  'GetVehicleTripInfo',
]);

async function loadUpstream(method, body, language) {
  const parsed = body.length > 0 ? parseJsonObject(body) : {};
  if (method !== 'GetStops' && method !== 'GetRectangleRoutes') {
    try {
      const grpcRes = await handleGrpcMethod(method, parsed, language);
      if (grpcRes) return grpcRes;
    } catch (error) {
      console.warn(
        `[vercel-relay] gRPC ${method} failed${GRPC_ONLY_METHODS.has(method) ? '' : ', falling back to REST'}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      if (GRPC_ONLY_METHODS.has(method)) throw error;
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
