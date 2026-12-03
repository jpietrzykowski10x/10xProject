import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { UserRole } from './user-role.entity.js';

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_HASH_MAX_LENGTH = 255;

@Entity('user')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Always stored through normalizeEmail().
  @Column({ type: 'varchar', length: EMAIL_MAX_LENGTH, unique: true })
  email: string;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  // The PHC string of hashPassword(), null for an account without a password. Loaded only by a query
  // that asks for it (addSelect), so it is undefined everywhere else.
  @Column({
    name: 'password_hash',
    type: 'varchar',
    length: PASSWORD_HASH_MAX_LENGTH,
    nullable: true,
    select: false,
  })
  passwordHash?: string | null;

  // Password attempts since password_attempts_since that have not been followed by a success. These
  // three change only through PasswordAttemptsService and are loaded only by a query that asks.
  @Column({
    name: 'failed_password_attempts',
    type: 'smallint',
    default: 0,
    select: false,
  })
  failedPasswordAttempts?: number;

  // When the first counted attempt was made.
  @Column({
    name: 'password_attempts_since',
    type: 'timestamptz',
    nullable: true,
    select: false,
  })
  passwordAttemptsSince?: Date | null;

  // Signing in with the password is locked; links and sessions still work. Never ends by itself.
  @Column({
    name: 'password_locked',
    type: 'boolean',
    default: false,
    select: false,
  })
  passwordLocked?: boolean;

  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt: Date | null;

  @Column({ name: 'consents_accepted_at', type: 'timestamptz' })
  consentsAcceptedAt: Date;

  @Column({ name: 'privacy_policy_version', type: 'varchar', length: 20 })
  privacyPolicyVersion: string;

  // The monthly summary of active alerts (S-21); on for every account until it turns it off.
  @Column({ name: 'alert_summary_emails', type: 'boolean', default: true })
  alertSummaryEmails: boolean;

  // The first day of the month (YYYY-MM-01 in APP_TIME_ZONE) the summary job last handled this
  // account for; null before its first month.
  @Column({ name: 'alert_summary_sent_for', type: 'date', nullable: true })
  alertSummarySentFor: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @OneToMany(() => UserRole, (userRole) => userRole.user)
  userRoles: Relation<UserRole[]>;
}
