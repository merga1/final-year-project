import { MigrationInterface, QueryRunner, Table, TableIndex } from 'typeorm';

export class IdempotencyKeys1710000011000 implements MigrationInterface {
  name = 'IdempotencyKeys1710000011000';

  private isPostgres(qr: QueryRunner): boolean {
    return qr.connection.options.type === 'postgres';
  }

  public async up(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('idempotency_keys')) return;
    const ts = this.isPostgres(qr) ? 'timestamp' : 'datetime';
    await qr.createTable(
      new Table({
        name: 'idempotency_keys',
        columns: [
          this.isPostgres(qr)
            ? { name: 'id', type: 'uuid', isPrimary: true, generationStrategy: 'uuid', isGenerated: true }
            : { name: 'id', type: 'varchar', length: '36', isPrimary: true, generationStrategy: 'uuid', isGenerated: true },
          { name: 'userId', type: 'varchar', length: '64', isNullable: false },
          { name: 'scope', type: 'varchar', length: '160', isNullable: false },
          { name: 'key', type: 'varchar', length: '80', isNullable: false },
          { name: 'responseJson', type: 'text', isNullable: false },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
      true,
    );
    await qr.createIndex(
      'idempotency_keys',
      new TableIndex({
        name: 'UQ_idempotency_user_scope_key',
        columnNames: ['userId', 'scope', 'key'],
        isUnique: true,
      }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('idempotency_keys')) {
      await qr.dropTable('idempotency_keys');
    }
  }
}
