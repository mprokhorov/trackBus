export const MINSK_BBOX = {
  nw: { Latitude: 54.02, Longitude: 27.32 },
  se: { Latitude: 53.78, Longitude: 27.8 },
};

export const CELL_LAT_DEG = 0.000225; // ~25.0 m at 53.9°N
export const CELL_LNG_DEG = 0.000381; // ~25.0 m at 53.9°N
export const CELL_ORIGIN_LAT = 53.7;
export const CELL_ORIGIN_LNG = 27.2;

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111132;
const LOCAL_SEARCH_BACK_M = 80;
const LOCAL_SEARCH_AHEAD_M = 500;
const LOCAL_FALLBACK_CROSS_M = 45;

function metersPerDegLng(lat) {
  return 111320 * Math.cos(lat * DEG_TO_RAD);
}

export function distanceMeters(a, b) {
  const avgLat = (a.Latitude + b.Latitude) * 0.5;
  const dx = (b.Longitude - a.Longitude) * metersPerDegLng(avgLat);
  const dy = (b.Latitude - a.Latitude) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

export function bearingDegrees(a, b) {
  const lat1 = a.Latitude * DEG_TO_RAD;
  const lat2 = b.Latitude * DEG_TO_RAD;
  const dLng = (b.Longitude - a.Longitude) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function angularDiffDeg(a, b) {
  return Math.abs((((a - b + 540) % 360) + 360) % 360 - 180);
}

export function isValidStopId(rawStopId) {
  const sid = String(rawStopId ?? '').trim();
  return sid.length > 0 && sid !== '0' && !sid.startsWith('-');
}

export function getModeGroup(type) {
  if (type === 2) return 'tram';
  if (type === 3) return 'mini';
  return 'road';
}

export function toRoadCellCoord(lat, lng) {
  const cy = Math.floor((lat - CELL_ORIGIN_LAT) / CELL_LAT_DEG);
  const cx = Math.floor((lng - CELL_ORIGIN_LNG) / CELL_LNG_DEG);
  return { cy, cx };
}

export function toHeadingBin(bearingDeg) {
  const norm = ((Number(bearingDeg) || 0) % 360 + 360) % 360;
  return Math.floor(((norm + 22.5) % 360) / 45);
}

export function toRoadCellKey(lat, lng, bearingDeg, type) {
  const { cy, cx } = toRoadCellCoord(lat, lng);
  const hBin = toHeadingBin(bearingDeg);
  const modeGroup = getModeGroup(type);
  return `${modeGroup}:${cy}:${cx}:${hBin}`;
}

export function parseRoadCellKey(cellKey) {
  const parts = String(cellKey).split(':');
  if (parts.length !== 4) return null;
  const [modeGroup, cyStr, cxStr, hBinStr] = parts;
  const cy = Number(cyStr);
  const cx = Number(cxStr);
  const hBin = Number(hBinStr);
  if (!Number.isFinite(cy) || !Number.isFinite(cx) || !Number.isFinite(hBin)) return null;
  return {
    modeGroup,
    cy,
    cx,
    hBin,
    lat: CELL_ORIGIN_LAT + (cy + 0.5) * CELL_LAT_DEG,
    lng: CELL_ORIGIN_LNG + (cx + 0.5) * CELL_LNG_DEG,
  };
}

export function buildTrackGeometry(routeId, dir, rawPoints) {
  if (!Array.isArray(rawPoints) || rawPoints.length < 2) return null;

  const points = [];
  const cumDistM = [];
  const segBearings = [];
  const stops = [];
  let total = 0;

  for (let i = 0; i < rawPoints.length; i++) {
    const raw = rawPoints[i];
    const pt = raw?.Point;
    if (!pt || !Number.isFinite(pt.Latitude) || !Number.isFinite(pt.Longitude)) continue;

    if (points.length > 0) {
      const prev = points[points.length - 1];
      const stepM = distanceMeters(prev, pt);
      if (stepM >= 0.05) {
        segBearings.push(bearingDegrees(prev, pt));
        total += stepM;
        points.push({ Latitude: pt.Latitude, Longitude: pt.Longitude });
        cumDistM.push(total);
      }
    } else {
      points.push({ Latitude: pt.Latitude, Longitude: pt.Longitude });
      cumDistM.push(0);
    }

    if (isValidStopId(raw?.StopId)) {
      const stopId = String(raw.StopId).trim();
      const lastStop = stops.length > 0 ? stops[stops.length - 1] : null;
      if (!lastStop || lastStop.stopId !== stopId || Math.abs(total - lastStop.cumDistM) > 15) {
        stops.push({
          stopId,
          cumDistM: total,
          lat: pt.Latitude,
          lng: pt.Longitude,
        });
      }
    }
  }

  if (points.length < 2 || total < 10) return null;

  return {
    routeId: String(routeId),
    dir,
    routeKey: `${routeId}_${dir}`,
    points,
    cumDistM,
    segBearings,
    totalLengthM: total,
    stops,
  };
}

function lowerBoundDist(cumDistM, target) {
  let lo = 0;
  let hi = cumDistM.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumDistM[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function scanTrackRange(point, bearing, useBearing, geom, startIdx, endIdx) {
  const { points, cumDistM, segBearings } = geom;
  const mPerLng = metersPerDegLng(point.Latitude);
  let bestScore = Infinity;
  let bestResult = null;

  const lo = Math.max(0, startIdx);
  const hi = Math.min(points.length - 2, endIdx);

  for (let i = lo; i <= hi; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const abx = (p2.Longitude - p1.Longitude) * mPerLng;
    const aby = (p2.Latitude - p1.Latitude) * METERS_PER_DEG_LAT;
    const len2 = abx * abx + aby * aby;
    if (len2 < 0.04) continue;

    const apx = (point.Longitude - p1.Longitude) * mPerLng;
    const apy = (point.Latitude - p1.Latitude) * METERS_PER_DEG_LAT;
    const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / len2));
    const projX = abx * t;
    const projY = aby * t;
    const crossTrackM = Math.hypot(apx - projX, apy - projY);
    const segBearingDeg = segBearings[i] ?? bearingDegrees(p1, p2);

    let score = crossTrackM;
    if (useBearing) {
      score += angularDiffDeg(bearing, segBearingDeg) * 0.7;
    }

    if (score < bestScore) {
      bestScore = score;
      const segLenM = cumDistM[i + 1] - cumDistM[i];
      bestResult = {
        distM: cumDistM[i] + segLenM * t,
        crossTrackM,
        segBearingDeg,
        lat: p1.Latitude + (p2.Latitude - p1.Latitude) * t,
        lng: p1.Longitude + (p2.Longitude - p1.Longitude) * t,
      };
    }
  }

  return bestResult;
}

export function projectOntoTrack(point, bearing, useBearing, geom, prevDistM = null) {
  if (!geom || geom.points.length < 2) return null;

  if (prevDistM !== null && Number.isFinite(prevDistM)) {
    const startIdx = Math.max(0, lowerBoundDist(geom.cumDistM, prevDistM - LOCAL_SEARCH_BACK_M) - 1);
    const endIdx = Math.min(
      geom.points.length - 2,
      lowerBoundDist(geom.cumDistM, prevDistM + LOCAL_SEARCH_AHEAD_M) + 1
    );
    const localBest = scanTrackRange(point, bearing, useBearing, geom, startIdx, endIdx);
    if (localBest && localBest.crossTrackM <= LOCAL_FALLBACK_CROSS_M) {
      return localBest;
    }
  }

  return scanTrackRange(point, bearing, useBearing, geom, 0, geom.points.length - 2);
}

export function sampleTrackAt(geom, distM) {
  if (!geom || geom.points.length < 2) return null;
  const clamped = Math.max(0, Math.min(geom.totalLengthM, distM));
  const idx = lowerBoundDist(geom.cumDistM, clamped);
  if (idx <= 0) {
    return {
      lat: geom.points[0].Latitude,
      lng: geom.points[0].Longitude,
      bearingDeg: geom.segBearings[0] ?? 0,
    };
  }
  const segIdx = Math.min(geom.points.length - 2, idx - 1);
  const d0 = geom.cumDistM[segIdx];
  const d1 = geom.cumDistM[segIdx + 1];
  const t = d1 > d0 ? (clamped - d0) / (d1 - d0) : 0;
  const p1 = geom.points[segIdx];
  const p2 = geom.points[segIdx + 1];
  return {
    lat: p1.Latitude + (p2.Latitude - p1.Latitude) * t,
    lng: p1.Longitude + (p2.Longitude - p1.Longitude) * t,
    bearingDeg: geom.segBearings[segIdx] ?? bearingDegrees(p1, p2),
  };
}

function trackMatchScore(point, bearing, useBearing, geom) {
  if (!geom || geom.points.length < 2) return Infinity;
  const { points, segBearings } = geom;
  const mPerLng = metersPerDegLng(point.Latitude);
  let best = Infinity;

  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const abx = (p2.Longitude - p1.Longitude) * mPerLng;
    const aby = (p2.Latitude - p1.Latitude) * METERS_PER_DEG_LAT;
    const len2 = abx * abx + aby * aby;
    if (len2 < 0.04) continue;

    const apx = (point.Longitude - p1.Longitude) * mPerLng;
    const apy = (point.Latitude - p1.Latitude) * METERS_PER_DEG_LAT;
    const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / len2));
    const distM = Math.hypot(apx - abx * t, apy - aby * t);

    let penalty = distM;
    if (useBearing) {
      const segAngle = segBearings[i] ?? bearingDegrees(p1, p2);
      penalty += angularDiffDeg(bearing, segAngle) * 1.4;
    }
    if (penalty < best) best = penalty;
  }
  return best;
}

