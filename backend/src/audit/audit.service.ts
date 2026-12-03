import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditLog } from './audit-log.entity';

export interface AuditEntryInput {
  actor: string;
  action: string;
  category: string;
  targetEntity: string;
  details: string;
  status?: 'SUCCESS' | 'FAILED' | 'WARNING';
  ipAddress?: string;
}

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly auditRepo: Repository<AuditLog>,
  ) {}

  findAll(limit = 100): Promise<AuditLog[]> {
    return this.auditRepo.find({ order: { createdAt: 'DESC' }, take: limit });
  }

  create(data: Partial<AuditLog>): Promise<AuditLog> {
    return this.auditRepo.save(this.auditRepo.create(data));
  }

  async record(entry: AuditEntryInput): Promise<AuditLog | null> {
    try {
      return await this.create({
        actor: entry.actor || 'System',
        action: entry.action,
        category: entry.category,
        targetEntity: entry.targetEntity,
        details: entry.details,
        status: entry.status ?? 'SUCCESS',
        ipAddress: entry.ipAddress,
      });
    } catch {
      return null;
    }
  }
}
