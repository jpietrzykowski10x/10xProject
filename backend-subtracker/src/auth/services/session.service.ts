import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { parseCookie } from 'cookie';
import type { CookieOptions, Request, Response } from 'express';
import { type EntityManager, IsNull, Repository } from 'typeorm';
import { type EnvConfig, envFromConfig } from '../../config/env.js';
import type { AuthUser } from '../../shared/types/auth-user.js';
import type { User } from '../../users/entities/user.entity.js';
import type { SessionRejection } from '../auth-denials.js';
import { SESSION_COOKIE_NAME, SESSION_TTL } from '../auth.constants.js';
import {
  Session,
  SESSION_USER_AGENT_MAX_LENGTH,
  type SignInMethod,
} from '../entities/session.entity.js';

const SESSION_TOKEN_BYTES = 32;

// A random high-entropy token does not need a slow hash.
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Expects user.userRoles with their roles loaded. Only active roles count towards permissions.
export function toAuthUser(user: User): AuthUser {
  return {
    id: user.id,
    email: user.email,
    roles: user.userRoles
      .filter((userRole) => userRole.role.isActive)
      .map((userRole) => userRole.role.code),
  };
}

export type SessionCheck =
  { user: AuthUser } | { reason: SessionRejection; sessionId?: string };

// Revoked before expired before an inactive account: a session signed out of stays signed out
// whatever happened later.
function rejectionOf(session: Session): SessionRejection | null {
  if (session.revokedAt !== null) {
    return 'session_revoked';
  }
  if (session.expiresAt.getTime() <= Date.now()) {
    return 'session_expired';
  }
  if (!session.user.isActive) {
    return 'session_inactive';
  }
  return null;
}

@Injectable()
export class SessionService {
  private readonly cookieOptions: CookieOptions;

  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    config: ConfigService<EnvConfig, true>,
  ) {
    const env = envFromConfig(config);
    this.cookieOptions = {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: env.MODE === 'PROD',
      domain: env.SESSION_COOKIE_DOMAIN,
    };
  }

  // Returns the raw token, which exists only here and in the cookie. The expiry is fixed at
  // creation and never extended. Pass `manager` to create the session inside a transaction.
  async create(
    userId: string,
    userAgent: string | null,
    signInMethod: SignInMethod,
    manager: EntityManager = this.sessions.manager,
  ): Promise<string> {
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
    await manager.getRepository(Session).insert({
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_TTL),
      userAgent: userAgent?.slice(0, SESSION_USER_AGENT_MAX_LENGTH) ?? null,
      signInMethod,
    });
    return token;
  }

  readToken(request: Request): string | undefined {
    const header = request.headers.cookie;
    return header === undefined
      ? undefined
      : parseCookie(header)[SESSION_COOKIE_NAME];
  }

  // The user behind the request's cookie, or why there is none, with the session's id when the
  // session exists (never its token).
  async check(request: Request): Promise<SessionCheck> {
    const token = this.readToken(request);
    if (token === undefined) {
      return { reason: 'session_missing' };
    }
    const session = await this.sessions.findOne({
      where: { tokenHash: hashToken(token) },
      relations: { user: { userRoles: { role: true } } },
    });
    if (session === null) {
      return { reason: 'session_unknown' };
    }
    const reason = rejectionOf(session);
    return reason === null
      ? { user: toAuthUser(session.user) }
      : { reason, sessionId: session.id };
  }

  // The user behind the request's cookie, or null without a valid session.
  async authenticate(request: Request): Promise<AuthUser | null> {
    const result = await this.check(request);
    return 'user' in result ? result.user : null;
  }

  async revoke(token: string): Promise<void> {
    await this.sessions.update(
      { tokenHash: hashToken(token), revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
  }

  setCookie(response: Response, token: string): void {
    response.cookie(SESSION_COOKIE_NAME, token, {
      ...this.cookieOptions,
      maxAge: SESSION_TTL,
    });
  }

  clearCookie(response: Response): void {
    response.clearCookie(SESSION_COOKIE_NAME, this.cookieOptions);
  }
}
