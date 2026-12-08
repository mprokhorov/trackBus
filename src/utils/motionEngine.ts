import type {
  ApiRouteTrack,
  ApiScoreboardItem,
  ApiStop,
  ApiTrackPoint,
  ApiVehicle,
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

  // Rendered display state (60fps/120fps smooth monotonic pursuit without backward jumps)
  displayLng: number;
  displayLat: number;
  displayBearing: number;
  displayTrackDistM: number | null;
  backwardStreak: number;
  lastEvalAt: number;
}

const MAX_SNAP_CROSS_TRACK_M = 85;
const STOP_SAFETY_BUFFER_M = 20;      // Never extrapolate closer than 20m before the next stop
const SPEED_CONSERVATISM = 0.72;      // Conservative pace so prediction rarely outruns lights/traffic
const MAX_HOLD_OVERSHOOT_M = 120;     // Hold steady on track instead of reversing (exceeds max coast)
const MAX_OFFTRACK_HOLD_M = 95;       // Hold steady off-track instead of reversing
const RECORD_STALE_PRUNE_MS = 120_000;
const HINT_TTL_MS = 45_000;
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
  const initialStoppedAtTerminal =
    rec.rawSpeedKmh <= 0.5 && rec.gpsUpdatesCount <= 1 && (now - rec.firstSeenAt) < 15_000;

  return (
    rec.rawSpeedKmh <= 1 &&
    (parkedOffRoadAtTerminal ||
      initialStoppedAtTerminal ||
      stationarySec >= 12 ||
      gpsAgeSec >= 18)
  );
}

class VehicleMotionEngine {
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
      const proj = geom
        ? projectPointOntoTrack(vehicle.Point, rawBearing, rawBearingReliable, geom, null)
        : null;
      const snapped = proj !== null && proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M;
      const roadBearing = snapped && proj && geom ? sampleRoadBearingAt(geom, proj.distM, 16) : null;
      const initialBearing = roadBearing ?? rawBearing;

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

