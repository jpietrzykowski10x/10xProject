import { MigrationInterface, QueryRunner } from 'typeorm';

export class BudgetAlertThresholds1796152686193 implements MigrationInterface {
  name = 'BudgetAlertThresholds1796152686193';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "budget_settings" ADD "budget_warning_percent" numeric(5,2) NOT NULL DEFAULT '80'`,
    );
    await queryRunner.query(
      `ALTER TABLE "budget_settings" ADD "budget_alarm_percent" numeric(5,2) NOT NULL DEFAULT '100'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "budget_settings" DROP COLUMN "budget_alarm_percent"`,
    );
    await queryRunner.query(
      `ALTER TABLE "budget_settings" DROP COLUMN "budget_warning_percent"`,
    );
  }
}
