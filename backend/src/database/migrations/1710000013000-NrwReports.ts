import { MigrationInterface, QueryRunner, Table, TableIndex, TableColumnOptions } from 'typeorm';

export class NrwReports1710000013000 implements MigrationInterface {
  name = 'NrwReports1710000013000';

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

    if (!(await qr.hasTable('nrw_reports'))) {
      await qr.createTable(
        new Table({
          name: 'nrw_reports',
          columns: [
            this.uuidPk(qr),
            { name: 'periodType', type: 'varchar', length: '16', isNullable: false },
            { name: 'periodKey', type: 'varchar', length: '16', isNullable: false },
            { name: 'operationalZone', type: 'varchar', length: '64', isNullable: true },
            { name: 'systemInputLiters', type: real, default: 0 },
            { name: 'billedAuthorizedLiters', type: real, default: 0 },
            { name: 'unbilledAuthorizedLiters', type: real, default: 0 },
            { name: 'apparentLossesLiters', type: real, default: 0 },
            { name: 'physicalLossesLiters', type: real, default: 0 },
            { name: 'nrwLiters', type: real, default: 0 },
            { name: 'nrwPercentage', type: real, default: 0 },
            { name: 'calculatedAt', type: ts, isNullable: false },
            { name: 'notes', type: 'text', isNullable: true },
            { name: 'calculatedById', type: 'varchar', length: '64', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }

    await this.ensureIndex(
      qr,
      'nrw_reports',
      new TableIndex({
        name: 'UQ_nrw_reports_period_zone',
        columnNames: ['periodType', 'periodKey', 'operationalZone'],
        isUnique: true,
      }),
    );
    await this.ensureIndex(
      qr,
      'nrw_reports',
      new TableIndex({
        name: 'IDX_nrw_reports_period',
        columnNames: ['periodType', 'periodKey'],
      }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('nrw_reports')) {
      await qr.dropTable('nrw_reports', true);
    }
  }
}
