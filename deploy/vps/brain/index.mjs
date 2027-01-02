#!/usr/bin/env node
import http from 'node:http';
import { MINSK_BBOX, getMinskTimeContext } from './geo.mjs';
import { createBrainGrpcClient } from './grpc.mjs';
import { enrichVehiclesWithHints } from './predictor.mjs';
import { createBrainStorage } from './storage.mjs';
import { createWorldModel } from './worldModel.mjs';

const BRAIN_MODE = parseMode(process.env.BRAIN_MODE);
const BRAIN_PORT = Number(process.env.BRAIN_PORT || 3001);
const BRAIN_DATA_DIR = process.env.BRAIN_DATA_DIR || '/data';
const POLL_PEAK_MS = Math.max(3_000, Number(process.env.BRAIN_POLL_PEAK_MS || 6_000));
const POLL_DAY_MS = Math.max(3_000, Number(process.env.BRAIN_POLL_DAY_MS || 8_000));
const POLL_NIGHT_MS = Math.max(0, Number(process.env.BRAIN_POLL_NIGHT_MS || 0));
const RETENTION_DAYS = Math.max(1, Number(process.env.BRAIN_RETENTION_DAYS || 2));
const MAX_ARCHIVE_GB = Math.max(0.1, Number(process.env.BRAIN_MAX_ARCHIVE_GB || 12));

const LIVE_CACHE_MAX_AGE_MS = 14_000;
const TRACK_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const FLUSH_INTERVAL_MS = 60_000;
const ROTATE_INTERVAL_MS = 60 * 60_000;
const TRACK_FETCH_SPACING_MS = 200;
const MAX_BODY_BYTES = 2_000_000;
const NIGHT_CHECK_MS = 60_000;

function parseMode(raw) {
  const val = String(raw || 'active').trim().toLowerCase();
  if (val === 'passive' || val === 'off') return val;
  return 'active';
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer.unref?.();
  });
}

function isNightWindow(minutesOfDay) {
  // 01:00–05:30 Europe/Minsk
  return minutesOfDay >= 60 && minutesOfDay < 330;
}

function isPeakWindow(dayType, minutesOfDay) {
  // Weekdays 07:30–10:00 and 16:30–20:00 Europe/Minsk
  if (dayType !== 0) return false;
  return (minutesOfDay >= 450 && minutesOfDay <= 600) || (minutesOfDay >= 990 && minutesOfDay <= 1200);
}

function withJitter(baseMs) {
  const factor = 1 + (Math.random() * 0.24 - 0.12);
  return Math.max(2_500, Math.round(baseMs * factor));
}

function computeNextPollDelayMs(nowMs) {
  const ctx = getMinskTimeContext(nowMs);
  if (isNightWindow(ctx.minutesOfDay)) {
    if (POLL_NIGHT_MS <= 0) {
      return { paused: true, delayMs: NIGHT_CHECK_MS, window: 'night-pause' };
    }
    return { paused: false, delayMs: withJitter(POLL_NIGHT_MS), window: 'night' };
  }
  if (isPeakWindow(ctx.dayType, ctx.minutesOfDay)) {
    return { paused: false, delayMs: withJitter(POLL_PEAK_MS), window: 'peak' };
  }
  return { paused: false, delayMs: withJitter(POLL_DAY_MS), window: 'day' };
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': String(body.length),
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error('Request body is too large');
    }
    chunks.push(Buffer.from(chunk));
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const startedAtMs = Date.now();
const storage = createBrainStorage({
  dataDir: BRAIN_DATA_DIR,
  retentionDays: RETENTION_DAYS,
  maxArchiveGb: MAX_ARCHIVE_GB,
});

const initialTracks = storage.loadRouteTracks(TRACK_MAX_AGE_MS);
const initialState = storage.loadWorldState();
const worldModel = createWorldModel({ initialTracks, initialState });
const grpc = createBrainGrpcClient();

const stopController = new AbortController();
let shuttingDown = false;
let latestSnapshot = null; // { tsMs, vehicles, ms, bytes }

const collector = {
  mode: BRAIN_MODE,
  window: 'boot',
  paused: false,
  pollsOk: 0,
  pollsFailed: 0,
  passiveIngests: 0,
  consecutiveErrors: 0,
  lastPollAtMs: null,
  lastPollMs: null,
  lastPollBytes: null,
  lastVehicleCount: 0,
  lastError: null,
  lastErrorAtMs: null,
  backoffUntilMs: 0,
  tracksFetched: 0,
  trackFetchErrors: 0,
  lastRotation: null,
};

const pendingTrackQueue = [];
const queuedTrackIds = new Set();
let trackWorkerActive = false;

function enqueueUnknownRoutes(routeIds) {
  if (BRAIN_MODE === 'off') return;
  for (const rid of routeIds) {
    const key = String(rid);
    if (!key || key === '0' || worldModel.hasRouteTrack(key) || queuedTrackIds.has(key)) {
      continue;
    }
    queuedTrackIds.add(key);
    pendingTrackQueue.push(key);
  }
  if (pendingTrackQueue.length > 0 && !trackWorkerActive && !shuttingDown) {
    void drainTrackQueue();
  }
}

