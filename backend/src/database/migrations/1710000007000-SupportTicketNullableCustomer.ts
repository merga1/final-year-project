import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class SupportTicketNullableCustomer1710000007000
  implements MigrationInterface
{
  name = 'SupportTicketNullableCustomer1710000007000';

  private isPostgres(qr: QueryRunner): boolean {
    return qr.connection.options.type === 'postgres';
  }

  public async up(qr: QueryRunner): Promise<void> {
    if (!(await qr.hasTable('support_tickets'))) return;
    const table = await qr.getTable('support_tickets');
    const col = table?.findColumnByName('customerId');
    if (!col || col.isNullable) return;

    if (this.isPostgres(qr)) {
      await qr.query(`ALTER TABLE "support_tickets" ALTER COLUMN "customerId" DROP NOT NULL`);
      return;
    }

    await qr.changeColumn(
      'support_tickets',
      col,
      new TableColumn({
        name: 'customerId',
        type: col.type || 'varchar',
        length: col.length || undefined,
        isNullable: true,
      }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (!(await qr.hasTable('support_tickets'))) return;
    if (this.isPostgres(qr)) {
      await qr.query(`UPDATE "support_tickets" SET "customerId" = 'admin-escalated' WHERE "customerId" IS NULL`);
      await qr.query(`ALTER TABLE "support_tickets" ALTER COLUMN "customerId" SET NOT NULL`);
    }
  }
}
