import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../shared/decorators/current-user.decorator.js';
import { uuidParam } from '../../shared/validation/uuid-param.js';
import type { AuthUser } from '../../shared/types/auth-user.js';
import { BudgetForecastDto } from '../dtos/budget-forecast.dto.js';
import { CreateSubscriptionDto } from '../dtos/create-subscription.dto.js';
import { ListSubscriptionsDto } from '../dtos/list-subscriptions.dto.js';
import { SubscriptionsService } from '../services/subscriptions.service.js';
import type {
  BudgetForecastResponse,
  CostTotalsResponse,
  SubscriptionPageResponse,
  SubscriptionResponse,
} from '../subscription.types.js';

@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  // 400 for an unknown sort or status, a category that is not a UUID, a page below 1, a page size
  // outside 1–100 and any other parameter.
  @Get()
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListSubscriptionsDto,
  ): Promise<SubscriptionPageResponse> {
    return this.subscriptions.page(user.id, query);
  }

  // A static path, declared before the routes with :id.
  @Get('totals')
  @Header('Cache-Control', 'no-store')
  totals(@CurrentUser() user: AuthUser): Promise<CostTotalsResponse> {
    return this.subscriptions.totals(user.id);
  }

  // S-19: the limits after the save the form describes; nothing is written. A static path, before
  // the routes with :id. 400 for a field a save would refuse and for any other parameter.
  @Get('forecast')
  @Header('Cache-Control', 'no-store')
  forecast(
    @CurrentUser() user: AuthUser,
    @Query() query: BudgetForecastDto,
  ): Promise<BudgetForecastResponse> {
    return this.subscriptions.forecast(user.id, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSubscriptionDto,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.create(user.id, dto);
  }

  // uuidParam answers 400 for an id that is not a UUID before it reaches the query.
  @Put(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
    @Body() dto: CreateSubscriptionDto,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
  ): Promise<void> {
    return this.subscriptions.remove(user.id, id);
  }

  // Actions without a body: 404 for another account's or an unknown id, 409 when the status does
  // not allow the action.
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.cancel(user.id, id);
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  resume(
    @CurrentUser() user: AuthUser,
    @Param('id', uuidParam()) id: string,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.resume(user.id, id);
  }
}
