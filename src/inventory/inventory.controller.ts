import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { InventoryPolicy } from '../auth/access.policy.js';
import type { AuthUser } from '../auth/auth.types.js';
import { uuidSchema } from '../catalog/catalog.schema.js';
import {
  cancelCountSchema,
  cancelTransferSchema,
  createAdjustmentSchema,
  createCountSchema,
  createTransferSchema,
  createWarehouseSchema,
  listAlertsQuerySchema,
  listBalancesQuerySchema,
  listCountsQuerySchema,
  listLotsQuerySchema,
  listMovementsQuerySchema,
  listSerialsQuerySchema,
  listTransfersQuerySchema,
  listValuationQuerySchema,
  listWarehousesQuerySchema,
  setMinStockSchema,
  updateWarehouseSchema,
  upsertCountLinesSchema,
  type CancelCount,
  type CancelTransfer,
  type CreateAdjustment,
  type CreateCount,
  type CreateTransfer,
  type CreateWarehouse,
  type ListAlertsQuery,
  type ListBalancesQuery,
  type ListCountsQuery,
  type ListLotsQuery,
  type ListMovementsQuery,
  type ListSerialsQuery,
  type ListTransfersQuery,
  type ListValuationQuery,
  type ListWarehousesQuery,
  type SetMinStock,
  type UpdateWarehouse,
  type UpsertCountLines,
} from './inventory.schema.js';
import { InventoryService } from './inventory.service.js';
import type {
  StockAlert,
  StockBalance,
  StockCount,
  StockLot,
  StockMovement,
  StockSerial,
  StockTransfer,
  StockValuationReport,
  Warehouse,
} from './inventory.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Can(InventoryPolicy, 'readWarehousesAndBalances')
  @Get('warehouses')
  listWarehouses(@Query({ schema: listWarehousesQuerySchema }) query: ListWarehousesQuery): Promise<Warehouse[]> {
    return this.inventory.listWarehouses(query);
  }

  @Can(InventoryPolicy, 'readWarehousesAndBalances')
  @Get('warehouses/:id')
  findWarehouse(@Param('id', { schema: uuidSchema }) id: string): Promise<Warehouse> {
    return this.inventory.findWarehouse(id);
  }

  @Can(InventoryPolicy, 'create')
  @Post('warehouses')
  createWarehouse(@Body({ schema: createWarehouseSchema }) body: CreateWarehouse): Promise<Warehouse> {
    return this.inventory.createWarehouse(body);
  }

  @Can(InventoryPolicy, 'create')
  @Patch('warehouses/:id')
  updateWarehouse(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateWarehouseSchema }) body: UpdateWarehouse,
  ): Promise<Warehouse> {
    return this.inventory.updateWarehouse(id, body);
  }

  @Can(InventoryPolicy, 'readWarehousesAndBalances')
  @Get('balances')
  listBalances(@Query({ schema: listBalancesQuerySchema }) query: ListBalancesQuery): Promise<StockBalance[]> {
    return this.inventory.listBalances(query);
  }

  @Can(InventoryPolicy, 'create')
  @Patch('balances/min-stock')
  setMinStock(@Body({ schema: setMinStockSchema }) body: SetMinStock): Promise<StockBalance> {
    return this.inventory.setMinStock(body);
  }

  @Can(InventoryPolicy, 'readWarehousesAndBalances')
  @Get('alerts')
  listAlerts(@Query({ schema: listAlertsQuerySchema }) query: ListAlertsQuery): Promise<StockAlert[]> {
    return this.inventory.listAlerts(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('valuation')
  getValuation(@Query({ schema: listValuationQuerySchema }) query: ListValuationQuery): Promise<StockValuationReport> {
    return this.inventory.getValuation(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('lots')
  listLots(@Query({ schema: listLotsQuerySchema }) query: ListLotsQuery): Promise<StockLot[]> {
    return this.inventory.listLots(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('serials')
  listSerials(@Query({ schema: listSerialsQuerySchema }) query: ListSerialsQuery): Promise<StockSerial[]> {
    return this.inventory.listSerials(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('movements')
  listMovements(@Query({ schema: listMovementsQuerySchema }) query: ListMovementsQuery): Promise<StockMovement[]> {
    return this.inventory.listMovements(query);
  }

  @Can(InventoryPolicy, 'create')
  @Post('adjustments')
  registerAdjustment(
    @Body({ schema: createAdjustmentSchema }) body: CreateAdjustment,
    @CurrentUser() user?: AuthUser,
  ): Promise<StockMovement> {
    return user
      ? this.inventory.registerAdjustment(body, user)
      : this.inventory.registerAdjustment(body);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('transfers')
  listTransfers(@Query({ schema: listTransfersQuerySchema }) query: ListTransfersQuery): Promise<StockTransfer[]> {
    return this.inventory.listTransfers(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('transfers/:id')
  findTransfer(@Param('id', { schema: uuidSchema }) id: string): Promise<StockTransfer> {
    return this.inventory.findTransfer(id);
  }

  @Can(InventoryPolicy, 'create')
  @Post('transfers')
  createTransfer(@Body({ schema: createTransferSchema }) body: CreateTransfer): Promise<StockTransfer> {
    return this.inventory.createTransfer(body);
  }

  @Can(InventoryPolicy, 'create')
  @Post('transfers/:id/receive')
  @HttpCode(200)
  receiveTransfer(@Param('id', { schema: uuidSchema }) id: string): Promise<StockTransfer> {
    return this.inventory.receiveTransfer(id);
  }

  @Can(InventoryPolicy, 'create')
  @Post('transfers/:id/cancel')
  @HttpCode(200)
  cancelTransfer(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: cancelTransferSchema }) body: CancelTransfer,
  ): Promise<StockTransfer> {
    return this.inventory.cancelTransfer(id, body);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('counts')
  listCounts(@Query({ schema: listCountsQuerySchema }) query: ListCountsQuery): Promise<StockCount[]> {
    return this.inventory.listCounts(query);
  }

  @Can(InventoryPolicy, 'readMovements')
  @Get('counts/:id')
  findCount(@Param('id', { schema: uuidSchema }) id: string): Promise<StockCount> {
    return this.inventory.findCount(id);
  }

  @Can(InventoryPolicy, 'create')
  @Post('counts')
  createCount(@Body({ schema: createCountSchema }) body: CreateCount): Promise<StockCount> {
    return this.inventory.createCount(body);
  }

  @Can(InventoryPolicy, 'create')
  @Put('counts/:id/lines')
  upsertCountLines(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: upsertCountLinesSchema }) body: UpsertCountLines,
  ): Promise<StockCount> {
    return this.inventory.upsertCountLines(id, body);
  }

  @Can(InventoryPolicy, 'create')
  @Post('counts/:id/close')
  @HttpCode(200)
  closeCount(
    @Param('id', { schema: uuidSchema }) id: string,
    @CurrentUser() user?: AuthUser,
  ): Promise<StockCount> {
    return user ? this.inventory.closeCount(id, user) : this.inventory.closeCount(id);
  }

  @Can(InventoryPolicy, 'create')
  @Post('counts/:id/cancel')
  @HttpCode(200)
  cancelCount(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: cancelCountSchema }) body: CancelCount,
  ): Promise<StockCount> {
    return this.inventory.cancelCount(id, body);
  }
}
