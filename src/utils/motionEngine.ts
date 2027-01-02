import type {
  ApiRouteTrack,
  ApiScoreboardItem,
  ApiStop,
  ApiTrackPoint,
  ApiVehicle,
  ApiVehicleBrainHint,
  EtaStatus,
  GeoPoint,
  RouteDirection,
  TransportType,
} from '../types/transport';

// --- Fast local equirectangular geo math (accurate to cm at Belarus latitudes ~53.9°N) ---

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111132;

function metersPerDegLng(lat: number): number {
  return 111320 * Math.cos(lat * DEG_TO_RAD);
}

export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const midLat = (a.Latitude + b.Latitude) * 0.5;
  const dy = (b.Latitude - a.Latitude) * METERS_PER_DEG_LAT;
  const dx = (b.Longitude - a.Longitude) * metersPerDegLng(midLat);
  return Math.hypot(dx, dy);
}

export function bearingDegrees(a: GeoPoint, b: GeoPoint): number {
  const lat1 = a.Latitude * DEG_TO_RAD;
  const lat2 = b.Latitude * DEG_TO_RAD;
  const dLng = (b.Longitude - a.Longitude) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function angularDiffDeg(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

export function shortestAngleDeltaDeg(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

// --- Precomputed Route Track Geometry ---

export interface TrackVertex {
  lat: number;
  lng: number;
  cumDistM: number;
  segBearingDeg: number;
  stopId: string | null;
}

export interface TrackStopAnchor {
  stopId: string;
  cumDistM: number;
}

export interface TrackGeometry {
  routeKey: string;
  vertices: TrackVertex[];
  stops: TrackStopAnchor[];
  totalLengthM: number;
}

const geometryCache = new Map<string, TrackGeometry>();

function buildTrackGeometry(routeKey: string, points: ApiTrackPoint[]): TrackGeometry | null {
  if (!points || points.length < 2) return null;
  const vertices: TrackVertex[] = [];
  const stops: TrackStopAnchor[] = [];
  let cumDistM = 0;

  for (let i = 0; i < points.length; i++) {
    const cur = points[i].Point;
    const rawStop = points[i].StopId ? String(points[i].StopId) : '-1';
    const stopId = rawStop !== '-1' && rawStop !== '0' ? rawStop : null;

    if (vertices.length > 0) {
      const prev = vertices[vertices.length - 1];
      const segLen = distanceMeters(
        { Latitude: prev.lat, Longitude: prev.lng },
        cur
      );
      if (segLen < 0.2) {
        if (stopId) {
          if (!prev.stopId) prev.stopId = stopId;
          stops.push({ stopId, cumDistM });
        }
        continue;
      }
      cumDistM += segLen;
    }

    if (stopId) {
      stops.push({ stopId, cumDistM });
    }

    vertices.push({
      lat: cur.Latitude,
      lng: cur.Longitude,
      cumDistM,
      segBearingDeg: 0,
      stopId,
    });
  }

  if (vertices.length < 2) return null;

  for (let i = 0; i < vertices.length; i++) {
    const a = i < vertices.length - 1 ? vertices[i] : vertices[i - 1];
    const b = i < vertices.length - 1 ? vertices[i + 1] : vertices[i];
    vertices[i].segBearingDeg = bearingDegrees(
      { Latitude: a.lat, Longitude: a.lng },
      { Latitude: b.lat, Longitude: b.lng }
    );
  }

  return {
    routeKey,
    vertices,
    stops,
    totalLengthM: cumDistM,
  };
}

export function getTrackGeometry(
  routeId: string,
  direction: RouteDirection,
  track?: ApiRouteTrack | null
): TrackGeometry | null {
  const key = `${routeId}_${direction}`;
  const cached = geometryCache.get(key);
  if (cached) return cached;
  if (!track) return null;

  const pts = direction === 'A' ? track.PointsA : track.PointsB;
  const built = buildTrackGeometry(key, pts);
  if (built) geometryCache.set(key, built);
  return built;
}

export interface TrackProjection {
  distM: number;
  crossTrackM: number;
  lat: number;
  lng: number;
  bearingDeg: number;
}

/**
 * Projects a GPS point onto the best matching segment of a directional route track.
 * Uses heading alignment and optional temporal continuity (prevDistM) to avoid
 * jumping across overlapping loops or opposite lanes.
 */
export function projectPointOntoTrack(
  point: GeoPoint,
  bearing: number,
  useBearing: boolean,
  geom: TrackGeometry,
  prevDistM?: number | null
): TrackProjection | null {
  const verts = geom.vertices;
  if (verts.length < 2) return null;

  const mPerLng = metersPerDegLng(point.Latitude);
  let bestScore = Infinity;
  let best: TrackProjection | null = null;

  for (let i = 0; i < verts.length - 1; i++) {
    const a = verts[i];
    const b = verts[i + 1];
    const segLen = b.cumDistM - a.cumDistM;
    if (segLen < 0.01) continue;

    // Local Cartesian projection onto segment AB
    const abx = (b.lng - a.lng) * mPerLng;
    const aby = (b.lat - a.lat) * METERS_PER_DEG_LAT;
    const apx = (point.Longitude - a.lng) * mPerLng;
    const apy = (point.Latitude - a.lat) * METERS_PER_DEG_LAT;
    const len2 = abx * abx + aby * aby;
    const t = len2 > 0 ? clamp((apx * abx + apy * aby) / len2, 0, 1) : 0;

    const projX = abx * t;
    const projY = aby * t;
    const crossTrackM = Math.hypot(apx - projX, apy - projY);
    const distM = a.cumDistM + segLen * t;

    let score = crossTrackM;

    if (useBearing) {
      const angDiff = angularDiffDeg(bearing, a.segBearingDeg);
      // Strong penalty for opposite-direction lane
      score += angDiff * 1.25;
    }

    // Temporal continuity: strongly favor segments near the previous position on circular/overlapping routes
    if (prevDistM !== undefined && prevDistM !== null) {
      const delta = distM - prevDistM;
      if (delta < -90 || delta > 900) {
        score += 110;
      } else if (delta < -20) {
        score += 28;
      }
    }

    if (score < bestScore) {
      bestScore = score;
      best = {
        distM,
        crossTrackM,
        lat: a.lat + (b.lat - a.lat) * t,
        lng: a.lng + (b.lng - a.lng) * t,
        bearingDeg: a.segBearingDeg,
      };
    }
  }

  return best;
}

/**
 * Samples exact geographic coordinates and road tangent bearing at cumulative distance distM.
 */
export function sampleTrackAt(
  geom: TrackGeometry,
  distM: number
): { lat: number; lng: number; bearingDeg: number } {
  const verts = geom.vertices;
  if (distM <= 0) {
    return { lat: verts[0].lat, lng: verts[0].lng, bearingDeg: verts[0].segBearingDeg };
  }
  const last = verts[verts.length - 1];
  if (distM >= last.cumDistM) {
    return { lat: last.lat, lng: last.lng, bearingDeg: last.segBearingDeg };
  }

  // Binary search for segment containing distM
  let lo = 0;
  let hi = verts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (verts[mid].cumDistM <= distM) lo = mid;
    else hi = mid;
  }

  const a = verts[lo];
  const b = verts[hi];
  const span = b.cumDistM - a.cumDistM;
  const t = span > 0.01 ? clamp((distM - a.cumDistM) / span, 0, 1) : 0;

  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
    bearingDeg: a.segBearingDeg,
  };
}

/**
 * Computes a smooth road-aligned tangent bearing at `distM` using a symmetric ±14m chord
 * along the route polyline. Immune to 0m duplicate GIS vertices and tiny stop-bay kinks,
 * while steering naturally around real turns and roundabouts.
 */
export function sampleRoadBearingAt(
  geom: TrackGeometry,
  distM: number,
  halfChordM = 14
): number {
  const maxD = geom.totalLengthM;
  if (maxD < 1) return geom.vertices[0]?.segBearingDeg ?? 0;

  let d0 = Math.max(0, distM - halfChordM);
  let d1 = Math.min(maxD, distM + halfChordM);
  if (d1 - d0 < 4) {
    if (d0 === 0) d1 = Math.min(maxD, 12);
    else d0 = Math.max(0, maxD - 12);
  }

  const p0 = sampleTrackAt(geom, d0);
  const p1 = sampleTrackAt(geom, d1);
  if (Math.hypot(p1.lat - p0.lat, p1.lng - p0.lng) < 1e-7) {
    return p0.bearingDeg;
  }
  return bearingDegrees(
    { Latitude: p0.lat, Longitude: p0.lng },
    { Latitude: p1.lat, Longitude: p1.lng }
  );
}

/**
 * Fast local-window projection onto a contiguous slice [minDistM, maxDistM] of a route polyline.
 * Prevents jumping onto opposite lanes or overlapping loops during kinematic bicycle stepping.
 */
function projectPointOntoTrackWindow(
  point: GeoPoint,
  geom: TrackGeometry,
  minDistM: number,
  maxDistM: number
): TrackProjection | null {
  const verts = geom.vertices;
  if (verts.length < 2) return null;

  const clampedMin = Math.max(0, minDistM);
  const clampedMax = Math.min(geom.totalLengthM, maxDistM);

  let lo = 0;
  let hi = verts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (verts[mid].cumDistM <= clampedMin) lo = mid;
    else hi = mid;
  }

  const mPerLng = metersPerDegLng(point.Latitude);
  let bestCross = Infinity;
  let best: TrackProjection | null = null;

  for (let i = lo; i < verts.length - 1; i++) {
    const a = verts[i];
    const b = verts[i + 1];
    if (a.cumDistM > clampedMax) break;
    const segLen = b.cumDistM - a.cumDistM;
    if (segLen < 0.01) continue;

    const abx = (b.lng - a.lng) * mPerLng;
    const aby = (b.lat - a.lat) * METERS_PER_DEG_LAT;
    const apx = (point.Longitude - a.lng) * mPerLng;
    const apy = (point.Latitude - a.lat) * METERS_PER_DEG_LAT;
    const len2 = abx * abx + aby * aby;
    const t = len2 > 0 ? clamp((apx * abx + apy * aby) / len2, 0, 1) : 0;

    const crossTrackM = Math.hypot(apx - abx * t, apy - aby * t);
    const distM = a.cumDistM + segLen * t;
    if (distM < clampedMin - 0.5 || distM > clampedMax + 0.5) continue;

    if (crossTrackM < bestCross) {
      bestCross = crossTrackM;
      best = {
        distM,
        crossTrackM,
        lat: a.lat + (b.lat - a.lat) * t,
        lng: a.lng + (b.lng - a.lng) * t,
        bearingDeg: a.segBearingDeg,
      };
    }
  }

  return best;
}

function resolveBrainHintTrackDistM(
  hint: ApiVehicleBrainHint,
  geom: TrackGeometry,
  rawDistM: number,
  fallbackBearing: number,
  useBearing: boolean
): number | null {
  const hintPt: GeoPoint = { Latitude: hint.lat, Longitude: hint.lng };
  const win = projectPointOntoTrackWindow(hintPt, geom, rawDistM - 60, rawDistM + 450);
  if (win && win.crossTrackM <= MAX_SNAP_CROSS_TRACK_M) {
    return Math.max(rawDistM, win.distM);
  }
  const full = projectPointOntoTrack(hintPt, fallbackBearing, useBearing, geom, rawDistM);
  if (
    full &&
    full.crossTrackM <= MAX_SNAP_CROSS_TRACK_M &&
    full.distM >= rawDistM - 30 &&
    full.distM <= rawDistM + 450
  ) {
    return Math.max(rawDistM, full.distM);
  }
  return null;
}

/**
 * Computes exact two-bogie rail pose for a tram of bogie wheelbase `wheelbaseM`:
 * front and rear bogies both ride on the track rails while the body spans their chord.
 */
