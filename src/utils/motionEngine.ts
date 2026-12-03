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
    if (i > 0) {
      cumDistM += distanceMeters(points[i - 1].Point, cur);
    }
    const nextPt = i < points.length - 1 ? points[i + 1].Point : cur;
    const prevPt = i > 0 ? points[i - 1].Point : cur;
    const segBearingDeg =
      i < points.length - 1
        ? bearingDegrees(cur, nextPt)
        : bearingDegrees(prevPt, cur);

    const rawStop = points[i].StopId ? String(points[i].StopId) : '-1';
    const stopId = rawStop !== '-1' && rawStop !== '0' ? rawStop : null;
    if (stopId) {
      stops.push({ stopId, cumDistM });
    }

    vertices.push({
      lat: cur.Latitude,
      lng: cur.Longitude,
      cumDistM,
      segBearingDeg,
      stopId,
    });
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
  typicalCadenceSec: number;      // EWMA of intervals between genuine GPS updates
  gpsUpdatesCount: number;

  // Track-snapped coordinates (when route track is available)
  routeKey: string | null;
  rawTrackDistM: number | null;
  crossTrackM: number;
  nextStopDistM: number | null;
  trackGeom: TrackGeometry | null;

  // Rendered display state (60fps smooth pursuit without backward jumps)
  displayLng: number;
  displayLat: number;
  displayBearing: number;
  displayTrackDistM: number | null;
  lastEvalAt: number;
}

const MAX_SNAP_CROSS_TRACK_M = 80;
const STOP_SAFETY_BUFFER_M = 28;      // Never extrapolate closer than 28m before the next stop
const SPEED_CONSERVATISM = 0.72;      // Predict 72% of conservative speed -> always lags safely behind reality
const SMALL_OVERSHOOT_HOLD_M = 35;    // Hold steady instead of jerking backward on minor sudden stops
const RECORD_STALE_PRUNE_MS = 120_000;
const HINT_TTL_MS = 45_000;

class VehicleMotionEngine {
  private records = new Map<string, VehicleMotionRecord>();
  private scoreboardHints = new Map<string, ScoreboardVehicleHint>();

