import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from 'typeorm';

function canonicalBillingPeriod(periodStart?: string | null, periodEnd?: string | null): string {
  const start = (periodStart ?? '').trim().slice(0, 10);
  const end = (periodEnd ?? '').trim().slice(0, 10);
  if (start.length >= 7 && end.length >= 7 && start.slice(0, 7) === end.slice(0, 7)) {
    return start.slice(0, 7);
  }
  return `${start}..${end}`;
}

export class IndexesAndDuplicateBillConstraint1710000002000
  implements MigrationInterface
{
  name = 'IndexesAndDuplicateBillConstraint1710000002000';

  private async ensureIndex(qr: QueryRunner, tableName: string, index: TableIndex) {
    const table = await qr.getTable(tableName);
    if (!table) return;
    const exists = table.indices.some((idx) => idx.name === index.name);
    if (!exists) {
      await qr.createIndex(tableName, index);
    }
  }

  private async dropIndexIfExists(qr: QueryRunner, tableName: string, indexName: string) {
    const table = await qr.getTable(tableName);
    if (!table) return;
    if (table.indices.some((idx) => idx.name === indexName)) {
      await qr.dropIndex(tableName, indexName);
    }
  }

  public async up(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('bills')) {
      if (!(await qr.hasColumn('bills', 'billingPeriod'))) {
        await qr.addColumn(
          'bills',
          new TableColumn({
            name: 'billingPeriod',
            type: 'varchar',
            length: '64',
            isNullable: true,
          }),
        );
      }

      // Safely backfill billingPeriod on existing records while preserving any legacy rows.
      const existingBills: Array<{
        id: string;
        customerId: string;
        periodStart: string;
        periodEnd: string;
        billingPeriod?: string | null;
      }> = await qr.query(
        `SELECT "id", "customerId", "periodStart", "periodEnd", "billingPeriod" FROM "bills" ORDER BY "createdAt" ASC`,
      );

      const seen = new Set<string>();
      for (let i = 0; i < existingBills.length; i++) {
        const row = existingBills[i];
        let periodKey = row.billingPeriod?.trim() || canonicalBillingPeriod(row.periodStart, row.periodEnd);
        let composite = `${row.customerId}::${periodKey}`;
        if (seen.has(composite)) {
          // Preserve pre-existing duplicate row cleanly without blocking unique constraint creation.
          periodKey = `${periodKey}#legacy-${i + 1}`;
          composite = `${row.customerId}::${periodKey}`;
        }
        seen.add(composite);
        if (row.billingPeriod !== periodKey) {
          const sql =
            qr.connection.options.type === 'postgres'
              ? `UPDATE "bills" SET "billingPeriod" = $1 WHERE "id" = $2`
              : `UPDATE "bills" SET "billingPeriod" = ? WHERE "id" = ?`;
          await qr.query(sql, [periodKey, row.id]);
        }
      }

      await this.ensureIndex(
        qr,
        'bills',
        new TableIndex({
          name: 'UQ_bills_customer_billing_period',
          columnNames: ['customerId', 'billingPeriod'],
          isUnique: true,
        }),
      );
      await this.ensureIndex(
        qr,
        'bills',
        new TableIndex({
          name: 'IDX_bills_customer_status',
          columnNames: ['customerId', 'status'],
        }),
      );
    }

    const indexSpecs: Array<[string, TableIndex]> = [
      [
        'device_readings',
        new TableIndex({
          name: 'IDX_device_readings_meter_ts',
          columnNames: ['meterId', 'timestamp'],
        }),
      ],
      [
        'device_readings',
        new TableIndex({
          name: 'IDX_device_readings_device_ts',
          columnNames: ['deviceId', 'timestamp'],
        }),
      ],
      [
        'devices',
        new TableIndex({
          name: 'IDX_devices_customer',
          columnNames: ['customerId'],
        }),
      ],
      [
        'devices',
        new TableIndex({
          name: 'IDX_devices_zone',
          columnNames: ['zone'],
        }),
      ],
      [
        'customers',
        new TableIndex({
          name: 'IDX_customers_zone_status',
          columnNames: ['zone', 'accountStatus'],
        }),
      ],
      [
        'technicians',
        new TableIndex({
          name: 'IDX_technicians_status_account',
          columnNames: ['status', 'accountStatus'],
        }),
      ],
      [
        'valve_commands',
        new TableIndex({
          name: 'IDX_valve_commands_meter_status_created',
          columnNames: ['meterId', 'status', 'createdAt'],
        }),
      ],
      [
        'valve_commands',
        new TableIndex({
          name: 'IDX_valve_commands_customer',
          columnNames: ['customerId'],
        }),
      ],
      [
        'alerts',
        new TableIndex({
          name: 'IDX_alerts_meter_created',
          columnNames: ['meterId', 'createdAt'],
        }),
      ],
      [
        'alerts',
        new TableIndex({
          name: 'IDX_alerts_device_ack',
          columnNames: ['deviceId', 'acknowledged'],
        }),
      ],
      [
        'support_tickets',
        new TableIndex({
          name: 'IDX_tickets_customer_status',
          columnNames: ['customerId', 'status'],
        }),
      ],
      [
        'support_tickets',
        new TableIndex({
          name: 'IDX_tickets_technician_status',
          columnNames: ['technicianId', 'status'],
        }),
      ],
      [
        'payments',
        new TableIndex({
          name: 'IDX_payments_customer_created',
          columnNames: ['customerId', 'createdAt'],
        }),
      ],
      [
        'payments',
        new TableIndex({
          name: 'IDX_payments_bill',
          columnNames: ['billId'],
        }),
      ],
      [
        'payments',
        new TableIndex({
          name: 'IDX_payments_reference',
          columnNames: ['reference'],
        }),
      ],
      [
        'notifications',
        new TableIndex({
          name: 'IDX_notifications_target_read',
          columnNames: ['userId', 'audience', 'read', 'createdAt'],
        }),
      ],
      [
        'audit_logs',
        new TableIndex({
          name: 'IDX_audit_logs_category_created',
          columnNames: ['category', 'createdAt'],
        }),
      ],
      [
        'refresh_sessions',
        new TableIndex({
          name: 'IDX_refresh_sessions_user_role',
          columnNames: ['userId', 'role'],
        }),
      ],
      [
        'password_reset_tokens',
        new TableIndex({
          name: 'IDX_password_reset_tokens_user_role',
          columnNames: ['userId', 'role'],
        }),
      ],
    ];

    for (const [tableName, index] of indexSpecs) {
      await this.ensureIndex(qr, tableName, index);
    }
  }

  public async down(qr: QueryRunner): Promise<void> {
    const drops: Array<[string, string]> = [
      ['password_reset_tokens', 'IDX_password_reset_tokens_user_role'],
      ['refresh_sessions', 'IDX_refresh_sessions_user_role'],
      ['audit_logs', 'IDX_audit_logs_category_created'],
      ['notifications', 'IDX_notifications_target_read'],
      ['payments', 'IDX_payments_reference'],
      ['payments', 'IDX_payments_bill'],
      ['payments', 'IDX_payments_customer_created'],
      ['support_tickets', 'IDX_tickets_technician_status'],
      ['support_tickets', 'IDX_tickets_customer_status'],
      ['alerts', 'IDX_alerts_device_ack'],
      ['alerts', 'IDX_alerts_meter_created'],
      ['valve_commands', 'IDX_valve_commands_customer'],
      ['valve_commands', 'IDX_valve_commands_meter_status_created'],
      ['technicians', 'IDX_technicians_status_account'],
      ['customers', 'IDX_customers_zone_status'],
      ['devices', 'IDX_devices_zone'],
      ['devices', 'IDX_devices_customer'],
      ['device_readings', 'IDX_device_readings_device_ts'],
      ['device_readings', 'IDX_device_readings_meter_ts'],
      ['bills', 'IDX_bills_customer_status'],
      ['bills', 'UQ_bills_customer_billing_period'],
    ];

    for (const [tableName, indexName] of drops) {
      await this.dropIndexIfExists(qr, tableName, indexName);
    }

    if ((await qr.hasTable('bills')) && (await qr.hasColumn('bills', 'billingPeriod'))) {
      await qr.dropColumn('bills', 'billingPeriod');
    }
  }
}
