import { MigrationInterface, QueryRunner } from 'typeorm';

export class AlertSummaryEmails1796197430024 implements MigrationInterface {
  name = 'AlertSummaryEmails1796197430024';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" ADD "alert_summary_emails" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" ADD "alert_summary_sent_for" date`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN "alert_summary_sent_for"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user" DROP COLUMN "alert_summary_emails"`,
    );
  }
}
