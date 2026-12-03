import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

// Wide enough for a 50-character password whose letters grow when lowercased.
export const PASSWORD_KEY_MAX_LENGTH = 150;

// A popular password nobody may set. The operator extends the list with the banned-password:*
// scripts.
@Entity('banned_password')
export class BannedPassword {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Always made by toPasswordKey(). A password is banned when its whole key is on the list.
  @Column({
    name: 'password_key',
    type: 'varchar',
    length: PASSWORD_KEY_MAX_LENGTH,
    unique: true,
  })
  passwordKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
