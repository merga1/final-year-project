import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
  TableIndex,
} from 'typeorm';

export class AnomalyRulesAndAlertEnrichment1710000008000
  implements MigrationInterface
{
  name = 'AnomalyRulesAndAlertEnrichment1710000008000';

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

    if (!(await qr.hasTable('anomaly_rules'))) {
      await qr.createTable(
        new Table({
          name: 'anomaly_rules',
          columns: [
            this.uuidPk(qr),
            { name: 'code', type: 'varchar', length: '64', isUnique: true, isNullable: false },
            { name: 'name', type: 'varchar', length: '120', isNullable: false },
            { name: 'customerCategory', type: 'varchar', length: '32', isNullable: true },
            { name: 'ruleType', type: 'varchar', length: '48', isNullable: false },
            { name: 'config', type: 'text', isNullable: false },
            { name: 'severity', type: 'varchar', length: '16', default: "'warning'" },
            { name: 'isEnabled', type: 'boolean', default: true },
            { name: 'updatedBy', type: 'varchar', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }

    await this.ensureIndex(
      qr,
      'anomaly_rules',
      new TableIndex({
        name: 'IDX_anomaly_rules_type_cat',
        columnNames: ['ruleType', 'customerCategory'],
      }),
    );

    await this.ensureColumn(qr, 'alerts', { name: 'customerId', type: 'varchar', isNullable: true });
    await this.ensureColumn(qr, 'alerts', { name: 'category', type: 'varchar', isNullable: true });
    await this.ensureColumn(qr, 'alerts', { name: 'ruleCode', type: 'varchar', isNullable: true });
    await this.ensureColumn(qr, 'alerts', { name: 'detectionReason', type: 'text', isNullable: true });
    await this.ensureColumn(qr, 'alerts', { name: 'acknowledgedAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'alerts', { name: 'escalatedTicketId', type: 'varchar', isNullable: true });

    await this.ensureIndex(
      qr,
      'alerts',
      new TableIndex({
        name: 'IDX_alerts_customer_ack',
        columnNames: ['customerId', 'acknowledged'],
      }),
    );

    await this.ensureColumn(qr, 'device_readings', {
      name: 'isSuspicious',
      type: 'boolean',
      default: false,
    });
    await this.ensureColumn(qr, 'device_readings', {
      name: 'anomalyFlags',
      type: 'text',
      isNullable: true,
    });
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('anomaly_rules')) {
      await qr.dropTable('anomaly_rules', true);
    }
  }
}
