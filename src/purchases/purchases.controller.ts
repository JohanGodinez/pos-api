import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { InventoryPolicy } from '../auth/access.policy.js';
import type { AuthUser } from '../auth/auth.types.js';
import { uuidSchema } from '../catalog/catalog.schema.js';
import {
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  createSupplierSchema,
  listPurchaseOrdersQuerySchema,
  listSuppliersQuerySchema,
  receivePurchaseOrderSchema,
  updateSupplierSchema,
  type CancelPurchaseOrder,
  type CreatePurchaseOrder,
  type CreateSupplier,
  type ListPurchaseOrdersQuery,
  type ListSuppliersQuery,
  type ReceivePurchaseOrder,
  type UpdateSupplier,
} from './purchases.schema.js';
import { PurchasesService } from './purchases.service.js';
import type { PurchaseOrderDto, SupplierDto } from './purchases.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Can(InventoryPolicy, 'readMovements')
  @Get('suppliers')
  listSuppliers(@Query({ schema: listSuppliersQuerySchema }) query: ListSuppliersQuery): Promise<SupplierDto[]> {
    return this.purchases.listSuppliers(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('suppliers/:id')
  findSupplier(@Param('id', { schema: uuidSchema }) id: string): Promise<SupplierDto> {
    return this.purchases.findSupplier(id);
  }

  @Can(InventoryPolicy, 'create')
  @Post('suppliers')
  createSupplier(@Body({ schema: createSupplierSchema }) body: CreateSupplier): Promise<SupplierDto> {
    return this.purchases.createSupplier(body);
  }

  @Can(InventoryPolicy, 'create')
  @Patch('suppliers/:id')
  updateSupplier(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateSupplierSchema }) body: UpdateSupplier,
  ): Promise<SupplierDto> {
    return this.purchases.updateSupplier(id, body);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('orders')
  listOrders(
    @Query({ schema: listPurchaseOrdersQuerySchema }) query: ListPurchaseOrdersQuery,
  ): Promise<PurchaseOrderDto[]> {
    return this.purchases.listOrders(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('orders/:id')
  findOrder(@Param('id', { schema: uuidSchema }) id: string): Promise<PurchaseOrderDto> {
    return this.purchases.findOrder(id);
  }

  @Can(InventoryPolicy, 'create')
  @Post('orders')
  createOrder(@Body({ schema: createPurchaseOrderSchema }) body: CreatePurchaseOrder): Promise<PurchaseOrderDto> {
    return this.purchases.createOrder(body);
  }

  @Can(InventoryPolicy, 'create')
  @Post('orders/:id/receive')
  @HttpCode(200)
  receiveOrder(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: receivePurchaseOrderSchema }) body: ReceivePurchaseOrder,
    @CurrentUser() user?: AuthUser,
  ): Promise<PurchaseOrderDto> {
    return user
      ? this.purchases.receiveOrder(id, body, user)
      : this.purchases.receiveOrder(id, body);
  }

  @Can(InventoryPolicy, 'create')
  @Post('orders/:id/cancel')
  @HttpCode(200)
  cancelOrder(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: cancelPurchaseOrderSchema }) body: CancelPurchaseOrder,
    @CurrentUser() user?: AuthUser,
  ): Promise<PurchaseOrderDto> {
    return user
      ? this.purchases.cancelOrder(id, body, user)
      : this.purchases.cancelOrder(id, body);
  }
}
