import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
  TableIndex,
} from 'typeorm';

export class TariffsBillingAndDisputes1710000004000 implements MigrationInterface {
  name = 'TariffsBillingAndDisputes1710000004000';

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

  private async ensureColumn(qr: QueryRunner, tableName: string, col: TableColumnOptions) {
    if ((await qr.hasTable(tableName)) && !(await qr.hasColumn(tableName, col.name))) {
      await qr.addColumn(tableName, new TableColumn(col));
    }
  }

  private async ensureIndex(qr: QueryRunner, tableName: string, index: TableIndex) {
    const table = await qr.getTable(tableName);
    if (!table) return;
    if (!table.indices.some((idx) => idx.name === index.name)) {
      await qr.createIndex(tableName, index);
    }
  }

  public async up(qr: QueryRunner): Promise<void> {
    const ts = this.tsType(qr);

    await this.ensureColumn(qr, 'customers', {
      name: 'category',
      type: 'varchar',
      length: '32',
      default: "'residential'",
    });
    await this.ensureColumn(qr, 'customers', {
      name: 'phone',
      type: 'varchar',
      length: '32',
      isNullable: true,
    });

    if (!(await qr.hasTable('tariffs'))) {
      await qr.createTable(
        new Table({
          name: 'tariffs',
          columns: [
            this.uuidPk(qr),
            { name: 'name', type: 'varchar', isNullable: false },
            { name: 'customerCategory', type: 'varchar', length: '32', default: "'residential'" },
            { name: 'fixedMonthlyChargeEtb', type: 'real', default: 0 },
            { name: 'currency', type: 'varchar', length: '8', default: "'ETB'" },
            { name: 'effectiveFrom', type: 'varchar', length: '64', isNullable: false },
            { name: 'effectiveTo', type: 'varchar', length: '64', isNullable: true },
            { name: 'isActive', type: 'boolean', default: true },
            { name: 'version', type: 'integer', default: 1 },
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
      'tariffs',
      new TableIndex({
        name: 'IDX_tariffs_category_active',
        columnNames: ['customerCategory', 'isActive'],
      }),
    );

    if (!(await qr.hasTable('tariff_blocks'))) {
      await qr.createTable(
        new Table({
          name: 'tariff_blocks',
          columns: [
            this.uuidPk(qr),
            { name: 'tariffId', type: 'varchar', isNullable: false },
            { name: 'blockOrder', type: 'integer', default: 1 },
            { name: 'minLiters', type: 'real', default: 0 },
            { name: 'maxLiters', type: 'real', isNullable: true },
            { name: 'ratePerUnitEtb', type: 'real', isNullable: false },
            { name: 'unitSizeLiters', type: 'real', default: 100 },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'tariff_blocks',
      new TableIndex({
        name: 'IDX_tariff_blocks_tariff_order',
        columnNames: ['tariffId', 'blockOrder'],
      }),
    );

    if (!(await qr.hasTable('bill_adjustments'))) {
      await qr.createTable(
        new Table({
          name: 'bill_adjustments',
          columns: [
            this.uuidPk(qr),
            { name: 'billId', type: 'varchar', isNullable: false },
            { name: 'type', type: 'varchar', length: '24', isNullable: false },
            { name: 'amountEtb', type: 'real', isNullable: false },
            { name: 'reason', type: 'text', isNullable: false },
            { name: 'approvedById', type: 'varchar', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'bill_adjustments',
      new TableIndex({
        name: 'IDX_bill_adjustments_bill',
        columnNames: ['billId', 'createdAt'],
      }),
    );

    if (!(await qr.hasTable('bill_disputes'))) {
      await qr.createTable(
        new Table({
          name: 'bill_disputes',
          columns: [
            this.uuidPk(qr),
            { name: 'billId', type: 'varchar', isNullable: false },
            { name: 'customerId', type: 'varchar', isNullable: false },
            { name: 'reason', type: 'text', isNullable: false },
            { name: 'status', type: 'varchar', length: '24', default: "'open'" },
            { name: 'resolutionNotes', type: 'text', isNullable: true },
            { name: 'resolvedById', type: 'varchar', isNullable: true },
            { name: 'resolvedAt', type: ts, isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'bill_disputes',
      new TableIndex({
        name: 'IDX_bill_disputes_bill_status',
        columnNames: ['billId', 'status'],
      }),
    );
    await this.ensureIndex(
      qr,
      'bill_disputes',
      new TableIndex({
        name: 'IDX_bill_disputes_customer',
        columnNames: ['customerId', 'createdAt'],
      }),
    );

    await this.ensureColumn(qr, 'bills', { name: 'tariffId', type: 'varchar', isNullable: true });
    await this.ensureColumn(qr, 'bills', { name: 'tariffSnapshot', type: 'text', isNullable: true });
    await this.ensureColumn(qr, 'bills', { name: 'previousReading', type: 'real', default: 0 });
    await this.ensureColumn(qr, 'bills', { name: 'currentReading', type: 'real', default: 0 });
    await this.ensureColumn(qr, 'bills', { name: 'replacedMeterRolloverLiters', type: 'real', default: 0 });
    await this.ensureColumn(qr, 'bills', { name: 'fixedChargeEtb', type: 'real', default: 0 });
    await this.ensureColumn(qr, 'bills', { name: 'consumptionChargeEtb', type: 'real', default: 0 });
    await this.ensureColumn(qr, 'bills', { name: 'adjustmentEtb', type: 'real', default: 0 });
    await this.ensureColumn(qr, 'bills', { name: 'isEstimated', type: 'boolean', default: false });
    await this.ensureColumn(qr, 'bills', { name: 'estimationReason', type: 'varchar', isNullable: true });
    await this.ensureColumn(qr, 'bills', { name: 'graceUntil', type: 'varchar', length: '64', isNullable: true });
    await this.ensureColumn(qr, 'bills', { name: 'paidAt', type: ts, isNullable: true });
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('bill_disputes')) await qr.dropTable('bill_disputes', true);
    if (await qr.hasTable('bill_adjustments')) await qr.dropTable('bill_adjustments', true);
    if (await qr.hasTable('tariff_blocks')) await qr.dropTable('tariff_blocks', true);
    if (await qr.hasTable('tariffs')) await qr.dropTable('tariffs', true);
  }
}
