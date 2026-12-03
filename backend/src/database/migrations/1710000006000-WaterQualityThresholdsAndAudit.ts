import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
} from 'typeorm';

export class WaterQualityThresholdsAndAudit1710000006000
  implements MigrationInterface
{
  name = 'WaterQualityThresholdsAndAudit1710000006000';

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

  public async up(qr: QueryRunner): Promise<void> {
    const ts = this.tsType(qr);

    await this.ensureColumn(qr, 'device_readings', { name: 'ph', type: 'real', isNullable: true });
    await this.ensureColumn(qr, 'device_readings', { name: 'conductivityUsCm', type: 'real', isNullable: true });
    await this.ensureColumn(qr, 'device_readings', { name: 'residualChlorineMgL', type: 'real', isNullable: true });
    await this.ensureColumn(qr, 'device_readings', { name: 'temperatureC', type: 'real', isNullable: true });

    if (!(await qr.hasTable('water_quality_thresholds'))) {
      await qr.createTable(
        new Table({
          name: 'water_quality_thresholds',
          columns: [
            this.uuidPk(qr),
            { name: 'parameter', type: 'varchar', length: '40', isUnique: true, isNullable: false },
            { name: 'unit', type: 'varchar', length: '24', isNullable: false },
            { name: 'warningMin', type: 'real', isNullable: true },
            { name: 'warningMax', type: 'real', isNullable: true },
            { name: 'criticalMin', type: 'real', isNullable: true },
            { name: 'criticalMax', type: 'real', isNullable: true },
            { name: 'isEnabled', type: 'boolean', default: true },
            { name: 'updatedBy', type: 'varchar', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('water_quality_thresholds')) {
      await qr.dropTable('water_quality_thresholds', true);
    }
  }
}