function sampleRailBogiePose(
  geom: TrackGeometry,
  centerDistM: number,
  wheelbaseM: number
): { lat: number; lng: number; bearingDeg: number } {
  const halfL = wheelbaseM * 0.5;
  const maxD = geom.totalLengthM;
  if (maxD < 1) {
    const p = sampleTrackAt(geom, 0);
    return { lat: p.lat, lng: p.lng, bearingDeg: p.bearingDeg };
  }
  const dRear = clamp(centerDistM - halfL, 0, maxD);
  const dFront = clamp(centerDistM + halfL, 0, maxD);
  const pRear = sampleTrackAt(geom, dRear);
  const pFront = sampleTrackAt(geom, dFront);

  if (dFront - dRear < Math.min(wheelbaseM * 0.6, maxD * 0.5)) {
    const mid = sampleTrackAt(geom, clamp(centerDistM, 0, maxD));
    const brg = sampleRoadBearingAt(geom, clamp(centerDistM, 0, maxD), halfL);
    return { lat: mid.lat, lng: mid.lng, bearingDeg: brg };
  }

  return {
    lat: 0.5 * (pRear.lat + pFront.lat),
    lng: 0.5 * (pRear.lng + pFront.lng),
    bearingDeg: bearingDegrees(
      { Latitude: pRear.lat, Longitude: pRear.lng },
      { Latitude: pFront.lat, Longitude: pFront.lng }
    ),
  };
}

/**
 * Estimates peak upcoming road curvature (rad/m) within `lookaheadSpanM` ahead of `distM`
 * so vehicles naturally ease off throttle and brake before sharp intersections and curves.
 */
function estimateUpcomingCurvature(
  geom: TrackGeometry,
  distM: number,
  lookaheadSpanM = 28
): number {
  const maxD = geom.totalLengthM;
  if (maxD < 12) return 0;

  const stepM = 7;
  const nSamples = Math.max(2, Math.floor(lookaheadSpanM / stepM));
  let maxKappa = 0;
  let prevD = clamp(distM, 0, maxD);
  let prevBrg = sampleRoadBearingAt(geom, prevD, 4.5);

  for (let i = 1; i <= nSamples; i++) {
    const nextD = clamp(distM + i * stepM, 0, maxD);
    const segM = nextD - prevD;
    if (segM < 2) break;
    const nextBrg = sampleRoadBearingAt(geom, nextD, 4.5);
    const dAngleRad = angularDiffDeg(prevBrg, nextBrg) * DEG_TO_RAD;
    const kappa = dAngleRad / segM;
    if (kappa > maxKappa) maxKappa = kappa;
    prevD = nextD;
    prevBrg = nextBrg;
  }

  const dA = clamp(distM + 2, 0, maxD);
  const dB = clamp(distM + 18, 0, maxD);
  if (dB - dA >= 6) {
    const brgA = sampleRoadBearingAt(geom, dA, 4.5);
    const brgB = sampleRoadBearingAt(geom, dB, 4.5);
    const wideKappa = (angularDiffDeg(brgA, brgB) * DEG_TO_RAD) / (dB - dA);
    if (wideKappa > maxKappa) maxKappa = wideKappa;
  }

  return maxKappa;
}

function findNextStopDist(geom: TrackGeometry, currentDistM: number): number | null {
  for (const s of geom.stops) {
    if (s.cumDistM > currentDistM + 8) {
      return s.cumDistM;
    }
  }
  return null;
}

export function findStopOnTrack(
  geom: TrackGeometry,
  stopId: string,
  stopPoint?: GeoPoint
): number | null {
  for (const s of geom.stops) {
    if (s.stopId === stopId) return s.cumDistM;
  }
  if (stopPoint) {
    const proj = projectPointOntoTrack(stopPoint, 0, false, geom, null);
    if (proj && proj.crossTrackM <= 65) return proj.distM;
  }
  return null;
}

function countStopsBetween(
  geom: TrackGeometry,
  fromDistM: number,
  toDistM: number
): number {
  let count = 0;
  for (const s of geom.stops) {
    if (s.cumDistM > fromDistM + 20 && s.cumDistM < toDistM - 20) {
      count++;
    }
  }
  return count;
}

// --- Continuous Vehicle Motion Tracker & Conservative Predictor ---

export interface ScoreboardVehicleHint {
  stopId: string;
  stopPoint: GeoPoint;
  vehicleId: string;
  routeId: string;
  etaSec: number;
  receivedAt: number;
}

export interface EvaluatedVehiclePose {
  lng: number;
  lat: number;
  bearing: number;
  speedKmh: number;
  gpsAgeSec: number;
  isStopped: boolean;
  isLayover: boolean;
  isPredicted: boolean;
  isSnapped: boolean;
  trackDistM: number | null;
  routeKey: string | null;
}

interface VehicleMotionRecord {
  vehicleId: string;
  routeId: string;
  direction: RouteDirection;
  type: TransportType;
  number: string;

  // Latest raw GPS snapshot
  rawLat: number;
  rawLng: number;
  rawBearing: number;
  rawSpeedKmh: number;
  rawVehicle: ApiVehicle;
  brainHint: ApiVehicleBrainHint | null;
  brainHintReceivedAt: number;
  brainHintTrackDistM: number | null;

  // Timing & observed real displacement analysis
  firstSeenAt: number;
  lastPollAt: number;
  lastGpsChangeAt: number;
  stationarySinceAt: number | null;
  observedSpeedMs: number | null; // EWMA of actual ground speed between genuine GPS updates
  observedHeadingDeg: number | null; // True heading measured from actual GPS displacement >= 12m
  lastValidMovingBearing: number | null; // Last trusted bearing when moving >= 5 km/h or snapped to road
  typicalCadenceSec: number;      // EWMA of intervals between genuine GPS updates
  gpsUpdatesCount: number;

  // Track-snapped coordinates (when route track is available)
  routeKey: string | null;
  rawTrackDistM: number | null;
  crossTrackM: number;
  nextStopDistM: number | null;
  trackGeom: TrackGeometry | null;
  terminalPoints: GeoPoint[];
  isLayover: boolean;

  // Rendered display state (60fps/120fps ICE longitudinal inertia + wheeled Ackermann kinematics)
  displayLng: number;
  displayLat: number;
  displayBearing: number;
  displayTrackDistM: number | null;
  displaySpeedMs: number;
  displayAccelMs2: number;
  rearLng: number;
  rearLat: number;
  steerAngleRad: number;
  backwardStreak: number;
  lastEvalAt: number;
}

interface VehiclePhysicsProfile {
  wheelbaseM: number;              // Distance between front and rear axles / tram bogies (m)
  anchorAheadOfRearRatio: number;  // Visual marker anchor ahead of rear axle as fraction of wheelbase
  maxSteerRad: number;             // Max front-wheel steering lock angle (rad)
  maxSteerRateRadS: number;        // Max front-wheel angular steering speed (rad/s)
  maxAccelMs2: number;             // Peak low-end ICE/traction acceleration (m/s^2)
  comfortBrakeMs2: number;         // Smooth service braking deceleration (m/s^2)
  firmBrakeMs2: number;            // Firmer braking on sudden red light / target freeze (m/s^2)
  accelJerkMs3: number;            // Throttle tip-in & brake application smoothness (m/s^3)
  releaseJerkMs3: number;          // Throttle lift & brake release smoothness (m/s^3)
  lateralAccelComfortMs2: number;  // Comfortable cornering lateral acceleration (m/s^2)
  isRailBogie: boolean;            // True for two-bogie trams riding fixed steel rails
}

const VEHICLE_PHYSICS: Record<TransportType, VehiclePhysicsProfile> = {
  // Bus (MAZ-203, 12.0m): heavy diesel ICE torque taper, ~6.0m wheelbase
  0: {
    wheelbaseM: 6.0,
    anchorAheadOfRearRatio: 0.5,
    maxSteerRad: 43 * DEG_TO_RAD,
    maxSteerRateRadS: 2.3,
    maxAccelMs2: 1.45,
    comfortBrakeMs2: 1.85,
    firmBrakeMs2: 3.3,
    accelJerkMs3: 2.1,
    releaseJerkMs3: 3.0,
    lateralAccelComfortMs2: 2.1,
    isRailBogie: false,
  },
  // Trolleybus (BKM-321 / Vitovt, 12.3m + trailing poles): anchor sits slightly behind body midpoint
  1: {
    wheelbaseM: 6.2,
    anchorAheadOfRearRatio: 0.36,
    maxSteerRad: 43 * DEG_TO_RAD,
    maxSteerRateRadS: 2.3,
    maxAccelMs2: 1.6,
    comfortBrakeMs2: 1.95,
    firmBrakeMs2: 3.4,
    accelJerkMs3: 2.4,
    releaseJerkMs3: 3.2,
    lateralAccelComfortMs2: 2.15,
    isRailBogie: false,
  },
  // Tram (BKM-62103 / T811, 16.0m): heavy rail traction + exact two-bogie rail guidance
  2: {
    wheelbaseM: 8.4,
    anchorAheadOfRearRatio: 0.5,
    maxSteerRad: 35 * DEG_TO_RAD,
    maxSteerRateRadS: 1.8,
    maxAccelMs2: 1.25,
    comfortBrakeMs2: 1.6,
    firmBrakeMs2: 2.8,
    accelJerkMs3: 1.7,
    releaseJerkMs3: 2.4,
    lateralAccelComfortMs2: 1.85,
    isRailBogie: true,
  },
  // Minibus (Mercedes Sprinter, 7.0m): nimble diesel van, tight 4.3m wheelbase
  3: {
    wheelbaseM: 4.3,
    anchorAheadOfRearRatio: 0.5,
    maxSteerRad: 45 * DEG_TO_RAD,
    maxSteerRateRadS: 2.9,
    maxAccelMs2: 2.25,
    comfortBrakeMs2: 2.55,
    firmBrakeMs2: 4.2,
    accelJerkMs3: 3.3,
    releaseJerkMs3: 4.2,
    lateralAccelComfortMs2: 2.9,
    isRailBogie: false,
  },
  // Metro (fallback profile)
  4: {
    wheelbaseM: 8.4,
    anchorAheadOfRearRatio: 0.5,
    maxSteerRad: 35 * DEG_TO_RAD,
    maxSteerRateRadS: 2.0,
    maxAccelMs2: 1.5,
    comfortBrakeMs2: 1.8,
    firmBrakeMs2: 3.0,
    accelJerkMs3: 2.0,
    releaseJerkMs3: 2.8,
    lateralAccelComfortMs2: 2.0,
    isRailBogie: true,
  },
  // Belarus Railway (timetable-based fallback profile)
  5: {
    wheelbaseM: 12.0,
    anchorAheadOfRearRatio: 0.5,
    maxSteerRad: 25 * DEG_TO_RAD,
    maxSteerRateRadS: 1.5,
    maxAccelMs2: 1.1,
    comfortBrakeMs2: 1.3,
    firmBrakeMs2: 2.2,
    accelJerkMs3: 1.5,
    releaseJerkMs3: 2.0,
    lateralAccelComfortMs2: 1.5,
    isRailBogie: true,
  },
};

function getVehiclePhysicsProfile(type: TransportType): VehiclePhysicsProfile {
  return VEHICLE_PHYSICS[type] ?? VEHICLE_PHYSICS[0];
}

const MAX_SNAP_CROSS_TRACK_M = 85;
const STOP_SAFETY_BUFFER_M = 20;      // Never extrapolate closer than 20m before the next stop
const SPEED_CONSERVATISM = 0.72;      // Conservative pace so prediction rarely outruns lights/traffic
const MAX_HOLD_OVERSHOOT_M = 120;     // Hold steady on track instead of reversing (exceeds max coast)
const MAX_OFFTRACK_HOLD_M = 95;       // Hold steady off-track instead of reversing
const RECORD_STALE_PRUNE_MS = 120_000;
const HINT_TTL_MS = 45_000;
const BRAIN_HINT_TTL_MS = 22_000;
const TERMINAL_LAYOVER_RADIUS_M = 230;
const TERMINAL_LAYOVER_EXIT_RADIUS_M = 260;
const TERMINAL_TRACK_MARGIN_M = 165;

/**
 * Smoothly integrates a velocity starting at `speedMs` at t=0 that decelerates via a
 * raised-cosine taper to 0 m/s at `t = coastWindowSec`, then stays flat forever.
 * Prevents runaway coasting during GPS dropouts AND never collapses backward on timeout.
 */
