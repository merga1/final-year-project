process.env.NODE_ENV = 'test';

import 'reflect-metadata';
import { describe, it, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import { ConflictException } from '@nestjs/common';
import { getMetadataArgsStorage } from 'typeorm';

import { Bill } from '../src/billing/bill.entity';
import { BillingService, normalizeBillingPeriodKey } from '../src/billing/billing.service';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { buildDataSourceOptions, CORE_ENTITIES } from '../src/database/data-source';
import { InitialBaselineAndSecuritySchema1710000001000 } from '../src/database/migrations/1710000001000-InitialBaselineAndSecuritySchema';
import { IndexesAndDuplicateBillConstraint1710000002000 } from '../src/database/migrations/1710000002000-IndexesAndDuplicateBillConstraint';
import { InMemoryRepository } from './helpers/in-memory-repo';

describe('Task 2 Database Migrations, Indexes & Duplicate Bill Prevention', () => {
  it('declares required composite indexes and unique bill constraint in TypeORM metadata', () => {
    const indices = getMetadataArgsStorage().indices;

    const billUnique = indices.find(
      (i) => i.target === Bill && i.name === 'UQ_bills_customer_billing_period',
    );
    assert.ok(billUnique, 'Missing UQ_bills_customer_billing_period metadata');
    assert.equal(billUnique.unique, true);
    assert.deepEqual(billUnique.columns, ['customerId', 'billingPeriod']);

    const meterTsIdx = indices.find(
      (i) => i.target === DeviceReading && i.name === 'IDX_device_readings_meter_ts',
    );
    assert.ok(meterTsIdx, 'Missing IDX_device_readings_meter_ts metadata');
    assert.deepEqual(meterTsIdx.columns, ['meterId', 'timestamp']);

    const deviceTsIdx = indices.find(
      (i) => i.target === DeviceReading && i.name === 'IDX_device_readings_device_ts',
    );
    assert.ok(deviceTsIdx, 'Missing IDX_device_readings_device_ts metadata');
    assert.deepEqual(deviceTsIdx.columns, ['deviceId', 'timestamp']);
  });

  it('configures AppDataSource with synchronize: false across both PostgreSQL and SQLite', () => {
    const prevDbUrl = process.env.DATABASE_URL;
    const prevPgUrl = process.env.POSTGRES_URL;
    try {
      delete process.env.DATABASE_URL;
      delete process.env.POSTGRES_URL;
      const sqliteOpts = buildDataSourceOptions();
      assert.equal(sqliteOpts.type, 'better-sqlite3');
      assert.equal(sqliteOpts.synchronize, false);
      assert.ok(CORE_ENTITIES.length >= 13);

      process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/water';
      const pgOpts = buildDataSourceOptions();
      assert.equal(pgOpts.type, 'postgres');
      assert.equal(pgOpts.synchronize, false);
    } finally {
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevPgUrl === undefined) delete process.env.POSTGRES_URL;
      else process.env.POSTGRES_URL = prevPgUrl;
    }
  });

  it('runs migrations cleanly on existing tables/data in both PostgreSQL and SQLite modes', async () => {
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const createdTables: string[] = [];
      const addedColumns: Array<{ table: string; name: string; type: string }> = [];
      const createdIndices: Array<{ table: string; name?: string; unique?: boolean }> = [];
      const droppedIndices: Array<{ table: string; name: string }> = [];

      const existingTables = new Set([
        'customers',
        'technicians',
        'devices',
        'device_readings',
        'valve_commands',
        'alerts',
        'support_tickets',
        'bills',
        'payments',
        'notifications',
        'audit_logs',
      ]);

      // Legacy DB missing newer columns & missing refresh tables
      const tableCols: Record<string, Set<string>> = {
        customers: new Set(['id', 'name', 'email', 'passwordHash']),
        technicians: new Set(['id', 'name', 'email']),
        devices: new Set(['id', 'meterId']),
        bills: new Set(['id', 'customerId', 'periodStart', 'periodEnd', 'usageLiters', 'amountEtb']),
      };

      const legacyBills = [
        { id: 'bill-1', customerId: 'cust-1', periodStart: '2026-08-01', periodEnd: '2026-08-31', billingPeriod: null as string | null },
        { id: 'bill-2', customerId: 'cust-1', periodStart: '2026-08-01', periodEnd: '2026-08-31', billingPeriod: null as string | null },
        { id: 'bill-3', customerId: 'cust-2', periodStart: '2026-08-15', periodEnd: '2026-09-14', billingPeriod: null as string | null },
      ];

      const tableIndexMap: Record<string, Array<{ name?: string }>> = {};

      const mockQr: any = {
        connection: { options: { type: dbType } },
        hasTable: async (name: string) => existingTables.has(name),
        hasColumn: async (table: string, col: string) => tableCols[table]?.has(col) ?? false,
        createTable: async (table: any) => {
          existingTables.add(table.name);
          createdTables.push(table.name);
        },
        dropTable: async (name: string) => {
          existingTables.delete(name);
        },
        addColumn: async (table: string, col: any) => {
          tableCols[table] = tableCols[table] ?? new Set();
          tableCols[table].add(col.name);
          addedColumns.push({ table, name: col.name, type: col.type });
        },
        dropColumn: async (table: string, colName: string) => {
          tableCols[table]?.delete(colName);
        },
        getTable: async (table: string) =>
          existingTables.has(table)
            ? { name: table, indices: tableIndexMap[table] ?? [] }
            : undefined,
        createIndex: async (table: string, idx: any) => {
          tableIndexMap[table] = tableIndexMap[table] ?? [];
          tableIndexMap[table].push(idx);
          createdIndices.push({ table, name: idx.name, unique: idx.isUnique });
        },
        dropIndex: async (table: string, idxName: string) => {
          tableIndexMap[table] = (tableIndexMap[table] ?? []).filter((i) => i.name !== idxName);
          droppedIndices.push({ table, name: idxName });
        },
        query: async (sql: string, params?: any[]) => {
          if (sql.startsWith('SELECT')) {
            return legacyBills;
          }
          if (sql.startsWith('UPDATE')) {
            const expectedPlaceholder = dbType === 'postgres' ? '$1' : '?';
            assert.ok(sql.includes(expectedPlaceholder), `Expected ${expectedPlaceholder} in ${sql}`);
            const target = legacyBills.find((b) => b.id === params?.[1]);
            if (target) target.billingPeriod = params?.[0];
          }
          return [];
        },
      };

      const m1 = new InitialBaselineAndSecuritySchema1710000001000();
      await m1.up(mockQr);

      // Should NOT recreate existing legacy tables, only add missing new auth tables
      assert.deepEqual(createdTables, ['refresh_sessions', 'password_reset_tokens']);
      assert.ok(
        addedColumns.some((c) => c.table === 'customers' && c.name === 'failedLoginAttempts'),
      );
      const expectedTs = dbType === 'postgres' ? 'timestamp' : 'datetime';
      const lockedCol = addedColumns.find((c) => c.table === 'technicians' && c.name === 'lockedUntil');
      assert.equal(lockedCol?.type, expectedTs);

      const m2 = new IndexesAndDuplicateBillConstraint1710000002000();
      await m2.up(mockQr);

      // Legacy records preserved and backfilled safely without losing duplicates
      assert.equal(legacyBills.length, 3);
      assert.equal(legacyBills[0].billingPeriod, '2026-08');
      assert.equal(legacyBills[1].billingPeriod, '2026-08#legacy-2');
      assert.equal(legacyBills[2].billingPeriod, '2026-08-15..2026-09-14');

      assert.ok(
        createdIndices.some(
          (i) => i.table === 'bills' && i.name === 'UQ_bills_customer_billing_period' && i.unique === true,
        ),
      );
      assert.ok(
        createdIndices.some(
          (i) => i.table === 'device_readings' && i.name === 'IDX_device_readings_meter_ts',
        ),
      );

      await m2.down(mockQr);
      await m1.down(mockQr);
      assert.ok(droppedIndices.length >= 20);
      assert.equal(existingTables.has('refresh_sessions'), false);
    }
  });

  describe('BillingService duplicate bill prevention', () => {
    let billRepo: InMemoryRepository<Bill>;
    let notificationsSent: any[];
    let billingService: BillingService;

    beforeEach(() => {
      billRepo = new InMemoryRepository<Bill>();
      notificationsSent = [];
      billingService = new BillingService(
        billRepo as any,
        new InMemoryRepository() as any,
        new InMemoryRepository() as any,
        {} as any,
        {} as any,
        {} as any,
        {
          create: async (payload: any) => {
            notificationsSent.push(payload);
            return payload;
          },
          notifyAdmins: async () => [],
        } as any,
      );
    });

    it('normalizes period keys consistently and rejects duplicate bills for same customer + period', async () => {
      assert.equal(normalizeBillingPeriodKey('2026-08-01', '2026-08-31'), '2026-08');
      assert.equal(normalizeBillingPeriodKey('2026-08-15', '2026-09-14'), '2026-08-15..2026-09-14');

      const first = await billingService.create({
        customerId: 'cust-1',
        customerName: 'Alice',
        usageLiters: 4000,
        amountEtb: 200,
        rate: 5,
        periodStart: '2026-08-01',
        periodEnd: '2026-08-31',
        dueDate: '2026-09-05',
      });
      assert.equal(first.billingPeriod, '2026-08');

      await assert.rejects(
        () =>
          billingService.create({
            customerId: 'cust-1',
            customerName: 'Alice',
            usageLiters: 4500,
            amountEtb: 225,
            rate: 5,
            periodStart: '2026-08-01',
            periodEnd: '2026-08-31',
            dueDate: '2026-09-05',
          }),
        ConflictException,
      );

      // Different customer in the same period succeeds
      const otherCustomer = await billingService.create({
        customerId: 'cust-2',
        customerName: 'Bob',
        usageLiters: 3000,
        amountEtb: 150,
        rate: 5,
        periodStart: '2026-08-01',
        periodEnd: '2026-08-31',
        dueDate: '2026-09-05',
      });
      assert.equal(otherCustomer.billingPeriod, '2026-08');
    });

    it('makes generateFromCumulativeReadings idempotent for repeated period runs', async () => {
      const b1 = await billingService.generateFromCumulativeReadings({
        customerId: 'cust-1',
        customerName: 'Alice',
        previousCumulativeLiters: 1000,
        currentCumulativeLiters: 3000,
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
      });
      const b2 = await billingService.generateFromCumulativeReadings({
        customerId: 'cust-1',
        customerName: 'Alice',
        previousCumulativeLiters: 1000,
        currentCumulativeLiters: 3500,
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
      });

      assert.equal(b1.id, b2.id);
      assert.equal(await billingService.count(), 1);
      assert.equal(notificationsSent.length, 1);
    });
  });
});
