import { MigrationInterface, QueryRunner } from 'typeorm';

export class PasswordLockout1796326800213 implements MigrationInterface {
  name = 'PasswordLockout1796326800213';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" ADD "failed_password_attempts" smallint NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD "password_attempts_since" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD "password_locked" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "password_locked"`);
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN "password_attempts_since"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN "failed_password_attempts"`,
    );
  }
}
