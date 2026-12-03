import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
  TableIndex,
} from 'typeorm';

export class PaymentsVerificationAndWebhooks1710000005000 implements MigrationInterface {
  name = 'PaymentsVerificationAndWebhooks1710000005000';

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

    await this.ensureColumn(qr, 'payments', { name: 'expectedAmountEtb', type: 'real', isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'paidAmountEtb', type: 'real', isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'currency', type: 'varchar', length: '8', default: "'ETB'" });
    await this.ensureColumn(qr, 'payments', { name: 'txRef', type: 'varchar', length: '96', isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'gatewayRef', type: 'varchar', length: '96', isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'idempotencyKey', type: 'varchar', length: '96', isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'checkoutUrl', type: 'text', isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'verifiedAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'expiresAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'refundedAt', type: ts, isNullable: true });
    await this.ensureColumn(qr, 'payments', { name: 'failureReason', type: 'text', isNullable: true });

    await this.ensureIndex(
      qr,
      'payments',
      new TableIndex({
        name: 'UQ_payments_tx_ref',
        columnNames: ['txRef'],
        isUnique: true,
      }),
    );

    if (!(await qr.hasTable('payment_webhook_events'))) {
      await qr.createTable(
        new Table({
          name: 'payment_webhook_events',
          columns: [
            this.uuidPk(qr),
            { name: 'provider', type: 'varchar', length: '24', default: "'chapa'" },
            { name: 'eventKey', type: 'varchar', length: '160', isNullable: false },
            { name: 'txRef', type: 'varchar', length: '96', isNullable: true },
            { name: 'signatureValid', type: 'boolean', default: false },
            { name: 'rawPayload', type: 'text', isNullable: true },
            { name: 'processingStatus', type: 'varchar', length: '32', default: "'processed'" },
            { name: 'processedAt', type: ts, isNullable: true },
            { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
          ],
        }),
        true,
      );
    }

    await this.ensureIndex(
      qr,
      'payment_webhook_events',
      new TableIndex({
        name: 'UQ_payment_webhook_event_key',
        columnNames: ['provider', 'eventKey'],
        isUnique: true,
      }),
    );
    await this.ensureIndex(
      qr,
      'payment_webhook_events',
      new TableIndex({
        name: 'IDX_payment_webhook_tx_ref',
        columnNames: ['txRef'],
      }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('payment_webhook_events')) {
      await qr.dropTable('payment_webhook_events', true);
    }
  }
}
