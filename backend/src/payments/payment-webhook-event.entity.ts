import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type WebhookProcessingStatus =
  | 'processed'
  | 'duplicate'
  | 'rejected_signature'
  | 'amount_mismatch'
  | 'ignored'
  | 'failed';

@Entity('payment_webhook_events')
@Index('UQ_payment_webhook_event_key', ['provider', 'eventKey'], { unique: true })
@Index('IDX_payment_webhook_tx_ref', ['txRef'])
export class PaymentWebhookEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 24, default: 'chapa' })
  provider: string;

  @Column({ type: 'varchar', length: 160 })
  eventKey: string;

  @Column({ type: 'varchar', length: 96, nullable: true })
  txRef: string | null;

  @Column({ default: false })
  signatureValid: boolean;

  @Column({ type: 'simple-json', nullable: true })
  rawPayload: Record<string, any> | null;

  @Column({ type: 'varchar', length: 32, default: 'processed' })
  processingStatus: WebhookProcessingStatus;

  @Column({ type: getTimestampColumnType(), nullable: true })
  processedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
