import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import {
  auditLog,
  payment,
  product,
  productVariant,
  sale,
  saleLine,
  saleReturn,
  stockBalance,
  stockMovement,
  warehouse,
  type PaymentMethod,
} from '../database/schema.js';
import {
  parseReportBoundaryDate,
  type AuditLogsQuery,
  type NoRotationQuery,
  type ReconciliationQuery,
  type SalesSummaryQuery,
  type TopProductsQuery,
} from './reports.schema.js';
import type {
  AuditLogDto,
  InventoryReconciliationReport,
  NoRotationItem,
  ReconciliationDiscrepancy,
  SalesByDayItem,
  SalesByMethodItem,
  SalesSummaryReport,
  TopProductMarginItem,
} from './reports.types.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class ReportsService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async getSalesSummary(query: SalesSummaryQuery = {}): Promise<SalesSummaryReport> {
    const fromDate = query.from ? parseReportBoundaryDate(query.from, 'from') : undefined;
    const toDate = query.to ? parseReportBoundaryDate(query.to, 'to') : undefined;

    const saleWhere = and(
      query.warehouseId ? eq(sale.warehouseId, query.warehouseId) : undefined,
      fromDate ? gte(sale.createdAt, fromDate) : undefined,
      toDate ? lte(sale.createdAt, toDate) : undefined,
    );

    const sales = await this.db.select().from(sale).where(saleWhere);

    const activeSales = sales.filter((s) => s.status !== 'voided');
    const voidedCount = sales.filter((s) => s.status === 'voided').length;
    const pendingReviewCount = sales.filter((s) => s.status === 'pending_review').length;

    let grossSales = new Decimal(0);
    let discountTotal = new Decimal(0);
    let taxTotal = new Decimal(0);
    let netSales = new Decimal(0);

    const dayMap = new Map<string, { saleCount: number; total: Decimal }>();

    for (const s of activeSales) {
      grossSales = grossSales.plus(new Decimal(s.subtotal));
      discountTotal = discountTotal.plus(new Decimal(s.discountTotal));
      taxTotal = taxTotal.plus(new Decimal(s.taxTotal));
      netSales = netSales.plus(new Decimal(s.total));

      const dayKey = s.createdAt.toISOString().slice(0, 10);
      const bucket = dayMap.get(dayKey) ?? { saleCount: 0, total: new Decimal(0) };
      bucket.saleCount += 1;
      bucket.total = bucket.total.plus(new Decimal(s.total));
      dayMap.set(dayKey, bucket);
    }

    const averageTicket =
      activeSales.length > 0
        ? netSales.div(activeSales.length).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : new Decimal(0);

    const methodMap = new Map<PaymentMethod, { amount: Decimal; count: number }>();
    if (activeSales.length > 0) {
      const paymentRows = await this.db
        .select({ method: payment.method, amount: payment.amount })
        .from(payment)
        .where(inArray(payment.saleId, activeSales.map((s) => s.id)));
      for (const row of paymentRows) {
        const bucket = methodMap.get(row.method) ?? { amount: new Decimal(0), count: 0 };
        bucket.amount = bucket.amount.plus(new Decimal(row.amount));
        bucket.count += 1;
        methodMap.set(row.method, bucket);
      }
    }

    const returnWhere = and(
      query.warehouseId ? eq(saleReturn.warehouseId, query.warehouseId) : undefined,
      fromDate ? gte(saleReturn.createdAt, fromDate) : undefined,
      toDate ? lte(saleReturn.createdAt, toDate) : undefined,
    );
    const returnRows = await this.db
      .select({ total: saleReturn.total })
      .from(saleReturn)
      .where(returnWhere);
    const returnsTotal = returnRows.reduce(
      (sum, row) => sum.plus(new Decimal(row.total)),
      new Decimal(0),
    );

    const byPaymentMethod: SalesByMethodItem[] = (
      ['cash', 'card', 'transfer', 'credit'] as const
    ).map((method) => {
      const entry = methodMap.get(method);
      return {
        method,
        amount: (entry?.amount ?? new Decimal(0)).toFixed(2),
        count: entry?.count ?? 0,
      };
    });

    const byDay: SalesByDayItem[] = [...dayMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, bucket]) => ({
        date,
        saleCount: bucket.saleCount,
        total: bucket.total.toFixed(2),
      }));

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      warehouseId: query.warehouseId ?? null,
      saleCount: activeSales.length,
      voidedCount,
      pendingReviewCount,
      grossSales: grossSales.toFixed(2),
      discountTotal: discountTotal.toFixed(2),
      taxTotal: taxTotal.toFixed(2),
      netSales: netSales.toFixed(2),
      returnsTotal: returnsTotal.toFixed(2),
      averageTicket: averageTicket.toFixed(2),
      byPaymentMethod,
      byDay,
    };
  }

  async getTopProducts(query: TopProductsQuery = { limit: 25 }): Promise<TopProductMarginItem[]> {
    const fromDate = query.from ? parseReportBoundaryDate(query.from, 'from') : undefined;
    const toDate = query.to ? parseReportBoundaryDate(query.to, 'to') : undefined;
    const limit = query.limit ?? 25;

    const where = and(
      ne(sale.status, 'voided'),
      query.warehouseId ? eq(sale.warehouseId, query.warehouseId) : undefined,
      fromDate ? gte(sale.createdAt, fromDate) : undefined,
      toDate ? lte(sale.createdAt, toDate) : undefined,
    );

    const rows = await this.db
      .select({
        variantId: saleLine.variantId,
        warehouseId: sale.warehouseId,
        quantity: saleLine.quantity,
        lineTotal: saleLine.lineTotal,
        variantSku: productVariant.sku,
        variantName: productVariant.name,
        variantCost: productVariant.cost,
        productName: product.name,
      })
      .from(saleLine)
      .innerJoin(sale, eq(saleLine.saleId, sale.id))
      .innerJoin(productVariant, eq(saleLine.variantId, productVariant.id))
      .innerJoin(product, eq(productVariant.productId, product.id))
      .where(where);

    if (rows.length === 0) return [];

    const variantIds = [...new Set(rows.map((r) => r.variantId))];
    const balances = await this.db
      .select({
        variantId: stockBalance.variantId,
        warehouseId: stockBalance.warehouseId,
        averageCost: stockBalance.averageCost,
      })
      .from(stockBalance)
      .where(inArray(stockBalance.variantId, variantIds));

    const avgCostMap = new Map<string, string>();
    for (const b of balances) {
      if (new Decimal(b.averageCost).gt(0)) {
        avgCostMap.set(`${b.variantId}:${b.warehouseId}`, b.averageCost);
      }
    }

    const grouped = new Map<
      string,
      {
        variantId: string;
        variantSku: string;
        variantName: string;
        productName: string;
        qty: Decimal;
        revenue: Decimal;
        cost: Decimal;
      }
    >();

    for (const row of rows) {
      const qty = new Decimal(row.quantity);
      const rev = new Decimal(row.lineTotal);
      const unitCost = new Decimal(
        avgCostMap.get(`${row.variantId}:${row.warehouseId}`) ?? row.variantCost,
      );
      const lineCost = qty.mul(unitCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const existing = grouped.get(row.variantId);
      if (existing) {
        existing.qty = existing.qty.plus(qty);
        existing.revenue = existing.revenue.plus(rev);
        existing.cost = existing.cost.plus(lineCost);
      } else {
        grouped.set(row.variantId, {
          variantId: row.variantId,
          variantSku: row.variantSku,
          variantName: row.variantName,
          productName: row.productName,
          qty,
          revenue: rev,
          cost: lineCost,
        });
      }
    }

    return [...grouped.values()]
      .sort((a, b) => b.revenue.comparedTo(a.revenue))
      .slice(0, limit)
      .map((item) => {
        const margin = item.revenue.minus(item.cost);
        const pct = item.revenue.gt(0)
          ? margin.mul(100).div(item.revenue).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          : new Decimal(0);
        return {
          variantId: item.variantId,
          variantSku: item.variantSku,
          variantName: item.variantName,
          productName: item.productName,
          quantitySold: item.qty.toFixed(3),
          revenue: item.revenue.toFixed(2),
          estimatedCost: item.cost.toFixed(2),
          grossMargin: margin.toFixed(2),
          marginPercent: pct.toFixed(2),
        };
      });
  }

  async getNoRotation(query: NoRotationQuery = { days: 30, limit: 50 }): Promise<NoRotationItem[]> {
    const days = query.days ?? 30;
    const limit = query.limit ?? 50;
    const cutoff = new Date(Date.now() - days * MS_PER_DAY);

    const balanceWhere = and(
      gt(stockBalance.quantity, '0'),
      query.warehouseId ? eq(stockBalance.warehouseId, query.warehouseId) : eq(warehouse.active, true),
    );

    const balances = await this.db
      .select({
        variantId: stockBalance.variantId,
        warehouseId: stockBalance.warehouseId,
        quantity: stockBalance.quantity,
        averageCost: stockBalance.averageCost,
        warehouseName: warehouse.name,
        variantSku: productVariant.sku,
        variantName: productVariant.name,
        productName: product.name,
      })
      .from(stockBalance)
      .innerJoin(warehouse, eq(stockBalance.warehouseId, warehouse.id))
      .innerJoin(productVariant, eq(stockBalance.variantId, productVariant.id))
      .innerJoin(product, eq(productVariant.productId, product.id))
      .where(balanceWhere);

    if (balances.length === 0) return [];

    const variantIds = [...new Set(balances.map((b) => b.variantId))];
    const lastSales = await this.db
      .select({
        variantId: saleLine.variantId,
        warehouseId: sale.warehouseId,
        lastSaleAt: sql<Date>`MAX(${sale.createdAt})`,
      })
      .from(saleLine)
      .innerJoin(sale, eq(saleLine.saleId, sale.id))
      .where(and(ne(sale.status, 'voided'), inArray(saleLine.variantId, variantIds)))
      .groupBy(saleLine.variantId, sale.warehouseId);

    const lastSaleMap = new Map<string, Date>();
    for (const row of lastSales) {
      if (row.lastSaleAt) {
        lastSaleMap.set(`${row.variantId}:${row.warehouseId}`, new Date(row.lastSaleAt));
      }
    }

    const items: NoRotationItem[] = [];
    for (const b of balances) {
      const last = lastSaleMap.get(`${b.variantId}:${b.warehouseId}`) ?? null;
      if (last && last.getTime() >= cutoff.getTime()) {
        continue;
      }
      const totalValue = new Decimal(b.quantity)
        .mul(new Decimal(b.averageCost))
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      items.push({
        variantId: b.variantId,
        variantSku: b.variantSku,
        variantName: b.variantName,
        productName: b.productName,
        warehouseId: b.warehouseId,
        warehouseName: b.warehouseName,
        quantity: b.quantity,
        averageCost: b.averageCost,
        totalValue: totalValue.toFixed(2),
        lastSaleAt: last ? last.toISOString() : null,
      });
    }

    items.sort((a, b) => new Decimal(b.totalValue).comparedTo(new Decimal(a.totalValue)));
    return items.slice(0, limit);
  }

  /**
   * Concilia `stock_balance` contra la suma histórica de `stock_movement` (kardex).
   */
  async getInventoryReconciliation(
    query: ReconciliationQuery = {},
  ): Promise<InventoryReconciliationReport> {
    const balanceRows = await this.db
      .select({
        variantId: stockBalance.variantId,
        warehouseId: stockBalance.warehouseId,
        quantity: stockBalance.quantity,
      })
      .from(stockBalance)
      .where(query.warehouseId ? eq(stockBalance.warehouseId, query.warehouseId) : undefined);

    const kardexRows = await this.db
      .select({
        variantId: stockMovement.variantId,
        warehouseId: stockMovement.warehouseId,
        total: sql<string>`COALESCE(SUM(${stockMovement.quantity}), 0)`,
      })
      .from(stockMovement)
      .where(query.warehouseId ? eq(stockMovement.warehouseId, query.warehouseId) : undefined)
      .groupBy(stockMovement.variantId, stockMovement.warehouseId);

    const kardexMap = new Map<string, string>();
    for (const row of kardexRows) {
      kardexMap.set(`${row.variantId}:${row.warehouseId}`, row.total);
    }

    const discrepancies: ReconciliationDiscrepancy[] = [];
    const checkedKeys = new Set<string>();

    for (const b of balanceRows) {
      const key = `${b.variantId}:${b.warehouseId}`;
      checkedKeys.add(key);
      const balanceQty = new Decimal(b.quantity);
      const kardexSum = new Decimal(kardexMap.get(key) ?? '0.000');
      const diff = balanceQty.minus(kardexSum);
      if (!diff.isZero()) {
        discrepancies.push({
          variantId: b.variantId,
          warehouseId: b.warehouseId,
          balanceQuantity: balanceQty.toFixed(3),
          kardexSum: kardexSum.toFixed(3),
          difference: diff.toFixed(3),
        });
      }
    }

    return {
      warehouseId: query.warehouseId ?? null,
      checkedCount: checkedKeys.size,
      discrepanciesCount: discrepancies.length,
      discrepancies,
    };
  }

  async listAuditLogs(query: AuditLogsQuery = { limit: 50 }): Promise<AuditLogDto[]> {
    const limit = query.limit ?? 50;
    const rows = await this.db
      .select()
      .from(auditLog)
      .where(query.action ? eq(auditLog.action, query.action) : undefined)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(limit);

    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      userEmail: row.userEmail,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: row.summary,
      metadata: row.metadata,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
