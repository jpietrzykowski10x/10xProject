import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

export const SESSION_USER_AGENT_MAX_LENGTH = 500;

export type SignInMethod = 'link' | 'password';

// One row per device. Holds only the sha256 of the token, which lives in the cookie.
@Entity('session')
export class Session {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: Relation<User>;

  @Column({ name: 'token_hash', type: 'varchar', length: 64, unique: true })
  tokenHash: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  // Indexed: the cleanup job deletes by it.
  @Index('IDX_session_expires_at')
  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  // Indexed: the cleanup job deletes by it.
  @Index('IDX_session_revoked_at')
  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({
    name: 'user_agent',
    type: 'varchar',
    length: SESSION_USER_AGENT_MAX_LENGTH,
    nullable: true,
  })
  userAgent: string | null;

  // How the session was started.
  @Column({
    name: 'sign_in_method',
    type: 'varchar',
    length: 10,
    default: 'link',
  })
  signInMethod: SignInMethod;
}
