import http2 from 'node:http2';
import zlib from 'node:zlib';

export const GRPC_UPSTREAM_ORIGIN = 'https://transport-by.app:1444';
const DEFAULT_TIMEOUT_MS = 8_000;

// ===== Protobuf Wire Codec (matching deploy/vps/server.js) =====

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
  return {
    Latitude: firstDouble(m, 1),
    Longitude: firstDouble(m, 2),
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

function decodeRouteTrack(buf) {
  const m = decodeProtoMulti(buf);
  return {
    PointsA: allBufs(m, 1).map(decodeTrackPointInfo),
    PointsB: allBufs(m, 2).map(decodeTrackPointInfo),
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

function safeDecodeGrpcMessage(raw) {
  if (!raw) return '';
  try {
    return decodeURIComponent(String(raw));
  } catch {
    return String(raw);
  }
}

// ===== Persistent HTTP/2 gRPC Client =====

export function createBrainGrpcClient(options = {}) {
  const origin = options.origin || GRPC_UPSTREAM_ORIGIN;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const lang = options.lang || 'ru';
  let session = null;

  function resetSession(target) {
    const toDestroy = target ?? session;
    if (!target || session === target) {
      session = null;
    }
    if (toDestroy && !toDestroy.destroyed) {
      try {
        toDestroy.destroy();
      } catch {
        // ignore destroy errors
      }
    }
  }

  function getSession() {
    if (!session || session.closed || session.destroyed) {
      const next = http2.connect(origin);
      next.on('error', () => resetSession(next));
      next.on('goaway', () => resetSession(next));
      next.on('close', () => {
        if (session === next) session = null;
      });
      if (options.unref === true) {
        next.unref();
      }
      session = next;
    }
    return session;
  }

  function callOnce(path, payloadBuf, opts = {}) {
    const reqTimeoutMs = opts.timeoutMs || timeoutMs;
    const emptyOnNoData = opts.emptyOnNoData !== false;

    return new Promise((resolve, reject) => {
      let req;
      let settled = false;
      const t0 = Date.now();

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
        const activeSession = getSession();
        const payload = payloadBuf || Buffer.alloc(0);
        const frame = Buffer.allocUnsafe(5 + payload.length);
        frame[0] = 0;
        frame.writeUInt32BE(payload.length, 1);
        if (payload.length > 0) payload.copy(frame, 5);

        req = activeSession.request({
          ':method': 'POST',
          ':path': path,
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

        req.setTimeout(reqTimeoutMs, () => {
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
            const ms = Date.now() - t0;
            const httpStatus = Number(responseHeaders[':status'] || 200);
            const rawGrpcStatus =
              responseTrailers['grpc-status'] ?? responseHeaders['grpc-status'];
            const grpcStatus = rawGrpcStatus !== undefined ? String(rawGrpcStatus) : '0';
            if (rawGrpcStatus !== undefined && grpcStatus !== '0') {
              const msg = safeDecodeGrpcMessage(
                responseTrailers['grpc-message'] || responseHeaders['grpc-message'] || ''
              );
              if (emptyOnNoData && grpcStatus === '2' && /no\s*data/i.test(msg)) {
                finishResolve({ frames: [], ms, bytes: 0, grpcStatus });
                return;
              }
              finishReject(
                new Error(`gRPC ${path} status ${grpcStatus}${msg ? `: ${msg}` : ''}`)
              );
              return;
            }
            if (rawGrpcStatus === undefined && httpStatus !== 200) {
              finishReject(new Error(`gRPC ${path} HTTP status ${httpStatus}`));
              return;
            }

            const raw = Buffer.concat(chunks);
            const frames = [];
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
              frames.push(msgBuf);
            }

            if (rawGrpcStatus === undefined && frames.length === 0 && raw.length > 0) {
              finishReject(new Error(`Unexpected non-gRPC response from ${path}`));
              return;
            }

            finishResolve({ frames, ms, bytes: raw.length, grpcStatus });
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

  async function call(path, payloadBuf, opts = {}) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await callOnce(path, payloadBuf, opts);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (/status \d+/.test(msg) || /HTTP status 4\d\d/.test(msg)) {
          throw err;
        }
        if (attempt === 0) {
          resetSession();
        }
      }
    }
    throw lastError;
  }

  return {
    async getRectangleVehicles(nw, se) {
      const res = await call(
        '/v1.AvmMobile/GetRectangleVehicles',
        encodeRectangleInfo(nw, se),
        { emptyOnNoData: true }
      );
      return {
        vehicles: res.frames.map(decodeTrackVehicleInfo),
        ms: res.ms,
        bytes: res.bytes,
        grpcStatus: res.grpcStatus,
      };
    },

    async getRouteTrack(routeId) {
      const rid = parseBigIntSafe(routeId);
      if (rid === 0n) throw new Error(`Invalid RouteId: ${routeId}`);
      const res = await call('/v1.AvmMobile/GetRouteTrack', encodeIntField(1, rid), {
        emptyOnNoData: true,
      });
      const track = res.frames[0]
        ? decodeRouteTrack(res.frames[0])
        : { PointsA: [], PointsB: [] };
      return {
        track,
        ms: res.ms,
        bytes: res.bytes,
      };
    },

    async getScoreboardByRoute(routeId) {
      const rid = parseBigIntSafe(routeId);
      if (rid === 0n) throw new Error(`Invalid RouteId: ${routeId}`);
      const res = await call('/v1.AvmMobile/GetScoreboardByRoute', encodeIntField(1, rid), {
        emptyOnNoData: true,
      });
      const board = res.frames[0]
        ? decodeRouteScoreboard(res.frames[0])
        : { StopsA: [], StopsB: [] };
      return {
        ...board,
        ms: res.ms,
        bytes: res.bytes,
      };
    },

    async getTripSchedule(tripId) {
      const tid = parseBigIntSafe(tripId);
      if (tid === 0n) throw new Error(`Invalid TripId: ${tripId}`);
      const res = await call('/v1.AvmMobile/GetTripSchedule', encodeIntField(1, tid), {
        emptyOnNoData: true,
      });
      const trip = res.frames[0] ? decodeTripInfo(res.frames[0]) : { Items: [] };
      return {
        ...trip,
        ms: res.ms,
        bytes: res.bytes,
      };
    },

    close() {
      resetSession();
    },
  };
}
