import { MigrationInterface, QueryRunner } from 'typeorm';

export class JobRunAlertSent1795778504657 implements MigrationInterface {
  name = 'JobRunAlertSent1795778504657';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "job_run" ADD "alert_sent" boolean`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "job_run" DROP COLUMN "alert_sent"`);
  }
}
