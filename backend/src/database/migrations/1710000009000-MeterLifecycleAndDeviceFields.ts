import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
  TableIndex,
} from 'typeorm';

export class MeterLifecycleAndDeviceFields1710000009000
  implements MigrationInterface
{
  name = 'MeterLifecycleAndDeviceFields1710000009000';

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

    await this.ensureColumn(qr, 'devices', {
      name: 'lifecycleState',
      type: 'varchar',
      length: '32',
      default: "'active'",
    });
    await this.ensureColumn(qr, 'devices', { name: 'installedAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'devices', { name: 'lastCalibratedAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'devices', { name: 'replacedByDeviceId', type: 'varchar', isNullable: true });
    await this.ensureColumn(qr, 'devices', { name: 'hardwareModel', type: 'varchar', length: '64', isNullable: true });

    if (!(await qr.hasTable('meter_lifecycle_events'))) {
      await qr.createTable(
        new Table({
          name: 'meter_lifecycle_events',
          columns: [
            this.uuidPk(qr),
            { name: 'deviceId', type: 'varchar', length: '64', isNullable: false },
            { name: 'meterId', type: 'varchar', length: '64', isNullable: false },
            { name: 'eventType', type: 'varchar', length: '32', isNullable: false },
            { name: 'ticketId', type: 'varchar', isNullable: true },
            { name: 'technicianId', type: 'varchar', isNullable: true },
            { name: 'finalReadingLiters', type: 'real', isNullable: true },
            { name: 'newDeviceId', type: 'varchar', isNullable: true },
            { name: 'newMeterId', type: 'varchar', isNullable: true },
            { name: 'notes', type: 'text', isNullable: true },
            { name: 'recordedBy', type: 'varchar', isNullable: true },
            { name: 'occurredAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }

    await this.ensureIndex(
      qr,
      'meter_lifecycle_events',
      new TableIndex({
        name: 'IDX_lifecycle_device_occurred',
        columnNames: ['deviceId', 'occurredAt'],
      }),
    );
    await this.ensureIndex(
      qr,
      'meter_lifecycle_events',
      new TableIndex({
        name: 'IDX_lifecycle_meter_occurred',
        columnNames: ['meterId', 'occurredAt'],
      }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('meter_lifecycle_events')) {
      await qr.dropTable('meter_lifecycle_events', true);
    }
  }
}
