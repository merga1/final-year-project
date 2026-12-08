/**
 * Fixes live schema gaps that break /api/admin/reports/executive-kpis.
 * Non-destructive.
 */
import 'dotenv/config';
import pg from 'pg';

const url = (process.env.DATABASE_URL || '').trim();
if (!url || process.env.POPULATE_CONFIRM !== 'yes') {
  console.error('Need DATABASE_URL and POPULATE_CONFIRM=yes');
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

if (!(await hasColumn('bills', 'billingPeriod'))) {
  await client.query(`ALTER TABLE bills ADD COLUMN "billingPeriod" varchar(64)`);
  console.log('added bills.billingPeriod');
} else {
  console.log('skip bills.billingPeriod');
}

// Backfill from periodStart / legacy start columns
const backfill = await client.query(`
  UPDATE bills
  SET "billingPeriod" = COALESCE(
    "billingPeriod",
    CASE
      WHEN "periodStart" IS NOT NULL AND length("periodStart") >= 7
        THEN left("periodStart", 7)
      WHEN "billingPeriodStart" IS NOT NULL AND length("billingPeriodStart"::text) >= 7
        THEN left("billingPeriodStart"::text, 7)
      ELSE to_char("createdAt", 'YYYY-MM')
    END
  )
  WHERE "billingPeriod" IS NULL OR "billingPeriod" = ''
`);
console.log(`backfilled billingPeriod on ${backfill.rowCount} bills`);

if (!(await hasColumn('support_tickets', 'slaDueAt'))) {
  await client.query(`ALTER TABLE support_tickets ADD COLUMN "slaDueAt" timestamp NULL`);
  console.log('added support_tickets.slaDueAt');
} else {
  console.log('skip support_tickets.slaDueAt');
}

await client.end();
console.log('Reports schema repair complete.');
