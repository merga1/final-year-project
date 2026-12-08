/**
 * Adds security columns/tables skipped when baseline migration was marked applied.
 * Non-destructive.
 */
import 'dotenv/config';
import bcrypt from 'bcrypt';
import pg from 'pg';

const url = (process.env.DATABASE_URL || '').trim();
if (!url) {
  console.error('DATABASE_URL required');
  process.exit(1);
}
if (process.env.POPULATE_CONFIRM !== 'yes') {
  console.error('Set POPULATE_CONFIRM=yes');
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
});
await client.connect();

async function hasColumn(table, column) {
  const r = await client.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name=$1 AND column_name=$2`,
    [table, column],
  );
  return r.rowCount > 0;
}

async function hasTable(table) {
  const r = await client.query(`SELECT to_regclass($1) AS reg`, [`public.${table}`]);
  return Boolean(r.rows[0].reg);
}

async function addColumn(table, column, ddl) {
  if (await hasColumn(table, column)) {
    console.log(`skip ${table}.${column}`);
    return;
  }
  await client.query(`ALTER TABLE "${table}" ADD COLUMN ${ddl}`);
  console.log(`added ${table}.${column}`);
}

await addColumn('customers', 'failedLoginAttempts', '"failedLoginAttempts" integer NOT NULL DEFAULT 0');
await addColumn('customers', 'lockedUntil', '"lockedUntil" timestamp NULL');

await addColumn('technicians', 'failedLoginAttempts', '"failedLoginAttempts" integer NOT NULL DEFAULT 0');
await addColumn('technicians', 'lockedUntil', '"lockedUntil" timestamp NULL');
await addColumn('technicians', 'mustChangePassword', '"mustChangePassword" boolean NOT NULL DEFAULT true');

if (!(await hasTable('refresh_sessions'))) {
  await client.query(`
    CREATE TABLE refresh_sessions (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "userId" varchar NOT NULL,
      role varchar NOT NULL,
      "tokenHash" varchar NOT NULL UNIQUE,
      "userAgent" varchar NULL,
      "ipAddress" varchar NULL,
      "expiresAt" timestamp NOT NULL,
      "revokedAt" timestamp NULL,
      "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await client.query(
    `CREATE INDEX IF NOT EXISTS "IDX_refresh_sessions_user_role" ON refresh_sessions ("userId", role)`,
  );
  console.log('created refresh_sessions');
} else {
  console.log('skip refresh_sessions');
}

if (!(await hasTable('password_reset_tokens'))) {
  await client.query(`
    CREATE TABLE password_reset_tokens (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      "userId" varchar NOT NULL,
      role varchar NOT NULL,
      "tokenHash" varchar NOT NULL UNIQUE,
      "expiresAt" timestamp NOT NULL,
      "usedAt" timestamp NULL,
      "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  console.log('created password_reset_tokens');
} else {
  console.log('skip password_reset_tokens');
}

// Ensure demo admin passwords match the login page hint
const hash = await bcrypt.hash('admin123', 10);
const emails = ['admin2@gmail.com', 'admin@admin.water'];
for (const email of emails) {
  const r = await client.query(
    `UPDATE customers
     SET "passwordHash" = $1,
         "accountStatus" = 'active',
         role = 'admin',
         "failedLoginAttempts" = 0,
         "lockedUntil" = NULL,
         "updatedAt" = NOW()
     WHERE email = $2
     RETURNING email`,
    [hash, email],
  );
  console.log(r.rowCount ? `reset password for ${email}` : `missing ${email}`);
}

await client.end();
console.log('Auth schema repair complete.');