function smoothCoastDistanceM(
  speedMs: number,
  ageSec: number,
  coastWindowSec: number,
  maxCoastM: number
): number {
  if (speedMs <= 0 || ageSec <= 0 || coastWindowSec <= 0 || maxCoastM <= 0) return 0;
  const t = Math.min(ageSec, coastWindowSec);
  const effSec =
    0.5 * (t + (coastWindowSec / Math.PI) * Math.sin((Math.PI * t) / coastWindowSec));
  return Math.min(speedMs * effSec, maxCoastM);
}

/**
 * Analytical instantaneous velocity (derivative of smoothCoastDistanceM) at `ageSec`.
 * Drops cleanly to 0 once the coast window ends or distance hits `maxCoastM`.
 */
function smoothCoastSpeedMs(
  speedMs: number,
  ageSec: number,
  coastWindowSec: number,
  maxCoastM: number
): number {
  if (speedMs <= 0 || ageSec < 0 || ageSec >= coastWindowSec || maxCoastM <= 0) return 0;
  const effSec =
    0.5 * (ageSec + (coastWindowSec / Math.PI) * Math.sin((Math.PI * ageSec) / coastWindowSec));
  if (speedMs * effSec >= maxCoastM - 0.1) return 0;
  return speedMs * 0.5 * (1 + Math.cos((Math.PI * ageSec) / coastWindowSec));
}

function computeRearAxleFromCenter(
  centerLat: number,
  centerLng: number,
  bearingDeg: number,
  profile: VehiclePhysicsProfile
): { rearLat: number; rearLng: number } {
  const offsetM = profile.wheelbaseM * profile.anchorAheadOfRearRatio;
  const rad = bearingDeg * DEG_TO_RAD;
  return {
    rearLat: centerLat - (Math.cos(rad) * offsetM) / METERS_PER_DEG_LAT,
    rearLng: centerLng - (Math.sin(rad) * offsetM) / metersPerDegLng(centerLat),
  };
}

function initialCruiseSpeedForRecord(rawSpeedKmh: number, isLayover: boolean): number {
  if (isLayover || rawSpeedKmh < 4) return 0;
  return clamp((rawSpeedKmh / 3.6) * SPEED_CONSERVATISM * 0.72, 0, 12);
}

/**
 * Anchors a vehicle's visual pose, rear axle, and steering directly onto `geom` at `distM`.
 */
function anchorKinematicsToTrack(
  rec: VehicleMotionRecord,
  geom: TrackGeometry,
  distM: number,
  resetMotion: boolean
): void {
  const profile = getVehiclePhysicsProfile(rec.type);
  const clampedD = clamp(distM, 0, geom.totalLengthM);

  if (profile.isRailBogie) {
    const pose = sampleRailBogiePose(geom, clampedD, profile.wheelbaseM);
    rec.displayLat = pose.lat;
    rec.displayLng = pose.lng;
    rec.displayBearing = pose.bearingDeg;
  } else {
    const pt = sampleTrackAt(geom, clampedD);
    const halfChord = Math.max(profile.wheelbaseM * 0.55, 3.0);
    rec.displayLat = pt.lat;
    rec.displayLng = pt.lng;
    rec.displayBearing = sampleRoadBearingAt(geom, clampedD, halfChord);
  }

  const rear = computeRearAxleFromCenter(
    rec.displayLat,
    rec.displayLng,
    rec.displayBearing,
    profile
  );
  rec.rearLat = rear.rearLat;
  rec.rearLng = rear.rearLng;
  rec.steerAngleRad = 0;
  rec.displayTrackDistM = clampedD;

  if (resetMotion) {
    rec.displaySpeedMs = initialCruiseSpeedForRecord(rec.rawSpeedKmh, rec.isLayover);
    rec.displayAccelMs2 = 0;
  }
}

/**
 * Advances longitudinal velocity and acceleration with ICE torque taper,
 * finite jerk (inertia), and stopping-distance braking (strictly non-negative, zero reverse).
 */
function stepIceLongitudinal(
  rec: VehicleMotionRecord,
  profile: VehiclePhysicsProfile,
  diffM: number,
  targetVelMs: number,
  maxSpeedMs: number,
  cornerSpeedMs: number,
  dtSec: number,
  crispTracking = false
): number {
  const v = rec.displaySpeedMs;
  let a = rec.displayAccelMs2;

  let vDesired = 0;
  if (diffM <= 0.05 && targetVelMs <= 0.05) {
    vDesired = 0;
  } else if (diffM <= 0) {
    // Slightly ahead of moving target: ease off throttle smoothly instead of slamming brakes
    vDesired = Math.max(0, targetVelMs * clamp(1 + diffM / 6, 0, 1));
  } else {
    const vApproach = Math.sqrt(
      targetVelMs * targetVelMs + 2 * profile.comfortBrakeMs2 * diffM
    );
    // Ease brake pressure in the final 1.8m for a soft, passenger-friendly bus stop
    const vFinal =
      targetVelMs < 0.25 && diffM < 1.8 ? Math.min(vApproach, diffM * 1.45) : vApproach;
    const effectiveCorner =
      crispTracking && diffM > 16
        ? cornerSpeedMs * 1.6
        : diffM > 32
          ? cornerSpeedMs * 1.35
          : cornerSpeedMs;
    const effectiveMax = crispTracking
      ? Math.max(maxSpeedMs, targetVelMs * 1.65, 19.5)
      : diffM > 32
        ? Math.max(maxSpeedMs, 19)
        : maxSpeedMs;
    vDesired = Math.min(vFinal, effectiveMax, effectiveCorner);
  }

  const dv = vDesired - v;
  let desiredAccel: number;
  if (dv >= 0) {
    // Realistic ICE low-end torque with gentle high-speed taper
    const torqueFactor = clamp(1.08 - 0.022 * v, 0.58, 1.08);
    const maxA = crispTracking
      ? profile.maxAccelMs2 * torqueFactor * (diffM > 18 ? 2.1 : diffM > 8 ? 1.65 : 1.3)
      : profile.maxAccelMs2 * torqueFactor * (diffM > 35 ? 1.3 : 1.0);
    desiredAccel = clamp(dv / (crispTracking ? 0.28 : 0.62), 0, maxA);
  } else if (diffM <= 0) {
    desiredAccel = clamp(dv / 0.34, -profile.firmBrakeMs2, 0);
  } else if (vDesired <= 0.15 && v > 0.2) {
    const exactBrake = -(v * v) / (2 * Math.max(diffM, 0.35));
    desiredAccel = clamp(
      Math.min(dv / 0.42, exactBrake),
      -profile.firmBrakeMs2,
      0
    );
  } else {
    desiredAccel = clamp(dv / 0.46, -profile.comfortBrakeMs2 * 1.25, 0);
  }

  // Smooth jerk-limited throttle & brake response (heavy chassis / drivetrain inertia)
  const increasingEffort =
    Math.sign(desiredAccel) === Math.sign(a)
      ? Math.abs(desiredAccel) > Math.abs(a)
      : Math.abs(desiredAccel) > 0.05;
  const baseJerk = increasingEffort ? profile.accelJerkMs3 : profile.releaseJerkMs3;
  const jerkLimit = crispTracking && dv > 0 ? baseJerk * 1.6 : baseJerk;
  const maxDa = jerkLimit * dtSec;
  a += clamp(desiredAccel - a, -maxDa, maxDa);

  let nextV = v + a * dtSec;
  if (nextV <= 0.04 && vDesired <= 0.05) {
    nextV = 0;
    a = 0;
  } else {
    nextV = Math.max(0, nextV);
  }

  let ds = 0.5 * (v + nextV) * dtSec;
  if (targetVelMs <= 0.05 && diffM >= 0 && ds > diffM + 0.02 && nextV < 0.9) {
    ds = diffM;
    nextV = 0;
    a = 0;
  }

  rec.displaySpeedMs = nextV;
  rec.displayAccelMs2 = a;
  return ds;
}

/**
 * Exact non-holonomic Ackermann bicycle step with Pure Pursuit front-wheel steering:
 * - Rear axle rolls strictly along body heading (zero sideways skidding)
 * - Front wheels steer with bounded lock angle and smooth driver steering-wheel turn rate
 * - Exact circular-arc integration keeps heading and position physically coupled to wheel roll
 */
function stepBicycleOnTrack(
  rec: VehicleMotionRecord,
  geom: TrackGeometry,
  profile: VehiclePhysicsProfile,
  dsM: number,
  dtSec: number
): void {
  if (dsM < 1e-4) return;

  const L = profile.wheelbaseM;
  const anchorOffset = L * profile.anchorAheadOfRearRatio;
  let thetaRad = rec.displayBearing * DEG_TO_RAD;
  const curDist = rec.displayTrackDistM ?? 0;

  const lookaheadM = clamp(L * 1.18 + rec.displaySpeedMs * 0.22, L * 1.0, L * 2.0);
  const targetDist = clamp(curDist + lookaheadM, 0, geom.totalLengthM);
  const lookPt = sampleTrackAt(geom, targetDist);

  // Extend virtual tangent past the final vertex so vehicles straighten cleanly into terminals
  let targetLat = lookPt.lat;
  let targetLng = lookPt.lng;
  const remainingToEnd = geom.totalLengthM - curDist;
  if (remainingToEnd < lookaheadM) {
    const extM = lookaheadM - remainingToEnd;
    const endRad = lookPt.bearingDeg * DEG_TO_RAD;
    targetLat += (Math.cos(endRad) * extM) / METERS_PER_DEG_LAT;
    targetLng += (Math.sin(endRad) * extM) / metersPerDegLng(lookPt.lat);
  }

  const mPerLng = metersPerDegLng(rec.rearLat);
  const dx = (targetLng - rec.rearLng) * mPerLng;
  const dy = (targetLat - rec.rearLat) * METERS_PER_DEG_LAT;
  const ld = Math.hypot(dx, dy);

  if (ld > 0.25) {
    const targetBrgDeg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    const alphaRad = shortestAngleDeltaDeg(rec.displayBearing, targetBrgDeg) * DEG_TO_RAD;

    let deltaCmd: number;
    if (Math.abs(alphaRad) >= Math.PI * 0.48) {
      deltaCmd = Math.sign(alphaRad) * profile.maxSteerRad;
    } else {
      const effLd = Math.max(ld, L * 0.75);
      deltaCmd = clamp(
        Math.atan((2 * L * Math.sin(alphaRad)) / effLd),
        -profile.maxSteerRad,
        profile.maxSteerRad
      );
    }

    // Real front-wheel caster self-centering unwinds steering briskly when exiting a turn
    const unwinding = Math.abs(deltaCmd) < Math.abs(rec.steerAngleRad);
    const steerRate =
      profile.maxSteerRateRadS * (unwinding ? 1.45 : 1.0) * (1 + 0.06 * rec.displaySpeedMs);
    const maxSteerStep = steerRate * dtSec;
    rec.steerAngleRad += clamp(deltaCmd - rec.steerAngleRad, -maxSteerStep, maxSteerStep);
  }

  // Exact circular-arc rear-axle integration
  const curvature = Math.tan(rec.steerAngleRad) / L;
  const dTheta = curvature * dsM;
  let stepX: number;
  let stepY: number;

  if (Math.abs(dTheta) < 1e-5) {
    stepX = dsM * Math.sin(thetaRad);
    stepY = dsM * Math.cos(thetaRad);
  } else {
    const R = 1 / curvature;
    stepX = R * (Math.cos(thetaRad) - Math.cos(thetaRad + dTheta));
    stepY = R * (Math.sin(thetaRad + dTheta) - Math.sin(thetaRad));
    thetaRad += dTheta;
  }

  rec.rearLat += stepY / METERS_PER_DEG_LAT;
  rec.rearLng += stepX / metersPerDegLng(rec.rearLat);
  rec.displayBearing = (((thetaRad * 180) / Math.PI) % 360 + 360) % 360;

  rec.displayLat = rec.rearLat + (Math.cos(thetaRad) * anchorOffset) / METERS_PER_DEG_LAT;
  rec.displayLng = rec.rearLng + (Math.sin(thetaRad) * anchorOffset) / metersPerDegLng(rec.rearLat);

  const localProj = projectPointOntoTrackWindow(
    { Latitude: rec.displayLat, Longitude: rec.displayLng },
    geom,
    curDist - 2,
    curDist + Math.max(dsM * 2.5, 16)
  );
  if (localProj) {
    rec.displayTrackDistM = Math.max(curDist, localProj.distM);

    // Gentle recovery only if extreme GIS anomaly pushes vehicle > 14m off track
    if (localProj.crossTrackM > 14) {
      const pull = clamp((localProj.crossTrackM - 14) / 14, 0, 1) * 0.25;
      rec.displayLat += (localProj.lat - rec.displayLat) * pull;
      rec.displayLng += (localProj.lng - rec.displayLng) * pull;
      const rear = computeRearAxleFromCenter(
        rec.displayLat,
        rec.displayLng,
        rec.displayBearing,
        profile
      );
      rec.rearLat = rear.rearLat;
      rec.rearLng = rear.rearLng;
    }
  } else {
    rec.displayTrackDistM = clamp(curDist + dsM, 0, geom.totalLengthM);
  }
}

