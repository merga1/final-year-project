import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableColumnOptions,
} from 'typeorm';

export class InitialBaselineAndSecuritySchema1710000001000
  implements MigrationInterface
{
  name = 'InitialBaselineAndSecuritySchema1710000001000';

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

  private timestamps(qr: QueryRunner): TableColumnOptions[] {
    const t = this.tsType(qr);
    return [
      { name: 'createdAt', type: t, default: 'CURRENT_TIMESTAMP' },
      { name: 'updatedAt', type: t, default: 'CURRENT_TIMESTAMP' },
    ];
  }

  private async ensureTable(qr: QueryRunner, table: Table) {
    if (!(await qr.hasTable(table.name))) {
      await qr.createTable(table, true);
    }
  }

  private async ensureColumn(qr: QueryRunner, tableName: string, col: TableColumnOptions) {
    if ((await qr.hasTable(tableName)) && !(await qr.hasColumn(tableName, col.name))) {
      await qr.addColumn(tableName, new TableColumn(col));
    }
  }

  public async up(qr: QueryRunner): Promise<void> {
    const ts = this.tsType(qr);
    const boolType = 'boolean';

    await this.ensureTable(
      qr,
      new Table({
        name: 'customers',
        columns: [
          this.uuidPk(qr),
          { name: 'name', type: 'varchar', isNullable: false },
          { name: 'firstName', type: 'varchar', isNullable: true },
          { name: 'lastName', type: 'varchar', isNullable: true },
          { name: 'email', type: 'varchar', isUnique: true, isNullable: false },
          { name: 'passwordHash', type: 'varchar', isNullable: false },
          { name: 'dateOfBirth', type: 'varchar', isNullable: true },
          { name: 'address', type: 'varchar', isNullable: true },
          { name: 'meterId', type: 'varchar', isUnique: true, isNullable: true },
          { name: 'zone', type: 'varchar', default: "'Zone A'" },
          { name: 'role', type: 'varchar', default: "'customer'" },
          { name: 'accountStatus', type: 'varchar', default: "'active'" },
          { name: 'failedLoginAttempts', type: 'integer', default: 0 },
          { name: 'lockedUntil', type: ts, isNullable: true },
          ...this.timestamps(qr),
        ],
      }),
    );
    await this.ensureColumn(qr, 'customers', { name: 'failedLoginAttempts', type: 'integer', default: 0 });
    await this.ensureColumn(qr, 'customers', { name: 'lockedUntil', type: ts, isNullable: true });

    await this.ensureTable(
      qr,
      new Table({
        name: 'technicians',
        columns: [
          this.uuidPk(qr),
          { name: 'name', type: 'varchar', isNullable: false },
          { name: 'firstName', type: 'varchar', isNullable: true },
          { name: 'lastName', type: 'varchar', isNullable: true },
          { name: 'email', type: 'varchar', isUnique: true, isNullable: false },
          { name: 'passwordHash', type: 'varchar', isNullable: true },
          { name: 'accountStatus', type: 'varchar', default: "'active'" },
          { name: 'phone', type: 'varchar', isNullable: true },
          { name: 'hireDate', type: 'varchar', isNullable: true },
          { name: 'address', type: 'varchar', isNullable: true },
          { name: 'specialization', type: 'varchar', default: "'No specialization'" },
          { name: 'qualifications', type: 'varchar', isNullable: true },
          { name: 'zone', type: 'varchar', default: "'Zone A'" },
          { name: 'status', type: 'varchar', default: "'on_duty'" },
          { name: 'currentJobCount', type: 'integer', default: 0 },
          { name: 'completedRepairs', type: 'integer', default: 0 },
          { name: 'mustChangePassword', type: boolType, default: true },
          { name: 'failedLoginAttempts', type: 'integer', default: 0 },
          { name: 'lockedUntil', type: ts, isNullable: true },
          ...this.timestamps(qr),
        ],
      }),
    );
    await this.ensureColumn(qr, 'technicians', { name: 'mustChangePassword', type: boolType, default: true });
    await this.ensureColumn(qr, 'technicians', { name: 'failedLoginAttempts', type: 'integer', default: 0 });
    await this.ensureColumn(qr, 'technicians', { name: 'lockedUntil', type: ts, isNullable: true });

    await this.ensureTable(
      qr,
      new Table({
        name: 'devices',
        columns: [
          this.uuidPk(qr),
          { name: 'meterId', type: 'varchar', isUnique: true, isNullable: false },
          { name: 'customerId', type: 'varchar', isNullable: true },
          { name: 'zone', type: 'varchar', default: "'Zone A'" },
          { name: 'connectivity', type: 'varchar', default: "'ONLINE'" },
          { name: 'valveState', type: 'varchar', default: "'OPEN'" },
          { name: 'batteryPercent', type: 'real', default: 100 },
          { name: 'lastSeenAt', type: ts, isNullable: true },
          { name: 'latitude', type: 'real', isNullable: true },
          { name: 'longitude', type: 'real', isNullable: true },
          ...this.timestamps(qr),
        ],
      }),
    );
    await this.ensureColumn(qr, 'devices', { name: 'latitude', type: 'real', isNullable: true });
    await this.ensureColumn(qr, 'devices', { name: 'longitude', type: 'real', isNullable: true });

    await this.ensureTable(
      qr,
      new Table({
        name: 'device_readings',
        columns: [
          this.uuidPk(qr),
          { name: 'deviceId', type: 'varchar', isNullable: false },
          { name: 'meterId', type: 'varchar', isNullable: false },
          { name: 'flowRateLpm', type: 'real', default: 0 },
          { name: 'totalUsageLiters', type: 'real', default: 0 },
          { name: 'turbidityNtu', type: 'real', default: 0 },
          { name: 'valveState', type: 'varchar', default: "'OPEN'" },
          { name: 'connectivity', type: 'varchar', default: "'ONLINE'" },
          { name: 'batteryPercent', type: 'real', default: 100 },
          { name: 'timestamp', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'valve_commands',
        columns: [
          this.uuidPk(qr),
          { name: 'customerId', type: 'varchar', isNullable: false },
          { name: 'meterId', type: 'varchar', isNullable: false },
          { name: 'requestedState', type: 'varchar', isNullable: false },
          { name: 'status', type: 'varchar', default: "'confirmed'" },
          { name: 'confirmedAt', type: ts, isNullable: true },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'alerts',
        columns: [
          this.uuidPk(qr),
          { name: 'deviceId', type: 'varchar', isNullable: false },
          { name: 'meterId', type: 'varchar', isNullable: false },
          { name: 'type', type: 'varchar', isNullable: false },
          { name: 'message', type: 'varchar', isNullable: false },
          { name: 'severity', type: 'varchar', default: "'warning'" },
          { name: 'acknowledged', type: boolType, default: false },
          { name: 'acknowledgedBy', type: 'varchar', isNullable: true },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'support_tickets',
        columns: [
          this.uuidPk(qr),
          { name: 'customerId', type: 'varchar', isNullable: false },
          { name: 'customerName', type: 'varchar', default: "'Customer'" },
          { name: 'technicianId', type: 'text', isNullable: true },
          { name: 'technicianName', type: 'text', isNullable: true },
          { name: 'type', type: 'varchar', default: "'SENSOR'" },
          { name: 'issue', type: 'varchar', default: "'General support'" },
          { name: 'subject', type: 'varchar', isNullable: true },
          { name: 'description', type: 'varchar', isNullable: true },
          { name: 'priority', type: 'varchar', default: "'Medium'" },
          { name: 'status', type: 'varchar', default: "'open'" },
          { name: 'notes', type: 'varchar', isNullable: true },
          { name: 'progressNotes', type: 'text', isNullable: true },
          { name: 'rejectionReason', type: 'text', isNullable: true },
          { name: 'statusHistory', type: 'text', isNullable: true },
          { name: 'customerAddress', type: 'varchar', isNullable: true },
          { name: 'deviceId', type: 'varchar', isNullable: true },
          { name: 'assignedAt', type: ts, isNullable: true },
          { name: 'acceptedAt', type: ts, isNullable: true },
          { name: 'resolvedAt', type: ts, isNullable: true },
          ...this.timestamps(qr),
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'bills',
        columns: [
          this.uuidPk(qr),
          { name: 'customerId', type: 'varchar', isNullable: false },
          { name: 'customerName', type: 'varchar', isNullable: true },
          { name: 'usageLiters', type: 'real', isNullable: false },
          { name: 'amountEtb', type: 'real', isNullable: false },
          { name: 'rate', type: 'real', default: 5 },
          { name: 'status', type: 'varchar', default: "'pending'" },
          { name: 'periodStart', type: 'varchar', length: '64', isNullable: false },
          { name: 'periodEnd', type: 'varchar', length: '64', isNullable: false },
          { name: 'dueDate', type: 'varchar', length: '64', isNullable: false },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'payments',
        columns: [
          this.uuidPk(qr),
          { name: 'billId', type: 'varchar', isNullable: true },
          { name: 'customerId', type: 'varchar', isNullable: false },
          { name: 'customerName', type: 'varchar', isNullable: false },
          { name: 'amount', type: 'real', isNullable: false },
          { name: 'method', type: 'varchar', default: "'chapa'" },
          { name: 'reference', type: 'varchar', isNullable: true },
          { name: 'status', type: 'varchar', default: "'pending'" },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'notifications',
        columns: [
          this.uuidPk(qr),
          { name: 'userId', type: 'varchar', isNullable: false },
          { name: 'audience', type: 'varchar', default: "'customer'" },
          { name: 'type', type: 'varchar', isNullable: false },
          { name: 'title', type: 'varchar', isNullable: false },
          { name: 'message', type: 'text', isNullable: false },
          { name: 'relatedId', type: 'varchar', isNullable: true },
          { name: 'read', type: boolType, default: false },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'audit_logs',
        columns: [
          this.uuidPk(qr),
          { name: 'actor', type: 'varchar', default: "'Admin'" },
          { name: 'action', type: 'varchar', isNullable: false },
          { name: 'category', type: 'varchar', default: "'GENERAL'" },
          { name: 'targetEntity', type: 'varchar', isNullable: false },
          { name: 'details', type: 'text', isNullable: false },
          { name: 'status', type: 'varchar', default: "'SUCCESS'" },
          { name: 'ipAddress', type: 'varchar', isNullable: true },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'refresh_sessions',
        columns: [
          this.uuidPk(qr),
          { name: 'userId', type: 'varchar', isNullable: false },
          { name: 'role', type: 'varchar', isNullable: false },
          { name: 'tokenHash', type: 'varchar', isUnique: true, isNullable: false },
          { name: 'userAgent', type: 'varchar', isNullable: true },
          { name: 'ipAddress', type: 'varchar', isNullable: true },
          { name: 'expiresAt', type: ts, isNullable: false },
          { name: 'revokedAt', type: ts, isNullable: true },
          ...this.timestamps(qr),
        ],
      }),
    );

    await this.ensureTable(
      qr,
      new Table({
        name: 'password_reset_tokens',
        columns: [
          this.uuidPk(qr),
          { name: 'userId', type: 'varchar', isNullable: false },
          { name: 'role', type: 'varchar', isNullable: false },
          { name: 'tokenHash', type: 'varchar', isUnique: true, isNullable: false },
          { name: 'expiresAt', type: ts, isNullable: false },
          { name: 'usedAt', type: ts, isNullable: true },
          { name: 'createdAt', type: ts, default: 'CURRENT_TIMESTAMP' },
        ],
      }),
    );
  }

  public async down(qr: QueryRunner): Promise<void> {
    if (await qr.hasTable('password_reset_tokens')) {
      await qr.dropTable('password_reset_tokens', true);
    }
    if (await qr.hasTable('refresh_sessions')) {
      await qr.dropTable('refresh_sessions', true);
    }
  }
}
