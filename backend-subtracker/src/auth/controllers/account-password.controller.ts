import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Put,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccountPasswordResponse } from '../account-password.types.js';
import { SetPasswordDto } from '../dtos/set-password.dto.js';
import { AccountPasswordService } from '../services/account-password.service.js';

// The password of the signed-in account (S-22). Outside /auth/, so the frontend turns a 401 into a
// redirect to the sign-in page. There is no way to remove a password, on purpose.
@Controller('account/password')
export class AccountPasswordController {
  constructor(private readonly passwords: AccountPasswordService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Req() request: Request): Promise<AccountPasswordResponse> {
    return this.passwords.get(request);
  }

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  set(@Req() request: Request, @Body() dto: SetPasswordDto): Promise<void> {
    return this.passwords.set(request, dto.newPassword, dto.currentPassword);
  }
}
