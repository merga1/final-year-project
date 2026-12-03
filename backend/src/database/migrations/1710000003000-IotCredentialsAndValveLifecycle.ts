import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
  TableIndex,
} from 'typeorm';

export class IotCredentialsAndValveLifecycle1710000003000
  implements MigrationInterface
{
  name = 'IotCredentialsAndValveLifecycle1710000003000';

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

    if (!(await qr.hasTable('device_credentials'))) {
      await qr.createTable(
        new Table({
          name: 'device_credentials',
          columns: [
            this.uuidPk(qr),
            { name: 'deviceId', type: 'varchar', isNullable: false },
            { name: 'meterId', type: 'varchar', isNullable: false },
            { name: 'keyPrefix', type: 'varchar', length: '16', isNullable: false },
            { name: 'secretHash', type: 'varchar', isNullable: false },
            { name: 'status', type: 'varchar', default: "'active'" },
            { name: 'isSimulated', type: 'boolean', default: false },
            { name: 'lastUsedAt', type: ts, isNullable: true },
            { name: 'rotatedAt', type: ts, isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }

    await this.ensureIndex(
      qr,
      'device_credentials',
      new TableIndex({
        name: 'IDX_device_credentials_meter_status',
        columnNames: ['meterId', 'status'],
      }),
    );
    await this.ensureIndex(
      qr,
      'device_credentials',
      new TableIndex({
        name: 'IDX_device_credentials_device',
        columnNames: ['deviceId'],
      }),
    );

    await this.ensureColumn(qr, 'devices', { name: 'lastValveAckAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'devices', { name: 'simNumber', type: 'varchar', length: '64', isNullable: true });
    await this.ensureColumn(qr, 'devices', { name: 'firmwareVersion', type: 'varchar', length: '64', isNullable: true });
    await this.ensureColumn(qr, 'devices', { name: 'isSimulated', type: 'boolean', default: false });

    await this.ensureColumn(qr, 'device_readings', { name: 'sequenceNumber', type: 'integer', isNullable: true });
    await this.ensureColumn(qr, 'device_readings', { name: 'deviceTimestamp', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'device_readings', { name: 'isSimulated', type: 'boolean', default: false });

    await this.ensureColumn(qr, 'valve_commands', { name: 'requestedById', type: 'varchar', isNullable: true });
    await this.ensureColumn(qr, 'valve_commands', { name: 'requestedByRole', type: 'varchar', length: '32', isNullable: true });
    await this.ensureColumn(qr, 'valve_commands', { name: 'executionTarget', type: 'varchar', length: '16', default: "'HARDWARE'" });
    await this.ensureColumn(qr, 'valve_commands', { name: 'dispatchedAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'valve_commands', { name: 'acknowledgedAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'valve_commands', { name: 'expiresAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'valve_commands', { name: 'retryCount', type: 'integer', default: 0 });
    await this.ensureColumn(qr, 'valve_commands', { name: 'maxRetries', type: 'integer', default: 3 });
    await this.ensureColumn(qr, 'valve_commands', { name: 'failureReason', type: 'text', isNullable: true });
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('device_credentials')) {
      await qr.dropTable('device_credentials', true);
    }
  }
}
