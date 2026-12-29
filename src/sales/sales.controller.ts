import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { SalesPolicy } from '../auth/access.policy.js';
import type { AuthUser } from '../auth/auth.types.js';
import { uuidSchema } from '../catalog/catalog.schema.js';
import {
  createSaleReturnSchema,
  createSaleSchema,
  listSalesQuerySchema,
  voidSaleSchema,
  type CreateSale,
  type CreateSaleReturn,
  type ListSalesQuery,
  type VoidSale,
} from './sales.schema.js';
import { SalesService } from './sales.service.js';
import type {
  CreateSaleResult,
  DiscountPolicyDto,
  SaleDto,
  SaleReturnDto,
  SaleSummaryDto,
} from './sales.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Can(SalesPolicy, 'read')
  @Get()
  list(@Query({ schema: listSalesQuerySchema }) query: ListSalesQuery): Promise<SaleSummaryDto[]> {
    return this.sales.list(query);
  }

  @Can(SalesPolicy, 'readDiscountPolicy')
  @Get('discount-policy')
  discountPolicy(@CurrentUser() user: AuthUser): DiscountPolicyDto {
    return this.sales.getDiscountPolicy(user.roles);
  }

  @Can(SalesPolicy, 'read')
  @Get(':id')
  findOne(@Param('id', { schema: uuidSchema }) id: string): Promise<SaleDto> {
    return this.sales.findOne(id);
  }

  @Can(SalesPolicy, 'create')
  @Post()
  create(
    @Body({ schema: createSaleSchema }) body: CreateSale,
    @CurrentUser() user: AuthUser,
  ): Promise<CreateSaleResult> {
    return this.sales.create(body, user.roles);
  }

  @Can(SalesPolicy, 'void')
  @Post(':id/void')
  @HttpCode(200)
  void(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: voidSaleSchema }) body: VoidSale,
    @CurrentUser() user?: AuthUser,
  ): Promise<SaleDto> {
    return user ? this.sales.void(id, body, user) : this.sales.void(id, body);
  }

  @Can(SalesPolicy, 'read')
  @Get(':id/returns')
  listReturns(@Param('id', { schema: uuidSchema }) id: string): Promise<SaleReturnDto[]> {
    return this.sales.listReturns(id);
  }

  @Can(SalesPolicy, 'void')
  @Post(':id/returns')
  createReturn(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: createSaleReturnSchema }) body: CreateSaleReturn,
    @CurrentUser() user?: AuthUser,
  ): Promise<SaleReturnDto> {
    return user ? this.sales.createReturn(id, body, user) : this.sales.createReturn(id, body);
  }
}
