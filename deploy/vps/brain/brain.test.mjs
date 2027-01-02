import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  buildTrackGeometry,
  getMinskTimeContext,
  parseRoadCellKey,
  projectOntoTrack,
  resolveDirection,
  sampleTrackAt,
  toRoadCellKey,
} from './geo.mjs';
import { createBrainStorage } from './storage.mjs';
import { createWorldModel } from './worldModel.mjs';
import { enrichVehiclesWithHints, predictVehicle } from './predictor.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const DAY_TRACE_PATH = path.join(
  REPO_ROOT,
  'scripts',
  'brain-stage0',
  'data',
  'minsk-trace-20270102-084602.ndjson'
);

function makeTempDir(prefix = 'trackbus-brain-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeStraightTrackPoints(latStart, lngStart, lengthM = 1000, stepM = 50, stopsAtM = []) {
  const pts = [];
  const dLatPerM = 1 / 111132;
  const stopMap = new Map(stopsAtM.map((s) => [s.distM, s.stopId]));
  for (let d = 0; d <= lengthM; d += stepM) {
    pts.push({
      StopId: stopMap.get(d) ?? '-1',
      Point: {
        Latitude: latStart + d * dLatPerM,
        Longitude: lngStart,
      },
    });
  }
  return pts;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(url, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test('geo.mjs: filters -1/0 stops, projects locally with fallback, resolves dir, and maps 25m cells', () => {
  const rawA = [
    { StopId: '101', Point: { Latitude: 53.9, Longitude: 27.5 } },
    { StopId: '-1', Point: { Latitude: 53.9005, Longitude: 27.5 } },
    { StopId: '0', Point: { Latitude: 53.901, Longitude: 27.5 } },
    { StopId: '102', Point: { Latitude: 53.902, Longitude: 27.5 } },
    { StopId: '102', Point: { Latitude: 53.90205, Longitude: 27.5 } }, // duplicate within 15m
    { StopId: '103', Point: { Latitude: 53.905, Longitude: 27.5 } },
  ];
  const rawB = rawA.slice().reverse().map((p) => ({
    StopId: p.StopId,
    Point: { Latitude: p.Point.Latitude, Longitude: p.Point.Longitude + 0.00025 },
  }));

  const geomA = buildTrackGeometry('1', 'A', rawA);
  const geomB = buildTrackGeometry('1', 'B', rawB);
  assert.ok(geomA && geomB);
  assert.deepEqual(geomA.stops.map((s) => s.stopId), ['101', '102', '103']);

  const localProj = projectOntoTrack({ Latitude: 53.9021, Longitude: 27.5 }, 0, true, geomA, 200);
  assert.ok(localProj && localProj.crossTrackM < 1);
  assert.ok(Math.abs(localProj.distM - 233) < 20);

  // Far prevDistM forces full fallback scan
  const fallbackProj = projectOntoTrack({ Latitude: 53.9045, Longitude: 27.5 }, 0, true, geomA, 50);
  assert.ok(fallbackProj && fallbackProj.crossTrackM < 1 && fallbackProj.distM > 450);

  const sampled = sampleTrackAt(geomA, 100);
  assert.ok(sampled && Math.abs(sampled.bearingDeg) < 2);

  const dirA = resolveDirection(
    { Point: { Latitude: 53.902, Longitude: 27.5 }, Bearing: 0, Speed: 30, Direction: true },
    geomA,
    geomB,
    null
  );
  assert.equal(dirA, 'A');

  const dirB = resolveDirection(
    { Point: { Latitude: 53.902, Longitude: 27.50025 }, Bearing: 180, Speed: 30, Direction: false },
    geomA,
    geomB,
    null
  );
  assert.equal(dirB, 'B');

  const key = toRoadCellKey(53.9012, 27.5512, 92, 2);
  const parsed = parseRoadCellKey(key);
  assert.ok(parsed);
  assert.equal(parsed.modeGroup, 'tram');
  assert.equal(parsed.hBin, 2);
  assert.ok(Math.abs(parsed.lat - 53.9012) < 0.00025);
  assert.ok(Math.abs(parsed.lng - 27.5512) < 0.0004);

  // 2027-01-02 08:46 UTC = 11:46 Europe/Minsk (Saturday => dayType 1, timeSlot 3)
  const satCtx = getMinskTimeContext(Date.UTC(2027, 0, 2, 8, 46, 0));
  assert.equal(satCtx.dayKey, '2027-01-02');
  assert.equal(satCtx.dayType, 1);
  assert.equal(satCtx.hour, 11);
  assert.equal(satCtx.timeSlot, 3);
  assert.equal(satCtx.minute, 46);

  // 2027-01-04 21:05 UTC = 2027-01-05 00:05 Europe/Minsk (Tuesday midnight => hour 0, timeSlot 0, dayType 0)
  const midCtx = getMinskTimeContext(Date.UTC(2027, 0, 4, 21, 5, 0));
  assert.equal(midCtx.dayKey, '2027-01-05');
  assert.equal(midCtx.dayType, 0);
  assert.equal(midCtx.hour, 0);
  assert.equal(midCtx.timeSlot, 0);
  assert.equal(midCtx.minute, 5);
});

test('storage.mjs: WAL persistence, world state round-trip, gzip archive rotation and cap', async () => {
  const dir = makeTempDir();
  try {
    const storage = createBrainStorage({ dataDir: dir, retentionDays: 3, maxArchiveGb: 0.1 });
    storage.saveRouteTrack('77', { PointsA: [], PointsB: [] }, Date.now());
    storage.insertBatch({
      fixes: [
        {
          tsMs: Date.UTC(2026, 11, 20, 10, 0, 0),
          dayKey: '2026-12-20',
          vid: 'v1',
          routeId: '77',
          dir: 'A',
          tripId: 't1',
          vtype: 0,
          lat: 53.9,
          lng: 27.55,
          sM: 100.5,
          crossM: 2.3,
          bearing: 90,
          speedKmh: 35,
          dtPrevMs: 6000,
          dsM: 58.2,
          cellKey: 'road:10:10:2',
        },
        {
          tsMs: Date.UTC(2027, 0, 2, 10, 0, 0),
          dayKey: '2027-01-02',
          vid: 'v1',
          routeId: '77',
          dir: 'A',
          tripId: 't1',
          vtype: 0,
          lat: 53.91,
          lng: 27.56,
          sM: 200.5,
          crossM: 1.1,
          bearing: 90,
          speedKmh: 40,
          dtPrevMs: 6000,
          dsM: 66.0,
          cellKey: 'road:11:11:2',
        },
      ],
      dwells: [
        {
          tsMs: Date.UTC(2027, 0, 2, 10, 0, 0),
          dayKey: '2027-01-02',
          stopId: '501',
          routeId: '77',
          dir: 'A',
          vid: 'v1',
          vtype: 0,
          dayType: 1,
          timeSlot: 4,
          dwellSec: 22.5,
          approachSpeedKmh: 30,
          passedWithoutStop: 0,
        },
      ],
    });
    storage.flushWorldState({
      dirtyCells: [
        {
          cellKey: 'road:10:10:2',
          dayType: 1,
          timeSlot: 4,
          ewmaSpeedMs: 9.2,
          ewmaVarMs2: 1.5,
          ewmaStopProb: 0.1,
          fastSpeedMs: 11.1,
          slowCount: 1,
          totalCount: 10,
          nearStop: 0,
          updatedAt: 123456,
        },
      ],
      dirtyStops: [
        {
          stopId: '501',
          routeId: '77',
          dayType: 1,
          timeSlot: 4,
          ewmaDwellSec: 22.5,
          ewmaDwellVar: 4.0,
          ewmaStopProb: 0.9,
          sampleCount: 5,
          updatedAt: 123456,
        },
      ],
      dirtyPassports: [
        {
          vid: 'v1',
          vtype: 0,
          lastRouteId: '77',
          ewmaCadenceSec: 6.2,
          cadenceP50Sec: 6.0,
          cadenceSamples: 10,
          speedRatioEwma: 1.03,
          speedSamples: 8,
          backwardJumps: 0,
          totalFixes: 12,
          updatedAt: 123456,
        },
      ],
    });

    const rot = await storage.rotateOldDays('2027-01-02');
    assert.deepEqual(rot.archivedDays, [{ dayKey: '2026-12-20', rows: 1 }]);

    const gzPath = path.join(dir, 'archives', 'fixes-2026-12-20.ndjson.gz');
    assert.ok(fs.existsSync(gzPath));
    const unzipped = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8').trim();
    const rowArr = JSON.parse(unzipped);
    assert.equal(rowArr[1], 'v1');
    assert.equal(rowArr[2], '77');

    const disk = storage.getDiskStats();
    assert.equal(disk.fixRows, 1); // only 2027-01-02 kept hot
    assert.equal(disk.archiveFiles, 1);
    storage.checkpointAndClose();

    const reopened = createBrainStorage({ dataDir: dir, retentionDays: 3, maxArchiveGb: 0.1 });
    const loadedTracks = reopened.loadRouteTracks();
    assert.equal(loadedTracks.size, 1);
    const loadedWorld = reopened.loadWorldState();
    assert.equal(loadedWorld.cells.size, 1);
    assert.equal(loadedWorld.stops.size, 1);
    assert.equal(loadedWorld.passports.size, 1);
    assert.equal(loadedWorld.passports.get('v1').cadenceP50Sec, 6.0);
    reopened.checkpointAndClose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('worldModel.mjs: stop dwell, pass-through, terminal exclusion, cadence P50, corridor & dropout resilience', () => {
  const lat0 = 53.9;
  const lng0 = 27.55;
  const dLatPerM = 1 / 111132;
  const track = {
    PointsA: makeStraightTrackPoints(lat0, lng0, 1000, 50, [
      { distM: 0, stopId: '100' }, // terminal start (excluded)
      { distM: 300, stopId: '200' }, // intermediate stop (dwell)
      { distM: 700, stopId: '300' }, // intermediate stop (express pass-through)
      { distM: 1000, stopId: '400' }, // terminal finish (excluded)
    ]),
    PointsB: [],
  };

  const wm = createWorldModel();
  wm.setRouteTrack('1', track);
  const t0 = Date.UTC(2027, 0, 2, 9, 0, 0);

  const emit = (vid, sec, distM, speedKmh) =>
    wm.ingestSnapshot(t0 + sec * 1000, [
      {
        VehicleId: vid,
        RouteId: '1',
        TripId: 'trip-1',
        Type: 0,
        Bearing: 0,
        Speed: speedKmh,
        Direction: false,
        Point: { Latitude: lat0 + distM * dLatPerM, Longitude: lng0 },
      },
    ]);

  // Terminal dwell should NOT emit stop dwell
  emit('bus1', 0, 10, 0);
  emit('bus1', 30, 10, 0);
  assert.equal(emit('bus1', 36, 60, 30).dwells.length, 0);

  // Stop 200 dwell (~18s)
  emit('bus1', 42, 160, 36);
  emit('bus1', 48, 250, 25);
  emit('bus1', 54, 298, 1);
  emit('bus1', 66, 298, 0);
  const departRes = emit('bus1', 72, 310, 15);
  assert.equal(departRes.dwells.length, 1);
  assert.equal(departRes.dwells[0].stopId, '200');
  assert.equal(departRes.dwells[0].passedWithoutStop, 0);
  assert.ok(departRes.dwells[0].dwellSec >= 17 && departRes.dwells[0].dwellSec <= 19);

  // Dropout resilience (40s < 45s TTL)
  assert.equal(wm.getStats().activeVehicles, 1);
  wm.ingestSnapshot(t0 + 112 * 1000, []);
  assert.equal(wm.getStats().activeVehicles, 1);

  // Express pass-through across stop 300 (650m -> 760m at >= 30 km/h)
  emit('bus2', 110, 650, 40);
  const passRes = emit('bus2', 118, 760, 40);
  const passDwell = passRes.dwells.find((d) => d.stopId === '300');
  assert.ok(passDwell);
  assert.equal(passDwell.passedWithoutStop, 1);

  // Check Live Corridor Field excludes self
  const cellKey = toRoadCellKey(lat0 + 760 * dLatPerM, lng0, 0, 0);
  assert.equal(wm.getLiveCorridorSpeed(cellKey, t0 + 120 * 1000, 'bus2'), null);
  const liveOther = wm.getLiveCorridorSpeed(cellKey, t0 + 120 * 1000, 'bus99');
  assert.ok(liveOther && liveOther.vehicleCount === 1 && liveOther.speedMs > 8);

  // Check tracker cadence passport
  const passport = wm.getVehiclePassport('bus1');
  assert.ok(passport && passport.cadenceSamples >= 3);
  assert.ok(passport.cadenceP50Sec >= 5 && passport.cadenceP50Sec <= 7);
});

test('real daytime Minsk replay through worldModel + SQLite WAL', { skip: !fs.existsSync(DAY_TRACE_PATH) }, async () => {
  const dir = makeTempDir('trackbus-brain-replay-');
  try {
    const tracks = new Map();
    const snaps = [];
    const rl = readline.createInterface({
      input: fs.createReadStream(DAY_TRACE_PATH, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const obj = JSON.parse(trimmed);
      if (obj.type === 'track') tracks.set(String(obj.routeId), obj.track);
      else if (obj.type === 'snap') snaps.push(obj);
    }

    const storage = createBrainStorage({ dataDir: dir, retentionDays: 3, maxArchiveGb: 1 });
    const wm = createWorldModel({ initialTracks: tracks });

    const tStart = performance.now();
    for (const snap of snaps) {
      const res = wm.ingestSnapshot(snap.tsMs, snap.vehicles);
      storage.insertBatch({ fixes: res.fixes, dwells: res.dwells });
    }
    const dirty = wm.consumeDirtyState();
    storage.flushWorldState(dirty);
    const elapsedMs = performance.now() - tStart;

    const stats = wm.getStats();
    const heatmap = wm.getHeatmap(snaps[snaps.length - 1].tsMs, 20);
    const disk = storage.getDiskStats();
    const rot = await storage.rotateOldDays('2027-01-10');
    storage.checkpointAndClose();
    const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));

    console.log('[replay]', {
      snaps: snaps.length,
      tracks: tracks.size,
      elapsedMs: Math.round(elapsedMs),
      msPerSnap: Number((elapsedMs / snaps.length).toFixed(1)),
      rssMb,
      worldCells: stats.worldCells,
      worldStops: stats.worldStops,
      passports: stats.vehiclePassports,
      totalFixes: stats.totalFixesProcessed,
      totalDwells: stats.totalDwellsProcessed,
      cadenceClasses: stats.cadenceClasses,
      liveSlowCells: heatmap.liveSlowCells.length,
      trafficLightCells: heatmap.trafficLightCells.length,
      longDwellStops: heatmap.longDwellStops.length,
      dbMb: Number((disk.dbBytes / (1024 * 1024)).toFixed(2)),
      gzipMb: Number((rot.totalArchiveBytes / (1024 * 1024)).toFixed(2)),
    });

    assert.ok(elapsedMs < 3_500, `Replay too slow: ${elapsedMs}ms`);
    assert.ok(stats.worldCells > 1_000);
    assert.ok(stats.totalDwellsProcessed > 50);
    assert.ok(stats.vehiclePassports > 500);
    assert.ok(heatmap.liveSlowCells.length > 0);
    assert.ok(rot.totalArchiveBytes > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('brain/index.mjs smoke test (passive mode HTTP API + SIGTERM persistence)', async () => {
  const dir = makeTempDir('trackbus-brain-smoke-');
  const port = await getFreePort();
  const entry = path.join(__dirname, 'index.mjs');

  const child = spawn(process.execPath, ['--experimental-sqlite', entry], {
    env: {
      ...process.env,
      BRAIN_MODE: 'passive',
      BRAIN_PORT: String(port),
      BRAIN_DATA_DIR: dir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const base = `http://127.0.0.1:${port}`;
    const health = await waitForHealth(`${base}/healthz`);
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'passive');

    const liveRes = await (
      await fetch(`${base}/live/vehicles?nwLat=54&nwLng=27.4&seLat=53.8&seLng=27.7`)
    ).json();
    assert.equal(liveRes.ok, false);
    assert.equal(liveRes.reason, 'mode-passive');

    const ingestRes = await (
      await fetch(`${base}/ingest/passive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tsMs: Date.UTC(2027, 0, 2, 9, 0, 0),
          vehicles: [
            {
              VehicleId: '999',
              RouteId: '0',
              TripId: '0',
              Type: 0,
              Bearing: 90,
              Speed: 20,
              Direction: false,
              Point: { Latitude: 53.9, Longitude: 27.55 },
            },
          ],
        }),
      })
    ).json();
    assert.equal(ingestRes.ok, true);
    assert.equal(ingestRes.ingested, 1);

    const stats = await (await fetch(`${base}/stats`)).json();
    assert.equal(stats.ok, true);
    assert.equal(stats.world.totalFixesProcessed, 1);
    assert.ok(stats.memory.rssBytes > 0);

    const heatmap = await (await fetch(`${base}/heatmap?limit=10`)).json();
    assert.equal(heatmap.ok, true);
    assert.ok(Array.isArray(heatmap.liveSlowCells));

    const exitCode = await new Promise((resolve) => {
      child.once('exit', (code) => resolve(code));
      child.kill('SIGTERM');
    });
    assert.equal(exitCode, 0);

    const dbPath = path.join(dir, 'brain.sqlite');
    assert.ok(fs.existsSync(dbPath));
    const db = new DatabaseSync(dbPath);
    const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM fix_events').get();
    db.close();
    assert.equal(Number(cnt.cnt), 1);
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGKILL');
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('predictor.mjs: corridor slowdown, light softening, dwell hold, express pass-through, and enrichVehiclesWithHints', () => {
  const lat0 = 53.9;
  const lng0 = 27.55;
  const dLatPerM = 1 / 111132;
  const track = {
    PointsA: makeStraightTrackPoints(lat0, lng0, 1200, 50, [
      { distM: 0, stopId: '100' },
      { distM: 400, stopId: '200' },
      { distM: 800, stopId: '300' },
      { distM: 1200, stopId: '400' },
    ]),
    PointsB: [],
  };

  const wm = createWorldModel();
  wm.setRouteTrack('7', track);
  const t0 = Date.UTC(2027, 0, 2, 9, 0, 0);

  const mkVeh = (vid, distM, speedKmh) => ({
    VehicleId: vid,
    RouteId: '7',
    TripId: `trip-${vid}`,
    Type: 0,
    Bearing: 0,
    Speed: speedKmh,
    Direction: false,
    Point: { Latitude: lat0 + distM * dLatPerM, Longitude: lng0 },
  });

  // 1. Seed a free-flowing vehicle and verify getVehicleState + getTrackGeom
  wm.ingestSnapshot(t0, [mkVeh('vFree', 150, 40)]);
  const vState = wm.getVehicleState('vFree');
  assert.ok(vState && vState.dir === 'A' && Math.abs(vState.sM - 150) < 5);
  const geomA = wm.getTrackGeom('7', 'A');
  assert.ok(geomA && geomA.stops.length === 4);

  const freeHint = predictVehicle(mkVeh('vFree', 150, 40), t0 + 6_000, wm);
  assert.ok(freeHint && freeHint.r === 'c');
  assert.ok(freeHint.s > 170 && freeHint.s < 260, `Expected forward rollout, got s=${freeHint.s}`);
  assert.ok(freeHint.v > 0 && freeHint.capM > 0 && freeHint.winS > 0);

  // 2. Seed slow Live Corridor Field ahead of vSlow (2 vehicles crawling at 10 km/h) on isolated wm
  const wmSlow = createWorldModel({ initialTracks: new Map([['7', track]]) });
  wmSlow.ingestSnapshot(t0, [
    mkVeh('lead1', 165, 10),
    mkVeh('lead2', 190, 10),
  ]);
  wmSlow.ingestSnapshot(t0 + 4_000, [
    mkVeh('lead1', 176, 10),
    mkVeh('lead2', 201, 10),
    mkVeh('vSlow', 150, 40),
  ]);
  const slowHint = predictVehicle(mkVeh('vSlow', 150, 40), t0 + 10_000, wmSlow);
  assert.ok(slowHint && slowHint.cv !== undefined && slowHint.cv < 4.5, `Expected slow cv, got ${slowHint?.cv}`);
  assert.ok(
    slowHint.s < freeHint.s - 5,
    `Expected Live Corridor slowdown: slow=${slowHint.s} vs free=${freeHint.s}`
  );

  // 3. Seed historical traffic-light cell ahead and verify softening vs free-flow
  const lightKey = toRoadCellKey(lat0 + 210 * dLatPerM, lng0, 0, 0);
  const wmLight = createWorldModel({
    initialTracks: new Map([['7', track]]),
    initialState: {
      cells: new Map([
        [
          `${lightKey}|1|3`,
          {
            cellKey: lightKey,
            dayType: 1,
            timeSlot: 3,
            ewmaSpeedMs: 5.5,
            ewmaVarMs2: 9.0,
            ewmaStopProb: 0.72,
            fastSpeedMs: 11.5,
            slowCount: 15,
            totalCount: 25,
            nearStop: 0,
            updatedAt: t0,
          },
        ],
      ]),
    },
  });
  wmLight.ingestSnapshot(t0, [mkVeh('vLight', 150, 40)]);
  const lightHint = predictVehicle(mkVeh('vLight', 150, 40), t0 + 6_000, wmLight);
  assert.ok(lightHint && lightHint.s < freeHint.s, `Expected light softening: ${lightHint.s} vs ${freeHint.s}`);
  assert.ok(lightHint.sig > freeHint.sig, `Expected higher sigma near light: ${lightHint.sig} vs ${freeHint.sig}`);

  // 4. Stop dwell holding returns regime 'd' with zero velocity & cap
  wm.ingestSnapshot(t0 + 4_000, [mkVeh('vDwell', 340, 30)]);
  wm.ingestSnapshot(t0 + 10_000, [mkVeh('vDwell', 398, 0)]);
  const dwellHint = predictVehicle(mkVeh('vDwell', 398, 0), t0 + 16_000, wm);
  assert.ok(dwellHint && dwellHint.r === 'd' && dwellHint.v === 0 && dwellHint.capM === 0, `Expected dwell hold, got ${JSON.stringify(dwellHint)}`);

  // 5. Express pass-through stop (ewmaStopProb < 0.45) does NOT clamp rollout at stop 200 (400m)
  const wmExpress = createWorldModel({
    initialTracks: new Map([['7', track]]),
    initialState: {
      stops: new Map([
        [
          '200|7|1|3',
          {
            stopId: '200',
            routeId: '7',
            dayType: 1,
            timeSlot: 3,
            ewmaDwellSec: 8,
            ewmaDwellVar: 2,
            ewmaStopProb: 0.15,
            sampleCount: 12,
            updatedAt: t0,
          },
        ],
      ]),
    },
  });
  wmExpress.ingestSnapshot(t0, [mkVeh('vExp', 360, 45)]);
  const expHint = predictVehicle(mkVeh('vExp', 360, 45), t0 + 8_000, wmExpress);
  assert.ok(expHint && expHint.s > 395, `Express should pass stop barrier, got s=${expHint.s}`);
  assert.ok(expHint.sp !== undefined && expHint.sp < 0.45);
  assert.equal(expHint.r, 'c');

  // 6. enrichVehiclesWithHints attaches Brain hints without mutating input array
  const rawList = [mkVeh('vFree', 150, 40), { VehicleId: 'unknown', RouteId: '999', Point: { Latitude: 53.9, Longitude: 27.5 } }];
  const enriched = enrichVehiclesWithHints(rawList, t0 + 6_000, wm);
  assert.equal(enriched.length, 2);
  assert.ok(enriched[0].Brain && enriched[0].Brain.r === 'c');
  assert.equal(enriched[1].Brain, undefined);
  assert.equal(rawList[0].Brain, undefined);

  // 7. Slow-vehicle anti-launch guard & 3 km/h stationary cutoff
  const creepKey = toRoadCellKey(lat0 + 165 * dLatPerM, lng0, 0, 0);
  const wmFastHist = createWorldModel({
    initialTracks: new Map([['7', track]]),
    initialState: {
      cells: new Map([
        [
          `${creepKey}|1|3`,
          {
            cellKey: creepKey,
            dayType: 1,
            timeSlot: 3,
            ewmaSpeedMs: 12,
            ewmaVarMs2: 2.0,
            ewmaStopProb: 0.05,
            fastSpeedMs: 13.5,
            slowCount: 1,
            totalCount: 30,
            nearStop: 0,
            updatedAt: t0,
          },
        ],
      ]),
    },
  });
  wmFastHist.ingestSnapshot(t0, [mkVeh('vCreep', 150, 6)]);
  const creepHint = predictVehicle(mkVeh('vCreep', 150, 6), t0 + 12_000, wmFastHist);
  assert.ok(creepHint && creepHint.v <= 2.0, `Expected creep v <= 2.0, got ${creepHint?.v}`);
  assert.ok(creepHint.capM <= 15, `Expected creep capM <= 15, got ${creepHint.capM}`);
  assert.ok(creepHint.s - 150 <= 15, `Expected creep advance <= 15m, got ${creepHint.s - 150}`);

  wmFastHist.ingestSnapshot(t0, [mkVeh('vWait', 150, 3)]);
  const waitHint = predictVehicle(mkVeh('vWait', 150, 3), t0 + 8_000, wmFastHist);
  assert.ok(waitHint && waitHint.r === 'w' && waitHint.v === 0 && waitHint.capM === 0);
});
