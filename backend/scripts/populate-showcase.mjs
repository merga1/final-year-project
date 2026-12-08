/**
 * Non-destructive showcase populate for AquaSense.
 * - Does NOT delete customers/devices/bills
 * - Adds GPS to meters missing coordinates
 * - Upserts distribution, NRW, inventory, sample leaks & readings
 *
 * Usage (Postgres):
 *   $env:DATABASE_URL="postgresql://..."
 *   $env:POPULATE_CONFIRM="yes"
 *   node scripts/populate-showcase.mjs
 *
 * Usage (local SQLite):
 *   $env:DB_PATH="./water.sqlite"
 *   node scripts/populate-showcase.mjs
 */
import 'dotenv/config';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const dbUrl = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
if (dbUrl && process.env.POPULATE_CONFIRM !== 'yes') {
  console.error('Refusing to write to Postgres. Set POPULATE_CONFIRM=yes if you are sure.');
  process.exit(1);
}

async function main() {
  let ds;
  if (dbUrl) {
    const { DataSource } = require('typeorm');
    // Use a lightweight query runner via pg for portability without compiling all entities.
    const pg = require('pg');
    const client = new pg.Client({
      connectionString: dbUrl,
      ssl: process.env.DB_SSL === 'disable' ? false : { rejectUnauthorized: false },
    });
    await client.connect();
    console.log('Connected to Postgres');
    await populatePg(client);
    await client.end();
    return;
  }

  const Database = require('better-sqlite3');
  const dbPath = process.env.DB_PATH || path.resolve(__dirname, '../water.sqlite');
  const db = new Database(dbPath);
  console.log('Connected to SQLite', dbPath);
  await populateSqlite(db);
  db.close();
}

function jitter(base, spread = 0.012) {
  return base + (Math.random() - 0.5) * spread;
}

const ADDIS = { lat: 9.0192, lng: 38.7525 };

