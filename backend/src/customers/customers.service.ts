import { Injectable, NotFoundException, ConflictException, BadRequestException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, In } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Customer } from './customer.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { Bill } from '../billing/bill.entity';
import { Alert } from '../alerts/alert.entity';
import { DevicesService } from '../devices/devices.service';
import { AuditService } from '../audit/audit.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

export type SafeCustomer = Omit<Customer, 'passwordHash' | 'failedLoginAttempts' | 'lockedUntil'>;

export interface SafeCustomerDetail extends SafeCustomer {
  recentBills: Bill[];
  openTickets: SupportTicket[];
  recentAlerts: Alert[];
}

@Injectable()
export class CustomersService {
  constructor(
    @InjectRepository(Customer)
    private readonly repo: Repository<Customer>,
    @InjectRepository(SupportTicket)
    private readonly ticketRepo: Repository<SupportTicket>,
    private readonly devices: DevicesService,
    @Optional() private readonly audit?: AuditService,
    @Optional() @InjectRepository(Bill) private readonly billRepo?: Repository<Bill>,
    @Optional() @InjectRepository(Alert) private readonly alertRepo?: Repository<Alert>,
  ) {}

  private sanitize(customer: Customer): SafeCustomer {
    const {
      passwordHash: _pw,
      failedLoginAttempts: _attempts,
      lockedUntil: _lockedUntil,
      ...safe
    } = customer as Customer & Record<string, any>;
    return safe as SafeCustomer;
  }

  async findAll(): Promise<SafeCustomer[]> {
    const rows = await this.repo.find({ where: { role: Not('admin') }, order: { createdAt: 'DESC' } });
    return rows.map((r) => this.sanitize(r));
  }

  async findOne(id: string): Promise<SafeCustomer> {
    const customer = await this.repo.findOneBy({ id });
    if (!customer) throw new NotFoundException(`Customer ${id} not found`);
    return this.sanitize(customer);
  }

  /** Returns sanitized customer profile enriched with recent bills, open tickets, and recent meter alerts. */
  async findOneWithDetails(id: string): Promise<SafeCustomerDetail> {
    const safe = await this.findOne(id);
    const [allBills, allTickets, allAlerts] = await Promise.all([
      this.billRepo
        ? this.billRepo.find({ where: { customerId: id }, order: { createdAt: 'DESC' }, take: 5 })
        : Promise.resolve([]),
      this.ticketRepo.find({ where: { customerId: id }, order: { createdAt: 'DESC' }, take: 20 }),
      this.alertRepo && safe.meterId
        ? this.alertRepo.find({ where: { meterId: safe.meterId }, order: { createdAt: 'DESC' }, take: 5 })
        : Promise.resolve([]),
    ]);
    const openTickets = allTickets
      .filter((t) => !['resolved', 'closed', 'cancelled'].includes((t.status ?? '').toLowerCase()))
      .slice(0, 5);
    return {
      ...safe,
      recentBills: allBills.slice(0, 5),
      openTickets,
      recentAlerts: allAlerts.slice(0, 5),
    };
  }

  async findByEmail(email: string): Promise<SafeCustomer | null> {
    const customer = await this.repo.findOneBy({ email: email.trim().toLowerCase() });
    return customer ? this.sanitize(customer) : null;
  }

  /** Internal auth-only lookup returning `passwordHash` and lockout metadata. */
  async findByEmailWithAuth(email: string): Promise<Customer | null> {
    return this.repo
      .createQueryBuilder('c')
      .addSelect('c.passwordHash')
      .where('LOWER(c.email) = :email', { email: email.trim().toLowerCase() })
      .getOne();
  }

  /** Internal auth-only lookup by ID returning `passwordHash`. */
  async findOneWithAuth(id: string): Promise<Customer | null> {
    return this.repo
      .createQueryBuilder('c')
      .addSelect('c.passwordHash')
      .where('c.id = :id', { id })
      .getOne();
  }

  async findByMeterId(meterId: string): Promise<SafeCustomer | null> {
    const customer = await this.repo.findOneBy({ meterId: meterId.trim() });
    return customer ? this.sanitize(customer) : null;
  }

  async create(data: Partial<Customer>): Promise<SafeCustomer> {
    const customer = this.repo.create({ ...data, email: data.email?.trim().toLowerCase() });
    const saved = await this.repo.save(customer);
    await this.audit?.record({
      actor: 'Admin',
      action: 'CUSTOMER_CREATED',
      category: 'CUSTOMER',
      targetEntity: saved.id,
      details: `Created customer account ${saved.email} (category=${saved.category})`,
      status: 'SUCCESS',
    });
    return this.sanitize(saved);
  }

  async updatePasswordHash(id: string, passwordHash: string) {
    await this.findOne(id);
    await this.repo.update(id, { passwordHash });
  }

  async updateLockoutState(id: string, failedLoginAttempts: number, lockedUntil: Date | null) {
    await this.repo.update(id, { failedLoginAttempts, lockedUntil });
  }

  /** Used to roll back a pending self-registration if the request fails. */
  async remove(id: string) {
    await this.findOne(id);
    await this.repo.delete(id);
  }