/**
 * Ackermann bicycle step for vehicles without a loaded route track:
 * steers smoothly toward target point + heading while moving strictly forward on wheels.
 */
function stepBicycleOffTrack(
  rec: VehicleMotionRecord,
  profile: VehiclePhysicsProfile,
  targetLat: number,
  targetLng: number,
  targetHeadingDeg: number,
  dsM: number,
  dtSec: number
): void {
  if (dsM < 1e-4) return;

  const L = profile.wheelbaseM;
  const anchorOffset = L * profile.anchorAheadOfRearRatio;
  let thetaRad = rec.displayBearing * DEG_TO_RAD;

  const mPerLng = metersPerDegLng(rec.rearLat);
  const dx = (targetLng - rec.rearLng) * mPerLng;
  const dy = (targetLat - rec.rearLat) * METERS_PER_DEG_LAT;
  const distToTarget = Math.hypot(dx, dy);

  // When close to the target point, aim slightly past it along targetHeadingDeg to align smoothly
  let aimX = dx;
  let aimY = dy;
  if (distToTarget < L * 1.4) {
    const extM = L * 1.4 - distToTarget;
    const hRad = targetHeadingDeg * DEG_TO_RAD;
    aimX += Math.sin(hRad) * extM;
    aimY += Math.cos(hRad) * extM;
  }

  const ld = Math.hypot(aimX, aimY);
  if (ld > 0.25) {
    const aimBrgDeg = ((Math.atan2(aimX, aimY) * 180) / Math.PI + 360) % 360;
    const alphaRad = shortestAngleDeltaDeg(rec.displayBearing, aimBrgDeg) * DEG_TO_RAD;
    let deltaCmd: number;
    if (Math.abs(alphaRad) >= Math.PI * 0.48) {
      deltaCmd = Math.sign(alphaRad) * profile.maxSteerRad;
    } else {
      const effLd = Math.max(ld, L * 0.85);
      deltaCmd = clamp(
        Math.atan((2 * L * Math.sin(alphaRad)) / effLd),
        -profile.maxSteerRad,
        profile.maxSteerRad
      );
    }
    const steerRate = profile.maxSteerRateRadS * (1 + 0.06 * rec.displaySpeedMs);
    const maxSteerStep = steerRate * dtSec;
    rec.steerAngleRad += clamp(deltaCmd - rec.steerAngleRad, -maxSteerStep, maxSteerStep);
  }

  const curvature = Math.tan(rec.steerAngleRad) / L;
  const dTheta = curvature * dsM;
  let stepX: number;
  let stepY: number;

  if (Math.abs(dTheta) < 1e-5) {
    stepX = dsM * Math.sin(thetaRad);
    stepY = dsM * Math.cos(thetaRad);
  } else {
    const R = 1 / curvature;
    stepX = R * (Math.cos(thetaRad) - Math.cos(thetaRad + dTheta));
    stepY = R * (Math.sin(thetaRad + dTheta) - Math.sin(thetaRad));
    thetaRad += dTheta;
  }

  rec.rearLat += stepY / METERS_PER_DEG_LAT;
  rec.rearLng += stepX / metersPerDegLng(rec.rearLat);
  rec.displayBearing = (((thetaRad * 180) / Math.PI) % 360 + 360) % 360;

  rec.displayLat = rec.rearLat + (Math.cos(thetaRad) * anchorOffset) / METERS_PER_DEG_LAT;
  rec.displayLng = rec.rearLng + (Math.sin(thetaRad) * anchorOffset) / metersPerDegLng(rec.rearLat);
}

function extractTerminalPoints(track?: ApiRouteTrack | null): GeoPoint[] {
  if (!track) return [];
  const raw: GeoPoint[] = [];
  if (track.PointsA?.length) {
    raw.push(track.PointsA[0].Point);
    if (track.PointsA.length > 1) {
      raw.push(track.PointsA[track.PointsA.length - 1].Point);
    }
  }
  if (track.PointsB?.length) {
    raw.push(track.PointsB[0].Point);
    if (track.PointsB.length > 1) {
      raw.push(track.PointsB[track.PointsB.length - 1].Point);
    }
  }
  const unique: GeoPoint[] = [];
  for (const pt of raw) {
    if (!unique.some((u) => distanceMeters(u, pt) < 25)) {
      unique.push(pt);
    }
  }
  return unique;
}

function minDistToTerminals(point: GeoPoint, terminals: GeoPoint[]): number {
  let best = Infinity;
  for (const t of terminals) {
    const d = distanceMeters(point, t);
    if (d < best) best = d;
  }
  return best;
}

function evaluateLayoverState(
  rec: Pick<
    VehicleMotionRecord,
    | 'rawLat'
    | 'rawLng'
    | 'rawSpeedKmh'
    | 'stationarySinceAt'
    | 'lastGpsChangeAt'
    | 'firstSeenAt'
    | 'gpsUpdatesCount'
    | 'trackGeom'
    | 'rawTrackDistM'
    | 'crossTrackM'
    | 'terminalPoints'
    | 'isLayover'
  >,
  now: number
): boolean {
  const rawPt: GeoPoint = { Latitude: rec.rawLat, Longitude: rec.rawLng };
  const termDistM = minDistToTerminals(rawPt, rec.terminalPoints);
  const nearTrackEnd =
    rec.trackGeom !== null &&
    rec.rawTrackDistM !== null &&
    (rec.rawTrackDistM <= TERMINAL_TRACK_MARGIN_M ||
      rec.trackGeom.totalLengthM - rec.rawTrackDistM <= TERMINAL_TRACK_MARGIN_M);

  const nearTerminalEnter = termDistM <= TERMINAL_LAYOVER_RADIUS_M || nearTrackEnd;
  const nearTerminalStay = termDistM <= TERMINAL_LAYOVER_EXIT_RADIUS_M || nearTrackEnd;

  // Leave layover smoothly as soon as vehicle clearly pulls out and starts running the route
  if (rec.rawSpeedKmh >= 4 || !nearTerminalStay) {
    return false;
  }

  // Already in layover: stay until it visibly moves (>= 4 km/h) or leaves terminal area
  if (rec.isLayover) {
    return true;
  }

  if (!nearTerminalEnter) return false;

  const stationarySec =
    rec.stationarySinceAt !== null ? (now - rec.stationarySinceAt) / 1000 : 0;
  const gpsAgeSec = (now - rec.lastGpsChangeAt) / 1000;
  const parkedOffRoadAtTerminal = rec.rawSpeedKmh <= 1 && rec.crossTrackM > 26;

  return (
    rec.rawSpeedKmh <= 1 &&
    (parkedOffRoadAtTerminal || stationarySec >= 12 || gpsAgeSec >= 18)
  );
}

export class VehicleMotionEngine {
  private records = new Map<string, VehicleMotionRecord>();
  private scoreboardHints = new Map<string, ScoreboardVehicleHint>();

  /**
   * Returns temporal continuity & real displacement heading hints for resolveVehicleDirection,
   * preventing stopped vehicles with noisy GPS bearings from flipping 180 deg to the wrong leg.
   */
  getDirectionHint(vehicleId: string): {
    observedHeadingDeg: number | null;
    prevDirection: RouteDirection | null;
  } {
    const rec = this.records.get(String(vehicleId));
    if (!rec) return { observedHeadingDeg: null, prevDirection: null };
    return {
      observedHeadingDeg: rec.observedHeadingDeg ?? rec.lastValidMovingBearing,
      prevDirection: rec.direction,
    };
  }

