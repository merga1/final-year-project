import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { getDatabaseUrl } from '../config/env';

const timestampType: 'timestamp' | 'datetime' = getDatabaseUrl() ? 'timestamp' : 'datetime';

@Entity('idempotency_keys')
@Index('UQ_idempotency_user_scope_key', ['userId', 'scope', 'key'], { unique: true })
export class IdempotencyKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  userId: string;

  @Column()
  scope: string;

  @Column()
  key: string;

  @Column({ type: 'text' })
  responseJson: string;

  @CreateDateColumn({ type: timestampType })
  createdAt: Date;
}
