import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccountSettingsController } from './controllers/account-settings.controller.js';
import { Role } from './entities/role.entity.js';
import { UserRole } from './entities/user-role.entity.js';
import { User } from './entities/user.entity.js';
import { AccountSettingsService } from './services/account-settings.service.js';
import { RolesSeeder } from './services/roles-seeder.js';

@Module({
  imports: [TypeOrmModule.forFeature([User, Role, UserRole])],
  controllers: [AccountSettingsController],
  providers: [RolesSeeder, AccountSettingsService],
})
export class UsersModule {}
