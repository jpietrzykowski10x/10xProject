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
