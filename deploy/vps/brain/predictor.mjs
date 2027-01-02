import { getMinskTimeContext, sampleTrackAt, toRoadCellKey } from './geo.mjs';

const MAX_PREDICT_CROSS_M = 45;
const TERMINAL_EXCLUDE_M = 80;
const STOP_CEILING_BUFFER_M = 10;
const STOP_DECEL_ZONE_M = 55;
const MAX_CLIENT_CAP_M = 135;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function round6(v) {
  return Math.round(v * 1_000_000) / 1_000_000;
}

function findNextIntermediateStop(geom, sM) {
  for (const st of geom.stops) {
    if (st.cumDistM < TERMINAL_EXCLUDE_M || st.cumDistM > geom.totalLengthM - TERMINAL_EXCLUDE_M) {
      continue;
    }
    if (st.cumDistM > sM + 5) {
      return st;
    }
  }
  return null;
}

export function predictVehicle(vehicle, nowMs, worldModel) {
  if (!vehicle || !worldModel) return null;
  const vid = String(vehicle.VehicleId ?? '');
  if (!vid) return null;

  const state = worldModel.getVehicleState(vid);
  if (!state || state.sM === null || state.crossTrackM === null || state.crossTrackM > MAX_PREDICT_CROSS_M) {
    return null;
  }

  const geom = worldModel.getTrackGeom(state.routeId, state.dir);
  if (!geom) return null;

  const timeCtx = getMinskTimeContext(nowMs);
  const passport = worldModel.getVehiclePassport(vid);
  const cadenceSec =
    passport && passport.cadenceSamples >= 2
      ? clamp(passport.cadenceP50Sec, 5, 28)
      : 10;
  const speedRatio =
    passport && passport.speedSamples >= 2
      ? clamp(1 + (passport.speedRatioEwma - 1) * Math.min(1, passport.speedSamples / 8), 0.78, 1.22)
      : 1.0;

  const nextStop = findNextIntermediateStop(geom, state.sM);
  let nextStopDwellSec = state.vtype === 3 ? 12 : 20;
  let nextStopProb = 0.85;
  let hasStopProfile = false;

  if (nextStop) {
    const stopProf = worldModel.getStopProfile(
      nextStop.stopId,
      state.routeId,
      timeCtx.dayType,
      timeCtx.timeSlot
    );
    if (stopProf) {
      hasStopProfile = true;
      if (stopProf.ewmaDwellSec > 0) {
        nextStopDwellSec = clamp(stopProf.ewmaDwellSec, 5, 90);
      }
      if (stopProf.sampleCount >= 3) {
        nextStopProb = clamp(stopProf.ewmaStopProb, 0.1, 0.98);
      }
    }
  }

  const estAgeSec = clamp((nowMs - state.lastFixMs) / 1000, 0, 45);
  const nearTerminal =
    state.sM < TERMINAL_EXCLUDE_M || state.sM > geom.totalLengthM - TERMINAL_EXCLUDE_M;

  // Helper returning compact hint for stationary regimes
  const buildStationary = (regime, sigmaM) => {
    const pt = sampleTrackAt(geom, state.sM);
    if (!pt) return null;
    const hint = {
      ts: nowMs,
      age: round1(estAgeSec),
      cad: round1(cadenceSec),
      s: round1(state.sM),
      v: 0,
      capM: 0,
      winS: 0,
      sig: round1(sigmaM),
      r: regime,
      lat: round6(pt.lat),
      lng: round6(pt.lng),
    };
    if (nextStop && hasStopProfile) {
      hint.dw = round1(nextStopDwellSec);
      hint.sp = round2(nextStopProb);
    }
    return hint;
  };

  if (nearTerminal && state.speedKmh <= 1 && estAgeSec >= 12) {
    return buildStationary('l', 4);
  }
  if (state.stopTracker && state.stopTracker.stoppedAtMs !== null && state.speedKmh <= 3) {
    return buildStationary('d', 6);
  }
  if (state.speedKmh <= 4 || estAgeSec > 28) {
    return buildStationary('w', Math.min(28, 6 + estAgeSec * 0.4));
  }

  // Initial calibrated speed (m/s)
  const vRep = (state.speedKmh / 3.6) * speedRatio;
  const isSlow = state.speedKmh < 15;
  let v0Raw = vRep;
  if (state.observedSpeedMs !== null && Number.isFinite(state.observedSpeedMs)) {
    if (isSlow || vRep < state.observedSpeedMs * 0.85) {
      v0Raw = Math.min(vRep, 0.70 * vRep + 0.30 * state.observedSpeedMs);
    } else {
      v0Raw = 0.65 * vRep + 0.35 * state.observedSpeedMs;
    }
  }
  if (isSlow) {
    const slowTrust = clamp((state.speedKmh - 4) / 11, 0.25, 1.0);
    v0Raw *= 0.55 + 0.45 * slowTrust;
  }
  const maxV0 = state.speedKmh > 60 ? 22.0 : 16.0;
  const v0 = clamp(v0Raw, 0, maxV0);

  let lastCorridorMs = null;

  function queryRoadAhead(distM) {
    const pt = sampleTrackAt(geom, distM);
    if (!pt) {
      return { vSeg: null, pStop: 0, histVar: 0, liveMs: null };
    }
    const cellKey = toRoadCellKey(pt.lat, pt.lng, pt.bearingDeg, state.vtype);
    const live = worldModel.getLiveCorridorSpeed(cellKey, nowMs, vid);
    const hist = worldModel.getCellProfile(cellKey, timeCtx.dayType, timeCtx.timeSlot);

    const hasLive = live !== null && live.speedMs >= 0;
    const hasHist = hist !== null && hist.totalCount >= 4;
    const wLive = hasLive
      ? clamp(0.40 + 0.15 * live.vehicleCount, 0.40, 0.75) * Math.max(0.25, 1 - live.ageSec / 180)
      : 0;
    const wHist = hasHist ? clamp(hist.totalCount / 20, 0.18, 0.55) : 0;

    let vSeg = null;
    if (wLive + wHist > 0) {
      const num = (hasLive ? live.speedMs * wLive : 0) + (hasHist ? hist.ewmaSpeedMs * wHist : 0);
      vSeg = num / (wLive + wHist);
    }

    let pStop = 0;
    if (hasHist && !hist.nearStop && hist.fastSpeedMs >= 7.5 && hist.ewmaStopProb >= 0.18) {
      pStop = hist.ewmaStopProb;
      if (hasLive && live.ageSec < 45 && live.speedMs > 7.5) {
        pStop *= 0.5;
      }
    }
    if (hasLive && live.ageSec < 60 && live.speedMs < 2.8) {
      pStop = Math.max(pStop, 0.65);
    }

    if (hasLive && lastCorridorMs === null) {
      lastCorridorMs = live.speedMs;
    }

    return {
      vSeg,
      pStop: clamp(pStop, 0, 0.9),
      histVar: hasHist ? Math.max(0, hist.ewmaVarMs2) : 0,
      liveMs: hasLive ? live.speedMs : null,
    };
  }

  // 1D piecewise rollout over estimated hidden age since last genuine fix
  const maxRollSec = isSlow
    ? clamp((state.speedKmh - 4) * 0.65, 2.5, 6.5)
    : clamp(cadenceSec * 1.25, 9, 26);
  const rollSec = Math.min(estAgeSec, maxRollSec);
  const stopBarrierActive = Boolean(nextStop && nextStopProb >= 0.45);
  const stopCeilingM = stopBarrierActive
    ? Math.max(state.sM, nextStop.cumDistM - STOP_CEILING_BUFFER_M)
    : geom.totalLengthM;

  let curS = state.sM;
  let curV = v0;
  let sigma = 6;
  let elapsed = 0;

  while (elapsed < rollSec - 1e-6) {
    const dt = Math.min(1.0, rollSec - elapsed);
    const road = queryRoadAhead(curS + 15);
    if (road.vSeg !== null) {
      const wMomentum = Math.exp(-elapsed / 6.0);
      const effectiveSegV = isSlow
        ? Math.min(road.vSeg, curV)
        : Math.min(road.vSeg, v0 * 1.15);
      const targetV = wMomentum * curV + (1 - wMomentum) * effectiveSegV;
      curV = 0.55 * curV + 0.45 * targetV;
    }

    const baseRisk = isSlow ? 0.72 : 0.90;
    const stopRiskWeight = isSlow ? 0.65 : 0.55;
    const riskFactor = baseRisk / (1 + stopRiskWeight * road.pStop);
    let stepV = clamp(curV * riskFactor, 0, maxV0);

    if (stopBarrierActive) {
      const remToStop = stopCeilingM - curS;
      if (remToStop <= 0) {
        stepV = 0;
        curV = 0;
      } else if (remToStop < STOP_DECEL_ZONE_M) {
        const frac = clamp(remToStop / STOP_DECEL_ZONE_M, 0, 1);
        stepV = Math.min(stepV, Math.max(0, stepV * Math.sqrt(frac)));
      }
    }

    const nextS = Math.min(geom.totalLengthM, stopBarrierActive ? stopCeilingM : geom.totalLengthM, curS + stepV * dt);
    curS = Math.max(curS, nextS);
    sigma += dt * (0.45 + stepV * road.pStop * 0.55 + Math.sqrt(road.histVar) * 0.25);
    elapsed += dt;
  }

  // Compute safe client continuation parameters from curS
  const ahead = queryRoadAhead(curS + 20);
  const winS = isSlow
    ? clamp(maxRollSec - estAgeSec, 0, 5.0)
    : clamp(cadenceSec * 1.15 - estAgeSec, 5.0, 18.0);
  const maxCapForRegime = isSlow
    ? clamp((state.speedKmh - 4) * 2.2, 6, 22)
    : MAX_CLIENT_CAP_M;
  const remToCeiling = Math.max(0, (stopBarrierActive ? stopCeilingM : geom.totalLengthM) - curS);

  let vCont = 0;
  let capM = 0;
  if (remToCeiling > 1.0 && curV > 0.2 && winS > 0.2) {
    const effectiveAheadV =
      ahead.vSeg !== null
        ? isSlow
          ? Math.min(ahead.vSeg, curV)
          : Math.min(ahead.vSeg, curV * 1.15)
        : null;
    const baseContV =
      effectiveAheadV !== null ? 0.55 * curV + 0.45 * effectiveAheadV : curV;
    const baseRisk = isSlow ? 0.72 : 0.90;
    const stopRiskWeight = isSlow ? 0.65 : 0.55;
    const riskFactor = baseRisk / (1 + stopRiskWeight * ahead.pStop);
    const sigmaDamp = 1 / (1 + sigma / 120);
    vCont = clamp(baseContV * riskFactor * sigmaDamp, 0, maxV0);
    capM = clamp(
      Math.min(maxCapForRegime, vCont * winS * 0.85, remToCeiling),
      0,
      maxCapForRegime
    );
    if (capM < 1.0) {
      vCont = 0;
      capM = 0;
    }
  }

  const regime =
    stopBarrierActive && nextStop.cumDistM - curS <= 110 ? 'a' : 'c';
  const predPt = sampleTrackAt(geom, curS);
  if (!predPt) return null;

  const hint = {
    ts: nowMs,
    age: round1(estAgeSec),
    cad: round1(cadenceSec),
    s: round1(curS),
    v: round2(vCont),
    capM: round1(capM),
    winS: round1(capM > 0 ? winS : 0),
    sig: round1(sigma),
    r: regime,
    lat: round6(predPt.lat),
    lng: round6(predPt.lng),
  };

  if (lastCorridorMs !== null) {
    hint.cv = round1(lastCorridorMs);
  }
  if (nextStop && hasStopProfile) {
    hint.dw = round1(nextStopDwellSec);
    hint.sp = round2(nextStopProb);
  }

  return hint;
}

export function enrichVehiclesWithHints(vehicles, nowMs, worldModel) {
  if (!Array.isArray(vehicles) || vehicles.length === 0) return vehicles;
  return vehicles.map((v) => {
    const hint = predictVehicle(v, nowMs, worldModel);
    return hint ? { ...v, Brain: hint } : v;
  });
}
