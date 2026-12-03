import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumnOptions,
  TableIndex,
} from 'typeorm';

export class MultiChannelNotifications1710000010000
  implements MigrationInterface
{
  name = 'MultiChannelNotifications1710000010000';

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

  private async ensureIndex(qr: QueryRunner, tableName: string, index: TableIndex) {
    const table = await qr.getTable(tableName);
    if (!table) return;
    if (!table.indices.some((idx) => idx.name === index.name)) {
      await qr.createIndex(tableName, index);
    }
  }

  public async up(qr: QueryRunner): Promise<void> {
    const ts = this.tsType(qr);

    if (!(await qr.hasTable('notification_preferences'))) {
      await qr.createTable(
        new Table({
          name: 'notification_preferences',
          columns: [
            this.uuidPk(qr),
            { name: 'userId', type: 'varchar', length: '64', isNullable: false },
            { name: 'role', type: 'varchar', length: '24', default: "'customer'" },
            { name: 'inAppEnabled', type: 'boolean', default: true },
            { name: 'pushEnabled', type: 'boolean', default: true },
            { name: 'smsEnabled', type: 'boolean', default: false },
            { name: 'emailEnabled', type: 'boolean', default: false },
            { name: 'quietHoursStart', type: 'varchar', length: '5', isNullable: true },
            { name: 'quietHoursEnd', type: 'varchar', length: '5', isNullable: true },
            { name: 'devicePushToken', type: 'varchar', length: '512', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }

    await this.ensureIndex(
      qr,
      'notification_preferences',
      new TableIndex({
        name: 'UQ_notif_pref_user_role',
        columnNames: ['userId', 'role'],
        isUnique: true,
      }),
    );

    if (!(await qr.hasTable('notification_deliveries'))) {
      await qr.createTable(
        new Table({
          name: 'notification_deliveries',
          columns: [
            this.uuidPk(qr),
            { name: 'notificationId', type: 'varchar', length: '64', isNullable: true },
            { name: 'userId', type: 'varchar', length: '64', isNullable: false },
            { name: 'audience', type: 'varchar', length: '24', default: "'customer'" },
            { name: 'channel', type: 'varchar', length: '16', isNullable: false },
            { name: 'recipient', type: 'varchar', isNullable: true },
            { name: 'status', type: 'varchar', length: '16', default: "'pending'" },
            { name: 'providerRef', type: 'varchar', isNullable: true },
            { name: 'attempts', type: 'integer', default: 0 },
            { name: 'lastError', type: 'text', isNullable: true },
            { name: 'payloadSnapshot', type: 'text', isNullable: true },
            { name: 'sentAt', type: ts, isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }

    await this.ensureIndex(
      qr,
      'notification_deliveries',
      new TableIndex({
        name: 'IDX_notif_deliveries_notif',
        columnNames: ['notificationId'],
      }),
    );
    await this.ensureIndex(
      qr,
      'notification_deliveries',
      new TableIndex({
        name: 'IDX_notif_deliveries_status',
        columnNames: ['status', 'createdAt'],
      }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('notification_deliveries')) {
      await qr.dropTable('notification_deliveries', true);
    }
    if (await qr.hasTable('notification_preferences')) {
      await qr.dropTable('notification_preferences', true);
    }
  }
}
