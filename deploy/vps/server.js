import http from 'node:http';
import http2 from 'node:http2';
import zlib from 'node:zlib';
import { RAIL_METHODS, RailError, handleRailMethod } from './rail.js';

const PORT = Number(process.env.PORT || 3000);
const GRPC_UPSTREAM_ORIGIN = 'https://transport-by.app:1444';
const GRPC_TIMEOUT_MS = 8_000;
const GRPC_SYNC_TIMEOUT_MS = 90_000;
const DIRECTORY_REFRESH_INTERVAL_MS = 30 * 60_000;
const BRAIN_INTERNAL_URL = (process.env.BRAIN_INTERNAL_URL || '').replace(/\/+$/, '');
const BRAIN_METHODS = new Set(['BrainStatus', 'BrainHeatmap']);
const MINSK_BBOX = {
  minLat: 53.78,
  maxLat: 54.02,
  minLng: 27.32,
  maxLng: 27.8,
};

function normalizeRect(p1, p2) {
  return {
    minLat: Math.min(Number(p1.Latitude), Number(p2.Latitude)),
    maxLat: Math.max(Number(p1.Latitude), Number(p2.Latitude)),
    minLng: Math.min(Number(p1.Longitude), Number(p2.Longitude)),
    maxLng: Math.max(Number(p1.Longitude), Number(p2.Longitude)),
  };
}

function isInsideMinskBbox(p1, p2) {
  const r = normalizeRect(p1, p2);
  return (
    r.minLat >= MINSK_BBOX.minLat &&
    r.maxLat <= MINSK_BBOX.maxLat &&
    r.minLng >= MINSK_BBOX.minLng &&
    r.maxLng <= MINSK_BBOX.maxLng
  );
}

function intersectsMinskBbox(p1, p2) {
  const r = normalizeRect(p1, p2);
  return (
    r.maxLat >= MINSK_BBOX.minLat &&
    r.minLat <= MINSK_BBOX.maxLat &&
    r.maxLng >= MINSK_BBOX.minLng &&
    r.minLng <= MINSK_BBOX.maxLng
  );
}

async function fetchBrainJson(pathname, timeoutMs = 500) {
  if (!BRAIN_INTERNAL_URL) return null;
  const res = await fetch(`${BRAIN_INTERNAL_URL}${pathname}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`brain HTTP ${res.status}`);
  }
  return res.json();
}

function forwardPassiveToBrain(vehicles) {
  if (!BRAIN_INTERNAL_URL || !Array.isArray(vehicles) || vehicles.length === 0) return;
  fetch(`${BRAIN_INTERNAL_URL}/ingest/passive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tsMs: Date.now(), vehicles }),
    signal: AbortSignal.timeout(1_000),
  }).catch(() => {});
}

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || 'https://track-bus-seven.vercel.app';
const ALLOWED_ORIGINS = new Set([
  ALLOWED_ORIGIN,
  'https://track-bus-seven.vercel.app',
  'https://mprokhorov.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:4179',
  'trackbus://localhost',
  'https://appassets.androidplatform.net',
]);
const ALLOWED_METHODS = new Set([
  'GetMap', 'GetStops', 'GetRectangleRoutes', 'GetVehiclePosition',
  'GetRectangleVehicles', 'GetRectangleClusterVehicles', 'GetOptimumRoutes',
  'GetTopologyRoutes', 'GetOptimumRoutesWithStopNames', 'GetRouteTrack',
  'GetRouteStops', 'GetScoreboard', 'GetStopRouts', 'GetSchedule',
  'GetStopSchedule', 'GetRouteVehicles', 'GetStopInfo', 'Search',
  'GetPlaces', 'GetRoutesByPlaces', 'GetStopsByPlaces',
  'GetTripSchedule', 'GetScoreboardByRoute', 'GetVehicleTripInfo',
]);
const CACHE_TTL_MS = {
  GetPlaces: 30 * 60_000,
  GetRoutesByPlaces: 10 * 60_000,
  GetRouteTrack: 6 * 60 * 60_000,
  GetRouteStops: 6 * 60 * 60_000,
  GetSchedule: 6 * 60 * 60_000,
  GetStopSchedule: 6 * 60 * 60_000,
  GetTripSchedule: 6 * 60 * 60_000,
  GetStopInfo: 6 * 60 * 60_000,
  GetStopRouts: 10 * 60_000,
  GetRectangleRoutes: 5 * 60_000,
  GetScoreboard: 5_000,
  GetScoreboardByRoute: 5_000,
  GetVehicleTripInfo: 3_000,
  GetRouteVehicles: 2_000,
  GetRectangleVehicles: 2_000,
  GetVehiclePosition: 2_000,
};
const MAX_CACHE_ENTRIES = 400;
const PRIORITY_PLACE_IDS = ['100', '613', '200', '300', '400', '500', '700'];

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
    Vary: 'Origin, Accept-Encoding',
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

