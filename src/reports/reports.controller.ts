import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { SalesPolicy } from '../auth/access.policy.js';
import {
  auditLogsQuerySchema,
  noRotationQuerySchema,
  reconciliationQuerySchema,
  salesSummaryQuerySchema,
  topProductsQuerySchema,
  type AuditLogsQuery,
  type NoRotationQuery,
  type ReconciliationQuery,
  type SalesSummaryQuery,
  type TopProductsQuery,
} from './reports.schema.js';
import { ReportsService } from './reports.service.js';
import type {
  AuditLogDto,
  InventoryReconciliationReport,
  NoRotationItem,
  SalesSummaryReport,
  TopProductMarginItem,
} from './reports.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Can(SalesPolicy, 'read')
  @Get('sales-summary')
  getSalesSummary(@Query({ schema: salesSummaryQuerySchema }) query: SalesSummaryQuery): Promise<SalesSummaryReport> {
    return this.reports.getSalesSummary(query);
  }

  @Can(SalesPolicy, 'read')
  @Get('top-products')
  getTopProducts(@Query({ schema: topProductsQuerySchema }) query: TopProductsQuery): Promise<TopProductMarginItem[]> {
    return this.reports.getTopProducts(query);
  }

  @Can(SalesPolicy, 'read')
  @Get('no-rotation')
  getNoRotation(@Query({ schema: noRotationQuerySchema }) query: NoRotationQuery): Promise<NoRotationItem[]> {
    return this.reports.getNoRotation(query);
  }

  @Can(SalesPolicy, 'read')
  @Get('inventory-reconciliation')
  getInventoryReconciliation(
    @Query({ schema: reconciliationQuerySchema }) query: ReconciliationQuery,
  ): Promise<InventoryReconciliationReport> {
    return this.reports.getInventoryReconciliation(query);
  }

  @Can(SalesPolicy, 'read')
  @Get('audit-logs')
  listAuditLogs(@Query({ schema: auditLogsQuerySchema }) query: AuditLogsQuery): Promise<AuditLogDto[]> {
    return this.reports.listAuditLogs(query);
  }
}
