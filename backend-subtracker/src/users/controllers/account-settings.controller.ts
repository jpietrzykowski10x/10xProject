import { Body, Controller, Get, Header, Put } from '@nestjs/common';
import { CurrentUser } from '../../shared/decorators/current-user.decorator.js';
import type { AuthUser } from '../../shared/types/auth-user.js';
import type { AccountSettingsResponse } from '../account-settings.types.js';
import { UpdateAccountSettingsDto } from '../dtos/update-account-settings.dto.js';
import { AccountSettingsService } from '../services/account-settings.service.js';

// The preferences of the signed-in account on the account page: the monthly alert summary mail
// (S-21).
@Controller('account/settings')
export class AccountSettingsController {
  constructor(private readonly settings: AccountSettingsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@CurrentUser() user: AuthUser): Promise<AccountSettingsResponse> {
    return this.settings.get(user.id);
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  update(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateAccountSettingsDto,
  ): Promise<AccountSettingsResponse> {
    return this.settings.update(user.id, dto);
  }
}
