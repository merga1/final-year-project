process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-suite-strong-jwt-secret-key-2026';

import 'reflect-metadata';
import { describe, it, before, after, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { configureApp } from '../src/app.config';
import { InventoryController } from '../src/inventory/inventory.controller';
import { InventoryService } from '../src/inventory/inventory.service';
import { InventoryItem } from '../src/inventory/inventory-item.entity';
import { InventoryTransaction } from '../src/inventory/inventory-transaction.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { Inventory1710000014000 } from '../src/database/migrations/1710000014000-Inventory';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 3 Task 3.3 Inventory & Spare Parts Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const itemRepo = new InMemoryRepository<InventoryItem>({
    defaults: { category: 'other', unit: 'ea', quantityOnHand: 0, reorderThreshold: 5, unitCostEtb: 0 },
  });
  const txRepo = new InMemoryRepository<InventoryTransaction>({});

  let adminToken: string;
  let customerToken: string;

  before(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [InventoryController],
      providers: [
        InventoryService,
        JwtStrategy,
        { provide: getRepositoryToken(InventoryItem), useValue: itemRepo },
        { provide: getRepositoryToken(InventoryTransaction), useValue: txRepo },
        // Force in-memory path (no QueryRunner)
        { provide: DataSource, useValue: {} },
        {
          provide: CustomersService,
          useValue: {
            findOne: async (id: string) =>
              id === 'admin-inv'
                ? { id: 'admin-inv', name: 'Inv Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : { id: 'cust-inv-1', name: 'Customer', email: 'c@test.local', role: 'customer', accountStatus: 'active' },
          },
        },
        { provide: TechniciansService, useValue: { findOne: async () => null } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    adminToken = jwtService.sign({ sub: 'admin-inv', role: 'admin', email: 'admin@test.local' });
    customerToken = jwtService.sign({ sub: 'cust-inv-1', role: 'customer', email: 'c@test.local' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(() => {
    itemRepo.clear();
    txRepo.clear();
  });

  it('requires admin role', async () => {
    const res = await invokeApp(app, '/api/admin/inventory/overview', {
      method: 'GET',
      token: customerToken,
    });
    assert.equal(res.status, 403);
  });

  it('creates items, issues to tickets, blocks negative stock, and emits low-stock alerts', async () => {
    const created = await invokeApp(app, '/api/admin/inventory/items', {
      method: 'POST',
      token: adminToken,
      body: {
        sku: 'VALVE-20',
        name: '20mm Gate Valve',
        category: 'valve',
        quantityOnHand: 8,
        reorderThreshold: 5,
        unitCostEtb: 450,
        locationBin: 'A-01',
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.sku, 'VALVE-20');
    assert.equal(created.json.quantityOnHand, 8);
    const itemId = created.json.id;

    const issue = await invokeApp(app, '/api/admin/inventory/transactions', {
      method: 'POST',
      token: adminToken,
      body: {
        itemId,
        transactionType: 'issue_ticket',
        quantity: 3,
        ticketId: 'ticket-1',
        notes: 'Field repair kit',
      },
    });
    assert.equal(issue.status, 201);
    assert.equal(issue.json.item.quantityOnHand, 5);
    assert.equal(issue.json.transaction.quantityDelta, -3);
    assert.ok(issue.json.lowStockAlert);
    assert.equal(issue.json.lowStockAlert.type, 'LOW_STOCK');

    const overIssue = await invokeApp(app, '/api/admin/inventory/transactions', {
      method: 'POST',
      token: adminToken,
      body: {
        itemId,
        transactionType: 'issue_ticket',
        quantity: 99,
        ticketId: 'ticket-2',
      },
    });
    assert.equal(overIssue.status, 400);

    const pumpIssue = await invokeApp(app, '/api/admin/inventory/transactions', {
      method: 'POST',
      token: adminToken,
      body: {
        itemId,
        transactionType: 'issue_pump',
        quantity: 1,
        pumpMaintenanceId: 'pm-1',
      },
    });
    assert.equal(pumpIssue.status, 201);
    assert.equal(pumpIssue.json.item.quantityOnHand, 4);

    const overview = await invokeApp(app, '/api/admin/inventory/overview', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(overview.status, 200);
    assert.equal(overview.json.totalSkus, 1);
    assert.equal(overview.json.lowStockCount, 1);
  });

  it('migration 014 creates inventory tables for Postgres and SQLite', async () => {
    const mig = new Inventory1710000014000();
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const created: string[] = [];
      const existing = new Set<string>();
      const qr = {
        connection: { options: { type: dbType } },
        hasTable: async (name: string) => existing.has(name),
        getTable: async (name: string) =>
          existing.has(name) ? { name, indices: [] } : undefined,
        createTable: async (tbl: any) => {
          created.push(tbl.name);
          existing.add(tbl.name);
        },
        createIndex: async () => undefined,
        dropTable: async (name: string) => {
          existing.delete(name);
        },
      } as any;
      await mig.up(qr);
      assert.deepEqual(created, ['inventory_items', 'inventory_transactions']);
      await mig.down(qr);
      assert.equal(existing.size, 0);
    }
  });
});
