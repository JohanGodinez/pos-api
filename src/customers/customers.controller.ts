import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { SalesPolicy } from '../auth/access.policy.js';
import type { AuthUser } from '../auth/auth.types.js';
import { uuidSchema } from '../catalog/catalog.schema.js';
import {
  createCustomerSchema,
  listCustomerSalesQuerySchema,
  listCustomersQuerySchema,
  registerCustomerPaymentSchema,
  updateCustomerSchema,
  type CreateCustomer,
  type ListCustomerSalesQuery,
  type ListCustomersQuery,
  type RegisterCustomerPayment,
  type UpdateCustomer,
} from './customers.schema.js';
import { CustomersService } from './customers.service.js';
import type {
  CustomerCreditLedgerDto,
  CustomerDto,
  CustomerSalesHistoryDto,
  RegisterCustomerPaymentResult,
} from './customers.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Can(SalesPolicy, 'readDiscountPolicy')
  @Get()
  list(@Query({ schema: listCustomersQuerySchema }) query: ListCustomersQuery): Promise<CustomerDto[]> {
    return this.customers.list(query);
  }

  @Can(SalesPolicy, 'readDiscountPolicy')
  @Get(':id')
  findOne(@Param('id', { schema: uuidSchema }) id: string): Promise<CustomerDto> {
    return this.customers.findOne(id);
  }

  @Can(SalesPolicy, 'readDiscountPolicy')
  @Get(':id/sales')
  listSales(
    @Param('id', { schema: uuidSchema }) id: string,
    @Query({ schema: listCustomerSalesQuerySchema }) query: ListCustomerSalesQuery,
  ): Promise<CustomerSalesHistoryDto> {
    return this.customers.listSales(id, query.limit);
  }

  @Can(SalesPolicy, 'readDiscountPolicy')
  @Get(':id/credit-movements')
  listCreditMovements(
    @Param('id', { schema: uuidSchema }) id: string,
    @Query({ schema: listCustomerSalesQuerySchema }) query: ListCustomerSalesQuery,
  ): Promise<CustomerCreditLedgerDto> {
    return this.customers.listCreditMovements(id, query.limit);
  }

  @Can(SalesPolicy, 'create')
  @Post(':id/payments')
  registerPayment(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: registerCustomerPaymentSchema }) body: RegisterCustomerPayment,
    @CurrentUser() user?: AuthUser,
  ): Promise<RegisterCustomerPaymentResult> {
    return user
      ? this.customers.registerPayment(id, body, user)
      : this.customers.registerPayment(id, body);
  }

  @Can(SalesPolicy, 'create')
  @Post()
  create(@Body({ schema: createCustomerSchema }) body: CreateCustomer): Promise<CustomerDto> {
    return this.customers.create(body);
  }

  @Can(SalesPolicy, 'create')
  @Patch(':id')
  update(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateCustomerSchema }) body: UpdateCustomer,
  ): Promise<CustomerDto> {
    return this.customers.update(id, body);
  }
}