  /**
   * Ingest a fresh vehicle observation from GetRouteVehicles / GetRectangleVehicles / GetVehiclePosition.
   */
  ingestVehicle(
    vehicle: ApiVehicle,
    direction: RouteDirection,
    track: ApiRouteTrack | null | undefined,
    now = performance.now(),
    options?: { snapImmediately?: boolean }
  ): void {
    const id = String(vehicle.VehicleId);
    const routeId = String(vehicle.RouteId);
    const routeKey = `${routeId}_${direction}`;
    const geom = getTrackGeometry(routeId, direction, track);
    const terminalPoints = extractTerminalPoints(track);

    const existing = this.records.get(id);
    const rawSpeedKmh = Math.max(0, Number(vehicle.Speed) || 0);
    const rawBearing = ((Number(vehicle.Bearing) || 0) % 360 + 360) % 360;
    // Raw GPS bearing is notoriously noisy/perpendicular at 0-4 km/h; only trust when moving >= 5 km/h
    const rawBearingReliable = rawSpeedKmh >= 5;

    if (!existing) {
      const profile = getVehiclePhysicsProfile(vehicle.Type);
      const proj = geom
        ? projectPointOntoTrack(vehicle.Point, rawBearing, rawBearingReliable, geom, null)
        : null;
      const snapped = proj !== null && proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M;
      const halfChord = Math.max(profile.wheelbaseM * 0.55, 3.0);
      const roadBearing =
        snapped && proj && geom ? sampleRoadBearingAt(geom, proj.distM, halfChord) : null;
      const initialBearing = roadBearing ?? rawBearing;
      const initLat = snapped && proj ? proj.lat : vehicle.Point.Latitude;
      const initLng = snapped && proj ? proj.lng : vehicle.Point.Longitude;
      const rear = computeRearAxleFromCenter(initLat, initLng, initialBearing, profile);

      const fresh: VehicleMotionRecord = {
        vehicleId: id,
        routeId,
        direction,
        type: vehicle.Type,
        number: String(vehicle.Number),

        rawLat: vehicle.Point.Latitude,
        rawLng: vehicle.Point.Longitude,
        rawBearing,
        rawSpeedKmh,
        rawVehicle: vehicle,
        brainHint: vehicle.Brain ?? null,
        brainHintReceivedAt: vehicle.Brain ? now : 0,
        brainHintTrackDistM:
          snapped && proj && geom && vehicle.Brain
            ? resolveBrainHintTrackDistM(
                vehicle.Brain,
                geom,
                proj.distM,
                initialBearing,
                roadBearing !== null || rawBearingReliable
              )
            : null,

        firstSeenAt: now,
        lastPollAt: now,
        lastGpsChangeAt: now,
        stationarySinceAt: rawSpeedKmh <= 1 ? now : null,
        observedSpeedMs: null,
        observedHeadingDeg: null,
        lastValidMovingBearing: roadBearing ?? (rawBearingReliable ? rawBearing : null),
        typicalCadenceSec: 13,
        gpsUpdatesCount: 1,

        routeKey: snapped ? routeKey : null,
        rawTrackDistM: snapped && proj ? proj.distM : null,
        crossTrackM: proj ? proj.crossTrackM : Infinity,
        nextStopDistM: snapped && proj && geom ? findNextStopDist(geom, proj.distM) : null,
        trackGeom: snapped ? geom : null,
        terminalPoints,
        isLayover: false,

        displayLng: initLng,
        displayLat: initLat,
        displayBearing: initialBearing,
        displayTrackDistM: snapped && proj ? proj.distM : null,
        displaySpeedMs: 0,
        displayAccelMs2: 0,
        rearLng: rear.rearLng,
        rearLat: rear.rearLat,
        steerAngleRad: 0,
        backwardStreak: 0,
        lastEvalAt: now,
      };
      fresh.isLayover = evaluateLayoverState(fresh, now);
      if (snapped && proj && geom) {
        anchorKinematicsToTrack(fresh, geom, proj.distM, true);
      } else {
        fresh.displaySpeedMs = initialCruiseSpeedForRecord(rawSpeedKmh, fresh.isLayover);
      }
      this.records.set(id, fresh);
      return;
    }

    // Check if route or direction switched (e.g., terminal turnaround A <-> B)
    const routeChanged = existing.routeId !== routeId || existing.direction !== direction;
    const snapImmediately = Boolean(options?.snapImmediately);
    const prevRawPt: GeoPoint = { Latitude: existing.rawLat, Longitude: existing.rawLng };
    const rawMovedM = distanceMeters(prevRawPt, vehicle.Point);
    const bearingChanged = rawBearingReliable && angularDiffDeg(existing.rawBearing, rawBearing) > 12;
    const speedWokeUp = existing.rawSpeedKmh <= 1 && rawSpeedKmh > 2;
    const isGenuineFix = rawMovedM > 1.5 || bearingChanged || speedWokeUp || routeChanged;

    const prevDistForProj = routeChanged ? null : existing.rawTrackDistM;
    const headingForProj = rawBearingReliable
      ? rawBearing
      : (existing.observedHeadingDeg ?? existing.lastValidMovingBearing ?? rawBearing);
    const useHeadingForProj =
      rawBearingReliable || existing.observedHeadingDeg !== null || existing.lastValidMovingBearing !== null;

    const proj = geom
      ? projectPointOntoTrack(vehicle.Point, headingForProj, useHeadingForProj, geom, prevDistForProj)
      : null;
    const snapped = proj !== null && proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M;

    // Filter out-of-order / stale backward GPS regressions (e.g. GetRectangleVehicles returning a
    // slightly older cached snapshot than GetRouteVehicles, or GPS multipath bounce at a stop).
    if (!routeChanged && !snapImmediately) {
      let isBackwardRegression = false;
      if (snapped && proj && existing.rawTrackDistM !== null) {
        const rawTrackDelta = proj.distM - existing.rawTrackDistM;
        if (rawTrackDelta < -2.0 && rawTrackDelta > -140) {
          isBackwardRegression = true;
        }
      } else if (rawMovedM >= 2.5 && rawMovedM < 110 && existing.lastValidMovingBearing !== null) {
        const dispBrg = bearingDegrees(prevRawPt, vehicle.Point);
        if (angularDiffDeg(dispBrg, existing.lastValidMovingBearing) > 125) {
          isBackwardRegression = true;
        }
      }

      if (isBackwardRegression) {
        existing.backwardStreak += 1;
        existing.lastPollAt = now;
        if (existing.backwardStreak < 3) {
          // Ignore unconfirmed backward packet so the vehicle never jumps backwards
          return;
        }
      } else if (rawMovedM > 1.5) {
        existing.backwardStreak = 0;
      }
    } else {
      existing.backwardStreak = 0;
    }

    // Measure actual displacement vector whenever bus genuinely moved >= 12m forward
    if (!routeChanged && rawMovedM >= 12 && rawMovedM < 1500) {
      const dispHeading = bearingDegrees(prevRawPt, vehicle.Point);
      existing.observedHeadingDeg = dispHeading;
      existing.lastValidMovingBearing = dispHeading;
    } else if (rawBearingReliable) {
      existing.lastValidMovingBearing = rawBearing;
    }

    if (isGenuineFix && !routeChanged) {
      const dtSec = (now - existing.lastGpsChangeAt) / 1000;
      if (dtSec >= 2 && dtSec <= 60) {
        // Prefer track-measured distance along road curves when available
        let effectiveMovedM = rawMovedM;
        if (snapped && proj && existing.rawTrackDistM !== null) {
          const trackDelta = proj.distM - existing.rawTrackDistM;
          if (trackDelta >= 0 && trackDelta < 1500) {
            effectiveMovedM = trackDelta;
          }
        }

        const instantObsMs = clamp(effectiveMovedM / dtSec, 0, 32);
        if (existing.observedSpeedMs === null) {
          existing.observedSpeedMs = instantObsMs;
        } else {
          // Responsive yet smooth EWMA of real ground pace
          existing.observedSpeedMs = 0.55 * existing.observedSpeedMs + 0.45 * instantObsMs;
        }

        if (rawMovedM > 2) {
          existing.typicalCadenceSec = clamp(
            0.7 * existing.typicalCadenceSec + 0.3 * dtSec,
            6,
            24
          );
        }
      }
      existing.lastGpsChangeAt = now;
      existing.gpsUpdatesCount += 1;
    } else if (routeChanged) {
      existing.lastGpsChangeAt = now;
      existing.observedSpeedMs = null;
      existing.observedHeadingDeg = null;
    }

    // Track stationary / traffic-light state
    if (rawSpeedKmh <= 1) {
      if (existing.stationarySinceAt === null) existing.stationarySinceAt = now;
    } else if (rawMovedM > 3) {
      existing.stationarySinceAt = null;
    } else if ((now - existing.lastGpsChangeAt) / 1000 > 22) {
      // Raw GPS coordinate has been completely frozen > 22s -> treat as stopped/stale
      if (existing.stationarySinceAt === null) existing.stationarySinceAt = existing.lastGpsChangeAt;
    }

    existing.routeId = routeId;
    existing.direction = direction;
    existing.type = vehicle.Type;
    existing.number = String(vehicle.Number);
    existing.rawLat = vehicle.Point.Latitude;
    existing.rawLng = vehicle.Point.Longitude;
    if (rawBearingReliable || (rawSpeedKmh > 0 && existing.lastValidMovingBearing === null)) {
      existing.rawBearing = rawBearing;
    }
    existing.rawSpeedKmh = rawSpeedKmh;
    existing.rawVehicle = vehicle;
    if (vehicle.Brain) {
      existing.brainHint = vehicle.Brain;
      existing.brainHintReceivedAt = now;
    } else if (routeChanged || now - existing.brainHintReceivedAt > 8_000) {
      existing.brainHint = null;
      existing.brainHintReceivedAt = 0;
      existing.brainHintTrackDistM = null;
    }
    existing.lastPollAt = now;
    if (terminalPoints.length > 0) {
      existing.terminalPoints = terminalPoints;
    }

    const profile = getVehiclePhysicsProfile(existing.type);

    if (snapped && proj && geom) {
      const hadTrack = existing.trackGeom !== null;
      const halfChord = Math.max(profile.wheelbaseM * 0.55, 3.0);
      const roadHeading = sampleRoadBearingAt(geom, proj.distM, halfChord);
      existing.lastValidMovingBearing = roadHeading;
      existing.routeKey = routeKey;
      existing.rawTrackDistM = proj.distM;
      existing.crossTrackM = proj.crossTrackM;
      existing.nextStopDistM = findNextStopDist(geom, proj.distM);
      existing.trackGeom = geom;
      existing.brainHintTrackDistM = existing.brainHint
        ? resolveBrainHintTrackDistM(existing.brainHint, geom, proj.distM, roadHeading, true)
        : null;

      if (routeChanged || snapImmediately) {
        anchorKinematicsToTrack(existing, geom, proj.distM, routeChanged || !hadTrack);
        existing.lastEvalAt = now;
      } else if (!hadTrack && !rawBearingReliable && existing.observedHeadingDeg === null) {
        anchorKinematicsToTrack(existing, geom, proj.distM, false);
      } else if (existing.displayTrackDistM === null) {
        const curDisplayProj = projectPointOntoTrack(
          { Latitude: existing.displayLat, Longitude: existing.displayLng },
          roadHeading,
          true,
          geom,
          proj.distM
        );
        existing.displayTrackDistM =
          curDisplayProj && curDisplayProj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M
            ? curDisplayProj.distM
            : proj.distM;
        const rear = computeRearAxleFromCenter(
          existing.displayLat,
          existing.displayLng,
          existing.displayBearing,
          profile
        );
        existing.rearLat = rear.rearLat;
        existing.rearLng = rear.rearLng;
      }
    } else {
      existing.routeKey = null;
      existing.rawTrackDistM = null;
      existing.crossTrackM = proj ? proj.crossTrackM : Infinity;
      existing.nextStopDistM = null;
      existing.trackGeom = null;
      existing.displayTrackDistM = null;
      existing.brainHintTrackDistM = null;
      if (routeChanged) {
        existing.displayLng = vehicle.Point.Longitude;
        existing.displayLat = vehicle.Point.Latitude;
        existing.displayBearing = rawBearing;
        const rear = computeRearAxleFromCenter(
          existing.displayLat,
          existing.displayLng,
          existing.displayBearing,
          profile
        );
        existing.rearLat = rear.rearLat;
        existing.rearLng = rear.rearLng;
        existing.steerAngleRad = 0;
        existing.displaySpeedMs = initialCruiseSpeedForRecord(rawSpeedKmh, false);
        existing.displayAccelMs2 = 0;
      }
    }

    if (rawMovedM > 16) {
      existing.isLayover = false;
    }
    existing.isLayover = evaluateLayoverState(existing, now);
  }

  /**
   * Registers live scoreboard predictions for an open stop so map motion prediction
   * stays consistent with scoreboard ETAs (never overshooting ahead of reported arrival time).
   */
  setScoreboardHints(
    stop: ApiStop,
    items: ApiScoreboardItem[],
    receivedAt = performance.now()
  ): void {
    // Clear expired hints first
    for (const [vid, h] of this.scoreboardHints.entries()) {
      if (receivedAt - h.receivedAt > HINT_TTL_MS || h.stopId === stop.StopId) {
        this.scoreboardHints.delete(vid);
      }
    }

    for (const it of items) {
      if (!it.IsScheduled1 && it.IdVehicle1 && Number(it.IdVehicle1) > 0 && it.Info?.[0] !== undefined) {
        const vid = String(it.IdVehicle1);
        this.scoreboardHints.set(vid, {
          stopId: stop.StopId,
          stopPoint: stop.Point,
          vehicleId: vid,
          routeId: String(it.RouteId),
          etaSec: it.Info[0],
          receivedAt,
        });
      }
      if (!it.IsScheduled2 && it.IdVehicle2 && Number(it.IdVehicle2) > 0 && it.Info?.[1] !== undefined) {
        const vid = String(it.IdVehicle2);
        if (!this.scoreboardHints.has(vid)) {
          this.scoreboardHints.set(vid, {
            stopId: stop.StopId,
            stopPoint: stop.Point,
            vehicleId: vid,
            routeId: String(it.RouteId),
            etaSec: it.Info[1],
            receivedAt,
          });
        }
      }
    }
  }

  getRecord(vehicleId: string): VehicleMotionRecord | undefined {
    return this.records.get(String(vehicleId));
  }

  getDebugPose(vehicleId: string): {
    rawLat: number;
    rawLng: number;
    displayLat: number;
    displayLng: number;
    isBrainActive: boolean;
    regime: string | null;
    sigmaM: number | null;
    corridorKmh: number | null;
    cadenceSec: number;
  } | null {
    const rec = this.records.get(String(vehicleId));
    if (!rec) return null;
    const h = rec.brainHint;
    const now = performance.now();
    const isBrainActive = Boolean(h && now - rec.brainHintReceivedAt <= BRAIN_HINT_TTL_MS);
    return {
      rawLat: rec.rawLat,
      rawLng: rec.rawLng,
      displayLat: rec.displayLat,
      displayLng: rec.displayLng,
      isBrainActive,
      regime: isBrainActive && h ? h.r : null,
      sigmaM: isBrainActive && h ? h.sig : null,
      corridorKmh: isBrainActive && h?.cv !== undefined ? Math.round(h.cv * 3.6) : null,
      cadenceSec: Math.round(rec.typicalCadenceSec),
    };
  }

