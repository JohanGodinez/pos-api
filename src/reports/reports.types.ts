import type { PaymentMethod } from '../database/schema.js';

export interface SalesByMethodItem {
  method: PaymentMethod;
  amount: string;
  count: number;
}

export interface SalesByDayItem {
  date: string;
  saleCount: number;
  total: string;
}

export interface SalesSummaryReport {
  from: string | null;
  to: string | null;
  warehouseId: string | null;
  saleCount: number;
  voidedCount: number;
  pendingReviewCount: number;
  grossSales: string;
  discountTotal: string;
  taxTotal: string;
  netSales: string;
  returnsTotal: string;
  averageTicket: string;
  byPaymentMethod: SalesByMethodItem[];
  byDay: SalesByDayItem[];
}

export interface TopProductMarginItem {
  variantId: string;
  variantSku: string;
  variantName: string;
  productName: string;
  quantitySold: string;
  revenue: string;
  estimatedCost: string;
  grossMargin: string;
  marginPercent: string;
}

export interface NoRotationItem {
  variantId: string;
  variantSku: string;
  variantName: string;
  productName: string;
  warehouseId: string;
  warehouseName: string;
  quantity: string;
  averageCost: string;
  totalValue: string;
  lastSaleAt: string | null;
}

export interface ReconciliationDiscrepancy {
  variantId: string;
  warehouseId: string;
  balanceQuantity: string;
  kardexSum: string;
  difference: string;
}

export interface InventoryReconciliationReport {
  warehouseId: string | null;
  checkedCount: number;
  discrepanciesCount: number;
  discrepancies: ReconciliationDiscrepancy[];
}

export interface AuditLogDto {
  id: string;
  userId: string | null;
  userEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}
