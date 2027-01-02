import {
  angularDiffDeg,
  bearingDegrees,
  buildTrackGeometry,
  distanceMeters,
  getMinskTimeContext,
  parseRoadCellKey,
  projectOntoTrack,
  resolveDirection,
  sampleTrackAt,
  toRoadCellCoord,
  toRoadCellKey,
} from './geo.mjs';

const STALE_VEHICLE_TTL_MS = 45_000;
const LIVE_CORRIDOR_TTL_MS = 180_000;
const MAX_CORRIDOR_SAMPLES_PER_CELL = 16;
const MAX_SNAP_CROSS_M = 85;
const CLEAN_SNAP_CROSS_M = 45;
const STOP_ZONE_M = 35;
const TERMINAL_EXCLUDE_M = 80;
const MIN_DWELL_SEC = 3;
const MAX_DWELL_SEC = 180;
const CADENCE_RING_MAX = 15;
const SLOW_SPEED_THRESHOLD_MS = 2.2; // ~8 km/h

function median(values) {
  if (!values || values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function cellWorldKey(cellKey, dayType, timeSlot) {
  return `${cellKey}|${dayType}|${timeSlot}`;
}

function stopWorldKey(stopId, routeId, dayType, timeSlot) {
  return `${stopId}|${routeId}|${dayType}|${timeSlot}`;
}

export function createWorldModel(options = {}) {
  const tracks = new Map(); // routeId -> { geomA, geomB }
  const stopCellSet = new Set(); // "cy:cx" cells within ±1 cell (~25-35m) of any stop

  const worldCells = new Map();
  const worldStops = new Map();
  const cellsByCellKey = new Map(); // cellKey -> Array<row>
  const stopsByStopId = new Map(); // stopId -> Array<row>
  const vehiclePassports = new Map();
  const cadenceRings = new Map(); // vid -> number[]

  const dirtyCells = new Set();
  const dirtyStops = new Set();
  const dirtyPassports = new Set();

  const vehicles = new Map(); // vid -> live tracking state
  const liveCorridor = new Map(); // cellKey -> [{ vid, tsMs, speedMs }]

  let totalFixesProcessed = 0;
  let totalDwellsProcessed = 0;
  let lastPruneMs = 0;

  function markStopNeighborhood(geom) {
    if (!geom) return;
    for (const s of geom.stops) {
      const { cy, cx } = toRoadCellCoord(s.lat, s.lng);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          stopCellSet.add(`${cy + dy}:${cx + dx}`);
        }
      }
    }
  }

  function isCellNearStop(cellKey) {
    const parts = String(cellKey).split(':');
    if (parts.length !== 4) return false;
    return stopCellSet.has(`${parts[1]}:${parts[2]}`);
  }

  function setRouteTrack(routeId, track) {
    const rid = String(routeId);
    const geomA = buildTrackGeometry(rid, 'A', track?.PointsA);
    const geomB = buildTrackGeometry(rid, 'B', track?.PointsB);
    tracks.set(rid, { geomA, geomB });
    markStopNeighborhood(geomA);
    markStopNeighborhood(geomB);
  }

  if (options.initialTracks) {
    for (const [rid, entry] of options.initialTracks.entries()) {
      setRouteTrack(rid, entry?.track ?? entry);
    }
  }

  function indexWorldCell(row) {
    let list = cellsByCellKey.get(row.cellKey);
    if (!list) {
      list = [];
      cellsByCellKey.set(row.cellKey, list);
    }
    list.push(row);
  }

  function indexWorldStop(row) {
    const sid = String(row.stopId);
    let list = stopsByStopId.get(sid);
    if (!list) {
      list = [];
      stopsByStopId.set(sid, list);
    }
    list.push(row);
  }

  if (options.initialState) {
    if (options.initialState.cells) {
      for (const [k, v] of options.initialState.cells.entries()) {
        const row = { ...v };
        worldCells.set(k, row);
        indexWorldCell(row);
      }
    }
    if (options.initialState.stops) {
      for (const [k, v] of options.initialState.stops.entries()) {
        const row = { ...v };
        worldStops.set(k, row);
        indexWorldStop(row);
      }
    }
    if (options.initialState.passports) {
      for (const [k, v] of options.initialState.passports.entries()) {
        vehiclePassports.set(k, { ...v });
      }
    }
  }

  function recordCorridorSample(cellKey, vid, tsMs, speedMs) {
    let arr = liveCorridor.get(cellKey);
    if (!arr) {
      arr = [];
      liveCorridor.set(cellKey, arr);
    }
    arr.push({ vid, tsMs, speedMs });
    if (arr.length > MAX_CORRIDOR_SAMPLES_PER_CELL) {
      arr.splice(0, arr.length - MAX_CORRIDOR_SAMPLES_PER_CELL);
    }
  }

  function updateCell(cellKey, dayType, timeSlot, speedMs, tsMs) {
    const clampedSpeed = clamp(speedMs, 0, 30);
    const isSlow = clampedSpeed < SLOW_SPEED_THRESHOLD_MS ? 1 : 0;
    const nearStop = isCellNearStop(cellKey) ? 1 : 0;
    const k = cellWorldKey(cellKey, dayType, timeSlot);
    const prev = worldCells.get(k);

    if (!prev) {
      const row = {
        cellKey,
        dayType,
        timeSlot,
        ewmaSpeedMs: clampedSpeed,
        ewmaVarMs2: 0,
        ewmaStopProb: isSlow,
        fastSpeedMs: clampedSpeed,
        slowCount: isSlow,
        totalCount: 1,
        nearStop,
        updatedAt: tsMs,
      };
      worldCells.set(k, row);
      indexWorldCell(row);
    } else {
      const nextCount = prev.totalCount + 1;
      const alpha = Math.max(0.02, 1 / nextCount);
      const diff = clampedSpeed - prev.ewmaSpeedMs;
      prev.ewmaSpeedMs += alpha * diff;
      prev.ewmaVarMs2 = (1 - alpha) * (prev.ewmaVarMs2 + alpha * diff * diff);
      prev.ewmaStopProb += alpha * (isSlow - prev.ewmaStopProb);
      if (clampedSpeed > prev.fastSpeedMs) {
        prev.fastSpeedMs += 0.25 * (clampedSpeed - prev.fastSpeedMs);
      } else {
        prev.fastSpeedMs += 0.002 * (clampedSpeed - prev.fastSpeedMs);
      }
      prev.slowCount += isSlow;
      prev.totalCount = nextCount;
      if (nearStop) prev.nearStop = 1;
      prev.updatedAt = tsMs;
    }

    dirtyCells.add(k);
  }

  function updateWorldStop(stopId, routeId, dayType, timeSlot, dwellSec, passedWithoutStop, tsMs) {
    const stopped = passedWithoutStop ? 0 : 1;
    const k = stopWorldKey(stopId, routeId, dayType, timeSlot);
    const prev = worldStops.get(k);

    if (!prev) {
      const row = {
        stopId,
        routeId,
        dayType,
        timeSlot,
        ewmaDwellSec: stopped ? dwellSec : 0,
        ewmaDwellVar: 0,
        ewmaStopProb: stopped,
        sampleCount: 1,
        updatedAt: tsMs,
      };
      worldStops.set(k, row);
      indexWorldStop(row);
    } else {
      const nextCount = prev.sampleCount + 1;
      const alpha = Math.max(0.05, 1 / nextCount);
      prev.ewmaStopProb += alpha * (stopped - prev.ewmaStopProb);
      if (stopped) {
        if (prev.ewmaDwellSec <= 0) {
          prev.ewmaDwellSec = dwellSec;
          prev.ewmaDwellVar = 0;
        } else {
          const diff = dwellSec - prev.ewmaDwellSec;
          prev.ewmaDwellSec += alpha * diff;
          prev.ewmaDwellVar = (1 - alpha) * (prev.ewmaDwellVar + alpha * diff * diff);
        }
      }
      prev.sampleCount = nextCount;
      prev.updatedAt = tsMs;
    }

    dirtyStops.add(k);
  }

  function updatePassport(vid, vtype, routeId, dtSec, dsM, speedKmh, prevSpeedKmh, isBackwardJump, tsMs) {
    let p = vehiclePassports.get(vid);
    if (!p) {
      p = {
        vid,
        vtype,
        lastRouteId: routeId,
        ewmaCadenceSec: 10,
        cadenceP50Sec: 10,
        cadenceSamples: 0,
        speedRatioEwma: 1,
        speedSamples: 0,
        backwardJumps: 0,
        totalFixes: 0,
        updatedAt: tsMs,
      };
      vehiclePassports.set(vid, p);
    }

    p.vtype = vtype;
    p.lastRouteId = routeId;
    p.totalFixes += 1;
    p.updatedAt = tsMs;

    if (isBackwardJump) {
      p.backwardJumps += 1;
    }

    if (dtSec !== null && (prevSpeedKmh >= 5 || speedKmh >= 5) && dtSec >= 2 && dtSec <= 60) {
      let ring = cadenceRings.get(vid);
      if (!ring) {
        ring = [];
        cadenceRings.set(vid, ring);
      }
      ring.push(dtSec);
      if (ring.length > CADENCE_RING_MAX) ring.shift();
      p.cadenceSamples += 1;
      const med = median(ring);
      if (med !== null) {
        p.cadenceP50Sec = med;
      }
      if (p.cadenceSamples === 1) {
        p.ewmaCadenceSec = dtSec;
      } else {
        p.ewmaCadenceSec += 0.15 * (dtSec - p.ewmaCadenceSec);
      }
    }

    if (dtSec !== null && dsM !== null && dtSec >= 3 && dsM > 2 && dsM <= 600) {
      const avgRepKmh = (prevSpeedKmh + speedKmh) / 2;
      if (avgRepKmh >= 5) {
        const obsKmh = (dsM / dtSec) * 3.6;
        const ratio = clamp(obsKmh / avgRepKmh, 0.3, 2.5);
        p.speedSamples += 1;
        if (p.speedSamples === 1) {
          p.speedRatioEwma = ratio;
        } else {
          p.speedRatioEwma += 0.1 * (ratio - p.speedRatioEwma);
        }
      }
    }

    dirtyPassports.add(vid);
  }

  function findNearbyIntermediateStop(geom, sM) {
    let best = null;
    let bestDist = STOP_ZONE_M + 1;
    for (const st of geom.stops) {
      if (st.cumDistM < TERMINAL_EXCLUDE_M || st.cumDistM > geom.totalLengthM - TERMINAL_EXCLUDE_M) {
        continue;
      }
      const d = Math.abs(sM - st.cumDistM);
      if (d <= STOP_ZONE_M && d < bestDist) {
        best = st;
        bestDist = d;
      }
    }
    return best;
  }

  function isNearTerminal(geom, sM) {
    if (!geom || sM === null) return false;
    return sM < TERMINAL_EXCLUDE_M || sM > geom.totalLengthM - TERMINAL_EXCLUDE_M;
  }

  function processStopStateMachine({
    state,
    geom,
    prevS,
    curS,
    prevSpeedKmh,
    curSpeedKmh,
    dtSec,
    dsM,
    tsMs,
    timeCtx,
    vtype,
    routeId,
    dir,
    vid,
    dwellsOut,
  }) {
    const active = state.stopTracker;

    if (active) {
      active.minSpeedKmh = Math.min(active.minSpeedKmh, curSpeedKmh);
      if (curSpeedKmh <= 3 && active.stoppedAtMs === null) {
        active.stoppedAtMs = tsMs;
      }

      const exitedForward = curS > active.cumDistM + STOP_ZONE_M;
      const pulledOutAfterStop = active.stoppedAtMs !== null && curSpeedKmh >= 6;
      const exitedBackward = curS < active.cumDistM - STOP_ZONE_M * 2;

      if (exitedForward || pulledOutAfterStop) {
        if (active.stoppedAtMs !== null) {
          const dwellSec = (tsMs - active.stoppedAtMs) / 1000;
          if (dwellSec >= MIN_DWELL_SEC && dwellSec <= MAX_DWELL_SEC) {
            dwellsOut.push({
              tsMs,
              dayKey: timeCtx.dayKey,
              stopId: active.stopId,
              routeId,
              dir,
              vid,
              vtype,
              dayType: timeCtx.dayType,
              timeSlot: timeCtx.timeSlot,
              dwellSec: Number(dwellSec.toFixed(1)),
              approachSpeedKmh: active.approachSpeedKmh,
              passedWithoutStop: 0,
            });
            updateWorldStop(
              active.stopId,
              routeId,
              timeCtx.dayType,
              timeCtx.timeSlot,
              dwellSec,
              false,
              tsMs
            );
            totalDwellsProcessed++;
          }
        } else if (active.minSpeedKmh >= 10) {
          dwellsOut.push({
            tsMs,
            dayKey: timeCtx.dayKey,
            stopId: active.stopId,
            routeId,
            dir,
            vid,
            vtype,
            dayType: timeCtx.dayType,
            timeSlot: timeCtx.timeSlot,
            dwellSec: 0,
            approachSpeedKmh: active.approachSpeedKmh,
            passedWithoutStop: 1,
          });
          updateWorldStop(
            active.stopId,
            routeId,
            timeCtx.dayType,
            timeCtx.timeSlot,
            0,
            true,
            tsMs
          );
          totalDwellsProcessed++;
        }
        state.stopTracker = null;
      } else if (exitedBackward || tsMs - active.enteredAtMs > MAX_DWELL_SEC * 1000 + 60_000) {
        state.stopTracker = null;
      }
      return;
    }

    // Not currently inside a stop tracker: check if vehicle entered a stop zone
    const nearby = findNearbyIntermediateStop(geom, curS);
    if (nearby) {
      state.stopTracker = {
        stopId: nearby.stopId,
        cumDistM: nearby.cumDistM,
        enteredAtMs: tsMs,
        stoppedAtMs: curSpeedKmh <= 3 ? tsMs : null,
        minSpeedKmh: curSpeedKmh,
        approachSpeedKmh: prevSpeedKmh,
      };
      return;
    }

    // Check express pass-through across an intermediate stop between two fixes
    if (prevS !== null && dtSec !== null && dsM !== null && dtSec > 0 && dsM > 20 && dsM <= 350) {
      const impliedKmh = (dsM / dtSec) * 3.6;
      if (prevSpeedKmh >= 10 && curSpeedKmh >= 10 && impliedKmh >= 10) {
        for (const st of geom.stops) {
          if (st.cumDistM < TERMINAL_EXCLUDE_M || st.cumDistM > geom.totalLengthM - TERMINAL_EXCLUDE_M) {
            continue;
          }
          if (prevS < st.cumDistM - 20 && curS > st.cumDistM + 20) {
            dwellsOut.push({
              tsMs,
              dayKey: timeCtx.dayKey,
              stopId: st.stopId,
              routeId,
              dir,
              vid,
              vtype,
              dayType: timeCtx.dayType,
              timeSlot: timeCtx.timeSlot,
              dwellSec: 0,
              approachSpeedKmh: prevSpeedKmh,
              passedWithoutStop: 1,
            });
            updateWorldStop(
              st.stopId,
              routeId,
              timeCtx.dayType,
              timeCtx.timeSlot,
              0,
              true,
              tsMs
            );
            totalDwellsProcessed++;
          }
        }
      }
    }
  }

  function pruneOldState(nowMs) {
    for (const [vid, st] of vehicles.entries()) {
      if (nowMs - st.lastSeenMs > STALE_VEHICLE_TTL_MS) {
        vehicles.delete(vid);
      }
    }

    if (nowMs - lastPruneMs >= 5_000) {
      lastPruneMs = nowMs;
      const cutoff = nowMs - LIVE_CORRIDOR_TTL_MS;
      for (const [cellKey, arr] of liveCorridor.entries()) {
        let keepFrom = 0;
        while (keepFrom < arr.length && arr[keepFrom].tsMs < cutoff) {
          keepFrom++;
        }
        if (keepFrom >= arr.length) {
          liveCorridor.delete(cellKey);
        } else if (keepFrom > 0) {
          arr.splice(0, keepFrom);
        }
      }
    }
  }

  function ingestSnapshot(tsMs, rawVehicles) {
    const timeCtx = getMinskTimeContext(tsMs);
    const fixes = [];
    const dwells = [];
    const unknownRoutes = new Set();

    let snappedCount = 0;
    let genuineFixes = 0;

    for (const v of rawVehicles) {
      const pt = v?.Point;
      if (!pt || !Number.isFinite(pt.Latitude) || !Number.isFinite(pt.Longitude)) continue;

      const vid = String(v.VehicleId);
      const routeId = String(v.RouteId);
      const vtype = Number(v.Type) || 0;
      const speedKmh = Math.max(0, Number(v.Speed) || 0);
      const bearing = ((Number(v.Bearing) || 0) % 360 + 360) % 360;
      const tripId = v.TripId && String(v.TripId) !== '0' ? String(v.TripId) : null;
      const rawBrgReliable = speedKmh >= 5;

      const trackEntry = routeId && routeId !== '0' ? tracks.get(routeId) : null;
      if (routeId && routeId !== '0' && !trackEntry) {
        unknownRoutes.add(routeId);
      }

      const prev = vehicles.get(vid);

      // Fast-path early exit for unchanged sightings (skips ~75-80% of geometry scans)
      let rawMovedM = 0;
      let routeIdChanged = false;
      if (prev) {
        rawMovedM = distanceMeters({ Latitude: prev.lat, Longitude: prev.lng }, pt);
        const bearingChanged = rawBrgReliable && angularDiffDeg(prev.bearing, bearing) > 12;
        const speedWokeUp = prev.speedKmh <= 1 && speedKmh > 2;
        routeIdChanged = prev.routeId !== routeId;
        const trackNewlyLoaded = prev.sM === null && Boolean(trackEntry);

        if (!(rawMovedM > 1.5 || bearingChanged || speedWokeUp || routeIdChanged || trackNewlyLoaded)) {
          prev.lastSeenMs = tsMs;
          if (prev.sM !== null) snappedCount++;
          continue;
        }
      }

      // Fast local projection on prev.dir before falling back to full dual-leg resolveDirection
      const headingForProj = rawBrgReliable
        ? bearing
        : (prev?.observedHeadingDeg ?? bearing);
      const useHeading = rawBrgReliable || prev?.observedHeadingDeg !== null;

      let dir = null;
      let geom = null;
      let proj = null;

      if (prev && !routeIdChanged && prev.sM !== null && trackEntry) {
        const prevGeom = prev.dir === 'A' ? trackEntry.geomA : trackEntry.geomB;
        if (prevGeom) {
          const fastProj = projectOntoTrack(pt, headingForProj, useHeading, prevGeom, prev.sM);
          if (
            fastProj &&
            fastProj.crossTrackM <= 30 &&
            fastProj.distM >= prev.sM - 60 &&
            (!rawBrgReliable || angularDiffDeg(bearing, fastProj.segBearingDeg) <= 70)
          ) {
            dir = prev.dir;
            geom = prevGeom;
            proj = fastProj;
          }
        }
      }

      if (dir === null) {
        dir = resolveDirection(
          v,
          trackEntry?.geomA ?? null,
          trackEntry?.geomB ?? null,
          prev ? { observedHeadingDeg: prev.observedHeadingDeg, prevDir: prev.dir } : null
        );
        geom = trackEntry ? (dir === 'A' ? trackEntry.geomA : trackEntry.geomB) : null;
        const sameLegHint = prev && !routeIdChanged && prev.dir === dir ? prev.sM : null;
        proj = geom ? projectOntoTrack(pt, headingForProj, useHeading, geom, sameLegHint) : null;
      }

      const isSnapped = proj !== null && proj.crossTrackM <= MAX_SNAP_CROSS_M;
      const isCleanSnap = proj !== null && proj.crossTrackM <= CLEAN_SNAP_CROSS_M;
      if (isSnapped) snappedCount++;

      const sM = isSnapped ? proj.distM : null;
      const crossM = proj ? proj.crossTrackM : null;
      const effBearing = isSnapped ? proj.segBearingDeg : bearing;
      const cellKey = toRoadCellKey(pt.Latitude, pt.Longitude, effBearing, vtype);

      if (!prev) {
        genuineFixes++;
        totalFixesProcessed++;
        vehicles.set(vid, {
          vid,
          routeId,
          dir,
          tripId,
          vtype,
          lat: pt.Latitude,
          lng: pt.Longitude,
          sM,
          crossTrackM: crossM,
          speedKmh,
          bearing,
          observedSpeedMs: null,
          observedHeadingDeg: null,
          lastSeenMs: tsMs,
          lastFixMs: tsMs,
          stopTracker: null,
        });

        updatePassport(vid, vtype, routeId, null, null, speedKmh, speedKmh, false, tsMs);
        fixes.push({
          tsMs,
          dayKey: timeCtx.dayKey,
          vid,
          routeId,
          dir,
          tripId,
          vtype,
          lat: pt.Latitude,
          lng: pt.Longitude,
          sM,
          crossM,
          bearing: Math.round(bearing),
          speedKmh: Math.round(speedKmh),
          dtPrevMs: null,
          dsM: null,
          cellKey,
        });
        continue;
      }

      prev.lastSeenMs = tsMs;
      const prevPt = { Latitude: prev.lat, Longitude: prev.lng };
      const routeChanged = routeIdChanged || prev.dir !== dir;

      genuineFixes++;
      totalFixesProcessed++;

      const prevS = routeChanged ? null : prev.sM;
      const prevSpeedKmh = prev.speedKmh;
      const dtPrevMs = routeChanged ? null : Math.max(0, tsMs - prev.lastFixMs);
      const dtSec = dtPrevMs !== null ? dtPrevMs / 1000 : null;
      const dsM =
        !routeChanged && sM !== null && prevS !== null
          ? sM - prevS
          : null;
      const isBackwardJump = !routeChanged && isCleanSnap && dsM !== null && dsM < -2.0;

      if (routeChanged) {
        prev.observedSpeedMs = null;
      } else if (
        isCleanSnap &&
        dtSec !== null &&
        dsM !== null &&
        dtSec >= 2 &&
        dtSec <= 25 &&
        dsM >= 2 &&
        dsM <= 300
      ) {
        const vObsMs = dsM / dtSec;
        prev.observedSpeedMs =
          prev.observedSpeedMs === null ? vObsMs : 0.55 * vObsMs + 0.45 * prev.observedSpeedMs;
      }

      updatePassport(vid, vtype, routeId, dtSec, dsM, speedKmh, prevSpeedKmh, isBackwardJump, tsMs);

      const nearTerm = isCleanSnap && isNearTerminal(geom, sM);
      if (!nearTerm && (rawBrgReliable || isCleanSnap)) {
        const currentSpeedMs = speedKmh / 3.6;
        if (currentSpeedMs > 0.1 || isCleanSnap) {
          updateCell(cellKey, timeCtx.dayType, timeCtx.timeSlot, currentSpeedMs, tsMs);
          recordCorridorSample(cellKey, vid, tsMs, currentSpeedMs);
        }

        // Walk intermediate 25m cells traversed along the route polyline between fixes
        if (
          isCleanSnap &&
          geom &&
          prevS !== null &&
          dsM !== null &&
          dtSec !== null &&
          dsM >= 15 &&
          dsM <= 250 &&
          dtSec >= 2 &&
          dtSec <= 25
        ) {
          const vObsMs = dsM / dtSec;
          const visited = new Set([cellKey]);
          for (let d = prevS + 25; d < sM - 10; d += 25) {
            const sample = sampleTrackAt(geom, d);
            if (!sample) continue;
            const midKey = toRoadCellKey(sample.lat, sample.lng, sample.bearingDeg, vtype);
            if (visited.has(midKey)) continue;
            visited.add(midKey);
            updateCell(midKey, timeCtx.dayType, timeCtx.timeSlot, vObsMs, tsMs);
            recordCorridorSample(midKey, vid, tsMs, vObsMs);
          }
        }
      }

      if (routeChanged) {
        prev.stopTracker = null;
      } else if (isCleanSnap && geom && sM !== null) {
        processStopStateMachine({
          state: prev,
          geom,
          prevS,
          curS: sM,
          prevSpeedKmh,
          curSpeedKmh: speedKmh,
          dtSec,
          dsM,
          tsMs,
          timeCtx,
          vtype,
          routeId,
          dir,
          vid,
          dwellsOut: dwells,
        });
      }

      if (!routeChanged && rawMovedM >= 4) {
        prev.observedHeadingDeg = bearingDegrees(prevPt, pt);
      } else if (routeChanged) {
        prev.observedHeadingDeg = null;
      }

      prev.routeId = routeId;
      prev.dir = dir;
      prev.tripId = tripId;
      prev.vtype = vtype;
      prev.lat = pt.Latitude;
      prev.lng = pt.Longitude;
      prev.sM = sM;
      prev.crossTrackM = crossM;
      prev.speedKmh = speedKmh;
      prev.bearing = bearing;
      prev.lastFixMs = tsMs;

      fixes.push({
        tsMs,
        dayKey: timeCtx.dayKey,
        vid,
        routeId,
        dir,
        tripId,
        vtype,
        lat: pt.Latitude,
        lng: pt.Longitude,
        sM,
        crossM,
        bearing: Math.round(bearing),
        speedKmh: Math.round(speedKmh),
        dtPrevMs,
        dsM,
        cellKey,
      });
    }

    pruneOldState(tsMs);

    return {
      fixes,
      dwells,
      stats: {
        total: rawVehicles.length,
        snapped: snappedCount,
        genuineFixes,
        newDwells: dwells.length,
        unknownRoutes: Array.from(unknownRoutes),
      },
    };
  }

  function getCellProfile(cellKey, dayType, timeSlot) {
    const exact = worldCells.get(cellWorldKey(cellKey, dayType, timeSlot));
    if (exact && exact.totalCount >= 5) {
      return { ...exact, fallback: false };
    }

    let totalCount = 0;
    let slowCount = 0;
    let weightedSpeed = 0;
    let weightedVar = 0;
    let weightedStopProb = 0;
    let fastSpeedMs = 0;
    let nearStop = 0;
    let updatedAt = 0;

    const bucket = cellsByCellKey.get(cellKey);
    if (!bucket || bucket.length === 0) return null;
    for (const row of bucket) {
      totalCount += row.totalCount;
      slowCount += row.slowCount;
      weightedSpeed += row.ewmaSpeedMs * row.totalCount;
      weightedVar += row.ewmaVarMs2 * row.totalCount;
      weightedStopProb += row.ewmaStopProb * row.totalCount;
      if (row.fastSpeedMs > fastSpeedMs) fastSpeedMs = row.fastSpeedMs;
      if (row.nearStop) nearStop = 1;
      if (row.updatedAt > updatedAt) updatedAt = row.updatedAt;
    }

    if (totalCount === 0) return null;
    return {
      cellKey,
      dayType,
      timeSlot,
      ewmaSpeedMs: weightedSpeed / totalCount,
      ewmaVarMs2: weightedVar / totalCount,
      ewmaStopProb: weightedStopProb / totalCount,
      fastSpeedMs,
      slowCount,
      totalCount,
      nearStop,
      updatedAt,
      fallback: true,
    };
  }

  function getStopProfile(stopId, routeId, dayType, timeSlot) {
    const exact = worldStops.get(stopWorldKey(stopId, routeId, dayType, timeSlot));
    if (exact && exact.sampleCount >= 3) {
      return { ...exact, fallback: false };
    }

    let totalSamples = 0;
    let dwellWeight = 0;
    let weightedDwell = 0;
    let weightedVar = 0;
    let weightedStopProb = 0;
    let updatedAt = 0;

    const bucket = stopsByStopId.get(String(stopId));
    if (!bucket || bucket.length === 0) return null;
    for (const row of bucket) {
      totalSamples += row.sampleCount;
      weightedStopProb += row.ewmaStopProb * row.sampleCount;
      if (row.ewmaDwellSec > 0) {
        dwellWeight += row.sampleCount;
        weightedDwell += row.ewmaDwellSec * row.sampleCount;
        weightedVar += row.ewmaDwellVar * row.sampleCount;
      }
      if (row.updatedAt > updatedAt) updatedAt = row.updatedAt;
    }

    if (totalSamples === 0) return null;
    return {
      stopId,
      routeId,
      dayType,
      timeSlot,
      ewmaDwellSec: dwellWeight > 0 ? weightedDwell / dwellWeight : 0,
      ewmaDwellVar: dwellWeight > 0 ? weightedVar / dwellWeight : 0,
      ewmaStopProb: weightedStopProb / totalSamples,
      sampleCount: totalSamples,
      updatedAt,
      fallback: true,
    };
  }

  function getVehiclePassport(vid) {
    const p = vehiclePassports.get(String(vid));
    return p ? { ...p } : null;
  }

  function getLiveCorridorSpeed(cellKey, nowMs, excludeVid = null) {
    const arr = liveCorridor.get(cellKey);
    if (!arr || arr.length === 0) return null;

    const cutoff = nowMs - LIVE_CORRIDOR_TTL_MS;
    let weightSum = 0;
    let speedSum = 0;
    let sampleCount = 0;
    let newestTs = 0;
    const vehSet = new Set();
    const exclude = excludeVid !== null ? String(excludeVid) : null;

    for (const sample of arr) {
      if (sample.tsMs < cutoff) continue;
      if (exclude !== null && sample.vid === exclude) continue;
      const ageMs = Math.max(0, nowMs - sample.tsMs);
      const w = 1 - ageMs / LIVE_CORRIDOR_TTL_MS;
      if (w <= 0) continue;
      weightSum += w;
      speedSum += sample.speedMs * w;
      sampleCount++;
      vehSet.add(sample.vid);
      if (sample.tsMs > newestTs) newestTs = sample.tsMs;
    }

    if (sampleCount === 0 || weightSum <= 0) return null;
    return {
      speedMs: speedSum / weightSum,
      sampleCount,
      vehicleCount: vehSet.size,
      ageSec: Number(((nowMs - newestTs) / 1000).toFixed(1)),
    };
  }

  function consumeDirtyState() {
    const cells = [];
    for (const k of dirtyCells) {
      const row = worldCells.get(k);
      if (row) cells.push({ ...row });
    }
    dirtyCells.clear();

    const stops = [];
    for (const k of dirtyStops) {
      const row = worldStops.get(k);
      if (row) stops.push({ ...row });
    }
    dirtyStops.clear();

    const passports = [];
    for (const vid of dirtyPassports) {
      const row = vehiclePassports.get(vid);
      if (row) passports.push({ ...row });
    }
    dirtyPassports.clear();

    return { dirtyCells: cells, dirtyStops: stops, dirtyPassports: passports };
  }

  function getStats() {
    let fast = 0;
    let medium = 0;
    let slow = 0;
    for (const p of vehiclePassports.values()) {
      if (p.cadenceSamples < 2) continue;
      if (p.cadenceP50Sec <= 8) fast++;
      else if (p.cadenceP50Sec <= 14) medium++;
      else slow++;
    }

    return {
      worldCells: worldCells.size,
      worldStops: worldStops.size,
      vehiclePassports: vehiclePassports.size,
      activeVehicles: vehicles.size,
      liveCorridorCells: liveCorridor.size,
      trackedRoutes: tracks.size,
      stopNeighborhoodCells: stopCellSet.size,
      totalFixesProcessed,
      totalDwellsProcessed,
      cadenceClasses: { fast, medium, slow },
    };
  }

  function getHeatmap(nowMs = Date.now(), limit = 150) {
    const liveSlowCells = [];
    for (const cellKey of liveCorridor.keys()) {
      if (isCellNearStop(cellKey)) continue;
      const live = getLiveCorridorSpeed(cellKey, nowMs);
      if (!live || live.vehicleCount < 2 || live.speedMs >= 4.2) continue;
      const parsed = parseRoadCellKey(cellKey);
      if (!parsed) continue;
      liveSlowCells.push({
        cellKey,
        lat: Number(parsed.lat.toFixed(6)),
        lng: Number(parsed.lng.toFixed(6)),
        modeGroup: parsed.modeGroup,
        hBin: parsed.hBin,
        speedKmh: Number((live.speedMs * 3.6).toFixed(1)),
        vehicleCount: live.vehicleCount,
        sampleCount: live.sampleCount,
        ageSec: live.ageSec,
      });
    }
    liveSlowCells.sort((a, b) => a.speedKmh - b.speedKmh || b.vehicleCount - a.vehicleCount);

    // Aggregate world cells across hours for traffic-light candidate ranking
    const cellAgg = new Map();
    for (const row of worldCells.values()) {
      if (row.nearStop) continue;
      let agg = cellAgg.get(row.cellKey);
      if (!agg) {
        agg = {
          totalCount: 0,
          slowCount: 0,
          fastSpeedMs: 0,
          speedWeighted: 0,
        };
        cellAgg.set(row.cellKey, agg);
      }
      agg.totalCount += row.totalCount;
      agg.slowCount += row.slowCount;
      agg.speedWeighted += row.ewmaSpeedMs * row.totalCount;
      if (row.fastSpeedMs > agg.fastSpeedMs) agg.fastSpeedMs = row.fastSpeedMs;
    }

    const trafficLightCells = [];
    for (const [cellKey, agg] of cellAgg.entries()) {
      if (agg.totalCount < 8 || agg.fastSpeedMs < 8.0) continue;
      const slowRatio = agg.slowCount / agg.totalCount;
      if (slowRatio < 0.12 || slowRatio > 0.85) continue;
      const parsed = parseRoadCellKey(cellKey);
      if (!parsed) continue;
      trafficLightCells.push({
        cellKey,
        lat: Number(parsed.lat.toFixed(6)),
        lng: Number(parsed.lng.toFixed(6)),
        modeGroup: parsed.modeGroup,
        hBin: parsed.hBin,
        slowRatio: Number(slowRatio.toFixed(3)),
        avgSpeedKmh: Number(((agg.speedWeighted / agg.totalCount) * 3.6).toFixed(1)),
        fastSpeedKmh: Number((agg.fastSpeedMs * 3.6).toFixed(1)),
        samples: agg.totalCount,
        score: slowRatio * Math.log1p(agg.totalCount),
      });
    }
    trafficLightCells.sort((a, b) => b.score - a.score);

    // Aggregate stops across hours & routes for long-dwell ranking
    const stopAgg = new Map();
    for (const row of worldStops.values()) {
      if (row.ewmaDwellSec <= 0) continue;
      let agg = stopAgg.get(row.stopId);
      if (!agg) {
        agg = { sampleCount: 0, dwellSum: 0, stopProbSum: 0, routes: 0 };
        stopAgg.set(row.stopId, agg);
      }
      agg.sampleCount += row.sampleCount;
      agg.dwellSum += row.ewmaDwellSec * row.sampleCount;
      agg.stopProbSum += row.ewmaStopProb * row.sampleCount;
      agg.routes += 1;
    }

    const longDwellStops = [];
    for (const [stopId, agg] of stopAgg.entries()) {
      if (agg.sampleCount < 3) continue;
      longDwellStops.push({
        stopId,
        avgDwellSec: Number((agg.dwellSum / agg.sampleCount).toFixed(1)),
        stopProb: Number((agg.stopProbSum / agg.sampleCount).toFixed(2)),
        samples: agg.sampleCount,
        routes: agg.routes,
      });
    }
    longDwellStops.sort((a, b) => b.avgDwellSec - a.avgDwellSec || b.samples - a.samples);

    return {
      generatedAtMs: nowMs,
      liveSlowCells: liveSlowCells.slice(0, limit),
      trafficLightCells: trafficLightCells.slice(0, limit).map(({ score: _score, ...rest }) => rest),
      longDwellStops: longDwellStops.slice(0, limit),
    };
  }

  function getVehicleState(vid) {
    const st = vehicles.get(String(vid));
    return st ? { ...st } : null;
  }

  function getTrackGeom(routeId, dir) {
    const entry = tracks.get(String(routeId));
    if (!entry) return null;
    return dir === 'A' ? entry.geomA : entry.geomB;
  }

  return {
    setRouteTrack,
    hasRouteTrack: (routeId) => tracks.has(String(routeId)),
    getTrackGeom,
    getVehicleState,
    ingestSnapshot,
    getCellProfile,
    getStopProfile,
    getVehiclePassport,
    getLiveCorridorSpeed,
    consumeDirtyState,
    getStats,
    getHeatmap,
  };
}
