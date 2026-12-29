import type { CustomerCreditMovementType, SaleStatus } from '../database/schema.js';

export interface CustomerDto {
  id: string;
  code: string;
  name: string;
  taxId: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  priceListId: string | null;
  /** Límite de crédito (`numeric(12, 2)`). */
  creditLimit: string;
  /** Saldo adeudado actual (`numeric(12, 2)`). */
  creditBalance: string;
  /** Crédito disponible (`max(0, creditLimit - creditBalance)`). */
  availableCredit: string;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ListCustomersFilters {
  search?: string;
  active?: boolean;
  limit?: number;
}

export interface CreateCustomerInput {
  code: string;
  name: string;
  taxId?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  priceListId?: string | null;
  creditLimit?: string;
  notes?: string | null;
  active?: boolean;
}

export interface UpdateCustomerInput {
  code?: string;
  name?: string;
  taxId?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  priceListId?: string | null;
  creditLimit?: string;
  notes?: string | null;
  active?: boolean;
}

export interface CustomerSaleItemDto {
  id: string;
  clientUuid: string;
  warehouseId: string;
  status: SaleStatus;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  createdAt: string;
}

export interface CustomerSalesHistoryDto {
  customer: CustomerDto;
  totalSales: number;
  totalSpent: string;
  sales: CustomerSaleItemDto[];
}

export interface CustomerCreditMovementDto {
  id: string;
  customerId: string;
  type: CustomerCreditMovementType;
  amount: string;
  balanceAfter: string;
  paymentMethod: 'cash' | 'card' | 'transfer' | null;
  saleId: string | null;
  cashSessionId: string | null;
  reference: string | null;
  reason: string;
  createdAt: string;
}

export interface CustomerCreditLedgerDto {
  customer: CustomerDto;
  movements: CustomerCreditMovementDto[];
}

export interface RegisterCustomerPaymentInput {
  amount: string;
  method: 'cash' | 'card' | 'transfer';
  cashSessionId?: string;
  reference?: string;
  notes?: string;
}

export interface RegisterCustomerPaymentResult {
  customer: CustomerDto;
  movement: CustomerCreditMovementDto;
}
