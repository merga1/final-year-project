import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import { getDatabaseUrl } from '../config/env';

// PostgreSQL uses `timestamp`; the local SQLite fallback needs `datetime`.
const timestampType: 'timestamp' | 'datetime' = getDatabaseUrl() ? 'timestamp' : 'datetime';

export type TicketPriority = 'High' | 'Medium' | 'Low';
export type TicketStatus =
  | 'pending'
  | 'open'
  | 'assigned'
  | 'accepted'
  | 'in_progress'
  | 'awaiting_customer'
  | 'resolved'
  | 'closed'
  | 'cancelled';

@Entity('support_tickets')
@Index('IDX_tickets_customer_status', ['customerId', 'status'])
@Index('IDX_tickets_technician_status', ['technicianId', 'status'])
export class SupportTicket {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', nullable: true })
  customerId: string | null;

  @Column({ default: 'Customer' })
  customerName: string;

  @Column({ type: 'text', nullable: true })
  technicianId: string | null;

  @Column({ type: 'text', nullable: true })
  technicianName: string | null;

  @Column({ default: 'SENSOR' })
  type: string;

  @Column({ default: 'General support' })
  issue: string;

  @Column({ nullable: true })
  subject: string;

  @Column({ nullable: true })
  description: string;

  @Column({ default: 'Medium' })
  priority: TicketPriority;

  @Column({ default: 'open' })
  status: TicketStatus;

  @Column({ nullable: true })
  notes: string;

  @Column({ type: 'text', nullable: true })
  progressNotes: string;

  @Column({ type: 'text', nullable: true })
  rejectionReason: string;

  @Column({ type: 'text', nullable: true })
  statusHistory: string;

  @Column({ nullable: true })
  customerAddress: string;

  @Column({ nullable: true })
  deviceId: string;

  @Column({ type: timestampType, nullable: true })
  assignedAt: Date | null;

  @Column({ nullable: true })
  acceptedAt: Date;

  @Column({ nullable: true })
  resolvedAt: Date;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
