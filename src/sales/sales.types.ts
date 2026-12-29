import type { PaymentMethod, SaleStatus, UserRole } from '../database/schema.js';

/**
 * Porcentaje máximo de descuento permitido por rol (como cadena decimal para
 * operar siempre con `decimal.js`, nunca con `number`).
 */
export const DISCOUNT_LIMIT_PERCENT_BY_ROLE: Readonly<Partial<Record<UserRole, string>>> = {
  cajero: '5.00',
  supervisor: '20.00',
  admin: '100.00',
};

export interface DiscountPolicyDto {
  maxDiscountPercent: string;
  limitsByRole: Readonly<Partial<Record<UserRole, string>>>;
}

export interface SaleLineDto {
  id: string;
  variantId: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
}

export interface PaymentDto {
  id: string;
  method: PaymentMethod;
  amount: string;
  tendered: string | null;
  changeAmount: string | null;
  reference: string | null;
  createdAt: string;
}

export interface SalePaymentSummaryDto {
  method: PaymentMethod;
  amount: string;
}

/** Importes siempre como cadenas: el cliente solo los formatea. */
export interface SaleSummaryDto {
  id: string;
  clientUuid: string;
  cashSessionId: string;
  warehouseId: string;
  customerId: string | null;
  status: SaleStatus;
  needsReview: boolean;
  subtotal: string;
  lineDiscountTotal: string;
  ticketDiscountAmount: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  createdAt: string;
  lineCount: number;
  paymentCount: number;
  payments: SalePaymentSummaryDto[];
}

/** Importes siempre como cadenas: el cliente solo los formatea. */
export interface SaleDto {
  id: string;
  clientUuid: string;
  cashSessionId: string;
  warehouseId: string;
  customerId: string | null;
  status: SaleStatus;
  needsReview: boolean;
  subtotal: string;
  lineDiscountTotal: string;
  ticketDiscountAmount: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  createdAt: string;
  lines: SaleLineDto[];
  payments: PaymentDto[];
}

export interface ListSalesFilters {
  status?: SaleStatus;
  warehouseId?: string;
  cashSessionId?: string;
  customerId?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface CreateSaleResult {
  sale: SaleDto;
  /** `true` cuando la venta ya existía y se devuelve sin duplicar nada. */
  replayed: boolean;
}

export interface SaleReturnLineDto {
  id: string;
  saleLineId: string;
  variantId: string;
  quantity: string;
  refundAmount: string;
}

export interface SaleReturnDto {
  id: string;
  saleId: string;
  warehouseId: string;
  cashSessionId: string | null;
  refundMethod: PaymentMethod;
  total: string;
  reason: string;
  createdAt: string;
  lines: SaleReturnLineDto[];
}
