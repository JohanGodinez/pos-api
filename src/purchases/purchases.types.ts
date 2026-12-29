import type { PurchaseOrderStatus } from '../database/schema.js';

export interface SupplierDto {
  id: string;
  code: string;
  name: string;
  taxId: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ListSuppliersFilters {
  search?: string;
  active?: boolean;
  limit?: number;
}

export interface CreateSupplierInput {
  code: string;
  name: string;
  taxId?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  active?: boolean;
}

export interface UpdateSupplierInput {
  code?: string;
  name?: string;
  taxId?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  active?: boolean;
}

export interface PurchaseOrderLineDto {
  id: string;
  variantId: string;
  orderedQuantity: string;
  receivedQuantity: string;
  pendingQuantity: string;
  unitCost: string;
  taxRate: string;
  lineTotal: string;
}

export interface PurchaseOrderDto {
  id: string;
  supplierId: string;
  warehouseId: string;
  status: PurchaseOrderStatus;
  subtotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  cancelReason: string | null;
  orderedAt: string;
  receivedAt: string | null;
  cancelledAt: string | null;
  updatedAt: string;
  lines: PurchaseOrderLineDto[];
}

export interface ListPurchaseOrdersFilters {
  supplierId?: string;
  warehouseId?: string;
  status?: PurchaseOrderStatus;
  limit?: number;
}

export interface CreatePurchaseOrderLineInput {
  variantId: string;
  quantity: string;
  unitCost: string;
  taxRate?: string;
}

export interface CreatePurchaseOrderInput {
  supplierId: string;
  warehouseId: string;
  notes?: string;
  lines: CreatePurchaseOrderLineInput[];
}

export interface ReceivePurchaseOrderLineInput {
  variantId: string;
  quantity: string;
  unitCost?: string;
  lotNumber?: string;
  expiresAt?: string;
  serialNumbers?: string[];
}

export interface ReceivePurchaseOrderInput {
  lines: ReceivePurchaseOrderLineInput[];
  notes?: string;
}

export interface CancelPurchaseOrderInput {
  reason: string;
}
