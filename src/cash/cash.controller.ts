import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { CashPolicy } from '../auth/access.policy.js';
import { uuidSchema } from '../catalog/catalog.schema.js';
import {
  closeCashSessionSchema,
  createCashMovementSchema,
  currentCashSessionQuerySchema,
  listCashSessionsQuerySchema,
  openCashSessionSchema,
  type CloseCashSession,
  type CreateCashMovement,
  type CurrentCashSessionQuery,
  type ListCashSessionsQuery,
  type OpenCashSession,
} from './cash.schema.js';
import { CashService } from './cash.service.js';
import type { CashMovementDto, CashSessionDetail, CashSessionSummary } from './cash.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('cash-sessions')
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Can(CashPolicy, 'create')
  @Post('open')
  open(@Body({ schema: openCashSessionSchema }) body: OpenCashSession): Promise<CashSessionDetail> {
    return this.cash.open(body);
  }

  @Can(CashPolicy, 'read')
  @Get('current')
  getCurrent(
    @Query({ schema: currentCashSessionQuerySchema }) query: CurrentCashSessionQuery,
  ): Promise<CashSessionDetail> {
    return this.cash.getCurrent(query);
  }

  @Can(CashPolicy, 'read')
  @Get()
  list(@Query({ schema: listCashSessionsQuerySchema }) query: ListCashSessionsQuery): Promise<CashSessionSummary[]> {
    return this.cash.list(query);
  }

  @Can(CashPolicy, 'read')
  @Get(':id')
  findOne(@Param('id', { schema: uuidSchema }) id: string): Promise<CashSessionDetail> {
    return this.cash.findOne(id);
  }

  @Can(CashPolicy, 'create')
  @Post(':id/movements')
  addMovement(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: createCashMovementSchema }) body: CreateCashMovement,
  ): Promise<CashMovementDto> {
    return this.cash.addMovement(id, body);
  }

  @Can(CashPolicy, 'update')
  @Post(':id/close')
  @HttpCode(200)
  close(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: closeCashSessionSchema }) body: CloseCashSession,
  ): Promise<CashSessionDetail> {
    return this.cash.close(id, body);
  }
}
