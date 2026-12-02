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
import {
  PASSWORD_HASH_MAX_LENGTH,
  User,
} from '../../users/entities/user.entity.js';

// Single-use. Holds only the sha256 of the token, which lives in the mail.
@Entity('magic_link_token')
export class MagicLinkToken {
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
  @Index('IDX_magic_link_token_expires_at')
  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  // The hash of a password chosen at registration, waiting for this very link to be used. Loaded
  // only by a query that asks for it (addSelect), so it is undefined everywhere else.
  @Column({
    name: 'pending_password_hash',
    type: 'varchar',
    length: PASSWORD_HASH_MAX_LENGTH,
    nullable: true,
    select: false,
  })
  pendingPasswordHash?: string | null;
}