  /**
   * Evaluates the conservative expected current pose of a vehicle at timestamp `now` (ms).
   * Combines ICE longitudinal dynamics (acceleration, torque taper, inertia, smooth braking)
   * with non-holonomic Ackermann wheel steering (and two-bogie rail guidance for trams).
   */
  evaluatePosition(
    vehicleId: string,
    now = performance.now(),
    predictionEnabled = true,
    useBrain = true
  ): EvaluatedVehiclePose | null {
    const rec = this.records.get(String(vehicleId));
    if (!rec) return null;

    const rawFrameDtSec = (now - rec.lastEvalAt) / 1000;
    const isLongPause = rawFrameDtSec > 8;
    const frameDtSec = clamp(rawFrameDtSec, 0.001, 0.25);
    rec.lastEvalAt = now;

    const gpsAgeSec = Math.max(0, (now - rec.lastGpsChangeAt) / 1000);
    const activeBrain =
      predictionEnabled &&
      useBrain &&
      rec.brainHint !== null &&
      now - rec.brainHintReceivedAt <= BRAIN_HINT_TTL_MS
        ? rec.brainHint
        : null;

    const isStopped =
      rec.rawSpeedKmh <= 1 ||
      rec.stationarySinceAt !== null ||
      gpsAgeSec > (activeBrain ? 32 : 24);

    rec.isLayover = evaluateLayoverState(rec, now);
    const isLayover = rec.isLayover;
    const profile = getVehiclePhysicsProfile(rec.type);

    // 1. Compute conservative predicted speed (m/s)
    const reportedMs = rec.rawSpeedKmh / 3.6;
    let conservativeSpeedMs = 0;

    if (predictionEnabled && !isStopped && !isLayover && reportedMs >= 1.1) {
      let baseMs: number;
      if (rec.observedSpeedMs !== null && rec.gpsUpdatesCount >= 2) {
        // Blend observed pace with reported speed, capped by reported speed
        const blended = 0.65 * rec.observedSpeedMs + 0.35 * reportedMs;
        baseMs = Math.min(reportedMs, blended);
      } else {
        // First sighting before verifying actual displacement: extra conservative
        baseMs = reportedMs * 0.7;
      }
      const maxCapMs = rec.rawSpeedKmh > 60 ? 18 : 12.5;
      conservativeSpeedMs = clamp(baseMs * SPEED_CONSERVATISM, 0, maxCapMs);
    }

    // 2. Bounded cosine-tapered coasting window: smoothly brakes to 0 m/s within 5..7.5s
    //    if GPS goes silent, then stays flat (never rolling away forever or snapping back!).
    const trackCoastWindowSec = clamp(rec.typicalCadenceSec * 0.56, 5.0, 7.5);
    let isPredicted = false;

    // 3A. Track-snapped ICE + Ackermann / two-bogie kinematics
    if (rec.trackGeom && rec.rawTrackDistM !== null) {
      const geom = rec.trackGeom;
      let targetDistM = rec.rawTrackDistM;
      let targetVelMs = 0;

      if (activeBrain) {
        const hintDistM =
          rec.brainHintTrackDistM !== null
            ? Math.max(rec.rawTrackDistM, rec.brainHintTrackDistM)
            : rec.rawTrackDistM;

        if (
          activeBrain.r === 'd' ||
          activeBrain.r === 'w' ||
          activeBrain.r === 'l' ||
          activeBrain.v <= 0.05
        ) {
          targetDistM = clamp(hintDistM, 0, geom.totalLengthM);
          targetVelMs = 0;
        } else {
          const dtHintSec = Math.max(0, (now - rec.brainHintReceivedAt) / 1000);
          const winS = Math.max(activeBrain.winS, 0);
          const advanceM =
            winS > 0 && activeBrain.capM > 0
              ? smoothCoastDistanceM(activeBrain.v, dtHintSec, Math.max(winS, 1), activeBrain.capM)
              : 0;
          targetDistM = hintDistM + advanceM;
          targetVelMs =
            winS > 0 && activeBrain.capM > 0
              ? smoothCoastSpeedMs(activeBrain.v, dtHintSec, Math.max(winS, 1), activeBrain.capM)
              : 0;

          // RULE 1 (Stop barrier): respect learned stop probability before clamping
          const stopBuffer =
            activeBrain.sp === undefined || activeBrain.sp >= 0.45 ? 10 : -1;
          if (stopBuffer >= 0 && rec.nextStopDistM !== null) {
            const stopCeiling = Math.max(rec.rawTrackDistM, rec.nextStopDistM - stopBuffer);
            if (targetDistM >= stopCeiling) {
              targetDistM = stopCeiling;
              targetVelMs = 0;
            }
          }

          // RULE 2 (Scoreboard ETA ceiling): Never advance faster than 85% of scoreboard pace
          const hint = this.scoreboardHints.get(rec.vehicleId);
          if (hint && now - hint.receivedAt <= HINT_TTL_MS && hint.routeId === rec.routeId && hint.etaSec > 0) {
            const targetStopDistM = findStopOnTrack(geom, hint.stopId, hint.stopPoint);
            if (targetStopDistM !== null && targetStopDistM > rec.rawTrackDistM) {
              const remainingAtFixM = targetStopDistM - rec.rawTrackDistM;
              const remainingHintEtaSec = Math.max(10, hint.etaSec - Math.max(0, (now - hint.receivedAt) / 1000));
              const sbImpliedSpeedMs = remainingAtFixM / remainingHintEtaSec;
              const sbAdvanceM = smoothCoastDistanceM(
                sbImpliedSpeedMs * 0.85,
                gpsAgeSec,
                Math.max(winS, trackCoastWindowSec),
                Math.max(activeBrain.capM, 60)
              );
              const sbCeiling = rec.rawTrackDistM + sbAdvanceM;
              if (sbCeiling < targetDistM) {
                targetDistM = sbCeiling;
                targetVelMs = smoothCoastSpeedMs(
                  sbImpliedSpeedMs * 0.85,
                  gpsAgeSec,
                  Math.max(winS, trackCoastWindowSec),
                  Math.max(activeBrain.capM, 60)
                );
              }
            }
          }
        }

        if (targetDistM >= geom.totalLengthM) {
          targetDistM = geom.totalLengthM;
          targetVelMs = 0;
        } else if (targetDistM < 0) {
          targetDistM = 0;
          targetVelMs = 0;
        }

        if (targetDistM > rec.rawTrackDistM + 1.5) {
          isPredicted = true;
        }
      } else if (conservativeSpeedMs > 0) {
        const maxHorizonM = rec.rawSpeedKmh > 60 ? 60 : 42;
        const advanceM = smoothCoastDistanceM(
          conservativeSpeedMs,
          gpsAgeSec,
          trackCoastWindowSec,
          maxHorizonM
        );
        targetDistM = rec.rawTrackDistM + advanceM;
        targetVelMs = smoothCoastSpeedMs(
          conservativeSpeedMs,
          gpsAgeSec,
          trackCoastWindowSec,
          maxHorizonM
        );

        // RULE 1 (Stop barrier): Never show bus reaching/passing next stop before real GPS confirms
        if (rec.nextStopDistM !== null) {
          const stopCeiling = Math.max(rec.rawTrackDistM, rec.nextStopDistM - STOP_SAFETY_BUFFER_M);
          if (targetDistM >= stopCeiling) {
            targetDistM = stopCeiling;
            targetVelMs = 0;
          }
        }

        // RULE 2 (Scoreboard ETA ceiling): Never advance faster than 85% of the scoreboard's implied pace to the target stop
        const hint = this.scoreboardHints.get(rec.vehicleId);
        if (hint && now - hint.receivedAt <= HINT_TTL_MS && hint.routeId === rec.routeId && hint.etaSec > 0) {
          const targetStopDistM = findStopOnTrack(geom, hint.stopId, hint.stopPoint);
          if (targetStopDistM !== null && targetStopDistM > rec.rawTrackDistM) {
            const remainingAtFixM = targetStopDistM - rec.rawTrackDistM;
            const remainingHintEtaSec = Math.max(10, hint.etaSec - Math.max(0, (now - hint.receivedAt) / 1000));
            const sbImpliedSpeedMs = remainingAtFixM / remainingHintEtaSec;
            const sbAdvanceM = smoothCoastDistanceM(
              sbImpliedSpeedMs * 0.85,
              gpsAgeSec,
              trackCoastWindowSec,
              maxHorizonM
            );
            const sbCeiling = rec.rawTrackDistM + sbAdvanceM;
            if (sbCeiling < targetDistM) {
              targetDistM = sbCeiling;
              targetVelMs = smoothCoastSpeedMs(
                sbImpliedSpeedMs * 0.85,
                gpsAgeSec,
                trackCoastWindowSec,
                maxHorizonM
              );
            }
          }
        }

        if (targetDistM >= geom.totalLengthM) {
          targetDistM = geom.totalLengthM;
          targetVelMs = 0;
        } else if (targetDistM < 0) {
          targetDistM = 0;
          targetVelMs = 0;
        }

        if (targetDistM > rec.rawTrackDistM + 1.5) {
          isPredicted = true;
        }
      }

      const initialCurDist = rec.displayTrackDistM ?? targetDistM;
      const initialDiffM = targetDistM - initialCurDist;

      if (
        isLongPause ||
        rec.displayTrackDistM === null ||
        initialDiffM > 450 ||
        (-initialDiffM > MAX_HOLD_OVERSHOOT_M && rec.backwardStreak >= 3)
      ) {
        // Long tab background pause, >450m forward relocation, or confirmed backward jump: re-anchor cleanly
        anchorKinematicsToTrack(rec, geom, targetDistM, true);
      } else {
        // Natural cornering speed awareness: ease off throttle before sharp intersections & curves
        const upcomingKappa = estimateUpcomingCurvature(geom, initialCurDist, 28);
        const cornerSpeedMs =
          upcomingKappa > 1e-4
            ? Math.max(3.2, Math.sqrt(profile.lateralAccelComfortMs2 / upcomingKappa))
            : Infinity;
        const maxVisualSpeedMs = activeBrain
          ? Math.max(activeBrain.v * 1.65, 19.5)
          : Math.max(conservativeSpeedMs * 1.65, rec.rawSpeedKmh > 60 ? 19.5 : 14.5);
        const crispTracking = Boolean(activeBrain && (targetVelMs > 0.6 || initialDiffM > 12));

        // Sub-step physics at <= 20ms for rock-solid Ackermann arc integration at any frame rate
        const subSteps = clamp(Math.ceil(frameDtSec / 0.02), 1, 14);
        const subDt = frameDtSec / subSteps;

        for (let s = 0; s < subSteps; s++) {
          const curD = rec.displayTrackDistM ?? targetDistM;
          const subDiffM = targetDistM - curD;

          // If deeply behind target (> 120m hold zone), smoothly brake to 0 and hold (never reverse!)
          const effDiffM = subDiffM < -MAX_HOLD_OVERSHOOT_M ? -1 : subDiffM;
          const effTargetVel = subDiffM < -MAX_HOLD_OVERSHOOT_M ? 0 : targetVelMs;

          const ds = stepIceLongitudinal(
            rec,
            profile,
            effDiffM,
            effTargetVel,
            maxVisualSpeedMs,
            cornerSpeedMs,
            subDt,
            crispTracking
          );

          if (ds > 1e-4) {
            if (profile.isRailBogie) {
              const nextD = clamp(curD + ds, 0, geom.totalLengthM);
              const railPose = sampleRailBogiePose(geom, nextD, profile.wheelbaseM);
              rec.displayTrackDistM = nextD;
              rec.displayLat = railPose.lat;
              rec.displayLng = railPose.lng;
              rec.displayBearing = railPose.bearingDeg;
              const rear = computeRearAxleFromCenter(
                railPose.lat,
                railPose.lng,
                railPose.bearingDeg,
                profile
              );
              rec.rearLat = rear.rearLat;
              rec.rearLng = rear.rearLng;
            } else {
              stepBicycleOnTrack(rec, geom, profile, ds, subDt);
            }
          }
        }
      }

      return {
        lng: rec.displayLng,
        lat: rec.displayLat,
        bearing: rec.displayBearing,
        speedKmh: Math.round(rec.rawSpeedKmh),
        gpsAgeSec: Math.round(gpsAgeSec),
        isStopped,
        isLayover,
        isPredicted,
        isSnapped: true,
        trackDistM: rec.displayTrackDistM,
        routeKey: rec.routeKey,
      };
    }

    // 3B. Fallback when route track is not yet loaded:
    // Same ICE inertia + Ackermann wheel steering so off-track vehicles never snap or crab sideways.
    let trustedOffTrackBearing = rec.displayBearing;
    if (rec.rawSpeedKmh >= 5) {
      if (
        rec.observedHeadingDeg !== null &&
        angularDiffDeg(rec.rawBearing, rec.observedHeadingDeg) > 35
      ) {
        trustedOffTrackBearing = rec.observedHeadingDeg;
      } else {
        trustedOffTrackBearing = rec.rawBearing;
      }
    } else if (rec.lastValidMovingBearing !== null) {
      trustedOffTrackBearing = rec.lastValidMovingBearing;
    }

    let targetLat = rec.rawLat;
    let targetLng = rec.rawLng;
    let offTrackTargetVelMs = 0;

    if (activeBrain && activeBrain.v > 0.05 && activeBrain.r !== 'd' && activeBrain.r !== 'w' && activeBrain.r !== 'l') {
      const dtHintSec = Math.max(0, (now - rec.brainHintReceivedAt) / 1000);
      const linearAdvanceM = smoothCoastDistanceM(
        activeBrain.v,
        dtHintSec,
        Math.max(activeBrain.winS, 1),
        Math.min(activeBrain.capM, 60)
      );
      offTrackTargetVelMs = smoothCoastSpeedMs(
        activeBrain.v,
        dtHintSec,
        Math.max(activeBrain.winS, 1),
        Math.min(activeBrain.capM, 60)
      );
      const rad = trustedOffTrackBearing * DEG_TO_RAD;
      targetLat = activeBrain.lat + (Math.cos(rad) * linearAdvanceM) / METERS_PER_DEG_LAT;
      targetLng = activeBrain.lng + (Math.sin(rad) * linearAdvanceM) / metersPerDegLng(activeBrain.lat);
      isPredicted = distanceMeters(
        { Latitude: rec.rawLat, Longitude: rec.rawLng },
        { Latitude: targetLat, Longitude: targetLng }
      ) > 1.5;
    } else if (predictionEnabled && !isStopped && !isLayover && rec.rawSpeedKmh >= 5) {
      // Smoothly coasts up to 28m over 5.5s and stays flat — NO 14s cliff snap-back!
      const linearAdvanceM = smoothCoastDistanceM(conservativeSpeedMs * 0.85, gpsAgeSec, 5.5, 28);
      offTrackTargetVelMs = smoothCoastSpeedMs(conservativeSpeedMs * 0.85, gpsAgeSec, 5.5, 28);
      if (linearAdvanceM > 1.0) {
        const rad = trustedOffTrackBearing * DEG_TO_RAD;
        targetLat = rec.rawLat + (Math.cos(rad) * linearAdvanceM) / METERS_PER_DEG_LAT;
        targetLng = rec.rawLng + (Math.sin(rad) * linearAdvanceM) / metersPerDegLng(rec.rawLat);
        isPredicted = true;
      }
    }

    // Anti-reverse guard for off-track vehicles: project (target - display) onto forward heading
    const mPerLng = metersPerDegLng(rec.displayLat);
    const dxM = (targetLng - rec.displayLng) * mPerLng;
    const dyM = (targetLat - rec.displayLat) * METERS_PER_DEG_LAT;
    const targetDistFromDisplayM = Math.hypot(dxM, dyM);
    const radHead = trustedOffTrackBearing * DEG_TO_RAD;
    const forwardDotM = dxM * Math.sin(radHead) + dyM * Math.cos(radHead);

    if (
      isLongPause ||
      (forwardDotM < -0.5 && targetDistFromDisplayM > MAX_OFFTRACK_HOLD_M && rec.backwardStreak >= 3)
    ) {
      rec.displayLat = targetLat;
      rec.displayLng = targetLng;
      rec.displayBearing = trustedOffTrackBearing;
      const rear = computeRearAxleFromCenter(
        targetLat,
        targetLng,
        trustedOffTrackBearing,
        profile
      );
      rec.rearLat = rear.rearLat;
      rec.rearLng = rear.rearLng;
      rec.steerAngleRad = 0;
      rec.displaySpeedMs = initialCruiseSpeedForRecord(rec.rawSpeedKmh, isLayover);
      rec.displayAccelMs2 = 0;
    } else {
      const maxVisualSpeedMs = activeBrain
        ? Math.max(activeBrain.v * 1.65, 19.5)
        : Math.max(conservativeSpeedMs * 1.5, rec.rawSpeedKmh > 60 ? 18 : 13.5);
      const crispOffTrack = Boolean(activeBrain && offTrackTargetVelMs > 1.0);
      const subSteps = clamp(Math.ceil(frameDtSec / 0.02), 1, 14);
      const subDt = frameDtSec / subSteps;

      for (let s = 0; s < subSteps; s++) {
        const sDx = (targetLng - rec.displayLng) * metersPerDegLng(rec.displayLat);
        const sDy = (targetLat - rec.displayLat) * METERS_PER_DEG_LAT;
        const sDist = Math.hypot(sDx, sDy);
        const sForwardDot = sDx * Math.sin(radHead) + sDy * Math.cos(radHead);
        const signedGap = sForwardDot < -0.5 ? sForwardDot : sDist;
        const effTargetVel = sForwardDot < -0.5 ? 0 : offTrackTargetVelMs;

        const ds = stepIceLongitudinal(
          rec,
          profile,
          signedGap,
          effTargetVel,
          maxVisualSpeedMs,
          Infinity,
          subDt,
          crispOffTrack
        );

        if (ds > 1e-4) {
          stepBicycleOffTrack(
            rec,
            profile,
            targetLat,
            targetLng,
            trustedOffTrackBearing,
            ds,
            subDt
          );
        }
      }
    }

    return {
      lng: rec.displayLng,
      lat: rec.displayLat,
      bearing: rec.displayBearing,
      speedKmh: Math.round(rec.rawSpeedKmh),
      gpsAgeSec: Math.round(gpsAgeSec),
      isStopped,
      isLayover,
      isPredicted,
      isSnapped: false,
      trackDistM: null,
      routeKey: null,
    };
  }

