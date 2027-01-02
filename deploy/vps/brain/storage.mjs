import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';

const ARCHIVE_PAGE_SIZE = 10_000;
const DWELL_RETENTION_DAYS = 30;
const DEFAULT_RETENTION_DAYS = 2;
const DEFAULT_MAX_ARCHIVE_GB = 12;

function shiftDayKey(dayKey, deltaDays) {
  const [y, m, d] = String(dayKey).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function fileSizeOrZero(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function writeChunk(stream, data) {
  return new Promise((resolve, reject) => {
    if (stream.write(data)) {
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

function toSqlNumOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function toSqlInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toSqlStrOrNull(value) {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s.length > 0 ? s : null;
}

export function createBrainStorage(options = {}) {
  const dataDir = options.dataDir || '/data';
  const retentionDays = Math.max(1, Number(options.retentionDays ?? DEFAULT_RETENTION_DAYS));
  const maxArchiveGb = Math.max(0.1, Number(options.maxArchiveGb ?? DEFAULT_MAX_ARCHIVE_GB));
  const maxArchiveBytes = Math.floor(maxArchiveGb * 1024 * 1024 * 1024);

  const archivesDir = path.join(dataDir, 'archives');
  fs.mkdirSync(archivesDir, { recursive: true });

  const dbPath = path.join(dataDir, 'brain.sqlite');
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;

    CREATE TABLE IF NOT EXISTS route_tracks (
      route_id TEXT PRIMARY KEY,
      fetched_at INTEGER NOT NULL,
      json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fix_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts_ms INTEGER NOT NULL,
      day_key TEXT NOT NULL,
      vid TEXT NOT NULL,
      route_id TEXT NOT NULL,
      dir TEXT NOT NULL,
      trip_id TEXT,
      vtype INTEGER NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      s_m REAL,
      cross_m REAL,
      bearing INTEGER NOT NULL,
      speed_kmh INTEGER NOT NULL,
      dt_prev_ms INTEGER,
      ds_m REAL,
      cell_key TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_fix_events_day_id ON fix_events (day_key, id);

    CREATE TABLE IF NOT EXISTS stop_dwells (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts_ms INTEGER NOT NULL,
      day_key TEXT NOT NULL,
      stop_id TEXT NOT NULL,
      route_id TEXT NOT NULL,
      dir TEXT NOT NULL,
      vid TEXT NOT NULL,
      vtype INTEGER NOT NULL,
      day_type INTEGER NOT NULL,
      time_slot INTEGER NOT NULL,
      dwell_sec REAL NOT NULL,
      approach_speed_kmh REAL,
      passed_without_stop INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_stop_dwells_stop_route ON stop_dwells (stop_id, route_id);
    CREATE INDEX IF NOT EXISTS idx_stop_dwells_day ON stop_dwells (day_key);

    CREATE TABLE IF NOT EXISTS world_cells (
      cell_key TEXT NOT NULL,
      day_type INTEGER NOT NULL,
      time_slot INTEGER NOT NULL,
      ewma_speed_ms REAL NOT NULL,
      ewma_var_ms2 REAL NOT NULL,
      ewma_stop_prob REAL NOT NULL,
      fast_speed_ms REAL NOT NULL,
      slow_count INTEGER NOT NULL,
      total_count INTEGER NOT NULL,
      near_stop INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (cell_key, day_type, time_slot)
    );

    CREATE TABLE IF NOT EXISTS world_stops (
      stop_id TEXT NOT NULL,
      route_id TEXT NOT NULL,
      day_type INTEGER NOT NULL,
      time_slot INTEGER NOT NULL,
      ewma_dwell_sec REAL NOT NULL,
      ewma_dwell_var REAL NOT NULL,
      ewma_stop_prob REAL NOT NULL,
      sample_count INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (stop_id, route_id, day_type, time_slot)
    );

    CREATE TABLE IF NOT EXISTS vehicle_passports (
      vid TEXT PRIMARY KEY,
      vtype INTEGER NOT NULL,
      last_route_id TEXT,
      ewma_cadence_sec REAL NOT NULL,
      cadence_p50_sec REAL NOT NULL,
      cadence_samples INTEGER NOT NULL,
      speed_ratio_ewma REAL NOT NULL,
      speed_samples INTEGER NOT NULL,
      backward_jumps INTEGER NOT NULL,
      total_fixes INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collector_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const stmts = {
    selectTracks: db.prepare('SELECT route_id, fetched_at, json FROM route_tracks WHERE fetched_at >= ?'),
    upsertTrack: db.prepare(`
      INSERT INTO route_tracks (route_id, fetched_at, json)
      VALUES (?, ?, ?)
      ON CONFLICT(route_id) DO UPDATE SET
        fetched_at = excluded.fetched_at,
        json = excluded.json
    `),
    selectCells: db.prepare('SELECT * FROM world_cells'),
    selectStops: db.prepare('SELECT * FROM world_stops'),
    selectPassports: db.prepare('SELECT * FROM vehicle_passports'),
    insertFix: db.prepare(`
      INSERT INTO fix_events (
        ts_ms, day_key, vid, route_id, dir, trip_id, vtype,
        lat, lng, s_m, cross_m, bearing, speed_kmh, dt_prev_ms, ds_m, cell_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertDwell: db.prepare(`
      INSERT INTO stop_dwells (
        ts_ms, day_key, stop_id, route_id, dir, vid, vtype,
        day_type, time_slot, dwell_sec, approach_speed_kmh, passed_without_stop
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    upsertCell: db.prepare(`
      INSERT INTO world_cells (
        cell_key, day_type, time_slot, ewma_speed_ms, ewma_var_ms2, ewma_stop_prob,
        fast_speed_ms, slow_count, total_count, near_stop, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(cell_key, day_type, time_slot) DO UPDATE SET
        ewma_speed_ms = excluded.ewma_speed_ms,
        ewma_var_ms2 = excluded.ewma_var_ms2,
        ewma_stop_prob = excluded.ewma_stop_prob,
        fast_speed_ms = excluded.fast_speed_ms,
        slow_count = excluded.slow_count,
        total_count = excluded.total_count,
        near_stop = excluded.near_stop,
        updated_at = excluded.updated_at
    `),
    upsertStop: db.prepare(`
      INSERT INTO world_stops (
        stop_id, route_id, day_type, time_slot, ewma_dwell_sec, ewma_dwell_var,
        ewma_stop_prob, sample_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(stop_id, route_id, day_type, time_slot) DO UPDATE SET
        ewma_dwell_sec = excluded.ewma_dwell_sec,
        ewma_dwell_var = excluded.ewma_dwell_var,
        ewma_stop_prob = excluded.ewma_stop_prob,
        sample_count = excluded.sample_count,
        updated_at = excluded.updated_at
    `),
    upsertPassport: db.prepare(`
      INSERT INTO vehicle_passports (
        vid, vtype, last_route_id, ewma_cadence_sec, cadence_p50_sec,
        cadence_samples, speed_ratio_ewma, speed_samples, backward_jumps,
        total_fixes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(vid) DO UPDATE SET
        vtype = excluded.vtype,
        last_route_id = excluded.last_route_id,
        ewma_cadence_sec = excluded.ewma_cadence_sec,
        cadence_p50_sec = excluded.cadence_p50_sec,
        cadence_samples = excluded.cadence_samples,
        speed_ratio_ewma = excluded.speed_ratio_ewma,
        speed_samples = excluded.speed_samples,
        backward_jumps = excluded.backward_jumps,
        total_fixes = excluded.total_fixes,
        updated_at = excluded.updated_at
    `),
    setMeta: db.prepare(`
      INSERT INTO collector_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `),
    getMeta: db.prepare('SELECT value FROM collector_meta WHERE key = ?'),
    getAllMeta: db.prepare('SELECT key, value FROM collector_meta'),
    selectOldDays: db.prepare('SELECT DISTINCT day_key FROM fix_events WHERE day_key < ? ORDER BY day_key ASC'),
    selectFixesPage: db.prepare(`
      SELECT id, ts_ms, vid, route_id, dir, trip_id, vtype,
             lat, lng, s_m, cross_m, bearing, speed_kmh, dt_prev_ms, ds_m, cell_key
      FROM fix_events
      WHERE day_key = ? AND id > ?
      ORDER BY id ASC
      LIMIT ?
    `),
    deleteFixesByDay: db.prepare('DELETE FROM fix_events WHERE day_key = ?'),
    deleteOldDwells: db.prepare('DELETE FROM stop_dwells WHERE day_key < ?'),
    countFixes: db.prepare('SELECT COUNT(*) AS cnt FROM fix_events'),
    countDwells: db.prepare('SELECT COUNT(*) AS cnt FROM stop_dwells'),
  };

  let closed = false;

  function loadRouteTracks(maxAgeMs = 7 * 24 * 60 * 60_000) {
    const minTs = Date.now() - maxAgeMs;
    const rows = stmts.selectTracks.all(minTs);
    const out = new Map();
    for (const row of rows) {
      try {
        out.set(String(row.route_id), {
          fetchedAt: Number(row.fetched_at),
          track: JSON.parse(row.json),
        });
      } catch {
        // skip corrupted cached track entry
      }
    }
    return out;
  }

  function saveRouteTrack(routeId, track, fetchedAt = Date.now()) {
    stmts.upsertTrack.run(String(routeId), Math.trunc(fetchedAt), JSON.stringify(track));
  }

  function loadWorldState() {
    const cells = new Map();
    for (const r of stmts.selectCells.all()) {
      const key = `${r.cell_key}|${r.day_type}|${r.time_slot}`;
      cells.set(key, {
        cellKey: String(r.cell_key),
        dayType: Number(r.day_type),
        timeSlot: Number(r.time_slot),
        ewmaSpeedMs: Number(r.ewma_speed_ms),
        ewmaVarMs2: Number(r.ewma_var_ms2),
        ewmaStopProb: Number(r.ewma_stop_prob),
        fastSpeedMs: Number(r.fast_speed_ms),
        slowCount: Number(r.slow_count),
        totalCount: Number(r.total_count),
        nearStop: Number(r.near_stop) ? 1 : 0,
        updatedAt: Number(r.updated_at),
      });
    }

    const stops = new Map();
    for (const r of stmts.selectStops.all()) {
      const key = `${r.stop_id}|${r.route_id}|${r.day_type}|${r.time_slot}`;
      stops.set(key, {
        stopId: String(r.stop_id),
        routeId: String(r.route_id),
        dayType: Number(r.day_type),
        timeSlot: Number(r.time_slot),
        ewmaDwellSec: Number(r.ewma_dwell_sec),
        ewmaDwellVar: Number(r.ewma_dwell_var),
        ewmaStopProb: Number(r.ewma_stop_prob),
        sampleCount: Number(r.sample_count),
        updatedAt: Number(r.updated_at),
      });
    }

    const passports = new Map();
    for (const r of stmts.selectPassports.all()) {
      passports.set(String(r.vid), {
        vid: String(r.vid),
        vtype: Number(r.vtype),
        lastRouteId: r.last_route_id ? String(r.last_route_id) : null,
        ewmaCadenceSec: Number(r.ewma_cadence_sec),
        cadenceP50Sec: Number(r.cadence_p50_sec),
        cadenceSamples: Number(r.cadence_samples),
        speedRatioEwma: Number(r.speed_ratio_ewma),
        speedSamples: Number(r.speed_samples),
        backwardJumps: Number(r.backward_jumps),
        totalFixes: Number(r.total_fixes),
        updatedAt: Number(r.updated_at),
      });
    }

    return { cells, stops, passports };
  }

  function insertBatch({ fixes = [], dwells = [] }) {
    if (fixes.length === 0 && dwells.length === 0) return;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const f of fixes) {
        stmts.insertFix.run(
          toSqlInt(f.tsMs),
          String(f.dayKey),
          String(f.vid),
          String(f.routeId),
          String(f.dir),
          toSqlStrOrNull(f.tripId),
          toSqlInt(f.vtype),
          Number(f.lat),
          Number(f.lng),
          toSqlNumOrNull(f.sM),
          toSqlNumOrNull(f.crossM),
          toSqlInt(f.bearing),
          toSqlInt(f.speedKmh),
          toSqlNumOrNull(f.dtPrevMs) !== null ? Math.trunc(f.dtPrevMs) : null,
          toSqlNumOrNull(f.dsM),
          toSqlStrOrNull(f.cellKey)
        );
      }
      for (const d of dwells) {
        stmts.insertDwell.run(
          toSqlInt(d.tsMs),
          String(d.dayKey),
          String(d.stopId),
          String(d.routeId),
          String(d.dir),
          String(d.vid),
          toSqlInt(d.vtype),
          toSqlInt(d.dayType),
          toSqlInt(d.timeSlot),
          Number(d.dwellSec),
          toSqlNumOrNull(d.approachSpeedKmh),
          d.passedWithoutStop ? 1 : 0
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  function flushWorldState({ dirtyCells = [], dirtyStops = [], dirtyPassports = [] }) {
    if (dirtyCells.length === 0 && dirtyStops.length === 0 && dirtyPassports.length === 0) {
      return;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const c of dirtyCells) {
        stmts.upsertCell.run(
          String(c.cellKey),
          toSqlInt(c.dayType),
          toSqlInt(c.timeSlot),
          Number(c.ewmaSpeedMs),
          Number(c.ewmaVarMs2),
          Number(c.ewmaStopProb),
          Number(c.fastSpeedMs),
          toSqlInt(c.slowCount),
          toSqlInt(c.totalCount),
          c.nearStop ? 1 : 0,
          toSqlInt(c.updatedAt)
        );
      }
      for (const s of dirtyStops) {
        stmts.upsertStop.run(
          String(s.stopId),
          String(s.routeId),
          toSqlInt(s.dayType),
          toSqlInt(s.timeSlot),
          Number(s.ewmaDwellSec),
          Number(s.ewmaDwellVar),
          Number(s.ewmaStopProb),
          toSqlInt(s.sampleCount),
          toSqlInt(s.updatedAt)
        );
      }
      for (const p of dirtyPassports) {
        stmts.upsertPassport.run(
          String(p.vid),
          toSqlInt(p.vtype),
          toSqlStrOrNull(p.lastRouteId),
          Number(p.ewmaCadenceSec),
          Number(p.cadenceP50Sec),
          toSqlInt(p.cadenceSamples),
          Number(p.speedRatioEwma),
          toSqlInt(p.speedSamples),
          toSqlInt(p.backwardJumps),
          toSqlInt(p.totalFixes),
          toSqlInt(p.updatedAt)
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  function setMeta(key, value) {
    stmts.setMeta.run(String(key), String(value));
  }

  function getMeta(key) {
    const row = stmts.getMeta.get(String(key));
    return row ? String(row.value) : null;
  }

  function getAllMeta() {
    const out = {};
    for (const row of stmts.getAllMeta.all()) {
      out[String(row.key)] = String(row.value);
    }
    return out;
  }

  async function archiveDayToGzip(dayKey) {
    const finalPath = path.join(archivesDir, `fixes-${dayKey}.ndjson.gz`);
    const tmpPath = `${finalPath}.tmp`;
    const gzip = zlib.createGzip({ level: 6 });
    const fileOut = fs.createWriteStream(tmpPath);

    let streamErr = null;
    const finished = new Promise((resolve, reject) => {
      fileOut.once('finish', resolve);
      fileOut.once('error', (err) => {
        streamErr = err;
        reject(err);
      });
      gzip.once('error', (err) => {
        streamErr = err;
        fileOut.destroy(err);
        reject(err);
      });
    });

    gzip.pipe(fileOut);

    let lastId = 0;
    let exportedRows = 0;
    try {
      while (true) {
        if (streamErr) throw streamErr;
        const rows = stmts.selectFixesPage.all(dayKey, lastId, ARCHIVE_PAGE_SIZE);
        if (rows.length === 0) break;

        let chunk = '';
        for (const r of rows) {
          lastId = Number(r.id);
          chunk +=
            JSON.stringify([
              Number(r.ts_ms),
              String(r.vid),
              String(r.route_id),
              String(r.dir),
              r.trip_id ? String(r.trip_id) : null,
              Number(r.vtype),
              Number(r.lat),
              Number(r.lng),
              r.s_m === null ? null : Number(Number(r.s_m).toFixed(1)),
              r.cross_m === null ? null : Number(Number(r.cross_m).toFixed(1)),
              Number(r.bearing),
              Number(r.speed_kmh),
              r.dt_prev_ms === null ? null : Number(r.dt_prev_ms),
              r.ds_m === null ? null : Number(Number(r.ds_m).toFixed(1)),
              r.cell_key ? String(r.cell_key) : null,
            ]) + '\n';
        }

        await writeChunk(gzip, chunk);
        exportedRows += rows.length;
        if (rows.length < ARCHIVE_PAGE_SIZE) break;
      }

      gzip.end();
      await finished;

      if (exportedRows === 0 || fileSizeOrZero(tmpPath) === 0) {
        fs.rmSync(tmpPath, { force: true });
        return 0;
      }
      fs.renameSync(tmpPath, finalPath);
      return exportedRows;
    } catch (err) {
      gzip.destroy();
      fileOut.destroy();
      fs.rmSync(tmpPath, { force: true });
      throw err;
    }
  }

  function listArchiveFiles() {
    try {
      return fs
        .readdirSync(archivesDir)
        .filter((name) => /^fixes-\d{4}-\d{2}-\d{2}\.ndjson\.gz$/.test(name))
        .sort()
        .map((name) => {
          const fullPath = path.join(archivesDir, name);
          return { name, fullPath, size: fileSizeOrZero(fullPath) };
        });
    } catch {
      return [];
    }
  }

  async function rotateOldDays(currentDayKey) {
    const cutoffDayKey = shiftDayKey(currentDayKey, -retentionDays);
    const dwellCutoffDayKey = shiftDayKey(currentDayKey, -DWELL_RETENTION_DAYS);
    const oldDays = stmts.selectOldDays.all(cutoffDayKey).map((r) => String(r.day_key));

    const archivedDays = [];
    for (const dayKey of oldDays) {
      const exportedRows = await archiveDayToGzip(dayKey);
      if (exportedRows > 0) {
        stmts.deleteFixesByDay.run(dayKey);
        archivedDays.push({ dayKey, rows: exportedRows });
      }
    }

    const dwellResult = stmts.deleteOldDwells.run(dwellCutoffDayKey);
    const prunedDwells = Number(dwellResult?.changes ?? 0);

    if (archivedDays.length > 0 || prunedDwells > 0) {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    }

    // Enforce strict maxArchiveGb ceiling, removing oldest archives first
    const files = listArchiveFiles();
    let totalArchiveBytes = files.reduce((sum, f) => sum + f.size, 0);
    const deletedArchives = [];
    for (const f of files) {
      if (totalArchiveBytes <= maxArchiveBytes) break;
      try {
        fs.unlinkSync(f.fullPath);
        totalArchiveBytes -= f.size;
        deletedArchives.push(f.name);
      } catch {
        // ignore concurrent unlink error
      }
    }

    return {
      cutoffDayKey,
      archivedDays,
      prunedDwells,
      deletedArchives,
      totalArchiveBytes,
    };
  }

  function getDiskStats() {
    const files = listArchiveFiles();
    const archiveBytes = files.reduce((sum, f) => sum + f.size, 0);
    const fixRow = stmts.countFixes.get();
    const dwellRow = stmts.countDwells.get();
    return {
      dbBytes: fileSizeOrZero(dbPath),
      walBytes: fileSizeOrZero(`${dbPath}-wal`),
      archiveFiles: files.length,
      archiveBytes,
      fixRows: Number(fixRow?.cnt ?? 0),
      dwellRows: Number(dwellRow?.cnt ?? 0),
    };
  }

  function checkpointAndClose() {
    if (closed) return;
    closed = true;
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // ignore checkpoint error on shutdown
    }
    db.close();
  }

  return {
    dbPath,
    archivesDir,
    loadRouteTracks,
    saveRouteTrack,
    loadWorldState,
    insertBatch,
    flushWorldState,
    setMeta,
    getMeta,
    getAllMeta,
    rotateOldDays,
    getDiskStats,
    checkpointAndClose,
  };
}
