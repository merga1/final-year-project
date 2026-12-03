import { MigrationInterface, QueryRunner, Table, TableIndex, TableColumnOptions } from 'typeorm';

export class Inventory1710000014000 implements MigrationInterface {
  name = 'Inventory1710000014000';

  private isPostgres(qr: QueryRunner): boolean {
    return qr.connection.options.type === 'postgres';
  }

  private tsType(qr: QueryRunner): string {
    return this.isPostgres(qr) ? 'timestamp' : 'datetime';
  }

  private uuidPk(qr: QueryRunner): TableColumnOptions {
    return this.isPostgres(qr)
      ? { name: 'id', type: 'uuid', isPrimary: true, generationStrategy: 'uuid', isGenerated: true }
      : { name: 'id', type: 'varchar', length: '36', isPrimary: true, generationStrategy: 'uuid', isGenerated: true };
  }

  private async ensureIndex(qr: QueryRunner, table: string, index: TableIndex) {
    const existing = await qr.getTable(table);
    if (!existing) return;
    if (existing.indices.some((i) => i.name === index.name)) return;
    await qr.createIndex(table, index);
  }

  public async up(qr: QueryRunner): Promise<void> {
    const ts = this.tsType(qr);
    const real = this.isPostgres(qr) ? 'double precision' : 'real';
    const intType = this.isPostgres(qr) ? 'integer' : 'integer';

    if (!(await qr.hasTable('inventory_items'))) {
      await qr.createTable(
        new Table({
          name: 'inventory_items',
          columns: [
            this.uuidPk(qr),
            { name: 'sku', type: 'varchar', length: '64', isNullable: false },
            { name: 'name', type: 'varchar', length: '160', isNullable: false },
            { name: 'category', type: 'varchar', length: '24', default: "'other'" },
            { name: 'unit', type: 'varchar', length: '24', default: "'ea'" },
            { name: 'quantityOnHand', type: intType, default: 0 },
            { name: 'reorderThreshold', type: intType, default: 5 },
            { name: 'unitCostEtb', type: real, default: 0 },
            { name: 'locationBin', type: 'varchar', length: '64', isNullable: true },
            { name: 'notes', type: 'text', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'inventory_items',
      new TableIndex({ name: 'UQ_inventory_items_sku', columnNames: ['sku'], isUnique: true }),
    );
    await this.ensureIndex(
      qr,
      'inventory_items',
      new TableIndex({ name: 'IDX_inventory_items_category', columnNames: ['category'] }),
    );

    if (!(await qr.hasTable('inventory_transactions'))) {
      await qr.createTable(
        new Table({
          name: 'inventory_transactions',
          columns: [
            this.uuidPk(qr),
            { name: 'itemId', type: 'varchar', length: '64', isNullable: false },
            { name: 'transactionType', type: 'varchar', length: '24', isNullable: false },
            { name: 'quantityDelta', type: intType, isNullable: false },
            { name: 'quantityAfter', type: intType, isNullable: false },
            { name: 'ticketId', type: 'varchar', length: '64', isNullable: true },
            { name: 'pumpMaintenanceId', type: 'varchar', length: '64', isNullable: true },
            { name: 'performedById', type: 'varchar', length: '64', isNullable: true },
            { name: 'notes', type: 'text', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'inventory_transactions',
      new TableIndex({
        name: 'IDX_inventory_tx_item_created',
        columnNames: ['itemId', 'createdAt'],
      }),
    );
    await this.ensureIndex(
      qr,
      'inventory_transactions',
      new TableIndex({ name: 'IDX_inventory_tx_ticket', columnNames: ['ticketId'] }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('inventory_transactions')) {
      await qr.dropTable('inventory_transactions', true);
    }
    if (await qr.hasTable('inventory_items')) {
      await qr.dropTable('inventory_items', true);
    }
  }
}
