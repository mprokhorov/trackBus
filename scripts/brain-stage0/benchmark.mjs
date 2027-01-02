#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
import {
  VehicleMotionEngine,
  angularDiffDeg,
  bearingDegrees,
  distanceMeters,
  getTrackGeometry,
  projectPointOntoTrack,
} from '../../src/utils/motionEngine.ts';
import { predictVehicle } from '../../deploy/vps/brain/predictor.mjs';
import { createWorldModel } from '../../deploy/vps/brain/worldModel.mjs';

const MAX_BENCH_CROSS_TRACK_M = 35;
const SUB_STEP_MS = 200;
const MAX_SUB_STEP_GAP_MS = 60_000;

function parseArgs(argv) {
  let tracePath = '';
  let jsonOut = '';
  let withBrain = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--json' && argv[i + 1]) {
      jsonOut = argv[++i];
    } else if (token === '--with-brain') {
      withBrain = true;
    } else if (token === '--help' || token === '-h') {
      console.log(
        'Usage: node scripts/brain-stage0/benchmark.mjs <trace.ndjson> [--with-brain] [--json <out.json>]'
      );
      process.exit(0);
    } else if (!tracePath && !token.startsWith('-')) {
      tracePath = token;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  if (!tracePath) {
    throw new Error('Missing <trace.ndjson> argument');
  }
  return { tracePath, jsonOut, withBrain };
}

function quantile(values, q) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function mean(values) {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function fmt(v, digits = 1) {
  return v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : v.toFixed(digits);
}

// Mirrors src/api/transportApi.ts trackMatchScore & resolveVehicleDirection verbatim
function trackMatchScore(point, bearing, useBearing, trackPoints) {
  if (!trackPoints || trackPoints.length < 2) return Infinity;
  let best = Infinity;
  const mPerLng = 111320 * Math.cos((point.Latitude * Math.PI) / 180);

  for (let i = 0; i < trackPoints.length - 1; i++) {
    const p1 = trackPoints[i].Point;
    const p2 = trackPoints[i + 1].Point;
    const abx = (p2.Longitude - p1.Longitude) * mPerLng;
    const aby = (p2.Latitude - p1.Latitude) * 111132;
    const len2 = abx * abx + aby * aby;
    if (len2 < 0.04) continue;

    const apx = (point.Longitude - p1.Longitude) * mPerLng;
    const apy = (point.Latitude - p1.Latitude) * 111132;
    const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / len2));
    const distM = Math.hypot(apx - abx * t, apy - aby * t);

    let penalty = distM;
    if (useBearing) {
      const segAngle = bearingDegrees(p1, p2);
      const diff = angularDiffDeg(bearing, segAngle);
      penalty += diff * 1.4;
    }
    if (penalty < best) best = penalty;
  }
  return best;
}

function resolveVehicleDirection(vehicle, track, hint) {
  if (track && track.PointsA?.length > 1 && track.PointsB?.length > 1) {
    const speedKmh = Number(vehicle.Speed) || 0;
    const rawHeadingTrusted = speedKmh >= 5;
    const heading = rawHeadingTrusted
      ? Number(vehicle.Bearing) || 0
      : (hint?.observedHeadingDeg ?? null);
    const useHeading = heading !== null;

    const scoreA = trackMatchScore(vehicle.Point, heading ?? 0, useHeading, track.PointsA);
    const scoreB = trackMatchScore(vehicle.Point, heading ?? 0, useHeading, track.PointsB);

    const threshold = useHeading ? 22 : 10;
    if (Math.abs(scoreA - scoreB) > threshold) {
      return scoreA <= scoreB ? 'A' : 'B';
    }
    if (hint?.prevDirection) {
      return hint.prevDirection;
    }
  }
  return vehicle.Direction ? 'B' : 'A';
}

function summarizeErrors(samples, key) {
  const absErrs = [];
  const signedErrs = [];
  const dist2dErrs = [];
  let over5 = 0;
  let over20 = 0;

  for (const s of samples) {
    const e = s[key].errM;
    absErrs.push(Math.abs(e));
    signedErrs.push(e);
    dist2dErrs.push(s[key].dist2dM);
    if (e > 5) over5++;
    if (e > 20) over20++;
  }

  const n = samples.length;
  return {
    n,
    maeM: mean(absErrs),
    p50M: quantile(absErrs, 0.5),
    p75M: quantile(absErrs, 0.75),
    p90M: quantile(absErrs, 0.9),
    p95M: quantile(absErrs, 0.95),
    biasM: mean(signedErrs),
    overshoot5Pct: n > 0 ? (over5 / n) * 100 : null,
    overshoot20Pct: n > 0 ? (over20 / n) * 100 : null,
    mae2dM: mean(dist2dErrs),
  };
}