  async createFromAdmin(dto: CreateCustomerDto): Promise<SafeCustomer> {
    const existing = await this.findByEmail(dto.email);
    if (existing) throw new ConflictException('Email already registered');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const fullName = `${dto.firstName.trim()} ${dto.lastName.trim()}`.trim();

    const customer = this.repo.create({
      firstName: dto.firstName,
      lastName: dto.lastName,
      name: fullName || 'Customer',
      email: dto.email.trim().toLowerCase(),
      passwordHash,
      dateOfBirth: dto.dateOfBirth,
      address: dto.address,
      meterId: dto.meterId?.trim() || undefined,
      zone: dto.zone || 'Zone A',
      category: dto.category?.trim().toLowerCase() || 'residential',
      phone: dto.phone?.trim() || null,
      accountStatus: 'active',
      role: 'customer',
    });

    const saved = await this.repo.save(customer);
    await this.audit?.record({
      actor: 'Admin',
      action: 'CUSTOMER_CREATED',
      category: 'CUSTOMER',
      targetEntity: saved.id,
      details: `Created customer account ${saved.email} (category=${saved.category})`,
      status: 'SUCCESS',
    });
    return this.sanitize(saved);
  }

  async update(id: string, dto: UpdateCustomerDto): Promise<SafeCustomer> {
    const existing = await this.findOne(id);
    const data: Partial<Customer> = { ...dto };
    if (dto.firstName !== undefined || dto.lastName !== undefined) {
      const first = dto.firstName ?? existing.firstName ?? '';
      const last = dto.lastName ?? existing.lastName ?? '';
      data.name = `${first} ${last}`.trim() || existing.name;
    }
    if (dto.email) {
      data.email = dto.email.trim().toLowerCase();
      const taken = await this.findByEmail(data.email);
      if (taken && taken.id !== id) throw new ConflictException('Email already registered');
    }
    if (dto.meterId !== undefined) {
      const newMeterId = dto.meterId.trim();
      if (newMeterId) {
        const device = await this.devices.findByMeterId(newMeterId);
        if (!device) {
          throw new BadRequestException(
            `Water meter ${newMeterId} not found. Register the device first.`,
          );
        }
        const linked = await this.findByMeterId(newMeterId);
        if (linked && linked.id !== id) {
          throw new ConflictException('This water meter is already linked to another account');
        }
        if (existing.meterId && existing.meterId !== newMeterId) {
          await this.devices.unassignCustomer(existing.meterId);
        }
        await this.devices.updateByMeterId(newMeterId, { customerId: id });
        // Linking a meter is the admin's approval action.
        if (dto.accountStatus === undefined) data.accountStatus = 'active';
      } else if (existing.meterId) {
        await this.devices.unassignCustomer(existing.meterId);
      }
      data.meterId = newMeterId || undefined;
    }
    if (Object.keys(data).length) {
      await this.repo.update(id, data);
      await this.audit?.record({
        actor: 'Admin',
        action:
          dto.accountStatus === 'suspended'
            ? 'CUSTOMER_SUSPENDED'
            : dto.meterId !== undefined
              ? 'CUSTOMER_METER_UPDATED'
              : 'CUSTOMER_UPDATED',
        category: 'CUSTOMER',
        targetEntity: id,
        details: `Updated fields: ${Object.keys(data).join(', ')}`,
        status: dto.accountStatus === 'suspended' ? 'WARNING' : 'SUCCESS',
      });
    }
    const updated = await this.findOne(id);

    // Close only legacy registration-approval tickets.
    // Water Meter Requests stay open until the customer approves installation.
    if (updated.accountStatus === 'active') {
      try {
        const pendingTickets = await this.ticketRepo.find({
          where: {
            customerId: id,
            status: In(['pending', 'open', 'assigned'] as any),
          },
        });
        const now = new Date();
        for (const ticket of pendingTickets) {
          const isRegistration =
            ticket.type === 'New Customer Registration' ||
            ticket.issue?.toLowerCase().includes('registration approval') ||
            ticket.description?.toLowerCase().includes('awaiting administrator approval');
          if (!isRegistration) continue;

          ticket.status = 'resolved';
          ticket.resolvedAt = now;
          ticket.notes = 'Registration ticket closed (accounts no longer require approval)';
          let historyArr: any[] = [];
          try {
            if (ticket.statusHistory) historyArr = JSON.parse(ticket.statusHistory);
            if (!Array.isArray(historyArr)) historyArr = [{ entry: ticket.statusHistory }];
          } catch {
            historyArr = [];
          }
          historyArr.push({
            status: 'resolved',
            at: now.toISOString(),
            note: 'Registration closed',
          });
          ticket.statusHistory = JSON.stringify(historyArr);
          await this.ticketRepo.save(ticket);
        }
      } catch (ticketErr) {
        console.warn('Could not auto-resolve legacy registration tickets:', ticketErr);
      }
    }

    return updated;
  }

  count() {
    return this.repo.count({ where: { role: Not('admin') } });
  }

  countByStatus(status: string) {
    return this.repo.countBy({ role: Not('admin'), accountStatus: status as any });
  }
}