// ===== Persistent HTTP/2 gRPC session =====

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
  const parts = nums.map((n) => encodeVarint(n));
  return encodeLengthField(tag, Buffer.concat(parts));
}

function encodePointInfo(pt) {
  return Buffer.concat([
    encodeDoubleField(1, pt.Latitude),
    encodeDoubleField(2, pt.Longitude),
  ]);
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

function allPackedInt64Str(m, tag) {
  const arr = m.get(tag);
  if (!arr) return [];
  const out = [];
  for (const v of arr) {
    if (typeof v === 'bigint') {
      out.push(String(BigInt.asIntN(64, v)));
    } else if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
      let pos = 0;
      while (pos < v.length) {
        const res = decodeVarint(v, pos);
        if (!res) break;
        out.push(String(BigInt.asIntN(64, res[0])));
        pos = res[1];
      }
    }
  }
  return out;
}

// ===== Message Decoders (verified against classes3.dex @WireField) =====

function decodePointInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    Latitude: firstDouble(m, 1),
    Longitude: firstDouble(m, 2),
  };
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

function decodeRouteInfoWithPlaces(buf) {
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
    PlaceIds: allPackedInt64Str(m, 9),
  };
}

function toPublicRoute(r) {
  return {
    RouteId: r.RouteId,
    Type: r.Type,
    Number: r.Number,
    Direction: r.Direction,
    StartStopName: r.StartStopName,
    FinishStopName: r.FinishStopName,
    TrafficCategory: r.TrafficCategory,
    RouteCategory: r.RouteCategory,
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

function decodeRouteVehiclesResponse(buf) {
  const m = decodeProtoMulti(buf);
  return {
    Vehicles: allBufs(m, 1).map(decodeTrackVehicleInfo),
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

function decodeRouteTrack(buf) {
  const m = decodeProtoMulti(buf);
  return {
    PointsA: allBufs(m, 1).map(decodeTrackPointInfo),
    PointsB: allBufs(m, 2).map(decodeTrackPointInfo),
  };
}

function decodeRouteStops(buf) {
  const m = decodeProtoMulti(buf);
  const routeBuf = firstBuf(m, 1);
  return {
    Route: routeBuf
      ? toPublicRoute(decodeRouteInfoWithPlaces(routeBuf))
      : {
          RouteId: '0',
          Type: 0,
          Number: '',
          Direction: false,
          StartStopName: '',
          FinishStopName: '',
          TrafficCategory: 0,
          RouteCategory: 0,
        },
    StopsA: allBufs(m, 2).map(decodeStopInfo),
    StopsB: allBufs(m, 3).map(decodeStopInfo),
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

function decodeScheduleItem(buf) {
  const m = decodeProtoMulti(buf);
  return {
    Days: firstString(m, 1),
    Hour: firstString(m, 2),
    Minutes: firstString(m, 3),
    IsDirect: firstBool(m, 4),
    StopIdFirst: firstInt64Str(m, 5),
    StopIdLast: firstInt64Str(m, 6),
    TripId: firstInt64Str(m, 7),
    StopId: firstInt64Str(m, 8),
    StopName: firstString(m, 9),
    Arrivals: firstBool(m, 10),
  };
}

function decodeScheduleInfo(buf) {
  const m = decodeProtoMulti(buf);
  const idBuf = firstBuf(m, 1);
  const idMap = idBuf ? decodeProtoMulti(idBuf) : new Map();
  return {
    Id: {
      StopId: firstInt64Str(idMap, 1),
      RouteId: firstInt64Str(idMap, 2),
    },
    Items: allBufs(m, 2).map(decodeScheduleItem),
    TrafficCategory: firstInt32(m, 3),
    RouteCategory: firstInt32(m, 4),
    StartStopId: firstInt64Str(m, 5),
    StartStopName: firstString(m, 6),
    FinishStopId: firstInt64Str(m, 7),
    FinishStopName: firstString(m, 8),
  };
}

function decodeTripInfoItem(buf) {
  const m = decodeProtoMulti(buf);
  return {
    Hour: firstString(m, 1),
    Minutes: firstString(m, 2),
    StopId: firstInt64Str(m, 3),
    StopName: firstString(m, 4),
    SortedId: firstInt32(m, 5),
    TargetTime: firstInt64Str(m, 6),
  };
}

function decodeTripInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    Items: allBufs(m, 1).map(decodeTripInfoItem),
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

function decodeRouteScoreboard(buf) {
  const m = decodeProtoMulti(buf);
  return {
    StopsA: allBufs(m, 1).map(decodeScoreboardRouteStopInfo),
    StopsB: allBufs(m, 2).map(decodeScoreboardRouteStopInfo),
  };
}

function decodeVehicleStops(buf) {
  const m = decodeProtoMulti(buf);
  return {
    RouteId: firstInt64Str(m, 1),
    StopId: firstInt64Str(m, 2),
    Time: firstInt32(m, 3),
  };
}

function decodeVehicleStopsInfo(buf) {
  const m = decodeProtoMulti(buf);
  return {
    VehicleId: firstInt64Str(m, 1),
    RouteId: firstInt64Str(m, 2),
    StartStopName: firstString(m, 3),
    FinishStopName: firstString(m, 4),
    stopinfo: allBufs(m, 5).map(decodeVehicleStops),
    IsFinish: firstBool(m, 6),
    TripId: firstInt64Str(m, 7),
    Bearing: firstInt32(m, 8),
  };
}

function decodeSearchResp(buf) {
  const m = decodeProtoMulti(buf);
  const streetsBuf = firstBuf(m, 1);
  return {
    Streets: streetsBuf && streetsBuf.length > 0 ? streetsBuf.toString('base64') : '',
    Stops: allBufs(m, 2).map(decodeStopInfo),
    Routes: allBufs(m, 3).map((b) => toPublicRoute(decodeRouteInfoWithPlaces(b))),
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
    VendorName: firstString(m, 8),
  };
}

function decodeDeletedId(buf) {
  const m = decodeProtoMulti(buf);
  return firstInt64Str(m, 1);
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
      // Do not retry application-level gRPC status errors
      if (/status \d+/.test(msg) || /HTTP status 4\d\d/.test(msg)) {
        throw err;
      }
      if (attempt === 0) {
        resetGrpcSession();
      }
    }
  }
  throw lastError;
}

// ===== Belarus Directory Sync Store (SyncPlaces + SyncRoutes + SyncStops) =====

const directoryState = {
  placesById: new Map(),
  routesById: new Map(),
  stopsById: new Map(),
  belarusPlacesList: [],
  stopsByPlaceId: new Map(),
  routesByPlaceId: new Map(),
  allStopsList: [],
  lastSyncPlaces: 0n,
  lastSyncRoutes: 0n,
  lastSyncStops: 0n,
  syncedAt: null,
  syncPromise: null,
};

function haversineKm(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function defaultZoomForRadius(radiusKm) {
  if (radiusKm <= 10) return 12.8;
  if (radiusKm <= 16) return 12.4;
  if (radiusKm <= 24) return 12.0;
  if (radiusKm <= 38) return 11.4;
  return 10.8;
}

function rebuildDirectoryIndexes() {
  const stopsByPlaceId = new Map();
  const routesByPlaceId = new Map();
  const allStopsList = [];

  for (const st of directoryState.stopsById.values()) {
    allStopsList.push(st);
    const pid = st.PlaceId;
    if (!pid || pid === '0') continue;
    let bucket = stopsByPlaceId.get(pid);
    if (!bucket) {
      bucket = [];
      stopsByPlaceId.set(pid, bucket);
    }
    bucket.push(st);
  }

  for (const r of directoryState.routesById.values()) {
    const pub = toPublicRoute(r);
    for (const pid of r.PlaceIds) {
      if (!pid || pid === '0') continue;
      let bucket = routesByPlaceId.get(pid);
      if (!bucket) {
        bucket = [];
        routesByPlaceId.set(pid, bucket);
      }
      bucket.push(pub);
    }
  }

  const belarusPlacesList = [];
  for (const place of directoryState.placesById.values()) {
    const pid = place.PlaceId;
    const placeStops = stopsByPlaceId.get(pid) || [];
    const placeRoutes = routesByPlaceId.get(pid) || [];
    const centerLatRaw = place.PlaceCenterPoint?.Latitude || 0;
    const centerLngRaw = place.PlaceCenterPoint?.Longitude || 0;
    const hasValidCenter =
      centerLatRaw >= 51.0 &&
      centerLatRaw <= 56.5 &&
      centerLngRaw >= 23.0 &&
      centerLngRaw <= 33.0;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let validCount = 0;

    for (const st of placeStops) {
      const lat = st.Point?.Latitude;
      const lng = st.Point?.Longitude;
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        lat < 51.0 ||
        lat > 56.5 ||
        lng < 23.0 ||
        lng > 33.0
      ) {
        continue;
      }
      if (
        hasValidCenter &&
        (Math.abs(lat - centerLatRaw) > 1.2 || Math.abs(lng - centerLngRaw) > 1.2)
      ) {
        continue;
      }
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      validCount++;
    }

    let bbox;
    let center;
    if (validCount > 0) {
      bbox = [
        Number((minLng - 0.018).toFixed(5)),
        Number((minLat - 0.012).toFixed(5)),
        Number((maxLng + 0.018).toFixed(5)),
        Number((maxLat + 0.012).toFixed(5)),
      ];
      center = hasValidCenter
        ? [Number(centerLngRaw.toFixed(5)), Number(centerLatRaw.toFixed(5))]
        : [Number(((minLng + maxLng) / 2).toFixed(5)), Number(((minLat + maxLat) / 2).toFixed(5))];
    } else if (hasValidCenter) {
      bbox = [
        Number((centerLngRaw - 0.14).toFixed(5)),
        Number((centerLatRaw - 0.1).toFixed(5)),
        Number((centerLngRaw + 0.14).toFixed(5)),
        Number((centerLatRaw + 0.1).toFixed(5)),
      ];
      center = [Number(centerLngRaw.toFixed(5)), Number(centerLatRaw.toFixed(5))];
    } else {
      continue;
    }

    const dLatKm = haversineKm(bbox[1], center[0], bbox[3], center[0]) / 2;
    const dLngKm = haversineKm(center[1], bbox[0], center[1], bbox[2]) / 2;
    const radiusKm = Math.max(8, Math.ceil(Math.hypot(dLatKm, dLngKm)));

    belarusPlacesList.push({
      placeId: Number(pid),
      name: place.PlaceName,
      region: place.RgnName || place.PlaceName,
      center,
      bbox,
      defaultZoom: defaultZoomForRadius(radiusKm),
      radiusKm,
      stopsCount: placeStops.length,
      routesCount: placeRoutes.length,
    });
  }

  belarusPlacesList.sort((a, b) => {
    const ia = PRIORITY_PLACE_IDS.indexOf(String(a.placeId));
    const ib = PRIORITY_PLACE_IDS.indexOf(String(b.placeId));
    if (ia !== -1 || ib !== -1) {
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    }
    return a.name.localeCompare(b.name, 'ru');
  });

  directoryState.stopsByPlaceId = stopsByPlaceId;
  directoryState.routesByPlaceId = routesByPlaceId;
  directoryState.allStopsList = allStopsList;
  directoryState.belarusPlacesList = belarusPlacesList;
}

async function runDirectorySync(incremental = false) {
  const startedAt = Date.now();
  const prevPlaces = incremental ? directoryState.lastSyncPlaces : 0n;
  const prevRoutes = incremental ? directoryState.lastSyncRoutes : 0n;
  const prevStops = incremental ? directoryState.lastSyncStops : 0n;

  const placesReq = encodeIntField(1, prevPlaces);
  const routesReq = encodeIntField(1, prevRoutes);
  const stopsReq = encodeIntField(1, prevStops);

  const [placesFrames, routesFrames, stopsFrames] = await Promise.all([
    callGrpc('/v1.AvmMobile/SyncPlaces', placesReq, 'ru', { timeoutMs: GRPC_SYNC_TIMEOUT_MS }),
    callGrpc('/v1.AvmMobile/SyncRoutes', routesReq, 'ru', { timeoutMs: GRPC_SYNC_TIMEOUT_MS }),
    callGrpc('/v1.AvmMobile/SyncStops', stopsReq, 'ru', { timeoutMs: GRPC_SYNC_TIMEOUT_MS }),
  ]);

  let maxPlacesTime = prevPlaces;
  let placesUpdated = 0;
  for (const frame of placesFrames) {
    const msg = decodeProtoMulti(frame);
    const metaBuf = firstBuf(msg, 1);
    if (metaBuf) {
      const meta = decodeProtoMulti(metaBuf);
      const t = lastBigInt(meta, 3);
      if (t > maxPlacesTime) maxPlacesTime = t;
    }
    for (const batchBuf of allBufs(msg, 2)) {
      const batch = decodeProtoMulti(batchBuf);
      for (const delBuf of allBufs(batch, 2)) {
        directoryState.placesById.delete(decodeDeletedId(delBuf));
      }
      for (const pBuf of allBufs(batch, 1)) {
        const place = decodePlaceInfo(pBuf);
        if (!place.PlaceId || place.PlaceId === '0') continue;
        if (place.Country === 'Беларусь') {
          directoryState.placesById.set(place.PlaceId, place);
          placesUpdated++;
        } else {
          directoryState.placesById.delete(place.PlaceId);
        }
      }
    }
  }

  let maxRoutesTime = prevRoutes;
  let routesUpdated = 0;
  for (const frame of routesFrames) {
    const msg = decodeProtoMulti(frame);
    const metaBuf = firstBuf(msg, 1);
    if (metaBuf) {
      const meta = decodeProtoMulti(metaBuf);
      const t = lastBigInt(meta, 3);
      if (t > maxRoutesTime) maxRoutesTime = t;
    }
    for (const batchBuf of allBufs(msg, 2)) {
      const batch = decodeProtoMulti(batchBuf);
      for (const delBuf of allBufs(batch, 2)) {
        directoryState.routesById.delete(decodeDeletedId(delBuf));
      }
      for (const rBuf of allBufs(batch, 1)) {
        const route = decodeRouteInfoWithPlaces(rBuf);
        if (!route.RouteId || route.RouteId === '0') continue;
        directoryState.routesById.set(route.RouteId, route);
        routesUpdated++;
      }
    }
  }

  let maxStopsTime = prevStops;
  let stopsUpdated = 0;
  for (const frame of stopsFrames) {
    const msg = decodeProtoMulti(frame);
    const metaBuf = firstBuf(msg, 1);
    if (metaBuf) {
      const meta = decodeProtoMulti(metaBuf);
      const t = lastBigInt(meta, 3);
      if (t > maxStopsTime) maxStopsTime = t;
    }
    for (const batchBuf of allBufs(msg, 2)) {
      const batch = decodeProtoMulti(batchBuf);
      for (const delBuf of allBufs(batch, 2)) {
        directoryState.stopsById.delete(decodeDeletedId(delBuf));
      }
      for (const sBuf of allBufs(batch, 1)) {
        const stop = decodeStopInfo(sBuf);
        if (!stop.StopId || stop.StopId === '0') continue;
        directoryState.stopsById.set(stop.StopId, stop);
        stopsUpdated++;
      }
    }
  }

  directoryState.lastSyncPlaces = maxPlacesTime;
  directoryState.lastSyncRoutes = maxRoutesTime;
  directoryState.lastSyncStops = maxStopsTime;
  directoryState.syncedAt = new Date().toISOString();
  rebuildDirectoryIndexes();

  console.log(
    `[directory] ${incremental ? 'incremental' : 'full'} sync done in ${Date.now() - startedAt}ms ` +
      `(places: ${directoryState.belarusPlacesList.length} [+${placesUpdated}], ` +
      `routes: ${directoryState.routesById.size} [+${routesUpdated}], ` +
      `stops: ${directoryState.stopsById.size} [+${stopsUpdated}])`
  );
}

function ensureDirectorySynced(forceIncremental = false) {
  if (!forceIncremental && directoryState.syncedAt && directoryState.belarusPlacesList.length > 0) {
    return Promise.resolve();
  }
  if (directoryState.syncPromise) return directoryState.syncPromise;

  const isIncremental = Boolean(forceIncremental && directoryState.syncedAt);
  const task = runDirectorySync(isIncremental).finally(() => {
    directoryState.syncPromise = null;
  });
  directoryState.syncPromise = task;
  return task;
}

// ===== Helpers =====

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

// ===== Method Handlers =====

async function handleDirectoryMethod(method, parsed) {
  if ((method === 'GetStops' || method === 'GetRectangleRoutes') && !directoryState.syncedAt) {
    return null;
  }
  await ensureDirectorySynced();

  if (method === 'GetPlaces') {
    return jsonResult(200, { Places: directoryState.belarusPlacesList }, 'grpc-1444-sync');
  }

  if (method === 'GetRoutesByPlaces') {
    const rawIds = Array.isArray(parsed?.PlaceIds) ? parsed.PlaceIds : [];
    const seen = new Set();
    const routes = [];
    for (const rawId of rawIds) {
      const pid = String(rawId ?? '').trim();
      const bucket = directoryState.routesByPlaceId.get(pid);
      if (!bucket) continue;
      for (const r of bucket) {
        if (seen.has(r.RouteId)) continue;
        seen.add(r.RouteId);
        routes.push(r);
      }
    }
    return jsonResult(200, { Routes: routes }, 'grpc-1444-sync');
  }

  if (method === 'GetStopsByPlaces') {
    const rawIds = Array.isArray(parsed?.PlaceIds) ? parsed.PlaceIds : [];
    const seen = new Set();
    const stops = [];
    for (const rawId of rawIds) {
      const pid = String(rawId ?? '').trim();
      const bucket = directoryState.stopsByPlaceId.get(pid);
      if (!bucket) continue;
      for (const st of bucket) {
        if (seen.has(st.StopId)) continue;
        seen.add(st.StopId);
        stops.push(st);
      }
    }
    return jsonResult(200, { Stops: stops }, 'grpc-1444-sync');
  }

  if (method === 'GetStops') {
    const p1 = parsed?.Point1;
    const p2 = parsed?.Point2;
    if (!isValidGeoPoint(p1) || !isValidGeoPoint(p2)) {
      return jsonResult(400, { error: 'Invalid rectangle points' }, 'grpc-1444-sync');
    }
    const minLat = Math.min(p1.Latitude, p2.Latitude);
    const maxLat = Math.max(p1.Latitude, p2.Latitude);
    const minLng = Math.min(p1.Longitude, p2.Longitude);
    const maxLng = Math.max(p1.Longitude, p2.Longitude);
    const matches = [];
    for (const st of directoryState.allStopsList) {
      const lat = st.Point?.Latitude;
      const lng = st.Point?.Longitude;
      if (lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng) {
        matches.push(st);
      }
    }
    return ndjsonResult(matches, 'grpc-1444-sync');
  }

  if (method === 'GetRectangleRoutes') {
    const p1 = parsed?.Point1;
    const p2 = parsed?.Point2;
    if (!isValidGeoPoint(p1) || !isValidGeoPoint(p2)) {
      return jsonResult(400, { error: 'Invalid rectangle points' }, 'grpc-1444-sync');
    }
    const minLat = Math.min(p1.Latitude, p2.Latitude);
    const maxLat = Math.max(p1.Latitude, p2.Latitude);
    const minLng = Math.min(p1.Longitude, p2.Longitude);
    const maxLng = Math.max(p1.Longitude, p2.Longitude);

    const placeIds = new Set();
    const padLat = minLat - 0.015;
    const padMaxLat = maxLat + 0.015;
    const padLng = minLng - 0.02;
    const padMaxLng = maxLng + 0.02;

    for (const st of directoryState.allStopsList) {
      const lat = st.Point?.Latitude;
      const lng = st.Point?.Longitude;
      if (lat >= padLat && lat <= padMaxLat && lng >= padLng && lng <= padMaxLng) {
        if (st.PlaceId && st.PlaceId !== '0') placeIds.add(st.PlaceId);
      }
    }

    if (placeIds.size === 0) {
      for (const place of directoryState.belarusPlacesList) {
        const [bMinLng, bMinLat, bMaxLng, bMaxLat] = place.bbox;
        if (maxLng >= bMinLng && minLng <= bMaxLng && maxLat >= bMinLat && minLat <= bMaxLat) {
          placeIds.add(String(place.placeId));
        }
      }
    }

    const seen = new Set();
    const routes = [];
    for (const pid of placeIds) {
      const bucket = directoryState.routesByPlaceId.get(pid);
      if (!bucket) continue;
      for (const r of bucket) {
        if (seen.has(r.RouteId)) continue;
        seen.add(r.RouteId);
        routes.push(r);
      }
    }
    return ndjsonResult(routes, 'grpc-1444-sync');
  }

  return null;
}

async function handleGrpcMethod(method, parsed, language) {
  const lang = parseShortLang(language);

  if (method === 'GetRectangleVehicles') {
    const p1 = parsed?.Point1;
    const p2 = parsed?.Point2;
    if (!isValidGeoPoint(p1) || !isValidGeoPoint(p2)) {
      return jsonResult(400, { error: 'Invalid rectangle points' }, 'grpc-1444');
    }
    if (BRAIN_INTERNAL_URL && isInsideMinskBbox(p1, p2)) {
      const r = normalizeRect(p1, p2);
      try {
        const live = await fetchBrainJson(
          `/live/vehicles?nwLat=${encodeURIComponent(r.maxLat)}&nwLng=${encodeURIComponent(r.minLng)}&seLat=${encodeURIComponent(r.minLat)}&seLng=${encodeURIComponent(r.maxLng)}`,
          200
        );
        if (live?.ok && Array.isArray(live.vehicles)) {
          return ndjsonResult(live.vehicles, 'brain-live-cache');
        }
      } catch {
        // Transparent fallback to direct upstream gRPC
      }
    }
    const frames = await callGrpc(
      '/v1.AvmMobile/GetRectangleVehicles',
      encodeRectangleInfo(p1, p2),
      lang,
      { emptyOnNoData: true }
    );
    const vehicles = frames.map(decodeTrackVehicleInfo);
    if (BRAIN_INTERNAL_URL && vehicles.length > 0 && intersectsMinskBbox(p1, p2)) {
      forwardPassiveToBrain(vehicles);
    }
    return ndjsonResult(vehicles, 'grpc-1444');
  }

  if (method === 'GetRouteVehicles') {
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (rid === 0n) return jsonResult(400, { error: 'Invalid RouteId' }, 'grpc-1444');
    const frames = await callGrpc(
      '/v1.AvmMobile/GetRouteVehicles',
      encodeIntField(1, rid),
      lang,
      { emptyOnNoData: true }
    );
    const data = frames[0] ? decodeRouteVehiclesResponse(frames[0]) : { Vehicles: [] };
    return jsonResult(200, data, 'grpc-1444');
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
    const frames = await callGrpc(
      '/v1.AvmMobile/GetRouteTrack',
      encodeIntField(1, rid),
      lang,
      { emptyOnNoData: true }
    );
    const data = frames[0] ? decodeRouteTrack(frames[0]) : { PointsA: [], PointsB: [] };
    return jsonResult(200, data, 'grpc-1444');
  }

  if (method === 'GetRouteStops') {
    const rid = parseBigIntSafe(parsed?.RouteId);
    if (rid === 0n) return jsonResult(400, { error: 'Invalid RouteId' }, 'grpc-1444');
    const frames = await callGrpc(
      '/v1.AvmMobile/GetRouteStops',
      encodeIntField(1, rid),
      lang,
      { emptyOnNoData: true }
    );
    const data = frames[0]
      ? decodeRouteStops(frames[0])
      : { Route: null, StopsA: [], StopsB: [] };
    return jsonResult(200, data, 'grpc-1444');
  }

  if (method === 'GetStopInfo') {
    const sid = parseBigIntSafe(parsed?.id ?? parsed?.StopId);
    if (sid === 0n) return jsonResult(400, { error: 'Invalid StopId' }, 'grpc-1444');
    const cachedStop = directoryState.stopsById.get(String(sid));
    if (cachedStop) {
      return jsonResult(200, cachedStop, 'grpc-1444-sync');
    }
    const frames = await callGrpc(
      '/v1.AvmMobile/GetStopInfo',
      encodeIntField(1, sid),
      lang,
      { emptyOnNoData: true }
    );
    const data = frames[0] ? decodeStopInfo(frames[0]) : null;
    return jsonResult(200, data, 'grpc-1444');
  }

  if (method === 'GetStopRouts') {
    const sid = parseBigIntSafe(parsed?.StopId);
    if (sid === 0n) return jsonResult(400, { error: 'Invalid StopId' }, 'grpc-1444');
    const types = Array.isArray(parsed?.Types) ? parsed.Types : [0, 1, 2, 3, 4];
    const reqBuf = Buffer.concat([encodeIntField(1, sid), encodePackedVarintField(2, types)]);
    const frames = await callGrpc('/v1.AvmMobile/GetStopRouts', reqBuf, lang, {
      emptyOnNoData: true,
    });
    return ndjsonResult(
      frames.map((f) => toPublicRoute(decodeRouteInfoWithPlaces(f))),
      'grpc-1444'
    );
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
    const data = frames[0]
      ? decodeScheduleInfo(frames[0])
      : { Id: { StopId: String(sid), RouteId: String(rid) }, Items: [] };
    return jsonResult(200, data, 'grpc-1444');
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
    const data = frames[0] ? decodeTripInfo(frames[0]) : { Items: [] };
    return jsonResult(200, data, 'grpc-1444');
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
    const data = frames[0]
      ? decodeRouteScoreboard(frames[0])
      : { StopsA: [], StopsB: [] };
    return jsonResult(200, data, 'grpc-1444');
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
    const frames = await callGrpc('/v1.AvmMobile/Search', reqBuf, lang, {
      emptyOnNoData: true,
    });
    const data = frames[0]
      ? decodeSearchResp(frames[0])
      : { Streets: '', Stops: [], Routes: [] };
    return jsonResult(200, data, 'grpc-1444');
  }

  return null;
}

const DIRECTORY_METHODS = new Set([
  'GetPlaces',
  'GetRoutesByPlaces',
  'GetStopsByPlaces',
  'GetStops',
  'GetRectangleRoutes',
]);

const GRPC_ONLY_METHODS = new Set([
  'GetPlaces',
  'GetRoutesByPlaces',
  'GetStopsByPlaces',
  'GetTripSchedule',
  'GetScoreboardByRoute',
  'GetVehicleTripInfo',
]);

const NO_RESPONSE_CACHE_RAM_METHODS = new Set(['GetStops', 'GetStopsByPlaces']);

async function loadUpstream(method, body, language) {
  const parsed = body.length > 0 ? parseJsonObject(body) : {};

  if (DIRECTORY_METHODS.has(method)) {
    try {
      const dirRes = await handleDirectoryMethod(method, parsed);
      if (dirRes) return dirRes;
    } catch (error) {
      console.warn(
        `[relay] directory ${method} failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      if (GRPC_ONLY_METHODS.has(method)) {
        throw error;
      }
    }
  } else {
    try {
      const grpcRes = await handleGrpcMethod(method, parsed, language);
      if (grpcRes) return grpcRes;
    } catch (error) {
      console.warn(
        `[relay] gRPC ${method} failed${GRPC_ONLY_METHODS.has(method) ? '' : ', falling back to REST'}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      if (GRPC_ONLY_METHODS.has(method)) {
        throw error;
      }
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

function sendUpstream(req, res, result, cacheState) {
  const headers = {
    ...getCorsHeaders(req),
    'Content-Type': result.contentType,
    'Cache-Control': 'no-store',
    'X-Relay-Cache': cacheState,
    'X-Relay-Upstream': result.upstream || 'rest-443',
  };
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (result.body.length > 4096 && /\bgzip\b/i.test(acceptEncoding)) {
    zlib.gzip(result.body, (err, compressed) => {
      if (err) {
        res.writeHead(result.status, headers);
        res.end(result.body);
        return;
      }
      res.writeHead(result.status, {
        ...headers,
        'Content-Encoding': 'gzip',
        'Content-Length': String(compressed.length),
      });
      res.end(compressed);
    });
    return;
  }
  res.writeHead(result.status, headers);
  res.end(result.body);
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    let brain = null;
    if (BRAIN_INTERNAL_URL) {
      try {
        brain = await fetchBrainJson('/healthz', 200);
      } catch {
        brain = null;
      }
    }
    sendJson(req, res, 200, {
      ok: true,
      directory: {
        synced: Boolean(directoryState.syncedAt),
        places: directoryState.belarusPlacesList.length,
        routes: directoryState.routesById.size,
        stops: directoryState.stopsById.size,
        syncedAt: directoryState.syncedAt,
      },
      brain,
    });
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
  const isBrain = Boolean(method && BRAIN_METHODS.has(method));
  if (req.method !== 'POST' || !method || (!ALLOWED_METHODS.has(method) && !isRail && !isBrain)) {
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

  if (isBrain) {
    if (!BRAIN_INTERNAL_URL) {
      sendJson(req, res, 503, { error: 'telemetry-brain is not configured' });
      return;
    }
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
      if (method === 'BrainStatus') {
        const data = await fetchBrainJson('/stats', 1_000);
        sendJson(req, res, 200, data);
      } else {
        const rawLimit = Number(parsed?.limit ?? 150);
        const limit = Number.isFinite(rawLimit)
          ? Math.max(10, Math.min(500, Math.trunc(rawLimit)))
          : 150;
        const data = await fetchBrainJson(`/heatmap?limit=${limit}`, 1_500);
        sendJson(req, res, 200, data);
      }
    } catch (error) {
      sendJson(req, res, 503, {
        error: 'telemetry-brain is unavailable',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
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
    const skipCache = NO_RESPONSE_CACHE_RAM_METHODS.has(method);
    const ttl = skipCache ? 0 : CACHE_TTL_MS[method] || 0;
    const cacheKey = `${method}\0${language}\0${body.toString('utf8')}`;

    if (ttl > 0) {
      const cached = responseCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        sendUpstream(req, res, cached, 'HIT');
        return;
      }
      responseCache.delete(cacheKey);
    }

    let pending = pendingRequests.get(cacheKey);
    let cacheState = 'HIT';
    if (!pending) {
      pending = loadUpstream(method, body, language);
      pendingRequests.set(cacheKey, pending);
      cacheState = 'MISS';
    }

    try {
      const result = await pending;
      if (result.status >= 200 && result.status < 300 && ttl > 0) {
        if (responseCache.size >= MAX_CACHE_ENTRIES) {
          responseCache.delete(responseCache.keys().next().value);
        }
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
  void ensureDirectorySynced().catch((error) => {
    console.warn(
      `[directory] initial sync failed: ${error instanceof Error ? error.message : String(error)}`
    );
  });
});

setInterval(() => {
  void ensureDirectorySynced(true).catch((error) => {
    console.warn(
      `[directory] periodic refresh failed: ${error instanceof Error ? error.message : String(error)}`
    );
  });
}, DIRECTORY_REFRESH_INTERVAL_MS).unref();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    resetGrpcSession();
    server.close(() => process.exit(0));
  });
}
