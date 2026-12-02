import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../shared/decorators/current-user.decorator.js';
import { Public } from '../../shared/decorators/public.decorator.js';
import { DenialLog } from '../../shared/logging/denial-log.js';
import type { AuthUser } from '../../shared/types/auth-user.js';
import { DeleteAccountDto } from '../dtos/delete-account.dto.js';
import { PasswordSignInDto } from '../dtos/password-sign-in.dto.js';
import { RegisterDto } from '../dtos/register.dto.js';
import { RequestLinkDto } from '../dtos/request-link.dto.js';
import { VerifyDto } from '../dtos/verify.dto.js';
import { AccountDeletionService } from '../services/account-deletion.service.js';
import { AuthService } from '../services/auth.service.js';
import { SessionService } from '../services/session.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly accountDeletion: AccountDeletionService,
    private readonly denials: DenialLog,
  ) {}

  // Answers the same whether or not the address has an account; only a blocked account gets a 403
  // with the contact address (AccountBlockedException). A banned password gets a 400 whatever the
  // address (PasswordBannedException).
  @Public()
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  register(@Body() dto: RegisterDto): Promise<void> {
    return this.auth.register(dto.email, dto.password);
  }

  // Answers the same whether or not the address has an account; only a blocked account gets a 403
  // with the contact address, and a mail about the block.
  @Public()
  @Post('request-link')
  @HttpCode(HttpStatus.ACCEPTED)
  requestLink(@Body() dto: RequestLinkDto): Promise<void> {
    return this.auth.requestLink(dto.email);
  }

  // The only route that consumes a token: mail scanners open the link with GET. A blocked account
  // gets the same 403 as above, and its token stays unused.
  @Public()
  @Post('verify')
  @HttpCode(HttpStatus.OK)
  async verify(
    @Body() dto: VerifyDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthUser> {
    const { user, sessionToken } = await this.auth.verify(
      dto.token,
      request.headers['user-agent'] ?? null,
    );
    this.sessions.setCookie(response, sessionToken);
    return user;
  }

  // Any wrong pair gets the same 401, whether or not the address has an account. Only the right
  // password of a blocked account gets the 403 with the contact address.
  @Public()
  @Post('sign-in')
  @HttpCode(HttpStatus.OK)
  async signIn(
    @Body() dto: PasswordSignInDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthUser> {
    const { user, sessionToken } = await this.auth.signIn(
      dto.email,
      dto.password,
      request.headers['user-agent'] ?? null,
    );
    this.sessions.setCookie(response, sessionToken);
    return user;
  }

  // For the frontend's routing decisions. A signed-out visitor is a normal case there, and a 401
  // would appear as an error in the browser console on every public page.
  @Public()
  @Get('session')
  @Header('Cache-Control', 'no-store')
  async session(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ user: AuthUser | null }> {
    const result = await this.sessions.check(request);
    if ('user' in result) {
      return { user: result.user };
    }
    // A cookie that was sent but refused is a signal (L-N2): a regression that signs everyone out
    // leaves denial lines and, for session_unknown from 20 in 10 minutes, an operator alert. No
    // cookie at all is the normal visit of a guest and leaves nothing. The refused cookie is
    // cleared, so the same browser does not repeat the denial on every visit. The answer stays
    // `user: null` either way.
    // The clearing Set-Cookie takes effect only on a call from the browser: when the SSR guestGuard
    // forwards the cookie, this answer goes to the SSR server, not to the browser, so the browser's
    // own next call clears it. Accepted race: an answer to a call with an old cookie that arrives
    // after another tab has just signed in clears the new cookie too; the cost is one extra sign-in.
    if (result.reason !== 'session_missing') {
      this.sessions.clearCookie(response);
      this.denials.record(
        {
          code: result.reason,
          ids:
            result.sessionId === undefined
              ? undefined
              : { session: result.sessionId },
        },
        request,
        HttpStatus.OK,
      );
    }
    return { user: null };
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }

  // Public and idempotent: a session that has already ended is what signing out asks for, not an
  // error. It can only end the session whose token the request carries.
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const token = this.sessions.readToken(request);
    if (token !== undefined) {
      await this.sessions.revoke(token);
    }
    this.sessions.clearCookie(response);
  }

  // Deletes the signed-in account at once; the body repeats its address as a confirmation. The
  // account's sessions go with it, so only the cookie is left to clear.
  @Post('delete-account')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAccount(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.accountDeletion.delete(user.id, dto.email);
    this.sessions.clearCookie(response);
  }
}