function printMetricsRow(label, m) {
  console.log(
    `${label.padEnd(24)} | ${String(m.n).padStart(4)} | ${fmt(m.maeM).padStart(6)} | ${fmt(m.p50M).padStart(6)} | ${fmt(m.p75M).padStart(6)} | ${fmt(m.p90M).padStart(6)} | ${fmt(m.p95M).padStart(6)} | ${fmt(m.biasM).padStart(6)} | ${fmt(m.overshoot5Pct).padStart(5)}% | ${fmt(m.overshoot20Pct).padStart(5)}% | ${fmt(m.mae2dM).padStart(6)}`
  );
}

async function loadTrace(tracePath) {
  let meta = null;
  const tracks = new Map();
  const snaps = [];

  const rl = readline.createInterface({
    input: fs.createReadStream(tracePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const obj = JSON.parse(trimmed);
    if (obj.type === 'meta') {
      meta = obj;
    } else if (obj.type === 'track') {
      tracks.set(String(obj.routeId), obj.track);
    } else if (obj.type === 'snap') {
      snaps.push(obj);
    }
  }

  snaps.sort((a, b) => a.tsMs - b.tsMs);
  return { meta, tracks, snaps };
}

function advanceEngines(engNoPred, engCurrent, engBrain, activeVids, prevT, curT) {
  if (prevT === null || curT <= prevT) return;
  const gapMs = curT - prevT;
  if (gapMs > MAX_SUB_STEP_GAP_MS) {
    for (const vid of activeVids) {
      engNoPred.evaluatePosition(vid, curT, false, false);
      engCurrent.evaluatePosition(vid, curT, true, false);
      if (engBrain) engBrain.evaluatePosition(vid, curT, true, true);
    }
    return;
  }
  for (let t = prevT + SUB_STEP_MS; t < curT; t += SUB_STEP_MS) {
    for (const vid of activeVids) {
      engNoPred.evaluatePosition(vid, t, false, false);
      engCurrent.evaluatePosition(vid, t, true, false);
      if (engBrain) engBrain.evaluatePosition(vid, t, true, true);
    }
  }
}

async function main() {
  const { tracePath, jsonOut, withBrain } = parseArgs(process.argv.slice(2));
  const { meta, tracks, snaps } = await loadTrace(tracePath);

  if (snaps.length < 2) {
    console.log(`Trace has only ${snaps.length} snapshot(s); need >= 2 to benchmark.`);
    return;
  }

  const t0Ms = snaps[0].tsMs;
  const durationSec = (snaps[snaps.length - 1].tsMs - t0Ms) / 1000;

  const engNoPred = new VehicleMotionEngine();
  const engCurrent = new VehicleMotionEngine();
  const engBrain = withBrain ? new VehicleMotionEngine() : null;
  const worldModel = withBrain ? createWorldModel({ initialTracks: tracks }) : null;
  const truthState = new Map();
  const activeVids = new Set();

  const uniqueVehicles = new Set();
  const snappedMovingVehicles = new Set();
  const cadenceSec = [];
  const speedRatios = [];
  const speedDiffsKmh = [];
  let totalGenuineFixesMoving = 0;
  let backwardJumps = 0;
  let evalSamples = [];

  let prevT = null;

  for (const snap of snaps) {
    const curT = snap.tsMs - t0Ms;

    // 1. Step causal engines forward in <=200ms physics increments up to curT
    if (prevT !== null) {
      advanceEngines(engNoPred, engCurrent, engBrain, activeVids, prevT, curT);
    }

    // 2. Capture causal predictions at curT BEFORE ingesting the new snapshot
    const predsNoPred = new Map();
    const predsCurrent = new Map();
    const predsBrain = new Map();
    const prevRecMeta = new Map();
    if (prevT !== null) {
      for (const vid of activeVids) {
        const recCur = engCurrent.getRecord(vid);
        const distToNextStopM =
          recCur?.nextStopDistM != null && recCur?.rawTrackDistM != null
            ? recCur.nextStopDistM - recCur.rawTrackDistM
            : null;
        prevRecMeta.set(vid, {
          isLayover: recCur?.isLayover ?? false,
          distToNextStopM,
        });
        predsNoPred.set(vid, engNoPred.evaluatePosition(vid, curT, false, false));
        predsCurrent.set(vid, engCurrent.evaluatePosition(vid, curT, true, false));
        if (engBrain) {
          predsBrain.set(vid, engBrain.evaluatePosition(vid, curT, true, true));
        }
      }
    }

    // Update worldModel strictly AFTER capturing causal predictions for snap_i (no leakage)
    if (worldModel) {
      worldModel.ingestSnapshot(snap.tsMs, snap.vehicles);
    }

    // 3. Evaluate genuine new fixes strictly against causal predictions, then ingest
    for (const v of snap.vehicles) {
      const vid = String(v.VehicleId);
      const rid = String(v.RouteId);
      const track = tracks.get(rid) || null;
      const spdKmh = Math.max(0, Number(v.Speed) || 0);
      const rawBrg = ((Number(v.Bearing) || 0) % 360 + 360) % 360;
      const rawBrgReliable = spdKmh >= 5;

      uniqueVehicles.add(vid);

      const hint = engCurrent.getDirectionHint(vid);
      const dir = resolveVehicleDirection(v, track, hint);
      const geom = track ? getTrackGeometry(rid, dir, track) : null;

      const prevTruth = truthState.get(vid);
      const routeChanged = !prevTruth || prevTruth.routeId !== rid || prevTruth.dir !== dir;
      const headingForProj = rawBrgReliable
        ? rawBrg
        : (prevTruth?.observedHeadingDeg ?? hint.observedHeadingDeg ?? rawBrg);
      const useHeadingForProj =
        rawBrgReliable || prevTruth?.observedHeadingDeg != null || hint.observedHeadingDeg != null;

      const proj = geom
        ? projectPointOntoTrack(
            v.Point,
            headingForProj,
            useHeadingForProj,
            geom,
            routeChanged ? null : prevTruth.s
          )
        : null;
      const isSnapped = proj !== null && proj.crossTrackM <= MAX_BENCH_CROSS_TRACK_M;

      if (isSnapped && spdKmh > 0) {
        snappedMovingVehicles.add(vid);
      }

      if (!prevTruth) {
        truthState.set(vid, {
          tsMs: snap.tsMs,
          s: proj ? proj.distM : null,
          lat: v.Point.Latitude,
          lng: v.Point.Longitude,
          speedKmh: spdKmh,
          bearing: rawBrg,
          routeId: rid,
          dir,
          crossTrackM: proj ? proj.crossTrackM : Infinity,
          observedHeadingDeg: null,
        });
      } else {
        const prevPt = { Latitude: prevTruth.lat, Longitude: prevTruth.lng };
        const rawMovedM = distanceMeters(prevPt, v.Point);
        const brgChanged = rawBrgReliable && angularDiffDeg(prevTruth.bearing, rawBrg) > 12;
        const speedWokeUp = prevTruth.speedKmh <= 1 && spdKmh > 2;
        const isGenuineFix = rawMovedM > 1.5 || brgChanged || speedWokeUp || routeChanged;

        if (isGenuineFix) {
          const dtSec = (snap.tsMs - prevTruth.tsMs) / 1000;
          const bothSnappedSameLeg =
            !routeChanged &&
            isSnapped &&
            proj !== null &&
            prevTruth.s !== null &&
            prevTruth.crossTrackM <= MAX_BENCH_CROSS_TRACK_M;
          const isMovingPair = prevTruth.speedKmh >= 5 || spdKmh >= 5;

          if (bothSnappedSameLeg && isMovingPair) {
            totalGenuineFixesMoving++;
            const ds = proj.distM - prevTruth.s;
            if (ds < -2.0) {
              backwardJumps++;
            }
            if (dtSec >= 2 && dtSec <= 60) {
              cadenceSec.push(dtSec);
            }
            if (dtSec >= 3 && ds > 2.0 && ds <= 600) {
              const obsKmh = (ds / dtSec) * 3.6;
              const avgRepKmh = (prevTruth.speedKmh + spdKmh) / 2;
              if (avgRepKmh >= 5) {
                speedRatios.push(obsKmh / avgRepKmh);
                speedDiffsKmh.push(obsKmh - avgRepKmh);
              }
            }

            const pNo = predsNoPred.get(vid);
            const pCur = predsCurrent.get(vid);
            const metaPrev = prevRecMeta.get(vid);
            if (
              dtSec >= 3 &&
              dtSec <= 45 &&
              ds >= -20 &&
              ds <= 600 &&
              metaPrev &&
              !metaPrev.isLayover &&
              pNo?.isSnapped &&
              pNo.trackDistM !== null &&
              pCur?.isSnapped &&
              pCur.trackDistM !== null
            ) {
              const actualPt = { Latitude: proj.lat, Longitude: proj.lng };
              const rawHoldPt = { Latitude: prevTruth.lat, Longitude: prevTruth.lng };
              const regime =
                metaPrev.distToNextStopM !== null &&
                metaPrev.distToNextStopM >= 0 &&
                metaPrev.distToNextStopM <= 100
                  ? 'approaching_stop'
                  : prevTruth.speedKmh >= 15
                    ? 'cruising'
                    : 'slow_or_start';

              const pBr = engBrain ? predsBrain.get(vid) : null;
              const sample = {
                dtSec,
                regime,
                rawHold: {
                  errM: prevTruth.s - proj.distM,
                  dist2dM: distanceMeters(rawHoldPt, actualPt),
                },
                noPred: {
                  errM: pNo.trackDistM - proj.distM,
                  dist2dM: distanceMeters({ Latitude: pNo.lat, Longitude: pNo.lng }, actualPt),
                },
                current: {
                  errM: pCur.trackDistM - proj.distM,
                  dist2dM: distanceMeters({ Latitude: pCur.lat, Longitude: pCur.lng }, actualPt),
                },
              };
              if (engBrain && pBr?.isSnapped && pBr.trackDistM !== null) {
                sample.brain = {
                  errM: pBr.trackDistM - proj.distM,
                  dist2dM: distanceMeters({ Latitude: pBr.lat, Longitude: pBr.lng }, actualPt),
                };
              }
              if (!engBrain || sample.brain) {
                evalSamples.push(sample);
              }
            }
          }

          const nextObservedHeading =
            !routeChanged && rawMovedM >= 4 ? bearingDegrees(prevPt, v.Point) : prevTruth.observedHeadingDeg;

          truthState.set(vid, {
            tsMs: snap.tsMs,
            s: proj ? proj.distM : null,
            lat: v.Point.Latitude,
            lng: v.Point.Longitude,
            speedKmh: spdKmh,
            bearing: rawBrg,
            routeId: rid,
            dir,
            crossTrackM: proj ? proj.crossTrackM : Infinity,
            observedHeadingDeg: routeChanged ? null : nextObservedHeading,
          });
        }
      }

      // 4. Ingest observation into engines for future causal steps
      engNoPred.ingestVehicle(v, dir, track, curT);
      engCurrent.ingestVehicle(v, dir, track, curT);
      if (engBrain && worldModel) {
        const brainHint = predictVehicle(v, snap.tsMs, worldModel);
        engBrain.ingestVehicle(brainHint ? { ...v, Brain: brainHint } : v, dir, track, curT);
      }
      activeVids.add(vid);
    }

    prevT = curT;
  }

  // ===== Output Report =====

  console.log('=== trackBus Stage 0/2 Telemetry & Causal Prediction Benchmark ===');
  console.log(`Trace: ${tracePath}`);
  if (meta?.minskTime) {
    console.log(`Captured (Europe/Minsk): ${meta.minskTime} | interval=${meta.intervalSec}s`);
  }
  console.log(
    `Snapshots: ${snaps.length} | Duration: ${durationSec.toFixed(1)}s | Routes w/ track: ${tracks.size} | Unique vehicles: ${uniqueVehicles.size} | Snapped moving: ${snappedMovingVehicles.size}`
  );

  console.log('\n--- 1. Telemetry & Tracker Cadence Diagnostics ---');
  console.log(
    `Moving inter-fix Δt (s): n=${cadenceSec.length}, P10=${fmt(quantile(cadenceSec, 0.1))}, P25=${fmt(quantile(cadenceSec, 0.25))}, P50=${fmt(quantile(cadenceSec, 0.5))}, P75=${fmt(quantile(cadenceSec, 0.75))}, P90=${fmt(quantile(cadenceSec, 0.9))}, max=${fmt(quantile(cadenceSec, 1))}`
  );
  console.log(
    `Observed/Reported speed ratio: P50=${fmt(quantile(speedRatios, 0.5), 2)} (n=${speedRatios.length}), median diff=${fmt(quantile(speedDiffsKmh, 0.5))} km/h`
  );
  const backPct =
    totalGenuineFixesMoving > 0 ? (backwardJumps / totalGenuineFixesMoving) * 100 : null;
  console.log(
    `Backward jumps (s_k < s_{k-1} - 2m): ${backwardJumps}/${totalGenuineFixesMoving} (${fmt(backPct)}%)`
  );

  console.log('\n--- 2. Causal Forward Prediction Benchmark ---');
  const header =
    'Model                    |    N | MAE(m) | P50(m) | P75(m) | P90(m) | P95(m) | Bias(m)| Ov>5m  | Ov>20m | 2D MAE';
  console.log(header);
  console.log('-'.repeat(header.length));

  const mRaw = summarizeErrors(evalSamples, 'rawHold');
  const mNo = summarizeErrors(evalSamples, 'noPred');
  const mCur = summarizeErrors(evalSamples, 'current');
  const mBrain = withBrain ? summarizeErrors(evalSamples, 'brain') : null;
  printMetricsRow('Raw Hold (frozen)', mRaw);
  printMetricsRow('motionEngine (no-pred)', mNo);
  printMetricsRow('motionEngine (current)', mCur);
  if (mBrain) {
    printMetricsRow('motionEngine+Brain (S2)', mBrain);
  }

  const gapBuckets = [
    { label: 'Gap [3-8s)', pred: (s) => s.dtSec >= 3 && s.dtSec < 8 },
    { label: 'Gap [8-14s)', pred: (s) => s.dtSec >= 8 && s.dtSec < 14 },
    { label: 'Gap [14-22s)', pred: (s) => s.dtSec >= 14 && s.dtSec < 22 },
    { label: 'Gap [22-45s]', pred: (s) => s.dtSec >= 22 && s.dtSec <= 45 },
  ];
  const focusKey = withBrain ? 'brain' : 'current';
  const focusLabel = withBrain ? 'motionEngine+Brain (Stage 2)' : 'motionEngine (current)';
  console.log(`\n--- 3. ${focusLabel} by Gap Age Δt ---`);
  console.log(header);
  console.log('-'.repeat(header.length));
  const byGap = {};
  for (const b of gapBuckets) {
    const sub = evalSamples.filter(b.pred);
    const ms = summarizeErrors(sub, focusKey);
    byGap[b.label] = ms;
    printMetricsRow(b.label, ms);
  }

  const regimeBuckets = [
    { label: 'cruising (>=15km/h)', key: 'cruising' },
    { label: 'approaching_stop <=100m', key: 'approaching_stop' },
    { label: 'slow_or_start (<15km/h)', key: 'slow_or_start' },
  ];
  console.log(`\n--- 4. ${focusLabel} by Regime ---`);
  console.log(header);
  console.log('-'.repeat(header.length));
  const byRegime = {};
  for (const r of regimeBuckets) {
    const sub = evalSamples.filter((s) => s.regime === r.key);
    const ms = summarizeErrors(sub, focusKey);
    byRegime[r.key] = ms;
    printMetricsRow(r.label, ms);
  }

  console.log(
    '\nMethodological note: error is measured causally against the NEXT genuine API fix (inter-fix prediction error).'
  );
  console.log(
    'Constant hidden uplink latency (tracker -> carrier -> transport-by.app:1444) is NOT included here; it will be calibrated via scoreboard arrival transitions / field GPS in Stage 1-4.'
  );

  if (jsonOut) {
    const report = {
      tracePath,
      meta,
      withBrain,
      snapshots: snaps.length,
      durationSec,
      tracksCount: tracks.size,
      uniqueVehicles: uniqueVehicles.size,
      snappedMovingVehicles: snappedMovingVehicles.size,
      cadenceSec: {
        n: cadenceSec.length,
        p10: quantile(cadenceSec, 0.1),
        p25: quantile(cadenceSec, 0.25),
        p50: quantile(cadenceSec, 0.5),
        p75: quantile(cadenceSec, 0.75),
        p90: quantile(cadenceSec, 0.9),
        max: quantile(cadenceSec, 1),
      },
      speedRatioP50: quantile(speedRatios, 0.5),
      speedDiffKmhP50: quantile(speedDiffsKmh, 0.5),
      backwardJumps,
      totalGenuineFixesMoving,
      models: {
        rawHold: mRaw,
        noPred: mNo,
        current: mCur,
        ...(mBrain ? { brain: mBrain } : {}),
      },
      byGap,
      byRegime,
    };
    fs.writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(`\nJSON report saved to: ${jsonOut}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