  /**
   * Ingest a fresh vehicle observation from GetRouteVehicles / GetRectangleVehicles / GetVehiclePosition.
   */
  ingestVehicle(
    vehicle: ApiVehicle,
    direction: RouteDirection,
    track: ApiRouteTrack | null | undefined,
    now = performance.now()
  ): void {
    const id = String(vehicle.VehicleId);
    const routeId = String(vehicle.RouteId);
    const routeKey = `${routeId}_${direction}`;
    const geom = getTrackGeometry(routeId, direction, track);

    const existing = this.records.get(id);
    const rawSpeedKmh = Math.max(0, Number(vehicle.Speed) || 0);
    const rawBearing = ((Number(vehicle.Bearing) || 0) % 360 + 360) % 360;

    if (!existing) {
      const hasHeading = rawSpeedKmh > 1 || rawBearing > 0;
      const proj = geom
        ? projectPointOntoTrack(vehicle.Point, rawBearing, hasHeading, geom, null)
        : null;
      const snapped = proj !== null && proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M;

      this.records.set(id, {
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
        typicalCadenceSec: 13,
        gpsUpdatesCount: 1,

        routeKey: snapped ? routeKey : null,
        rawTrackDistM: snapped && proj ? proj.distM : null,
        crossTrackM: proj ? proj.crossTrackM : Infinity,
        nextStopDistM: snapped && proj && geom ? findNextStopDist(geom, proj.distM) : null,
        trackGeom: snapped ? geom : null,

        displayLng: vehicle.Point.Longitude,
        displayLat: vehicle.Point.Latitude,
        displayBearing: snapped && proj && rawSpeedKmh <= 1 && rawBearing === 0
          ? proj.bearingDeg
          : rawBearing,
        displayTrackDistM: snapped && proj ? proj.distM : null,
        lastEvalAt: now,
      });
      return;
    }

    // Check if route or direction switched (e.g., terminal turnaround A <-> B)
    const routeChanged = existing.routeId !== routeId || existing.direction !== direction;
    const prevRawPt: GeoPoint = { Latitude: existing.rawLat, Longitude: existing.rawLng };
    const rawMovedM = distanceMeters(prevRawPt, vehicle.Point);
    const bearingChanged = angularDiffDeg(existing.rawBearing, rawBearing) > 12;
    const speedWokeUp = existing.rawSpeedKmh <= 1 && rawSpeedKmh > 2;
    const isGenuineFix = rawMovedM > 1.5 || bearingChanged || speedWokeUp || routeChanged;

    const prevDistForProj = routeChanged ? null : existing.rawTrackDistM;
    const hasHeading = rawSpeedKmh > 1 || rawBearing > 0;
    const proj = geom
      ? projectPointOntoTrack(vehicle.Point, rawBearing, hasHeading, geom, prevDistForProj)
      : null;
    const snapped = proj !== null && proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M;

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
      existing.displayTrackDistM = snapped && proj ? proj.distM : null;
      existing.displayLng = vehicle.Point.Longitude;
      existing.displayLat = vehicle.Point.Latitude;
      existing.displayBearing = rawBearing;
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
    if (rawSpeedKmh > 0 || rawBearing > 0) {
      existing.rawBearing = rawBearing;
    }
    existing.rawSpeedKmh = rawSpeedKmh;
    existing.rawVehicle = vehicle;
    existing.lastPollAt = now;

    if (snapped && proj && geom) {
      // If we just acquired a track for the first time, initialize displayTrackDistM cleanly
      if (existing.displayTrackDistM === null) {
        const curDisplayProj = projectPointOntoTrack(
          { Latitude: existing.displayLat, Longitude: existing.displayLng },
          existing.displayBearing,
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
   * Designed to be called at 60fps from TransportMap's requestAnimationFrame loop.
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
      gpsAgeSec > 34;

    // 1. Compute conservative predicted speed (m/s)
    const reportedMs = rec.rawSpeedKmh / 3.6;
    let conservativeSpeedMs = 0;

    if (predictionEnabled && !isStopped && reportedMs >= 1.1) {
      let baseMs: number;
      if (rec.observedSpeedMs !== null && rec.gpsUpdatesCount >= 2) {
        // Blend observed pace with reported speed, capped by reported speed
        const blended = 0.65 * rec.observedSpeedMs + 0.35 * reportedMs;
        baseMs = Math.min(reportedMs, blended);
      } else {
        // First sighting before verifying actual displacement: extra cautious
        baseMs = reportedMs * 0.55;
      }
      const maxCapMs = rec.rawSpeedKmh > 65 ? 22 : 13.5;
      conservativeSpeedMs = clamp(baseMs * SPEED_CONSERVATISM, 0, maxCapMs);
    }

    // 2. Asymptotically damped time horizon so a silent tracker gently coasts to a halt
    const tauSec = clamp(rec.typicalCadenceSec * 0.85, 8, 15);
    const effectiveDtSec =
      conservativeSpeedMs > 0 ? tauSec * (1 - Math.exp(-gpsAgeSec / tauSec)) : 0;

    let isPredicted = false;

    // 3A. Track-snapped prediction (follows real Minsk road geometry + obeys stops & scoreboard!)
    if (rec.trackGeom && rec.rawTrackDistM !== null) {
      const geom = rec.trackGeom;
      let targetDistM = rec.rawTrackDistM;

      if (conservativeSpeedMs > 0 && effectiveDtSec > 0.1) {
        const maxHorizonM = rec.rawSpeedKmh > 65 ? 240 : 145;
        const advanceM = Math.min(conservativeSpeedMs * effectiveDtSec, maxHorizonM);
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
            const sbCeiling = rec.rawTrackDistM + sbImpliedSpeedMs * 0.85 * effectiveDtSec;
            targetDistM = Math.min(targetDistM, sbCeiling);
          }
        }

        targetDistM = clamp(targetDistM, 0, geom.totalLengthM);
        if (targetDistM > rec.rawTrackDistM + 1.5) {
          isPredicted = true;
        }
      }

      // Smooth monotonic pursuit along track (prevents ugly backward jumps on minor red-light stops)
      let curDistM = isLongPause ? targetDistM : (rec.displayTrackDistM ?? targetDistM);
      const diffM = targetDistM - curDistM;

      if (diffM >= 0) {
        // Normal forward gliding / catching up to fresh GPS fix
        const catchupTau = diffM > 25 ? 0.95 : 0.45;
        const step = diffM * (1 - Math.exp(-frameDtSec / catchupTau));
        // Cap visual catch-up speed so it never teleports unrealistically
        const maxVisualStep = Math.max(conservativeSpeedMs * 2.2, 24) * frameDtSec;
        curDistM += Math.min(step, maxVisualStep);
      } else if (-diffM <= SMALL_OVERSHOOT_HOLD_M) {
        // Minor overshoot (<35m): hold position smoothly instead of backing up
      } else {
        // Large backward correction (GPS glitch / detour): ease smoothly back
        curDistM += diffM * (1 - Math.exp(-frameDtSec / 1.1));
      }

      rec.displayTrackDistM = curDistM;
      const sampled = sampleTrackAt(geom, curDistM);
      rec.displayLat = sampled.lat;
      rec.displayLng = sampled.lng;

      // Smooth steering along road curves
      const targetBearing = isStopped && rec.rawBearing > 0 ? rec.rawBearing : sampled.bearingDeg;
      if (isLongPause) {
        rec.displayBearing = targetBearing;
      } else {
        const bDelta = shortestAngleDeltaDeg(rec.displayBearing, targetBearing);
        rec.displayBearing =
          (rec.displayBearing + bDelta * (1 - Math.exp(-frameDtSec / 0.28)) + 360) % 360;
      }

      return {
        lng: rec.displayLng,
        lat: rec.displayLat,
        bearing: rec.displayBearing,
        speedKmh: Math.round(rec.rawSpeedKmh),
        gpsAgeSec: Math.round(gpsAgeSec),
        isStopped,
        isPredicted,
        isSnapped: true,
        trackDistM: curDistM,
        routeKey: rec.routeKey,
      };
    }

    // 3B. Fallback when route track is not yet loaded: cautious linear dead-reckoning along Bearing
    let targetLat = rec.rawLat;
    let targetLng = rec.rawLng;

    if (predictionEnabled && !isStopped && rec.rawSpeedKmh >= 5 && gpsAgeSec < 14) {
      const linearTau = 6;
      const linearDt = linearTau * (1 - Math.exp(-gpsAgeSec / linearTau));
      const linearAdvanceM = Math.min(conservativeSpeedMs * 0.78 * linearDt, 60);
      if (linearAdvanceM > 1.5) {
        const rad = rec.rawBearing * DEG_TO_RAD;
        targetLat = rec.rawLat + (Math.cos(rad) * linearAdvanceM) / METERS_PER_DEG_LAT;
        targetLng = rec.rawLng + (Math.sin(rad) * linearAdvanceM) / metersPerDegLng(rec.rawLat);
        isPredicted = true;
      }
    }

    const lerpAlpha = isLongPause ? 1 : 1 - Math.exp(-frameDtSec / 0.65);
    rec.displayLat += (targetLat - rec.displayLat) * lerpAlpha;
    rec.displayLng += (targetLng - rec.displayLng) * lerpAlpha;
    const bDelta = shortestAngleDeltaDeg(rec.displayBearing, rec.rawBearing);
    rec.displayBearing = isLongPause
      ? rec.rawBearing
      : (rec.displayBearing + bDelta * (1 - Math.exp(-frameDtSec / 0.3)) + 360) % 360;

    return {
      lng: rec.displayLng,
      lat: rec.displayLat,
      bearing: rec.displayBearing,
      speedKmh: Math.round(rec.rawSpeedKmh),
      gpsAgeSec: Math.round(gpsAgeSec),
      isStopped,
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
 * Reconciles a GetScoreboard row with the matched live vehicle's real-time position
 * on the route track. Never over-promises an earlier arrival than physics allows,
 * pauses countdown if the bus is visibly stopped, and prevents false "Приб." when far away.
 */
export function reconcileScoreboardItem(params: {
  item: ApiScoreboardItem;
  stop: ApiStop;
  fetchedAt: number;
  now: number;
  track?: ApiRouteTrack | null;
  liveVehicle?: ApiVehicle | null;
}): ReconciledScoreboardMeta {
  const { item, stop, fetchedAt, now, track, liveVehicle } = params;
  const elapsedSec = Math.max(0, (now - fetchedAt) / 1000);
  const isLivePrimary = !item.IsScheduled1;
  const isLiveSecondary = !item.IsScheduled2;

  const rawSec1 = item.Info?.[0];
  const rawSec2 = item.Info?.[1];
  const rawMin1 = item.InfoM?.[0];
  const rawMin2 = item.InfoM?.[1];

  const rawVid1 = item.IdVehicle1 ? String(item.IdVehicle1).trim() : '';
  const vid1 =
    rawVid1.length > 0 && rawVid1 !== '0' && !rawVid1.startsWith('-') ? rawVid1 : null;
  const rec = vid1 ? motionEngine.getRecord(vid1) : undefined;
  const vehicle = liveVehicle ?? rec?.rawVehicle ?? null;

  let distToStopM: number | null = null;
  let stopsAway: number | null = null;
  let speedKmh: number | null = vehicle ? Math.round(Number(vehicle.Speed) || 0) : null;
  let isStationary = false;
  let wasAdjustedUp = false;

  if (rec) {
    const gpsAgeSec = (now - rec.lastGpsChangeAt) / 1000;
    isStationary =
      rec.rawSpeedKmh <= 1 &&
      (rec.stationarySinceAt !== null ? (now - rec.stationarySinceAt) / 1000 >= 15 : gpsAgeSec >= 15);
  } else if (vehicle) {
    isStationary = (Number(vehicle.Speed) || 0) <= 1;
  }

  // Compute true route-polyline distance from the approaching vehicle to this stop
  if (isLivePrimary && vehicle && track) {
    // Check which direction of the track passes this stop
    for (const dir of ['A', 'B'] as const) {
      const geom = getTrackGeometry(String(item.RouteId), dir, track);
      if (!geom) continue;
      const stopDistM = findStopOnTrack(geom, stop.StopId, stop.Point);
      if (stopDistM === null) continue;

      const hasHeading = (Number(vehicle.Speed) || 0) > 1 || (Number(vehicle.Bearing) || 0) > 0;
      const proj = projectPointOntoTrack(
        vehicle.Point,
        Number(vehicle.Bearing) || 0,
        hasHeading,
        geom,
        rec?.routeKey === geom.routeKey ? rec.rawTrackDistM : null
      );

      // Only trust track distance when the bus is genuinely snapped on this exact approaching leg
      if (proj && proj.crossTrackM <= MAX_SNAP_CROSS_TRACK_M && stopDistM >= proj.distM - 35) {
        // Use current conservative display distance if available so map & scoreboard match 1-to-1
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

  // Reconcile primary ETA (seconds -> conservative minutes)
  let primaryMinutes: number | null = rawMin1 !== undefined ? rawMin1 : null;
  let isArriving = false;

  if (rawSec1 !== undefined) {
    // Pause local countdown if the matched live bus is visibly stopped at a red light / stop
    const tickRate = isLivePrimary && isStationary ? 0.15 : 1.0;
    let reconciledSec = Math.max(0, rawSec1 - elapsedSec * tickRate);

    if (isLivePrimary && distToStopM !== null) {
      // Physical minimum arrival time: even moving freely, a bus cannot teleport
      const maxCitySpeedMs = item.Type === 3 ? 12.5 : 10.5; // 45 km/h marshrutka / 38 km/h bus-trolley-tram
      const dwellPerStopSec = item.Type === 3 ? 10 : 15;
      const kinematicMinSec =
        distToStopM / maxCitySpeedMs + (stopsAway ?? 0) * dwellPerStopSec;

      // Never over-promise an earlier ETA than physically possible
      if (kinematicMinSec > reconciledSec + 30) {
        reconciledSec = Math.round(0.35 * reconciledSec + 0.65 * kinematicMinSec);
        wasAdjustedUp = true;
      }

      // Anti-false-"Приб." guard: don't claim arriving if bus is still clearly far away
      if (distToStopM > 140 || (stopsAway ?? 0) >= 1) {
        if (reconciledSec < 60) {
          reconciledSec = 60;
          wasAdjustedUp = true;
        }
      }
      if (distToStopM > 500 || (stopsAway ?? 0) >= 2) {
        if (reconciledSec < 120) {
          reconciledSec = 120;
          wasAdjustedUp = true;
        }
      }
    }

    if (reconciledSec <= 35) {
      isArriving = true;
      primaryMinutes = 0;
    } else {
      // Conservative rounding (+15s safety bias vs plain round)
      primaryMinutes = Math.max(1, Math.floor((reconciledSec + 45) / 60));
    }
  } else if (primaryMinutes !== null && primaryMinutes <= 0) {
    isArriving = true;
  }

  // Secondary ETA countdown
  let secondaryMinutes: number | null = rawMin2 !== undefined ? rawMin2 : null;
  if (rawSec2 !== undefined) {
    const sec2 = Math.max(0, rawSec2 - elapsedSec);
    secondaryMinutes = Math.max(1, Math.floor((sec2 + 45) / 60));
  }

  return {
    primaryMinutes,
    isArriving,
    isLivePrimary,
    secondaryMinutes,
    isLiveSecondary,
    distToStopM,
    stopsAway,
    speedKmh,
    isStationary,
    wasAdjustedUp,
  };
}

export function formatDistanceM(meters: number): string {
  if (meters < 1000) {
    return `${Math.max(20, Math.round(meters / 10) * 10)} м`;
  }
  return `${(meters / 1000).toFixed(1).replace('.', ',')} км`;
}
