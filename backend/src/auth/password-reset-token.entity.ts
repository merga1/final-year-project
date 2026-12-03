import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

@Entity('password_reset_tokens')
@Index(['userId', 'role'])
export class PasswordResetToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  userId: string;

  @Column()
  role: string;

  @Column({ unique: true })
  tokenHash: string;

  @Column({ type: getTimestampColumnType() })
  expiresAt: Date;

  @Column({ type: getTimestampColumnType(), nullable: true })
  usedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