async function populatePg(client) {
  // Ensure Phase 3 tables exist (no-op if migrations already ran)
  const tables = await client.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public'
  `);
  const have = new Set(tables.rows.map((r) => r.table_name));
  const needed = [
    'water_sources',
    'reservoirs',
    'pumps',
    'distribution_pipelines',
    'leak_reports',
    'nrw_reports',
    'inventory_items',
  ];
  const missing = needed.filter((t) => !have.has(t));
  if (missing.length) {
    console.error('Missing tables (run migrations first):', missing.join(', '));
    process.exit(1);
  }

  // GPS for devices without coordinates
  const devices = await client.query(
    `SELECT id, "meterId", zone, latitude, longitude FROM devices ORDER BY "meterId" ASC`,
  );
  let gpsUpdated = 0;
  for (let i = 0; i < devices.rows.length; i++) {
    const d = devices.rows[i];
    if (d.latitude != null && d.longitude != null) continue;
    const lat = jitter(ADDIS.lat + (i % 5) * 0.004);
    const lng = jitter(ADDIS.lng + (i % 4) * 0.005);
    await client.query(
      `UPDATE devices SET latitude = $1, longitude = $2, "updatedAt" = NOW() WHERE id = $3`,
      [lat, lng, d.id],
    );
    gpsUpdated += 1;
  }
  console.log(`Updated GPS on ${gpsUpdated} / ${devices.rows.length} devices`);

  // Fresh readings for plotted meters (supports lean live schema)
  const readingCols = await client.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'device_readings'
  `);
  const rcols = new Set(readingCols.rows.map((r) => r.column_name));
  let readings = 0;
  for (const d of devices.rows) {
    const meterId = d.meterId;
    const total = 12000 + Math.floor(Math.random() * 8000);
    const flow = +(2 + Math.random() * 12).toFixed(2);
    const turb = +(0.2 + Math.random() * 0.8).toFixed(2);
    const insertCols = ['id'];
    const insertPh = ['gen_random_uuid()'];
    const insertParams = [];
    let p = 1;
    for (const [col, val] of [
      ['meterId', meterId],
      ['deviceId', d.id],
      ['flowRateLpm', flow],
      ['totalUsageLiters', total],
      ['turbidityNtu', turb],
    ]) {
      if (!rcols.has(col)) continue;
      insertCols.push(`"${col}"`);
      insertPh.push(`$${p++}`);
      insertParams.push(val);
    }
    if (rcols.has('batteryPercent')) {
      insertCols.push('"batteryPercent"');
      insertPh.push(`$${p++}`);
      insertParams.push(70 + Math.floor(Math.random() * 25));
    }
    if (rcols.has('connectivity')) {
      insertCols.push('connectivity');
      insertPh.push(`$${p++}`);
      insertParams.push('online');
    }
    if (rcols.has('valveState')) {
      insertCols.push('"valveState"');
      insertPh.push(`$${p++}`);
      insertParams.push('open');
    }
    if (rcols.has('timestamp')) {
      insertCols.push('timestamp');
      insertPh.push('NOW()');
    }
    if (rcols.has('createdAt')) {
      insertCols.push('"createdAt"');
      insertPh.push('NOW()');
    }
    await client.query(
      `INSERT INTO device_readings (${insertCols.join(', ')}) VALUES (${insertPh.join(', ')})`,
      insertParams,
    );
    readings += 1;
  }
  console.log(`Inserted ${readings} fresh readings`);
  // Distribution assets (upsert by name/code)
  await upsertSourcePg(client, {
    name: 'Legedadi Treatment Plant',
    sourceType: 'treatment_plant',
    zone: 'Zone A',
    lat: 9.035,
    lng: 38.79,
    capacity: 120_000_000,
  });
  await upsertSourcePg(client, {
    name: 'Akaki Borehole Cluster',
    sourceType: 'borehole',
    zone: 'Zone B',
    lat: 8.98,
    lng: 38.76,
    capacity: 18_000_000,
  });

  const tankNorth = await upsertReservoirPg(client, {
    name: 'Bole Elevated Tank',
    zone: 'Zone A',
    lat: 9.022,
    lng: 38.78,
    max: 5_000_000,
    level: 3_650_000,
    status: 'operational',
  });
  await upsertReservoirPg(client, {
    name: 'Kaliti Ground Reservoir',
    zone: 'Zone B',
    lat: 8.995,
    lng: 38.755,
    max: 8_000_000,
    level: 1_200_000,
    status: 'low',
  });

  await upsertPumpPg(client, {
    name: 'Bole Booster P-1',
    type: 'booster',
    zone: 'Zone A',
    lat: 9.02,
    lng: 38.775,
    status: 'running',
    flow: 4500,
  });
  await upsertPumpPg(client, {
    name: 'Kaliti Transfer P-2',
    type: 'transfer',
    zone: 'Zone B',
    lat: 8.992,
    lng: 38.752,
    status: 'fault',
    flow: 3200,
  });

  const pipeA = await upsertPipelinePg(client, {
    name: 'Bole Trunk Main',
    code: 'PIPE-A-01',
    zone: 'Zone A',
    diameter: 400,
    path: [
      [9.035, 38.79],
      [9.028, 38.785],
      [9.022, 38.78],
      [9.016, 38.772],
    ],
    status: 'operational',
  });
  await upsertPipelinePg(client, {
    name: 'Kaliti Feeder',
    code: 'PIPE-B-02',
    zone: 'Zone B',
    diameter: 250,
    path: [
      [8.98, 38.76],
      [8.988, 38.757],
      [8.995, 38.755],
      [9.002, 38.75],
    ],
    status: 'leaking',
  });

  // Open leak near Bole trunk
  const leakExists = await client.query(
    `SELECT id FROM leak_reports WHERE status IN ('reported','verified') LIMIT 1`,
  );
  if (!leakExists.rows.length) {
    await client.query(
      `INSERT INTO leak_reports
        (id, "pipelineId", "operationalZone", latitude, longitude, severity,
         "estimatedLossLitersPerHour", status, description, "reportedAt", "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), $1, 'Zone A', 9.024, 38.782, 'high', 1800, 'reported',
               'Visible surface wetness near Bole trunk tee', NOW(), NOW(), NOW())`,
      [pipeA],
    );
    console.log('Created sample leak report');
  }

  // NRW snapshots
  const now = new Date();
  const periodKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  await upsertNrwPg(client, periodKey, null, 109_200_000, 78_500_000, 2_000_000, 12_000_000);
  await upsertNrwPg(client, periodKey, 'Zone A', 95_000_000, 62_000_000, 1_200_000, 9_500_000);
  await upsertNrwPg(client, periodKey, 'Zone B', 14_200_000, 9_800_000, 400_000, 2_100_000);

  // Inventory
  await upsertInventoryPg(client, 'SEAL-MECH-40', 'Mechanical Seal 40mm', 'seal', 4, 6, 1850, 'B-12');
  await upsertInventoryPg(client, 'VALVE-GATE-20', 'Gate Valve 20mm', 'valve', 24, 10, 420, 'A-03');
  await upsertInventoryPg(client, 'METER-ULTR-DN20', 'Ultrasonic Meter DN20', 'meter', 12, 8, 9800, 'C-01');

  // Sample unacknowledged alert for GIS ring (first device)
  if (devices.rows[0]) {
    const d = devices.rows[0];
    const alertCols = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'alerts'
    `);
    const acols = new Set(alertCols.rows.map((r) => r.column_name));
    const exists = await client.query(
      `SELECT 1 FROM alerts WHERE "meterId" = $1::varchar AND acknowledged = false AND type = 'POSSIBLE_LEAK' LIMIT 1`,
      [String(d.meterId)],
    );
    if (!exists.rowCount) {
      const cols = ['id'];
      const ph = ['gen_random_uuid()'];
      const params = [];
      let p = 1;
      const add = (col, val, cast = '') => {
        if (!acols.has(col)) return;
        cols.push(`"${col}"`);
        ph.push(`$${p++}${cast}`);
        params.push(val);
      };
      add('deviceId', d.id);
      add('meterId', String(d.meterId), '::varchar');
      if (acols.has('type')) {
        cols.push('type');
        ph.push(`$${p++}::varchar`);
        params.push('POSSIBLE_LEAK');
      }
      if (acols.has('message')) {
        cols.push('message');
        ph.push(`$${p++}`);
        params.push('Possible Leak Detected — elevated night flow near plotted meter');
      }
      if (acols.has('severity')) {
        cols.push('severity');
        ph.push(`$${p++}::varchar`);
        params.push('warning');
      }
      if (acols.has('acknowledged')) {
        cols.push('acknowledged');
        ph.push('false');
      }
      if (acols.has('createdAt')) {
        cols.push('"createdAt"');
        ph.push('NOW()');
      }
      await client.query(
        `INSERT INTO alerts (${cols.join(', ')}) VALUES (${ph.join(', ')})`,
        params,
      );
      console.log('Created sample POSSIBLE_LEAK alert');
    }
  }

  void tankNorth;
  console.log('Showcase populate complete.');
}

async function upsertSourcePg(client, s) {
  const existing = await client.query(`SELECT id FROM water_sources WHERE name = $1 LIMIT 1`, [s.name]);
  if (existing.rows[0]) return existing.rows[0].id;
  const res = await client.query(
    `INSERT INTO water_sources
      (id, name, "sourceType", "operationalZone", latitude, longitude, "designCapacityLitersPerDay", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 'operational', NOW(), NOW())
     RETURNING id`,
    [s.name, s.sourceType, s.zone, s.lat, s.lng, s.capacity],
  );
  return res.rows[0].id;
}

async function upsertReservoirPg(client, r) {
  const existing = await client.query(`SELECT id FROM reservoirs WHERE name = $1 LIMIT 1`, [r.name]);
  if (existing.rows[0]) {
    await client.query(
      `UPDATE reservoirs SET "currentLevelLiters"=$1, status=$2, latitude=$3, longitude=$4, "updatedAt"=NOW() WHERE id=$5`,
      [r.level, r.status, r.lat, r.lng, existing.rows[0].id],
    );
    return existing.rows[0].id;
  }
  const res = await client.query(
    `INSERT INTO reservoirs
      (id, name, "operationalZone", latitude, longitude, "maxCapacityLiters", "currentLevelLiters",
       "lowThresholdPct", "overflowThresholdPct", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 20, 95, $7, NOW(), NOW())
     RETURNING id`,
    [r.name, r.zone, r.lat, r.lng, r.max, r.level, r.status],
  );
  return res.rows[0].id;
}

async function upsertPumpPg(client, p) {
  const existing = await client.query(`SELECT id FROM pumps WHERE name = $1 LIMIT 1`, [p.name]);
  if (existing.rows[0]) {
    await client.query(
      `UPDATE pumps SET status=$1, latitude=$2, longitude=$3, "lastTelemetryAt"=NOW(), "updatedAt"=NOW() WHERE id=$4`,
      [p.status, p.lat, p.lng, existing.rows[0].id],
    );
    return existing.rows[0].id;
  }
  const res = await client.query(
    `INSERT INTO pumps
      (id, name, "pumpType", "operationalZone", latitude, longitude, status, "ratedFlowLpm", "lastTelemetryAt", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, NOW(), NOW(), NOW())
     RETURNING id`,
    [p.name, p.type, p.zone, p.lat, p.lng, p.status, p.flow],
  );
  return res.rows[0].id;
}

async function upsertPipelinePg(client, p) {
  const existing = await client.query(`SELECT id FROM distribution_pipelines WHERE code = $1 LIMIT 1`, [p.code]);
  const pathJson = JSON.stringify(p.path);
  if (existing.rows[0]) {
    await client.query(
      `UPDATE distribution_pipelines SET status=$1, "pathCoordinates"=$2, "updatedAt"=NOW() WHERE id=$3`,
      [p.status, pathJson, existing.rows[0].id],
    );
    return existing.rows[0].id;
  }
  const res = await client.query(
    `INSERT INTO distribution_pipelines
      (id, name, code, "operationalZone", material, "diameterMm", "pathCoordinates", status, "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, 'DI', $4, $5, $6, NOW(), NOW())
     RETURNING id`,
    [p.name, p.code, p.zone, p.diameter, pathJson, p.status],
  );
  return res.rows[0].id;
}

function waterBalance(siv, billed, unbilled, physicalEst) {
  const nrwLiters = Math.max(0, siv - billed);
  const losses = Math.max(0, siv - (billed + unbilled));
  const physical = Math.min(physicalEst, losses);
  const apparent = Math.max(0, losses - physical);
  const nrwPercentage = siv > 0 ? Math.round((nrwLiters / siv) * 10000) / 100 : 0;
  return { nrwLiters, physical, apparent, nrwPercentage };
}

async function upsertNrwPg(client, periodKey, zone, siv, billed, unbilled, physicalEst) {
  const b = waterBalance(siv, billed, unbilled, physicalEst);
  const zoneKey = zone == null ? '' : String(zone);
  const existing = await client.query(
    `SELECT id FROM nrw_reports WHERE "periodType"='monthly' AND "periodKey"=$1
      AND COALESCE("operationalZone",'') = $2::varchar LIMIT 1`,
    [periodKey, zoneKey],
  );
  if (existing.rows[0]) {
    await client.query(
      `UPDATE nrw_reports SET
        "systemInputLiters"=$1, "billedAuthorizedLiters"=$2, "unbilledAuthorizedLiters"=$3,
        "apparentLossesLiters"=$4, "physicalLossesLiters"=$5, "nrwLiters"=$6, "nrwPercentage"=$7,
        "calculatedAt"=NOW()
       WHERE id=$8`,
      [siv, billed, unbilled, b.apparent, b.physical, b.nrwLiters, b.nrwPercentage, existing.rows[0].id],
    );
    return;
  }
  await client.query(
    `INSERT INTO nrw_reports
      (id, "periodType", "periodKey", "operationalZone", "systemInputLiters", "billedAuthorizedLiters",
       "unbilledAuthorizedLiters", "apparentLossesLiters", "physicalLossesLiters", "nrwLiters",
       "nrwPercentage", "calculatedAt", "createdAt")
     VALUES (gen_random_uuid(), 'monthly', $1, NULLIF($2::varchar, ''), $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())`,
    [periodKey, zoneKey, siv, billed, unbilled, b.apparent, b.physical, b.nrwLiters, b.nrwPercentage],
  );
}

async function upsertInventoryPg(client, sku, name, category, qty, reorder, cost, bin) {
  const existing = await client.query(`SELECT id FROM inventory_items WHERE sku = $1 LIMIT 1`, [sku]);
  if (existing.rows[0]) {
    await client.query(
      `UPDATE inventory_items SET "quantityOnHand"=$1, "reorderThreshold"=$2, "unitCostEtb"=$3, "updatedAt"=NOW() WHERE id=$4`,
      [qty, reorder, cost, existing.rows[0].id],
    );
    return;
  }
  await client.query(
    `INSERT INTO inventory_items
      (id, sku, name, category, unit, "quantityOnHand", "reorderThreshold", "unitCostEtb", "locationBin", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, $3, 'ea', $4, $5, $6, $7, NOW(), NOW())`,
    [sku, name, category, qty, reorder, cost, bin],
  );
}

async function populateSqlite(db) {
  // Minimal SQLite support for local demos
  const devices = db.prepare(`SELECT id, meterId, latitude, longitude FROM devices`).all();
  const upd = db.prepare(`UPDATE devices SET latitude = ?, longitude = ? WHERE id = ?`);
  let gpsUpdated = 0;
  devices.forEach((d, i) => {
    if (d.latitude != null && d.longitude != null) return;
    upd.run(jitter(ADDIS.lat + (i % 5) * 0.004), jitter(ADDIS.lng + (i % 4) * 0.005), d.id);
    gpsUpdated += 1;
  });
  console.log(`Updated GPS on ${gpsUpdated} / ${devices.length} devices (SQLite)`);
  console.log('For full distribution/NRW/inventory showcase on SQLite, use npm run seed.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
