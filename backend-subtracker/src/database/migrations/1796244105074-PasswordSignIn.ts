import { MigrationInterface, QueryRunner } from 'typeorm';

export class PasswordSignIn1796244105074 implements MigrationInterface {
  name = 'PasswordSignIn1796244105074';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "banned_password" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "password_key" character varying(150) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_cc60c524ee356a340c85ec60bef" UNIQUE ("password_key"), CONSTRAINT "PK_e4f23fb599dd3c611b54687cedb" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD "password_hash" character varying(255)`,
    );
    await queryRunner.query(
      `ALTER TABLE "magic_link_token" ADD "pending_password_hash" character varying(255)`,
    );
    await queryRunner.query(
      `ALTER TABLE "session" ADD "sign_in_method" character varying(10) NOT NULL DEFAULT 'link'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "session" DROP COLUMN "sign_in_method"`,
    );
    await queryRunner.query(
      `ALTER TABLE "magic_link_token" DROP COLUMN "pending_password_hash"`,
    );
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "password_hash"`);
    await queryRunner.query(`DROP TABLE "banned_password"`);
  }
}
