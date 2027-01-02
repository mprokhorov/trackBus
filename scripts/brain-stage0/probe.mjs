#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createGrpcClient } from './grpc-client.mjs';

const DEFAULT_MINSK_BBOX = {
  nw: { Latitude: 54.02, Longitude: 27.32 },
  se: { Latitude: 53.78, Longitude: 27.8 },
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatMinskTime(date = new Date()) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Minsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function formatFileStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

function angularDiffDeg(a, b) {
  return Math.abs((((a - b + 540) % 360) + 360) % 360 - 180);
}

function approxDistanceMeters(a, b) {
  const mPerLng = 111320 * Math.cos(((a.Latitude + b.Latitude) * 0.5 * Math.PI) / 180);
  const dx = (b.Longitude - a.Longitude) * mPerLng;
  const dy = (b.Latitude - a.Latitude) * 111132;
  return Math.hypot(dx, dy);
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function parseArgs(argv) {
  const args = {
    checkCap: true,
    grid: 2,
    recordMin: 0,
    intervalSec: 3,
    outPath: '',
    bbox: DEFAULT_MINSK_BBOX,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--check-cap') {
      args.checkCap = true;
    } else if (token === '--no-check-cap') {
      args.checkCap = false;
    } else if (token === '--grid' && argv[i + 1]) {
      const g = Number(argv[++i]);
      if (g !== 2 && g !== 3) {
        throw new Error('--grid must be 2 or 3');
      }
      args.grid = g;
    } else if (token === '--record' && argv[i + 1]) {
      const mins = Number(argv[++i]);
      if (!Number.isFinite(mins) || mins < 0) {
        throw new Error('--record must be a non-negative number of minutes');
      }
      args.recordMin = mins;
    } else if (token === '--interval' && argv[i + 1]) {
      const sec = Number(argv[++i]);
      if (!Number.isFinite(sec) || sec < 2) {
        throw new Error('--interval must be >= 2 seconds');
      }
      args.intervalSec = sec;
    } else if (token === '--out' && argv[i + 1]) {
      args.outPath = argv[++i];
    } else if (token === '--help' || token === '-h') {
      console.log(`Usage: node scripts/brain-stage0/probe.mjs [options]
Options:
  --check-cap / --no-check-cap  Compare full Minsk bbox vs N×N grid (default: enabled)
  --grid <2|3>                  Grid size for cap check (default: 2)
  --record <minutes>            Record NDJSON trace for N minutes (default: 0)
  --interval <seconds>          Snapshot interval >= 2s (default: 3)
  --out <path>                  Output NDJSON path (default: scripts/brain-stage0/data/minsk-trace-<ts>.ndjson)`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

function buildGridTiles(bbox, n) {
  const tiles = [];
  const dLat = (bbox.nw.Latitude - bbox.se.Latitude) / n;
  const dLng = (bbox.se.Longitude - bbox.nw.Longitude) / n;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      tiles.push({
        row: r,
        col: c,
        nw: {
          Latitude: bbox.nw.Latitude - r * dLat,
          Longitude: bbox.nw.Longitude + c * dLng,
        },
        se: {
          Latitude: bbox.nw.Latitude - (r + 1) * dLat,
          Longitude: bbox.nw.Longitude + (c + 1) * dLng,
        },
      });
    }
  }
  return tiles;
}

async function runCapCheck(client, bbox, gridSize) {
  const full = await client.getRectangleVehicles(bbox.nw, bbox.se);
  const fullIds = new Set(full.vehicles.map((v) => String(v.VehicleId)));
  const moving = full.vehicles.filter((v) => Number(v.Speed) > 0).length;
  const withTrip = full.vehicles.filter((v) => v.TripId && String(v.TripId) !== '0').length;
  const tripPct = full.vehicles.length > 0 ? (withTrip / full.vehicles.length) * 100 : 0;

  const tiles = buildGridTiles(bbox, gridSize);
  const tileResults = [];
  const gridIds = new Set();

  for (const tile of tiles) {
    await sleep(120);
    const res = await client.getRectangleVehicles(tile.nw, tile.se);
    for (const v of res.vehicles) {
      gridIds.add(String(v.VehicleId));
    }
    tileResults.push({
      tile: `${tile.row},${tile.col}`,
      count: res.vehicles.length,
      ms: res.ms,
      bytes: res.bytes,
    });
  }

  let missingInFull = 0;
  for (const id of gridIds) {
    if (!fullIds.has(id)) missingInFull++;
  }
  let extraInFull = 0;
  for (const id of fullIds) {
    if (!gridIds.has(id)) extraInFull++;
  }

  const summary = {
    full: {
      count: full.vehicles.length,
      unique: fullIds.size,
      moving,
      withTripPct: Number(tripPct.toFixed(1)),
      ms: full.ms,
      bytes: full.bytes,
      bytesPerVehicle:
        full.vehicles.length > 0 ? Number((full.bytes / full.vehicles.length).toFixed(1)) : 0,
    },
    gridSize,
    tiles: tileResults,
    gridUnique: gridIds.size,
    missingInFull,
    extraInFull,
    capSuspected: missingInFull > Math.max(5, Math.round(gridIds.size * 0.03)),
  };

  console.log('=== Cap Check (Full Minsk vs Grid) ===');
  console.log(
    `Full bbox: count=${summary.full.count} (unique=${summary.full.unique}), moving=${moving}, TripId=${summary.full.withTripPct}%, latency=${full.ms}ms, payload=${full.bytes}B (${summary.full.bytesPerVehicle}B/veh)`
  );
  console.log(
    `Grid ${gridSize}x${gridSize}: unique=${gridIds.size}, tiles=[${tileResults
      .map((t) => `${t.tile}:${t.count}/${t.ms}ms`)
      .join(', ')}]`
  );
  console.log(
    `Diff: missingInFull=${missingInFull}, extraInFull=${extraInFull}${
      summary.capSuspected
        ? '  <-- WARNING: possible upstream vehicle count cap!'
        : '  (no cap detected in this sample)'
    }`
  );
  return summary;
}

function writeLine(stream, obj) {
  return new Promise((resolve, reject) => {
    const line = JSON.stringify(obj) + '\n';
    if (stream.write(line)) {
      resolve();
      return;
    }
    const onDrain = () => {
      stream.off('error', onError);
      resolve();
    };
    const onError = (err) => {
      stream.off('drain', onDrain);
      reject(err);
    };
    stream.once('drain', onDrain);
    stream.once('error', onError);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = new Date();
  const minskTime = formatMinskTime(startedAt);
  console.log(`=== trackBus Stage 0 Telemetry Probe ===`);
  console.log(`Minsk local time (Europe/Minsk): ${minskTime}`);
  console.log(
    `Bbox NW=(${args.bbox.nw.Latitude}, ${args.bbox.nw.Longitude}) SE=(${args.bbox.se.Latitude}, ${args.bbox.se.Longitude})`
  );

  const client = createGrpcClient();
  let stream = null;
  let stopRequested = false;

  const onStop = () => {
    stopRequested = true;
    console.log('\nStopping capture gracefully...');
  };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);

  try {
    let capCheck = null;
    if (args.checkCap) {
      capCheck = await runCapCheck(client, args.bbox, args.grid);
    }

    if (args.recordMin <= 0) {
      return;
    }

    const outPath =
      args.outPath ||
      path.join(
        process.cwd(),
        'scripts',
        'brain-stage0',
        'data',
        `minsk-trace-${formatFileStamp(startedAt)}.ndjson`
      );
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    stream = fs.createWriteStream(outPath, { encoding: 'utf8' });

    await writeLine(stream, {
      type: 'meta',
      startedAtIso: startedAt.toISOString(),
      minskTime,
      bbox: args.bbox,
      intervalSec: args.intervalSec,
      durationMin: args.recordMin,
      capCheck,
    });

    console.log(
      `\n=== Recording ${args.recordMin} min (interval ${args.intervalSec}s) -> ${outPath} ===`
    );

    const endAtMs = Date.now() + args.recordMin * 60_000;
    const intervalMs = args.intervalSec * 1000;
    const fetchedRoutes = new Set();
    const pendingRoutes = [];
    const queuedRoutes = new Set();

    let tracksFetched = 0;
    let trackFetchErrors = 0;
    let trackLoopActive = false;

    const drainTrackQueue = async () => {
      if (trackLoopActive) return;
      trackLoopActive = true;
      try {
        while (pendingRoutes.length > 0 && !stopRequested) {
          const rid = pendingRoutes.shift();
          if (fetchedRoutes.has(rid)) continue;
          try {
            const res = await client.getRouteTrack(rid);
            fetchedRoutes.add(rid);
            tracksFetched++;
            await writeLine(stream, {
              type: 'track',
              routeId: rid,
              fetchedAtMs: Date.now(),
              track: res.track,
            });
          } catch (err) {
            trackFetchErrors++;
            console.warn(
              `[track] route ${rid} failed: ${err instanceof Error ? err.message : String(err)}`
            );
          }
          if (pendingRoutes.length > 0 && !stopRequested) {
            await sleep(150);
          }
        }
      } finally {
        trackLoopActive = false;
      }
    };

    const uniqueVehicles = new Set();
    const movingVehicles = new Set();
    const lastFixByVeh = new Map();
    const fixIntervalsSec = [];
    let genuineShifts = 0;
    let snapIdx = 0;
    let snapErrors = 0;
    let trackDrainPromise = Promise.resolve();

    while (!stopRequested) {
      const tickStart = Date.now();
      if (snapIdx > 0 && tickStart >= endAtMs) break;

      try {
        const res = await client.getRectangleVehicles(args.bbox.nw, args.bbox.se);
        const tsMs = Date.now();
        await writeLine(stream, {
          type: 'snap',
          idx: snapIdx,
          tsMs,
          ms: res.ms,
          bytes: res.bytes,
          vehicles: res.vehicles,
        });

        let snapMoving = 0;
        let newFixes = 0;

        for (const v of res.vehicles) {
          const vid = String(v.VehicleId);
          const rid = String(v.RouteId);
          const spd = Math.max(0, Number(v.Speed) || 0);
          const brg = ((Number(v.Bearing) || 0) % 360 + 360) % 360;
          uniqueVehicles.add(vid);
          if (spd > 0) {
            snapMoving++;
            movingVehicles.add(vid);
            if (rid && rid !== '0' && !fetchedRoutes.has(rid) && !queuedRoutes.has(rid)) {
              queuedRoutes.add(rid);
              pendingRoutes.push(rid);
            }
          }

          const prev = lastFixByVeh.get(vid);
          if (!prev) {
            lastFixByVeh.set(vid, {
              tsMs,
              pt: v.Point,
              spd,
              brg,
              rid,
            });
          } else {
            const movedM = approxDistanceMeters(prev.pt, v.Point);
            const brgChanged = spd >= 5 && angularDiffDeg(prev.brg, brg) > 12;
            const wokeUp = prev.spd <= 1 && spd > 2;
            const routeChanged = prev.rid !== rid;
            if (movedM > 1.5 || brgChanged || wokeUp || routeChanged) {
              const dtSec = (tsMs - prev.tsMs) / 1000;
              if (!routeChanged && (prev.spd >= 5 || spd >= 5) && dtSec >= 2 && dtSec <= 60) {
                fixIntervalsSec.push(dtSec);
              }
              genuineShifts++;
              newFixes++;
              lastFixByVeh.set(vid, { tsMs, pt: v.Point, spd, brg, rid });
            }
          }
        }

        if (pendingRoutes.length > 0 && !trackLoopActive) {
          trackDrainPromise = drainTrackQueue();
        }

        if (snapIdx === 0 || (snapIdx + 1) % 10 === 0) {
          const elapsedSec = Math.round((tsMs - startedAt.getTime()) / 1000);
          console.log(
            `[snap ${snapIdx + 1} @ ${elapsedSec}s] vehicles=${res.vehicles.length} moving=${snapMoving} newFixes=${newFixes} tracks=${tracksFetched} (+${pendingRoutes.length} queued) ms=${res.ms}`
          );
        }

        snapIdx++;
      } catch (err) {
        snapErrors++;
        console.warn(
          `[snap ${snapIdx}] failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      if (stopRequested) break;
      const nextTick = tickStart + intervalMs;
      if (nextTick >= endAtMs) break;
      const waitMs = Math.max(0, nextTick - Date.now());
      if (waitMs > 0) {
        await sleep(waitMs);
      }
    }

    if (!stopRequested) {
      await trackDrainPromise;
    }

    await new Promise((resolve, reject) => {
      stream.end(() => resolve());
      stream.once('error', reject);
    });
    stream = null;

    const medCadence = median(fixIntervalsSec);
    console.log('\n=== Capture Summary ===');
    console.log(`Output: ${outPath}`);
    console.log(`Snapshots: ${snapIdx} (errors: ${snapErrors})`);
    console.log(`Unique vehicles: ${uniqueVehicles.size} (moving: ${movingVehicles.size})`);
    console.log(`Routes with tracks fetched: ${tracksFetched} (errors: ${trackFetchErrors})`);
    console.log(`Genuine GPS shifts observed: ${genuineShifts}`);
    console.log(
      `Median moving inter-fix cadence: ${medCadence !== null ? `${medCadence.toFixed(1)}s (n=${fixIntervalsSec.length})` : 'n/a'}`
    );
  } finally {
    process.off('SIGINT', onStop);
    process.off('SIGTERM', onStop);
    if (stream) {
      try {
        stream.end();
      } catch {
        // ignore
      }
    }
    client.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