export function resolveDirection(vehicle, geomA, geomB, prevHint) {
  if (geomA && geomB) {
    const speedKmh = Number(vehicle.Speed) || 0;
    const rawHeadingTrusted = speedKmh >= 5;
    const heading = rawHeadingTrusted
      ? Number(vehicle.Bearing) || 0
      : (prevHint?.observedHeadingDeg ?? null);
    const useHeading = heading !== null;

    const scoreA = trackMatchScore(vehicle.Point, heading ?? 0, useHeading, geomA);
    const scoreB = trackMatchScore(vehicle.Point, heading ?? 0, useHeading, geomB);

    const threshold = useHeading ? 22 : 10;
    if (Math.abs(scoreA - scoreB) > threshold) {
      return scoreA <= scoreB ? 'A' : 'B';
    }
    if (prevHint?.prevDir) {
      return prevHint.prevDir;
    }
  }
  return vehicle.Direction ? 'B' : 'A';
}

const minskFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Minsk',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const minskContextCache = new Map();

export function getMinskTimeSlot(hour) {
  if (hour <= 4) return 0; // night (00-04)
  if (hour <= 6) return 1; // early morning (05-06)
  if (hour <= 9) return 2; // morning peak (07-09)
  if (hour <= 12) return 3; // late morning (10-12)
  if (hour <= 15) return 4; // afternoon (13-15)
  if (hour <= 19) return 5; // evening peak (16-19)
  if (hour <= 21) return 6; // evening (20-21)
  return 7; // late evening (22-23)
}

export function getMinskTimeContext(tsMs) {
  const minuteBucket = Math.floor(tsMs / 60_000);
  const cached = minskContextCache.get(minuteBucket);
  if (cached) return cached;

  const parts = {};
  for (const part of minskFormatter.formatToParts(new Date(tsMs))) {
    parts[part.type] = part.value;
  }

  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute) % 60;
  const weekday = String(parts.weekday || '');
  const dayType = weekday === 'Sat' || weekday === 'Sun' ? 1 : 0;
  const dayKey = `${parts.year}-${parts.month}-${parts.day}`;

  const ctx = {
    dayKey,
    dayType,
    hour,
    timeSlot: getMinskTimeSlot(hour),
    minute,
    minutesOfDay: hour * 60 + minute,
  };

  if (minskContextCache.size > 120) {
    minskContextCache.clear();
  }
  minskContextCache.set(minuteBucket, ctx);
  return ctx;
}
