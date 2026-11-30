import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, In, Repository } from 'typeorm';
import {
  ACCOUNT_NOT_FOUND_MESSAGE,
  type AccessChangeHook,
  AccountAccessService,
} from '../../auth/services/account-access.service.js';
import {
  containsPattern,
  LIKE_ESCAPE,
} from '../../shared/database/like-pattern.js';
import { POLISH_COLLATION } from '../../shared/database/polish-collation.js';
import { denialOf, withDenial } from '../../shared/logging/denial.js';
import type { AuthUser } from '../../shared/types/auth-user.js';
import type { RoleCode } from '../../shared/types/role-code.js';
import { BudgetService } from '../../subscriptions/services/budget.service.js';
import { SubscriptionsService } from '../../subscriptions/services/subscriptions.service.js';
import { UserRole } from '../../users/entities/user-role.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { type AccessAction, AdminAction } from '../admin-audit.types.js';
import { canManage, visibleRole } from '../admin-rank.js';
import {
  ADMIN_SEARCH_LIMIT,
  AdminStatusFilter,
  type AdminUserDetail,
  type AdminUserSummary,
} from '../admin-user.types.js';
import type { SearchUsersDto } from '../dtos/search-users.dto.js';
import { AdminAuditService } from './admin-audit.service.js';

export const CANNOT_MANAGE_MESSAGE = 'Cannot manage this account';

// The code of the log line for a refused admin action (SafeLoggingExceptionFilter).
export const CANNOT_MANAGE_DENIAL = 'admin_cannot_manage';

// The code of the log line for an action the account's state no longer allows (409), e.g. two
// administrators blocking the same account at once.
export const ADMIN_STATE_CONFLICT_DENIAL = 'admin_state_conflict';

const SEARCH_ALIAS = 'user';

// The active roles of each account, counted as toAuthUser counts them; no row means no role.
async function activeRolesOf(
  manager: EntityManager,
  userIds: string[],
): Promise<Map<string, RoleCode[]>> {
  const roles = new Map<string, RoleCode[]>(userIds.map((id) => [id, []]));
  if (userIds.length === 0) {
    return roles;
  }
  const rows = await manager.getRepository(UserRole).find({
    where: { userId: In(userIds) },
    relations: { role: true },
  });
  for (const row of rows) {
    if (row.role.isActive) {
      roles.get(row.userId)?.push(row.role.code);
    }
  }
  return roles;
}

function toSummary(
  actor: AuthUser,
  user: User,
  roles: RoleCode[],
): AdminUserSummary {
  return {
    id: user.id,
    email: user.email,
    role: visibleRole(roles),
    isActive: user.isActive,
    createdAt: user.createdAt,
    canManage: canManage(actor, { id: user.id, roles }),
  };
}

type AccessChange = (
  userId: string,
  withinTransaction: AccessChangeHook,
) => Promise<User>;

