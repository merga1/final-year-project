import {
  MigrationInterface,
  QueryRunner,
  TableColumn,
  TableColumnOptions,
  TableIndex,
} from 'typeorm';

export class RoadRoutedPipelinesAndLaterals1710000015000
  implements MigrationInterface
{
  name = 'RoadRoutedPipelinesAndLaterals1710000015000';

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
    await this.ensureColumn(qr, 'distribution_pipelines', {
      name: 'pipelineTier',
      type: 'varchar',
      length: '24',
      default: "'main'",
    });
    await this.ensureColumn(qr, 'distribution_pipelines', {
      name: 'connectedMeterId',
      type: 'varchar',
      length: '64',
      isNullable: true,
    });
    await this.ensureColumn(qr, 'distribution_pipelines', {
      name: 'connectedDeviceId',
      type: 'varchar',
      length: '64',
      isNullable: true,
    });
    await this.ensureColumn(qr, 'distribution_pipelines', {
      name: 'roadAnchorPoint',
      type: 'text',
      isNullable: true,
    });
    await this.ensureColumn(qr, 'distribution_pipelines', {
      name: 'routedOnRoad',
      type: 'boolean',
      default: false,
    });

    await this.ensureIndex(
      qr,
      'distribution_pipelines',
      new TableIndex({ name: 'IDX_pipelines_tier', columnNames: ['pipelineTier'] }),
    );
    await this.ensureIndex(
      qr,
      'distribution_pipelines',
      new TableIndex({ name: 'IDX_pipelines_meter', columnNames: ['connectedMeterId'] }),
    );
  }

  public async down(_qr: QueryRunner): Promise<void> {
    // Additive columns preserved on rollback to avoid losing pipeline geometry data.
  }
}
