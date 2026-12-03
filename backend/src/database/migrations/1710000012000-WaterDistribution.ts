import { MigrationInterface, QueryRunner, Table, TableIndex, TableColumnOptions } from 'typeorm';

export class WaterDistribution1710000012000 implements MigrationInterface {
  name = 'WaterDistribution1710000012000';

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

    if (!(await qr.hasTable('water_sources'))) {
      await qr.createTable(
        new Table({
          name: 'water_sources',
          columns: [
            this.uuidPk(qr),
            { name: 'name', type: 'varchar', length: '120', isNullable: false },
            { name: 'sourceType', type: 'varchar', length: '32', default: "'other'" },
            { name: 'operationalZone', type: 'varchar', length: '64', isNullable: true },
            { name: 'latitude', type: real, isNullable: true },
            { name: 'longitude', type: real, isNullable: true },
            { name: 'designCapacityLitersPerDay', type: real, isNullable: true },
            { name: 'status', type: 'varchar', length: '24', default: "'operational'" },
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
      'water_sources',
      new TableIndex({ name: 'IDX_water_sources_zone', columnNames: ['operationalZone'] }),
    );

    if (!(await qr.hasTable('water_source_logs'))) {
      await qr.createTable(
        new Table({
          name: 'water_source_logs',
          columns: [
            this.uuidPk(qr),
            { name: 'sourceId', type: 'varchar', length: '64', isNullable: false },
            { name: 'volumeSuppliedLiters', type: real, isNullable: false },
            { name: 'periodStart', type: ts, isNullable: false },
            { name: 'periodEnd', type: ts, isNullable: false },
            { name: 'entryMode', type: 'varchar', length: '16', default: "'manual'" },
            { name: 'recordedById', type: 'varchar', length: '64', isNullable: true },
            { name: 'notes', type: 'text', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'water_source_logs',
      new TableIndex({
        name: 'IDX_water_source_logs_source_period',
        columnNames: ['sourceId', 'periodStart'],
      }),
    );

    if (!(await qr.hasTable('reservoirs'))) {
      await qr.createTable(
        new Table({
          name: 'reservoirs',
          columns: [
            this.uuidPk(qr),
            { name: 'name', type: 'varchar', length: '120', isNullable: false },
            { name: 'operationalZone', type: 'varchar', length: '64', isNullable: true },
            { name: 'latitude', type: real, isNullable: true },
            { name: 'longitude', type: real, isNullable: true },
            { name: 'maxCapacityLiters', type: real, isNullable: false },
            { name: 'currentLevelLiters', type: real, default: 0 },
            { name: 'lowThresholdPct', type: real, default: 20 },
            { name: 'overflowThresholdPct', type: real, default: 95 },
            { name: 'status', type: 'varchar', length: '24', default: "'operational'" },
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
      'reservoirs',
      new TableIndex({ name: 'IDX_reservoirs_zone', columnNames: ['operationalZone'] }),
    );

    if (!(await qr.hasTable('reservoir_level_logs'))) {
      await qr.createTable(
        new Table({
          name: 'reservoir_level_logs',
          columns: [
            this.uuidPk(qr),
            { name: 'reservoirId', type: 'varchar', length: '64', isNullable: false },
            { name: 'levelLiters', type: real, isNullable: false },
            { name: 'percentFull', type: real, isNullable: false },
            { name: 'entryMode', type: 'varchar', length: '16', default: "'manual'" },
            { name: 'recordedById', type: 'varchar', length: '64', isNullable: true },
            { name: 'recordedAt', type: ts, isNullable: false },
            { name: 'notes', type: 'text', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'reservoir_level_logs',
      new TableIndex({
        name: 'IDX_reservoir_level_logs_res_time',
        columnNames: ['reservoirId', 'recordedAt'],
      }),
    );

    if (!(await qr.hasTable('pumps'))) {
      await qr.createTable(
        new Table({
          name: 'pumps',
          columns: [
            this.uuidPk(qr),
            { name: 'name', type: 'varchar', length: '120', isNullable: false },
            { name: 'pumpType', type: 'varchar', length: '24', default: "'other'" },
            { name: 'sourceId', type: 'varchar', length: '64', isNullable: true },
            { name: 'reservoirId', type: 'varchar', length: '64', isNullable: true },
            { name: 'operationalZone', type: 'varchar', length: '64', isNullable: true },
            { name: 'latitude', type: real, isNullable: true },
            { name: 'longitude', type: real, isNullable: true },
            { name: 'status', type: 'varchar', length: '24', default: "'standby'" },
            { name: 'ratedFlowLpm', type: real, isNullable: true },
            { name: 'powerKw', type: real, isNullable: true },
            { name: 'lastTelemetryAt', type: ts, isNullable: true },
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
      'pumps',
      new TableIndex({ name: 'IDX_pumps_zone', columnNames: ['operationalZone'] }),
    );
    await this.ensureIndex(
      qr,
      'pumps',
      new TableIndex({ name: 'IDX_pumps_status', columnNames: ['status'] }),
    );

    if (!(await qr.hasTable('pump_maintenance_logs'))) {
      await qr.createTable(
        new Table({
          name: 'pump_maintenance_logs',
          columns: [
            this.uuidPk(qr),
            { name: 'pumpId', type: 'varchar', length: '64', isNullable: false },
            { name: 'ticketId', type: 'varchar', length: '64', isNullable: true },
            { name: 'technicianId', type: 'varchar', length: '64', isNullable: true },
            { name: 'maintenanceType', type: 'varchar', length: '48', isNullable: false },
            { name: 'description', type: 'text', isNullable: true },
            { name: 'costEtb', type: real, isNullable: true },
            { name: 'performedAt', type: ts, isNullable: false },
            { name: 'recordedById', type: 'varchar', length: '64', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'pump_maintenance_logs',
      new TableIndex({
        name: 'IDX_pump_maint_pump_time',
        columnNames: ['pumpId', 'performedAt'],
      }),
    );

    if (!(await qr.hasTable('distribution_pipelines'))) {
      await qr.createTable(
        new Table({
          name: 'distribution_pipelines',
          columns: [
            this.uuidPk(qr),
            { name: 'name', type: 'varchar', length: '120', isNullable: false },
            { name: 'code', type: 'varchar', length: '48', isNullable: false },
            { name: 'operationalZone', type: 'varchar', length: '64', isNullable: true },
            { name: 'material', type: 'varchar', length: '48', isNullable: true },
            { name: 'diameterMm', type: real, isNullable: true },
            { name: 'lengthMeters', type: real, isNullable: true },
            { name: 'pathCoordinates', type: 'text', isNullable: false },
            { name: 'status', type: 'varchar', length: '24', default: "'operational'" },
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
      'distribution_pipelines',
      new TableIndex({ name: 'IDX_pipelines_zone', columnNames: ['operationalZone'] }),
    );
    await this.ensureIndex(
      qr,
      'distribution_pipelines',
      new TableIndex({ name: 'IDX_pipelines_code', columnNames: ['code'], isUnique: true }),
    );

    if (!(await qr.hasTable('leak_reports'))) {
      await qr.createTable(
        new Table({
          name: 'leak_reports',
          columns: [
            this.uuidPk(qr),
            { name: 'pipelineId', type: 'varchar', length: '64', isNullable: true },
            { name: 'deviceId', type: 'varchar', length: '64', isNullable: true },
            { name: 'ticketId', type: 'varchar', length: '64', isNullable: true },
            { name: 'operationalZone', type: 'varchar', length: '64', isNullable: true },
            { name: 'latitude', type: real, isNullable: false },
            { name: 'longitude', type: real, isNullable: false },
            { name: 'severity', type: 'varchar', length: '16', default: "'medium'" },
            { name: 'estimatedLossLitersPerHour', type: real, isNullable: true },
            { name: 'status', type: 'varchar', length: '16', default: "'reported'" },
            { name: 'description', type: 'text', isNullable: true },
            { name: 'reportedAt', type: ts, isNullable: false },
            { name: 'repairedAt', type: ts, isNullable: true },
            { name: 'reportedById', type: 'varchar', length: '64', isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
            { name: 'updatedAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }
    await this.ensureIndex(
      qr,
      'leak_reports',
      new TableIndex({
        name: 'IDX_leak_reports_status',
        columnNames: ['status', 'reportedAt'],
      }),
    );
    await this.ensureIndex(
      qr,
      'leak_reports',
      new TableIndex({ name: 'IDX_leak_reports_zone', columnNames: ['operationalZone'] }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    for (const table of [
      'leak_reports',
      'distribution_pipelines',
      'pump_maintenance_logs',
      'pumps',
      'reservoir_level_logs',
      'reservoirs',
      'water_source_logs',
      'water_sources',
    ]) {
      if (await qr.hasTable(table)) {
        await qr.dropTable(table, true);
      }
    }
  }
}