// The administrator's view of other accounts. Every admin may view every account; changing one
// needs a higher rank than its owner's (admin-rank.ts).
@Injectable()
export class AdminUsersService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AdminAuditService,
    private readonly access: AccountAccessService,
    private readonly subscriptions: SubscriptionsService,
    private readonly budget: BudgetService,
  ) {}

  // Accounts whose address contains the fragment literally (`%`, `_` and `\` match only
  // themselves), optionally only the active or blocked ones, in Polish order, at most ADMIN_SEARCH_LIMIT.
  // The roles come from a second query, so the limit counts accounts, not joined rows. Every
  // search leaves a SEARCH row with the length of the fragment, never the fragment itself.
  async search(
    actor: AuthUser,
    { q, status }: SearchUsersDto,
  ): Promise<AdminUserSummary[]> {
    const query = this.users.createQueryBuilder(SEARCH_ALIAS);
    if (q !== undefined && q !== '') {
      query.andWhere(
        `${SEARCH_ALIAS}.email ILIKE :pattern ESCAPE '${LIKE_ESCAPE}'`,
        { pattern: containsPattern(q) },
      );
    }
    if (status !== AdminStatusFilter.ALL) {
      query.andWhere(`${SEARCH_ALIAS}.isActive = :isActive`, {
        isActive: status === AdminStatusFilter.ACTIVE,
      });
    }
    const users = await query
      .orderBy(`${SEARCH_ALIAS}.email COLLATE "${POLISH_COLLATION}"`, 'ASC')
      .limit(ADMIN_SEARCH_LIMIT)
      .getMany();

    const roles = await activeRolesOf(
      this.users.manager,
      users.map((user) => user.id),
    );
    await this.audit.recordOutside({
      action: AdminAction.SEARCH,
      actorId: actor.id,
      targetId: null,
      details: { status, qLength: q?.length ?? 0, results: users.length },
    });
    return users.map((user) =>
      toSummary(actor, user, roles.get(user.id) ?? []),
    );
  }

  // The audit row comes first: when it cannot be written, nothing is read. An account deleted
  // between that row and the reads still answers 404, and the row stays as the attempt.
  async detail(actor: AuthUser, id: string): Promise<AdminUserDetail> {
    if (!(await this.audit.recordView(actor.id, id))) {
      throw new NotFoundException(ACCOUNT_NOT_FOUND_MESSAGE);
    }
    const user = await this.users.findOneBy({ id });
    if (user === null) {
      throw new NotFoundException(ACCOUNT_NOT_FOUND_MESSAGE);
    }
    const [roles, subscriptions, totals, budget] = await Promise.all([
      activeRolesOf(this.users.manager, [id]),
      this.subscriptions.list(id),
      this.subscriptions.totals(id),
      this.budget.get(id),
    ]);
    return {
      user: {
        ...toSummary(actor, user, roles.get(id) ?? []),
        emailVerifiedAt: user.emailVerifiedAt,
      },
      subscriptions,
      totals,
      budget,
    };
  }

  block(actor: AuthUser, id: string): Promise<AdminUserSummary> {
    return this.change(actor, id, AdminAction.BLOCK, (userId, hook) =>
      this.access.block(userId, hook),
    );
  }

  unblock(actor: AuthUser, id: string): Promise<AdminUserSummary> {
    return this.change(actor, id, AdminAction.UNBLOCK, (userId, hook) =>
      this.access.unblock(userId, hook),
    );
  }

  resetSessions(actor: AuthUser, id: string): Promise<AdminUserSummary> {
    return this.change(actor, id, AdminAction.RESET_SESSIONS, (userId, hook) =>
      this.access.resetSessions(userId, hook),
    );
  }

  // The answers come in this order: 404 for an unknown id (AccountAccessService), 403 when the
  // actor does not outrank the account, 409 when its state does not allow the action. The rank is
  // checked before the state, so a refused actor learns nothing about the account. The audit row
  // is written in the action's transaction: a 403 or 409 rolls it back with the change. A rank
  // refusal then leaves a DENIED row of its own, written after the rollback; the same exception
  // goes on, so the answer and the Denials line stay as they were.
  private async change(
    actor: AuthUser,
    id: string,
    action: AccessAction,
    apply: AccessChange,
  ): Promise<AdminUserSummary> {
    let targetRoles: RoleCode[] = [];
    const user = await apply(id, async (manager, locked) => {
      targetRoles =
        (await activeRolesOf(manager, [locked.id])).get(locked.id) ?? [];
      if (!canManage(actor, { id: locked.id, roles: targetRoles })) {
        // The log tells refusing oneself from a rank too low; the response does not.
        throw withDenial(new ForbiddenException(CANNOT_MANAGE_MESSAGE), {
          code: CANNOT_MANAGE_DENIAL,
          ids: {
            actor: actor.id,
            target: locked.id,
            action: action.toLowerCase(),
            why: actor.id === locked.id ? 'self' : 'rank',
          },
        });
      }
      // The id goes to the log line of the mail that reports the change.
      return this.audit.record(manager, {
        action,
        actorId: actor.id,
        targetId: locked.id,
      });
    }).catch(async (error: unknown) => {
      await this.recordRankRefusal(actor, id, action, error);
      if (error instanceof ConflictException) {
        throw withDenial(error, {
          code: ADMIN_STATE_CONFLICT_DENIAL,
          ids: { actor: actor.id, target: id, action: action.toLowerCase() },
        });
      }
      throw error;
    });
    return toSummary(actor, user, targetRoles);
  }

  // A DENIED row for a rank refusal, written after its transaction rolled back; any other error
  // leaves no row. Reads the words of the Denials line, so the row and the line say the same.
  private async recordRankRefusal(
    actor: AuthUser,
    id: string,
    action: AccessAction,
    error: unknown,
  ): Promise<void> {
    const denial = denialOf(error);
    if (denial?.code !== CANNOT_MANAGE_DENIAL) {
      return;
    }
    await this.audit.recordOutside({
      action: AdminAction.DENIED,
      actorId: actor.id,
      targetId: denial.ids?.target ?? id,
      details: {
        action: denial.ids?.action ?? action.toLowerCase(),
        why: denial.ids?.why ?? 'rank',
      },
    });
  }
}
