import { Injectable, NotFoundException, ConflictException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Technician } from './technician.entity';
import { AuditService } from '../audit/audit.service';
import { CreateTechnicianDto } from './dto/create-technician.dto';
import { UpdateTechnicianDto } from './dto/update-technician.dto';
import * as bcrypt from 'bcrypt';

export type SafeTechnician = Omit<Technician, 'passwordHash' | 'failedLoginAttempts' | 'lockedUntil'>;

@Injectable()
export class TechniciansService {
  constructor(
    @InjectRepository(Technician)
    private readonly repo: Repository<Technician>,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private sanitize(technician: Technician): SafeTechnician {
    const {
      passwordHash: _pw,
      failedLoginAttempts: _attempts,
      lockedUntil: _lockedUntil,
      ...safe
    } = technician as Technician & Record<string, any>;
    return safe as SafeTechnician;
  }

  async findAll(): Promise<SafeTechnician[]> {
    const rows = await this.repo.find({ order: { createdAt: 'DESC' } });
    return rows.map((r) => this.sanitize(r));
  }

  async findByEmail(email: string): Promise<SafeTechnician | null> {
    const tech = await this.repo.findOneBy({ email: email.trim().toLowerCase() });
    return tech ? this.sanitize(tech) : null;
  }

  /** Internal auth-only lookup returning `passwordHash` and lockout state. */
  async findByEmailWithAuth(email: string): Promise<Technician | null> {
    return this.repo
      .createQueryBuilder('t')
      .addSelect('t.passwordHash')
      .where('LOWER(t.email) = :email', { email: email.trim().toLowerCase() })
      .getOne();
  }

  /** Internal auth-only lookup by ID returning `passwordHash`. */
  async findOneWithAuth(id: string): Promise<Technician | null> {
    return this.repo
      .createQueryBuilder('t')
      .addSelect('t.passwordHash')
      .where('t.id = :id', { id })
      .getOne();
  }

  async findOne(id: string): Promise<SafeTechnician> {
    const tech = await this.repo.findOneBy({ id });
    if (!tech) throw new NotFoundException(`Technician ${id} not found`);
    return this.sanitize(tech);
  }

  async create(dto: CreateTechnicianDto): Promise<SafeTechnician> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.findByEmail(email);
    if (existing) {
      throw new ConflictException('A technician with this email address already exists');
    }

    const tech = this.repo.create({
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      name: `${dto.firstName.trim()} ${dto.lastName.trim()}`.trim() || 'Technician',
      email,
      passwordHash: await bcrypt.hash(dto.password, 10),
      phone: dto.phone,
      hireDate: dto.hireDate,
      address: dto.address,
      specialization: dto.specialization || 'No specialization',
      qualifications: dto.qualifications,
      zone: dto.zone || 'Zone A',
      status: 'on_duty',
      accountStatus: 'active',
      currentJobCount: 0,
      completedRepairs: 0,
      mustChangePassword: true,
    });
    const saved = await this.repo.save(tech);
    await this.audit?.record({
      actor: 'Admin',
      action: 'TECHNICIAN_CREATED',
      category: 'TECHNICIAN',
      targetEntity: saved.id,
      details: `Provisioned technician ${saved.email} (${saved.zone})`,
      status: 'SUCCESS',
    });
    return this.sanitize(saved);
  }

  /** Admin edits from the dashboard (validated fields only; password is re-hashed). */
  async updateFromAdmin(id: string, dto: UpdateTechnicianDto): Promise<SafeTechnician> {
    const { password, ...rest } = dto;
    const data: Partial<Technician> = { ...rest };
    if (password) {
      data.passwordHash = await bcrypt.hash(password, 10);
      // When an admin resets the password the technician must change it on next login.
      data.mustChangePassword = true;
    }
    const updated = await this.update(id, data);
    await this.audit?.record({
      actor: 'Admin',
      action: password ? 'TECHNICIAN_PASSWORD_RESET' : 'TECHNICIAN_UPDATED',
      category: 'TECHNICIAN',
      targetEntity: id,
      details: `Admin updated technician (${Object.keys(rest).join(', ') || 'password reset'})`,
      status: 'SUCCESS',
    });
    return updated;
  }

  /** Internal update (also used by the ticket workflow for job counters). */
  async update(id: string, data: Partial<Technician>): Promise<SafeTechnician> {
    const existing = await this.findOne(id);
    if (data.firstName || data.lastName) {
      const first = data.firstName ?? existing.firstName ?? '';
      const last = data.lastName ?? existing.lastName ?? '';
      data.name = `${first} ${last}`.trim() || existing.name;
    }
    if (Object.keys(data).length) await this.repo.update(id, data);
    return this.findOne(id);
  }

  async findTop(limit = 5): Promise<SafeTechnician[]> {
    const rows = await this.repo.find({
      order: { completedRepairs: 'DESC' },
      take: limit,
    });
    return rows.map((r) => this.sanitize(r));
  }

  count() {
    return this.repo.count();
  }

  countByStatus(status: string) {
    return this.repo.countBy({ status: status as any });
  }

  async updatePassword(id: string, passwordHash: string) {
    await this.findOne(id);
    await this.repo.update(id, { passwordHash, mustChangePassword: false });
  }

  async updateLockoutState(id: string, failedLoginAttempts: number, lockedUntil: Date | null) {
    await this.repo.update(id, { failedLoginAttempts, lockedUntil });
  }
}