  /**
   * Prunes vehicles that have disappeared from the viewport/route for > 2 minutes.
   */
  pruneStale(now = performance.now()): void {
    for (const [id, rec] of this.records.entries()) {
      if (now - rec.lastPollAt > RECORD_STALE_PRUNE_MS) {
        this.records.delete(id);
      }
    }
    for (const [vid, h] of this.scoreboardHints.entries()) {
      if (now - h.receivedAt > HINT_TTL_MS) {
        this.scoreboardHints.delete(vid);
      }
    }
  }
}

export const motionEngine = new VehicleMotionEngine();

// --- Scoreboard <-> Live Motion Reconciliation ---

export interface ReconciledScoreboardMeta {
  primaryMinutes: number | null;
  primaryStatus: EtaStatus;
  isArriving: boolean;
  isLivePrimary: boolean;
  secondaryMinutes: number | null;
  secondaryStatus: EtaStatus;
  isLiveSecondary: boolean;
  distToStopM: number | null;
  stopsAway: number | null;
  speedKmh: number | null;
  isStationary: boolean;
  wasAdjustedUp: boolean;
}

/**
 * Computes authoritative sort rank (in seconds) for a GetScoreboard row,
 * matching Minsk stop boards & Transport BY (прибывает < '<1 мин' < 1 мин < 2 мин ...).
 */
export function getScoreboardSortRank(item: ApiScoreboardItem): number {
  const infoM0 = item.InfoM?.[0];
  const departFlag = (item.Depart ?? '').trim().toUpperCase();
  const rawSec1 = item.Info?.[0];
  const hasRealSec1 =
    rawSec1 !== undefined &&
    rawSec1 >= 0 &&
    !(rawSec1 === 0 && infoM0 !== undefined && infoM0 > 0);

  if (infoM0 === -2 || departFlag === 'A') return -120;
  if (infoM0 === -3 || departFlag === 'D') return -110;
  if (infoM0 === -1 || infoM0 === 0) {
    return -60 + (hasRealSec1 ? Math.min(59, rawSec1 * 0.2) : 0);
  }
  if (hasRealSec1) return rawSec1;
  if (infoM0 !== undefined && infoM0 > 0) return infoM0 * 60;
  return 999_999;
}

/**
 * Formats authoritative GetScoreboard arrival times in lockstep with physical stop boards
 * and Transport BY mobile app:
 * - InfoM[0] === -2 / -3 or Depart === 'A' / 'D' => 'прибывает'
 * - InfoM[0] === -1 / 0 => '<1 мин' (authoritative even when raw Info[0] > 60s!)
 * - InfoM[0] >= 1 => smooth 1:1 wall-clock countdown matching InfoM's exact minute convention
 */