async function drainTrackQueue() {
  trackWorkerActive = true;
  try {
    while (pendingTrackQueue.length > 0 && !shuttingDown) {
      const rid = pendingTrackQueue.shift();
      queuedTrackIds.delete(rid);
      if (worldModel.hasRouteTrack(rid)) continue;
      try {
        const res = await grpc.getRouteTrack(rid);
        worldModel.setRouteTrack(rid, res.track);
        storage.saveRouteTrack(rid, res.track, Date.now());
        collector.tracksFetched++;
      } catch (err) {
        collector.trackFetchErrors++;
        console.warn(
          `[brain] track ${rid} fetch failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      if (pendingTrackQueue.length > 0 && !shuttingDown) {
        await sleep(TRACK_FETCH_SPACING_MS, stopController.signal);
      }
    }
  } finally {
    trackWorkerActive = false;
  }
}

function flushWorldStateSafe() {
  try {
    const dirty = worldModel.consumeDirtyState();
    storage.flushWorldState(dirty);
  } catch (err) {
    console.warn(
      `[brain] world state flush failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function processSnapshot(tsMs, vehicles, source) {
  const result = worldModel.ingestSnapshot(tsMs, vehicles);
  storage.insertBatch({ fixes: result.fixes, dwells: result.dwells });
  if (result.stats.unknownRoutes.length > 0) {
    enqueueUnknownRoutes(result.stats.unknownRoutes);
  }
  if (source === 'passive') {
    collector.passiveIngests++;
  }
  return result;
}

async function runActivePollLoop() {
  while (!shuttingDown) {
    const nowMs = Date.now();
    const sched = computeNextPollDelayMs(nowMs);
    collector.window = sched.window;
    collector.paused = sched.paused;

    if (sched.paused) {
      await sleep(sched.delayMs, stopController.signal);
      continue;
    }

    try {
      const res = await grpc.getRectangleVehicles(MINSK_BBOX.nw, MINSK_BBOX.se);
      const tsMs = Date.now();
      collector.consecutiveErrors = 0;
      collector.backoffUntilMs = 0;
      collector.pollsOk++;
      collector.lastPollAtMs = tsMs;
      collector.lastPollMs = res.ms;
      collector.lastPollBytes = res.bytes;
      collector.lastVehicleCount = res.vehicles.length;

      latestSnapshot = {
        tsMs,
        vehicles: res.vehicles,
        ms: res.ms,
        bytes: res.bytes,
      };

      processSnapshot(tsMs, res.vehicles, 'active');
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const errTs = Date.now();
      collector.pollsFailed++;
      collector.consecutiveErrors++;
      collector.lastError = errMsg;
      collector.lastErrorAtMs = errTs;

      const backoffMs = Math.min(300_000, 15_000 * 2 ** (collector.consecutiveErrors - 1));
      collector.backoffUntilMs = errTs + backoffMs;
      try {
        storage.setMeta('last_error', errMsg);
        storage.setMeta('last_error_at', String(errTs));
      } catch {
        // ignore meta write error
      }
      console.warn(`[brain] poll failed (#${collector.consecutiveErrors}): ${errMsg}; backoff ${backoffMs}ms`);
      await sleep(backoffMs, stopController.signal);
      continue;
    }

    const nextSched = computeNextPollDelayMs(Date.now());
    await sleep(nextSched.delayMs, stopController.signal);
  }
}

async function runRotationSafe() {
  if (shuttingDown) return;
  try {
    flushWorldStateSafe();
    const { dayKey } = getMinskTimeContext(Date.now());
    const result = await storage.rotateOldDays(dayKey);
    collector.lastRotation = { atMs: Date.now(), ...result };
    if (result.archivedDays.length > 0 || result.deletedArchives.length > 0) {
      console.log('[brain] rotation:', JSON.stringify(result));
    }
  } catch (err) {
    console.warn(
      `[brain] rotation failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function sliceVehicles(vehicles, minLat, maxLat, minLng, maxLng) {
  const out = [];
  for (const v of vehicles) {
    const pt = v?.Point;
    if (!pt) continue;
    if (
      pt.Latitude >= minLat &&
      pt.Latitude <= maxLat &&
      pt.Longitude >= minLng &&
      pt.Longitude <= maxLng
    ) {
      out.push(v);
    }
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${BRAIN_PORT}`);

  if (req.method === 'GET' && url.pathname === '/healthz') {
    const nowMs = Date.now();
    const snapshotAgeMs = latestSnapshot ? Math.max(0, nowMs - latestSnapshot.tsMs) : null;
    sendJson(res, 200, {
      ok: true,
      mode: BRAIN_MODE,
      window: collector.window,
      paused: collector.paused,
      liveCacheFresh: Boolean(
        BRAIN_MODE === 'active' &&
          latestSnapshot &&
          snapshotAgeMs !== null &&
          snapshotAgeMs <= LIVE_CACHE_MAX_AGE_MS
      ),
      snapshotAgeMs,
      lastVehicleCount: collector.lastVehicleCount,
      uptimeSec: Math.round((nowMs - startedAtMs) / 1000),
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/live/vehicles') {
    if (BRAIN_MODE !== 'active') {
      sendJson(res, 200, { ok: false, reason: `mode-${BRAIN_MODE}` });
      return;
    }
    if (!latestSnapshot) {
      sendJson(res, 200, { ok: false, reason: 'no-snapshot' });
      return;
    }
    const ageMs = Math.max(0, Date.now() - latestSnapshot.tsMs);
    if (ageMs > LIVE_CACHE_MAX_AGE_MS) {
      sendJson(res, 200, { ok: false, reason: 'stale', ageMs });
      return;
    }

    const nwLat = Number(url.searchParams.get('nwLat'));
    const nwLng = Number(url.searchParams.get('nwLng'));
    const seLat = Number(url.searchParams.get('seLat'));
    const seLng = Number(url.searchParams.get('seLng'));
    if (
      !Number.isFinite(nwLat) ||
      !Number.isFinite(nwLng) ||
      !Number.isFinite(seLat) ||
      !Number.isFinite(seLng)
    ) {
      sendJson(res, 400, { ok: false, reason: 'invalid-bbox' });
      return;
    }

    const minLat = Math.min(nwLat, seLat);
    const maxLat = Math.max(nwLat, seLat);
    const minLng = Math.min(nwLng, seLng);
    const maxLng = Math.max(nwLng, seLng);
    const vehicles = sliceVehicles(latestSnapshot.vehicles, minLat, maxLat, minLng, maxLng);
    const includeHints = url.searchParams.get('hints') !== '0';
    const outVehicles = includeHints
      ? enrichVehiclesWithHints(vehicles, Date.now(), worldModel)
      : vehicles;
    sendJson(res, 200, {
      ok: true,
      tsMs: latestSnapshot.tsMs,
      ageMs,
      vehicles: outVehicles,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/ingest/passive') {
    if (BRAIN_MODE === 'off') {
      sendJson(res, 200, { ok: true, skipped: true });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const vehicles = Array.isArray(body?.vehicles) ? body.vehicles : [];
      const tsMs = Number.isFinite(Number(body?.tsMs)) ? Number(body.tsMs) : Date.now();
      const result = vehicles.length > 0 ? processSnapshot(tsMs, vehicles, 'passive') : null;
      sendJson(res, 200, {
        ok: true,
        ingested: result?.stats?.genuineFixes ?? 0,
        newDwells: result?.stats?.newDwells ?? 0,
      });
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/stats') {
    const nowMs = Date.now();
    const mem = process.memoryUsage();
    sendJson(res, 200, {
      ok: true,
      mode: BRAIN_MODE,
      uptimeSec: Math.round((nowMs - startedAtMs) / 1000),
      collector: {
        ...collector,
        pendingTracks: pendingTrackQueue.length,
        snapshotAgeMs: latestSnapshot ? Math.max(0, nowMs - latestSnapshot.tsMs) : null,
      },
      world: worldModel.getStats(),
      disk: storage.getDiskStats(),
      memory: {
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
      },
      config: {
        pollPeakMs: POLL_PEAK_MS,
        pollDayMs: POLL_DAY_MS,
        pollNightMs: POLL_NIGHT_MS,
        retentionDays: RETENTION_DAYS,
        maxArchiveGb: MAX_ARCHIVE_GB,
      },
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/heatmap') {
    const rawLimit = Number(url.searchParams.get('limit') || 150);
    const limit = Number.isFinite(rawLimit) ? Math.max(10, Math.min(500, Math.trunc(rawLimit))) : 150;
    sendJson(res, 200, {
      ok: true,
      ...worldModel.getHeatmap(Date.now(), limit),
    });
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

const flushTimer = setInterval(flushWorldStateSafe, FLUSH_INTERVAL_MS);
flushTimer.unref();

const initialRotateTimer = setTimeout(() => {
  void runRotationSafe();
}, 30_000);
initialRotateTimer.unref();

const rotateTimer = setInterval(() => {
  void runRotationSafe();
}, ROTATE_INTERVAL_MS);
rotateTimer.unref();

server.listen(BRAIN_PORT, '0.0.0.0', () => {
  console.log(
    `[brain] listening on ${BRAIN_PORT} (mode=${BRAIN_MODE}, tracks=${initialTracks.size}, dataDir=${BRAIN_DATA_DIR})`
  );
  if (BRAIN_MODE === 'active') {
    void runActivePollLoop();
  }
});

let shutdownStarted = false;
function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  shuttingDown = true;
  console.log(`[brain] received ${signal}, shutting down...`);
  stopController.abort();
  clearInterval(flushTimer);
  clearTimeout(initialRotateTimer);
  clearInterval(rotateTimer);

  flushWorldStateSafe();
  grpc.close();
  server.close(() => {
    storage.checkpointAndClose();
    process.exit(0);
  });

  // Fallback exit if HTTP keep-alive socket refuses to close quickly
  const forceTimer = setTimeout(() => {
    storage.checkpointAndClose();
    process.exit(0);
  }, 4_000);
  forceTimer.unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