        displayLng: snapped && proj ? proj.lng : vehicle.Point.Longitude,
        displayLat: snapped && proj ? proj.lat : vehicle.Point.Latitude,
        displayBearing: initialBearing,
        displayTrackDistM: snapped && proj ? proj.distM : null,
        backwardStreak: 0,
        lastEvalAt: now,
      };
      fresh.isLayover = evaluateLayoverState(fresh, now);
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
      existing.displayTrackDistM = snapped && proj ? proj.distM : null;
      existing.displayLng = snapped && proj ? proj.lng : vehicle.Point.Longitude;
      existing.displayLat = snapped && proj ? proj.lat : vehicle.Point.Latitude;
      existing.displayBearing =
        snapped && proj && geom ? sampleRoadBearingAt(geom, proj.distM, 16) : rawBearing;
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
    existing.lastPollAt = now;
    if (terminalPoints.length > 0) {
      existing.terminalPoints = terminalPoints;
    }

    if (snapped && proj && geom) {
      const hadTrack = existing.trackGeom !== null;
      const roadHeading = sampleRoadBearingAt(geom, proj.distM, 16);
      if (snapImmediately) {
        existing.displayBearing = roadHeading;
        existing.displayTrackDistM = proj.distM;
        existing.displayLat = proj.lat;
        existing.displayLng = proj.lng;
        existing.lastEvalAt = now;
      } else if (!hadTrack && !rawBearingReliable && existing.observedHeadingDeg === null) {
        existing.displayBearing = roadHeading;
      }
      existing.lastValidMovingBearing = roadHeading;
      // If we just acquired a track for the first time, initialize displayTrackDistM cleanly
      if (existing.displayTrackDistM === null) {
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
      }
      existing.routeKey = routeKey;
      existing.rawTrackDistM = proj.distM;
      existing.crossTrackM = proj.crossTrackM;
      existing.nextStopDistM = findNextStopDist(geom, proj.distM);
      existing.trackGeom = geom;
    } else {
      existing.routeKey = null;
      existing.rawTrackDistM = null;
      existing.crossTrackM = proj ? proj.crossTrackM : Infinity;
      existing.nextStopDistM = null;
      existing.trackGeom = null;
      existing.displayTrackDistM = null;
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

  /**
   * Evaluates the conservative expected current pose of a vehicle at timestamp `now` (ms).
   * Designed to be called at 60/120fps from TransportMap's requestAnimationFrame loop.
   */
  evaluatePosition(
    vehicleId: string,
    now = performance.now(),
    predictionEnabled = true
  ): EvaluatedVehiclePose | null {
    const rec = this.records.get(String(vehicleId));
    if (!rec) return null;

    const rawFrameDtSec = (now - rec.lastEvalAt) / 1000;
    const isLongPause = rawFrameDtSec > 8;
    const frameDtSec = clamp(rawFrameDtSec, 0.001, 0.25);
    rec.lastEvalAt = now;

    const gpsAgeSec = Math.max(0, (now - rec.lastGpsChangeAt) / 1000);
    const isStopped =
      rec.rawSpeedKmh <= 1 ||
      rec.stationarySinceAt !== null ||
      gpsAgeSec > 24;

    rec.isLayover = evaluateLayoverState(rec, now);
    const isLayover = rec.isLayover;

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

    // 3A. Track-snapped prediction (follows real Belarus road geometry + obeys stops & scoreboard!)
    if (rec.trackGeom && rec.rawTrackDistM !== null) {
      const geom = rec.trackGeom;
      let targetDistM = rec.rawTrackDistM;

      if (conservativeSpeedMs > 0) {
        const maxHorizonM = rec.rawSpeedKmh > 60 ? 60 : 42;
        const advanceM = smoothCoastDistanceM(
          conservativeSpeedMs,
          gpsAgeSec,
          trackCoastWindowSec,
          maxHorizonM
        );
        targetDistM = rec.rawTrackDistM + advanceM;

        // RULE 1 (Stop barrier): Never show bus reaching/passing next stop before real GPS confirms
        if (rec.nextStopDistM !== null) {
          const stopCeiling = Math.max(rec.rawTrackDistM, rec.nextStopDistM - STOP_SAFETY_BUFFER_M);
          targetDistM = Math.min(targetDistM, stopCeiling);
        }

        // RULE 2 (Scoreboard ETA ceiling): Never advance faster than 85% of the scoreboard's implied pace to the target stop
        const hint = this.scoreboardHints.get(rec.vehicleId);
        if (hint && now - hint.receivedAt <= HINT_TTL_MS && hint.routeId === rec.routeId && hint.etaSec > 0) {
          const targetStopDistM = findStopOnTrack(geom, hint.stopId, hint.stopPoint);
          if (targetStopDistM !== null && targetStopDistM > rec.rawTrackDistM) {
            const remainingAtFixM = targetStopDistM - rec.rawTrackDistM;
            const sbImpliedSpeedMs = remainingAtFixM / Math.max(hint.etaSec, 10);
            const sbAdvanceM = smoothCoastDistanceM(
              sbImpliedSpeedMs * 0.85,
              gpsAgeSec,
              trackCoastWindowSec,
              maxHorizonM
            );
            targetDistM = Math.min(targetDistM, rec.rawTrackDistM + sbAdvanceM);
          }
        }

        targetDistM = clamp(targetDistM, 0, geom.totalLengthM);
        if (targetDistM > rec.rawTrackDistM + 1.5) {
          isPredicted = true;
        }
      }

      // Strictly monotonic forward pursuit along track:
      // NEVER reverse on red lights, sudden stops, or GPS timeouts.
      let curDistM = isLongPause ? targetDistM : (rec.displayTrackDistM ?? targetDistM);
      const diffM = targetDistM - curDistM;

      if (diffM >= 0) {
        // Crisp, smooth forward catch-up without sluggish lag behind fresh GPS fixes
        const catchupTau = 0.28 + 0.27 * clamp((diffM - 8) / 30, 0, 1);
        const step = diffM * (1 - Math.exp(-frameDtSec / catchupTau));
        // Cap visual catch-up speed so it never teleports unrealistically
        const maxVisualStep = Math.max(conservativeSpeedMs * 2.6, 26) * frameDtSec;
        curDistM += Math.min(step, maxVisualStep);
      } else if (-diffM <= MAX_HOLD_OVERSHOOT_M) {
        // Overshoot or GPS dropout timeout (<= 120m): hold calmly in place until real GPS passes ahead!
      } else if (rec.backwardStreak >= 3) {
        // Confirmed major relocation (> 120m across >= 3 polls, e.g. new trip on same leg): re-anchor directly
        curDistM = targetDistM;
      }

      rec.displayTrackDistM = curDistM;
      const sampled = sampleTrackAt(geom, curDistM);
      rec.displayLat = sampled.lat;
      rec.displayLng = sampled.lng;

      // Pure road-aligned steering along smoothed ±16m road chord (zero GPS compass wobble)
      const targetBearing = sampleRoadBearingAt(geom, curDistM, 16);

      if (isLongPause) {
        rec.displayBearing = targetBearing;
      } else {
        const bDelta = shortestAngleDeltaDeg(rec.displayBearing, targetBearing);
        rec.displayBearing =
          (rec.displayBearing + bDelta * (1 - Math.exp(-frameDtSec / 0.22)) + 360) % 360;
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
        trackDistM: curDistM,
        routeKey: rec.routeKey,
      };
    }

    // 3B. Fallback when route track is not yet loaded:
    // Use observed displacement heading or last valid moving bearing so stopped buses don't spin sideways.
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

    if (predictionEnabled && !isStopped && !isLayover && rec.rawSpeedKmh >= 5) {
      // Smoothly coasts up to 28m over 5.5s and stays flat — NO 14s cliff snap-back!
      const linearAdvanceM = smoothCoastDistanceM(conservativeSpeedMs * 0.85, gpsAgeSec, 5.5, 28);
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

    if (isLongPause) {
      rec.displayLat = targetLat;
      rec.displayLng = targetLng;
    } else if (forwardDotM < -0.5 && targetDistFromDisplayM <= MAX_OFFTRACK_HOLD_M) {
      // Target lies behind the displayed vehicle (minor overshoot or GPS timeout):
      // hold steady instead of sliding backwards!
    } else if (forwardDotM < -0.5 && targetDistFromDisplayM > MAX_OFFTRACK_HOLD_M) {
      // Major backward relocation (> 95m): only re-anchor once confirmed across multiple polls
      if (rec.backwardStreak >= 3) {
        rec.displayLat = targetLat;
        rec.displayLng = targetLng;
      }
    } else {
      const lerpAlpha = 1 - Math.exp(-frameDtSec / 0.34);
      rec.displayLat += (targetLat - rec.displayLat) * lerpAlpha;
      rec.displayLng += (targetLng - rec.displayLng) * lerpAlpha;
    }

    const bDelta = shortestAngleDeltaDeg(rec.displayBearing, trustedOffTrackBearing);
    rec.displayBearing = isLongPause
      ? trustedOffTrackBearing
      : (rec.displayBearing + bDelta * (1 - Math.exp(-frameDtSec / 0.3)) + 360) % 360;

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
  isArriving: boolean;
  isLivePrimary: boolean;
  secondaryMinutes: number | null;
  isLiveSecondary: boolean;
  distToStopM: number | null;
  stopsAway: number | null;
  speedKmh: number | null;
  isStationary: boolean;
  wasAdjustedUp: boolean;
}

/**
 * Formats authoritative GetScoreboard arrival times in lockstep with physical stop boards
 * (real-time wall-clock countdown, <1 мин when under 60 seconds, zero stale-GPS upward inflation),
 * while enriching with exact-lane vehicle distance & speed metadata.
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

  const rawSec1 =
    item.Info?.[0] !== undefined && item.Info[0] >= 0 ? item.Info[0] : undefined;
  const rawSec2 =
    item.Info?.[1] !== undefined && item.Info[1] > 0 ? item.Info[1] : undefined;
  const rawMin1 =
    item.InfoM?.[0] !== undefined && item.InfoM[0] >= 0 ? item.InfoM[0] : undefined;
  const rawMin2 =
    item.InfoM?.[1] !== undefined && item.InfoM[1] > 0 ? item.InfoM[1] : undefined;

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

  // Format authoritative ETA in lockstep with Minsk stop displays & upstream GetScoreboard:
  // - < 60s remaining (or InfoM <= 0) => "<1 мин" (isArriving = true)
  // - >= 60s remaining => smooth 1:1 wall-clock countdown matching InfoM's exact minute convention
  const secToMinutes = (rawSec: number, remainingSec: number, rawMin?: number): number => {
    const serverUsesRound =
      rawMin !== undefined &&
      rawSec >= 60 &&
      Math.round(rawSec / 60) === rawMin &&
      Math.floor(rawSec / 60) !== rawMin;
    return serverUsesRound
      ? Math.max(1, Math.round(remainingSec / 60))
      : Math.max(1, Math.floor(remainingSec / 60));
  };

  let primaryMinutes: number | null = rawMin1 !== undefined ? rawMin1 : null;
  let isArriving = false;

  if (rawSec1 !== undefined) {
    const remainingSec = Math.max(0, rawSec1 - elapsedSec);
    if (remainingSec < 60 || (elapsedSec < 5 && rawMin1 !== undefined && rawMin1 <= 0)) {
      isArriving = true;
      primaryMinutes = 0;
    } else {
      primaryMinutes = secToMinutes(rawSec1, remainingSec, rawMin1);
    }
  } else if (primaryMinutes !== null) {
    const adjustedMin = Math.max(0, primaryMinutes - Math.floor(elapsedSec / 60));
    primaryMinutes = adjustedMin;
    if (adjustedMin <= 0) {
      isArriving = true;
    }
  }

  // Secondary ETA countdown:
  // Upstream pads missing 2nd departures with Info[1] = 0/-1 and IsScheduled2 = false (protobuf defaults).
  // Never display an empty/sentinel slot or a "next" departure earlier than the primary departure.
  let secondaryMinutes: number | null = null;
  if (rawSec2 !== undefined) {
    const isChronologicallyValid = rawSec1 === undefined || rawSec2 >= rawSec1;
    if (isChronologicallyValid) {
      const sec2 = Math.max(0, rawSec2 - elapsedSec);
      secondaryMinutes = sec2 < 60 ? 0 : secToMinutes(rawSec2, sec2, rawMin2);
    }
  } else if (rawMin2 !== undefined) {
    const isChronologicallyValid = primaryMinutes === null || rawMin2 >= primaryMinutes;
    if (isChronologicallyValid) {
      secondaryMinutes = Math.max(0, rawMin2 - Math.floor(elapsedSec / 60));
    }
  }

  return {
    primaryMinutes,
    isArriving,
    isLivePrimary,
    secondaryMinutes,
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
    const isArriving = best.distM <= 70 || best.sec < 60;
    const minutes = isArriving ? 0 : Math.max(1, Math.floor(best.sec / 60));
    result.set(idx, { minutes, isArriving, distM: best.distM });
  }

  return result;
}