export function reconcileScoreboardItem(params: {
  item: ApiScoreboardItem;
  stop: ApiStop;
  /** Wall-clock Date.now() timestamp when GetScoreboard response arrived */
  fetchedAt: number;
  /** Current wall-clock Date.now() timestamp */
  now: number;
  track?: ApiRouteTrack | null;
  liveVehicle?: ApiVehicle | null;
}): ReconciledScoreboardMeta {
  const { item, stop, fetchedAt, now, track, liveVehicle } = params;
  const elapsedSec = Math.max(0, (now - fetchedAt) / 1000);
  const isLivePrimary = !item.IsScheduled1;
  const isLiveSecondary = !item.IsScheduled2;

  const infoM0 = item.InfoM?.[0];
  const infoM1 = item.InfoM?.[1];
  const rawSec1 =
    item.Info?.[0] !== undefined &&
    item.Info[0] >= 0 &&
    !(item.Info[0] === 0 && infoM0 !== undefined && infoM0 > 0)
      ? item.Info[0]
      : undefined;
  const rawSec2 =
    item.Info?.[1] !== undefined && item.Info[1] > 0 ? item.Info[1] : undefined;
  const rawMin1 = infoM0 !== undefined && infoM0 >= 0 ? infoM0 : undefined;
  const rawMin2 = infoM1 !== undefined && infoM1 >= 0 ? infoM1 : undefined;
  const departFlag = (item.Depart ?? '').trim().toUpperCase();

  const rawVid1 = item.IdVehicle1 ? String(item.IdVehicle1).trim() : '';
  const vid1 =
    rawVid1.length > 0 && rawVid1 !== '0' && !rawVid1.startsWith('-') ? rawVid1 : null;
  const rawVid2 = item.IdVehicle2 ? String(item.IdVehicle2).trim() : '';
  const vid2 =
    rawVid2.length > 0 && rawVid2 !== '0' && !rawVid2.startsWith('-') ? rawVid2 : null;
  const rec = vid1 ? motionEngine.getRecord(vid1) : undefined;
  const vehicle = liveVehicle ?? rec?.rawVehicle ?? null;

  let distToStopM: number | null = null;
  let stopsAway: number | null = null;
  const speedKmh: number | null = vehicle ? Math.round(Number(vehicle.Speed) || 0) : null;
  let isStationary = false;

  const perfNow = performance.now();
  if (rec) {
    const gpsAgeSec = (perfNow - rec.lastGpsChangeAt) / 1000;
    isStationary =
      rec.rawSpeedKmh <= 1 &&
      (rec.stationarySinceAt !== null ? (perfNow - rec.stationarySinceAt) / 1000 >= 15 : gpsAgeSec >= 15);
  } else if (vehicle) {
    isStationary = (Number(vehicle.Speed) || 0) <= 1;
  }

  // Compute route-polyline distance strictly on the direction leg that serves this exact StopId
  // (avoiding opposite-lane matches across two-way avenues)
  if (isLivePrimary && vehicle && track) {
    const candidates: Array<{ dir: RouteDirection; geom: TrackGeometry; stopDistM: number }> = [];
    for (const dir of ['A', 'B'] as const) {
      const geom = getTrackGeometry(String(item.RouteId), dir, track);
      if (!geom) continue;
      const exactAnchor = geom.stops.find((s) => s.stopId === stop.StopId);
      if (exactAnchor) {
        candidates.push({ dir, geom, stopDistM: exactAnchor.cumDistM });
      }
    }

    // Only if neither leg lists StopId explicitly, pick the single leg closest to stop.Point (<= 35m)
    if (candidates.length === 0) {
      let bestFallback: { dir: RouteDirection; geom: TrackGeometry; stopDistM: number; crossM: number } | null = null;
      for (const dir of ['A', 'B'] as const) {
        const geom = getTrackGeometry(String(item.RouteId), dir, track);
        if (!geom) continue;
        const stopProj = projectPointOntoTrack(stop.Point, 0, false, geom, null);
        if (stopProj && stopProj.crossTrackM <= 35) {
          if (!bestFallback || stopProj.crossTrackM < bestFallback.crossM) {
            bestFallback = { dir, geom, stopDistM: stopProj.distM, crossM: stopProj.crossTrackM };
          }
        }
      }
      if (bestFallback) {
        candidates.push({
          dir: bestFallback.dir,
          geom: bestFallback.geom,
          stopDistM: bestFallback.stopDistM,
        });
      }
    }

    for (const { dir, geom, stopDistM } of candidates) {
      if (rec && rec.routeId === String(item.RouteId) && rec.direction !== dir && candidates.length > 1) {
        continue;
      }

      const vehSpeedKmh = Number(vehicle.Speed) || 0;
      const projHeading =
        vehSpeedKmh >= 5
          ? Number(vehicle.Bearing) || 0
          : (rec?.observedHeadingDeg ?? rec?.lastValidMovingBearing ?? null);
      const proj = projectPointOntoTrack(
        vehicle.Point,
        projHeading ?? 0,
        projHeading !== null,
        geom,
        rec?.routeKey === geom.routeKey ? rec.rawTrackDistM : null
      );

      // Verify heading alignment so an opposite-lane vehicle never gets falsely matched
      const headingMatchesLeg =
        projHeading === null ||
        !proj ||
        angularDiffDeg(projHeading, sampleRoadBearingAt(geom, proj.distM, 16)) <= 75;

      if (
        proj &&
        proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M &&
        headingMatchesLeg &&
        stopDistM >= proj.distM - 35
      ) {
        const currentDistM =
          rec?.routeKey === geom.routeKey && rec.displayTrackDistM !== null
            ? Math.max(proj.distM, rec.displayTrackDistM)
            : proj.distM;
        distToStopM = Math.max(0, stopDistM - currentDistM);
        stopsAway = countStopsBetween(geom, currentDistM, stopDistM);
        break;
      }
    }
  }

  // Format authoritative ETA in lockstep with Minsk stop displays & Transport BY:
  // - InfoM[0] === -2 / -3 (or Depart === 'A' / 'D') => 'прибывает'
  // - InfoM[0] === -1 / 0 => '<1 мин' (server-authoritative final segment, even if Info[0] > 60s)
  // - >= 60s remaining => smooth 1:1 wall-clock countdown matching InfoM's exact minute convention
  const secToMinutes = (rawSec: number, remainingSec: number, rawMin?: number): number => {
    if (rawMin !== undefined && rawSec >= 60) {
      if (Math.round(rawSec / 60) === rawMin) {
        return Math.max(1, Math.round(remainingSec / 60));
      }
      if (Math.ceil(rawSec / 60) === rawMin) {
        return Math.max(1, Math.ceil(remainingSec / 60));
      }
    }
    return Math.max(1, Math.floor(remainingSec / 60));
  };

  let primaryMinutes: number | null = rawMin1 !== undefined ? rawMin1 : null;
  let primaryStatus: EtaStatus = 'minutes';
  let isArriving = false;

  if (infoM0 === -2 || infoM0 === -3 || departFlag === 'A' || departFlag === 'D') {
    primaryStatus = 'arriving';
    isArriving = true;
    primaryMinutes = 0;
  } else if (infoM0 === -1 || infoM0 === 0) {
    primaryStatus = 'under_min';
    isArriving = true;
    primaryMinutes = 0;
  } else if (rawSec1 !== undefined) {
    const remainingSec = Math.max(0, rawSec1 - elapsedSec);
    if (remainingSec < 60) {
      primaryStatus = 'under_min';
      isArriving = true;
      primaryMinutes = 0;
    } else {
      primaryStatus = 'minutes';
      primaryMinutes = secToMinutes(rawSec1, remainingSec, rawMin1);
    }
  } else if (primaryMinutes !== null) {
    const adjustedMin = Math.max(0, primaryMinutes - Math.floor(elapsedSec / 60));
    primaryMinutes = adjustedMin;
    if (adjustedMin <= 0) {
      primaryStatus = 'under_min';
      isArriving = true;
    }
  }

  // Secondary ETA countdown:
  // Upstream pads missing 2nd departures with Info[1] = 0/-1 and IsScheduled2 = false (protobuf defaults).
  // Never display an empty/sentinel slot or a "next" departure earlier than the primary departure.
  let secondaryMinutes: number | null = null;
  let secondaryStatus: EtaStatus = 'minutes';
  const hasSecondaryEvidence =
    vid2 !== null || (rawSec2 !== undefined && rawSec2 > 0) || item.Type === 4;
  const secondaryChronoArriving =
    primaryStatus === 'arriving' ||
    primaryStatus === 'under_min' ||
    (primaryMinutes !== null && primaryMinutes <= 0);
  if ((infoM1 === -2 || infoM1 === -3) && hasSecondaryEvidence && secondaryChronoArriving) {
    secondaryStatus = 'arriving';
    secondaryMinutes = 0;
  } else if (
    (infoM1 === -1 || infoM1 === 0) &&
    hasSecondaryEvidence &&
    (primaryStatus !== 'minutes' || (primaryMinutes !== null && primaryMinutes <= 0))
  ) {
    secondaryStatus = 'under_min';
    secondaryMinutes = 0;
  } else if (rawSec2 !== undefined) {
    const isChronologicallyValid =
      primaryStatus !== 'minutes' || rawSec1 === undefined || rawSec2 >= rawSec1;
    if (isChronologicallyValid) {
      const sec2 = Math.max(0, rawSec2 - elapsedSec);
      if (sec2 < 60) {
        secondaryStatus = 'under_min';
        secondaryMinutes = 0;
      } else {
        secondaryStatus = 'minutes';
        secondaryMinutes = secToMinutes(rawSec2, sec2, rawMin2);
      }
    }
  } else if (rawMin2 !== undefined && rawMin2 > 0) {
    const isChronologicallyValid = primaryMinutes === null || rawMin2 >= primaryMinutes;
    if (isChronologicallyValid) {
      const m2 = Math.max(0, rawMin2 - Math.floor(elapsedSec / 60));
      secondaryMinutes = m2;
      secondaryStatus = m2 <= 0 ? 'under_min' : 'minutes';
    }
  }

  return {
    primaryMinutes,
    primaryStatus,
    isArriving,
    isLivePrimary,
    secondaryMinutes,
    secondaryStatus,
    isLiveSecondary: isLiveSecondary && (vid2 !== null || item.Type === 4),
    distToStopM,
    stopsAway,
    speedKmh,
    isStationary,
    wasAdjustedUp: false,
  };
}

export function formatDistanceM(meters: number): string {
  if (meters < 1000) {
    return `${Math.max(20, Math.round(meters / 10) * 10)} м`;
  }
  return `${(meters / 1000).toFixed(1).replace('.', ',')} км`;
}

export interface StopRouteEta {
  minutes: number;
  isArriving: boolean;
  status: EtaStatus;
  distM: number;
}

/**
 * Estimates the live arrival time of the nearest approaching vehicle on `routeId`/`direction`
 * for every stop in `stops` (keyed by index in `stops`).
 */
export function computeRouteStopsEtas(params: {
  stops: ApiStop[];
  track: ApiRouteTrack | null;
  vehicles: Array<{ vehicle: ApiVehicle; direction: RouteDirection }>;
  routeId: string;
  direction: RouteDirection;
  type: TransportType;
}): Map<number, StopRouteEta> {
  const result = new Map<number, StopRouteEta>();
  const { stops, track, vehicles, routeId, direction, type } = params;
  if (!track || stops.length === 0 || vehicles.length === 0) return result;

  const geom = getTrackGeometry(routeId, direction, track);
  if (!geom || geom.totalLengthM < 20) return result;

  // Monotonically map each stop in the direction list to its cumulative distance along the track
  const stopDists: Array<number | null> = [];
  let prevDist = -1;
  for (let i = 0; i < stops.length; i++) {
    const st = stops[i];
    let matchedDist: number | null = null;
    for (const anchor of geom.stops) {
      if (anchor.stopId === st.StopId && anchor.cumDistM >= prevDist - 25) {
        matchedDist = anchor.cumDistM;
        break;
      }
    }
    if (matchedDist === null) {
      const proj = projectPointOntoTrack(
        st.Point,
        0,
        false,
        geom,
        prevDist >= 0 ? prevDist : null
      );
      if (proj && proj.crossTrackM <= 95 && proj.distM >= prevDist - 35) {
        matchedDist = proj.distM;
      }
    }
    if (matchedDist !== null) {
      prevDist = Math.max(prevDist, matchedDist);
    }
    stopDists.push(matchedDist);
  }

  // Commercial city speed baseline (m/s) and dwell time per intermediate stop
  const baseSpeedMs = type === 3 ? 7.8 : type === 2 ? 5.8 : 6.2;
  const dwellPerStopSec = type === 3 ? 12 : 18;

  const bestEtaSec = new Map<number, { sec: number; distM: number }>();

  for (const { vehicle, direction: vDir } of vehicles) {
    if (vDir !== direction) continue;
    const vid = String(vehicle.VehicleId);
    const rec = motionEngine.getRecord(vid);

    // Skip vehicles sitting idle on layover at a dispatch yard/terminal
    if (rec?.isLayover) continue;

    let vehDistM: number | null = null;
    if (rec && rec.routeKey === geom.routeKey && rec.displayTrackDistM !== null) {
      vehDistM = rec.displayTrackDistM;
    } else if (rec && rec.routeKey === geom.routeKey && rec.rawTrackDistM !== null) {
      vehDistM = rec.rawTrackDistM;
    } else {
      const rawSpeed = Number(vehicle.Speed) || 0;
      const proj = projectPointOntoTrack(
        vehicle.Point,
        Number(vehicle.Bearing) || 0,
        rawSpeed >= 5,
        geom,
        null
      );
      if (proj && proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M) {
        vehDistM = proj.distM;
      }
    }

    if (vehDistM === null) continue;
    // Ignore vehicles already past the end of the leg
    if (vehDistM >= geom.totalLengthM - 15) continue;

    // Blend commercial baseline with observed vehicle pace conservatively
    let speedMs = baseSpeedMs;
    const obsSpeed = rec?.observedSpeedMs;
    if (obsSpeed !== null && obsSpeed !== undefined && obsSpeed >= 2.5) {
      speedMs = clamp(baseSpeedMs * 0.7 + obsSpeed * 0.3, 4.4, 11.2);
    }
    const isStopped = rec ? rec.rawSpeedKmh <= 1 : (Number(vehicle.Speed) || 0) <= 1;
    const stopPenaltySec = isStopped ? 20 : 0;

    for (let i = 0; i < stops.length; i++) {
      const sDist = stopDists[i];
      if (sDist === null || sDist < vehDistM - 25) continue;

      const remM = Math.max(0, sDist - vehDistM);
      const stopsBetween = countStopsBetween(geom, vehDistM, sDist);
      const etaSec = remM / speedMs + stopsBetween * dwellPerStopSec + stopPenaltySec;

      const prev = bestEtaSec.get(i);
      if (!prev || etaSec < prev.sec) {
        bestEtaSec.set(i, { sec: etaSec, distM: remM });
      }
    }
  }

  for (const [idx, best] of bestEtaSec.entries()) {
    const isAtStop = best.distM <= 55;
    const isArriving = isAtStop || best.distM <= 70 || best.sec < 60;
    const status: EtaStatus = isAtStop ? 'arriving' : isArriving ? 'under_min' : 'minutes';
    const minutes = isArriving ? 0 : Math.max(1, Math.floor(best.sec / 60));
    result.set(idx, { minutes, isArriving, status, distM: best.distM });
  }

  return result;
}

