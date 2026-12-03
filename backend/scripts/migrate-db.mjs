import 'dotenv/config';
import pg from 'pg';

const { Client } = pg;
const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;

if (!connectionString) {
  console.error('Missing DATABASE_URL or POSTGRES_URL environment variable.');
  process.exit(1);
}

const client = new Client({
  connectionString,
  ssl:
    process.env.DB_SSL === 'disable'
      ? false
      : { rejectUnauthorized: process.env.DB_SSL === 'verify' },
});

async function main() {
  await client.connect();
  console.log('Applying missing column migrations...');

  await client.query(`
    ALTER TABLE "technicians" ADD COLUMN IF NOT EXISTS "mustChangePassword" boolean DEFAULT true;
    ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "latitude" real;
    ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "longitude" real;
  `);

  console.log('Migration applied successfully!');
  await client.end();
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
