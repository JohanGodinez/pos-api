import type {
  StockCountStatus,
  StockCountType,
  StockMovementType,
  StockSerialStatus,
  StockTransferStatus,
} from '../database/schema.js';

/** Datos de un movimiento de entrada o de salida: la cantidad es positiva y con hasta 3 decimales. */
export interface RegisterMovementInput {
  variantId: string;
  warehouseId: string;
  quantity: string;
  reason?: string;
  /** Origen del movimiento (por ejemplo, `sale`). */
  referenceType?: string;
  referenceId?: string;
  unitCost?: string;
  /** Número de lote (obligatorio en entradas si el producto tiene `trackLots = true`). */
  lotNumber?: string;
  /** Fecha de vencimiento del lote en formato ISO 8601 (`YYYY-MM-DD` o timestamp). */
  expiresAt?: string;
  /** Números de serie (obligatorios en entradas si `trackSerials = true`). */
  serialNumbers?: string[];
  /**
   * Solo para sincronización de ventas realizadas sin conexión: permite saldo
   * negativo temporal sin bloquear la sincronización (la venta queda `pending_review`).
   */
  allowNegativeStock?: boolean;
}

/**
 * Datos de un ajuste manual: `quantity` es positiva para `in`/`out` y con
 * signo (distinta de cero) para `adjustment`.
 */
export interface RegisterAdjustmentInput {
  variantId: string;
  warehouseId: string;
  type: StockMovementType;
  quantity: string;
  reason?: string;
  referenceType?: string;
  referenceId?: string;
  unitCost?: string;
  lotNumber?: string;
  expiresAt?: string;
  serialNumbers?: string[];
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWarehouseInput {
  code: string;
  name: string;
  active?: boolean;
}

export interface UpdateWarehouseInput {
  code?: string;
  name?: string;
  active?: boolean;
}

export interface StockBalance {
  id: string;
  variantId: string;
  warehouseId: string;
  quantity: string;
  minStock: string;
  averageCost: string;
  updatedAt: string;
}

export interface ListValuationFilters {
  warehouseId?: string;
}

export interface StockValuationItem {
  id: string;
  variantId: string;
  warehouseId: string;
  quantity: string;
  averageCost: string;
  /** `quantity * averageCost` redondeado a 2 decimales (`numeric(12, 2)`). */
  totalValue: string;
  updatedAt: string;
}

export interface StockValuationReport {
  warehouseId: string | null;
  totalVariants: number;
  totalUnits: string;
  totalValue: string;
  items: StockValuationItem[];
}

export interface SetMinStockInput {
  variantId: string;
  warehouseId: string;
  minStock: string;
}

export type StockAlertStatus = 'negative' | 'out_of_stock' | 'low_stock';

export interface StockAlert {
  id: string;
  variantId: string;
  warehouseId: string;
  quantity: string;
  minStock: string;
  /** Faltante estimado respecto al mínimo (o a 0 si el saldo es negativo). */
  deficit: string;
  status: StockAlertStatus;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  variantId: string;
  warehouseId: string;
  type: StockMovementType;
  /** Cantidad con signo: negativa en las salidas. */
  quantity: string;
  balanceAfter: string;
  unitCost: string | null;
  reason: string | null;
  referenceType: string | null;
  referenceId: string | null;
  createdAt: string;
}

export interface ListWarehousesFilters {
  active?: boolean;
}

export interface ListBalancesFilters {
  warehouseId?: string;
  variantId?: string;
}

export interface ListAlertsFilters {
  warehouseId?: string;
}

export interface ListMovementsFilters {
  warehouseId?: string;
  variantId?: string;
  limit?: number;
}

export interface StockTransferLine {
  id: string;
  variantId: string;
  quantity: string;
}

export interface StockTransfer {
  id: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  status: StockTransferStatus;
  notes: string | null;
  cancelReason: string | null;
  dispatchedAt: string;
  receivedAt: string | null;
  cancelledAt: string | null;
  updatedAt: string;
  lines: StockTransferLine[];
}

export interface CreateTransferLineInput {
  variantId: string;
  quantity: string;
}

export interface CreateTransferInput {
  fromWarehouseId: string;
  toWarehouseId: string;
  notes?: string;
  lines: CreateTransferLineInput[];
}

export interface CancelTransferInput {
  reason: string;
}

export interface ListTransfersFilters {
  warehouseId?: string;
  status?: StockTransferStatus;
  limit?: number;
}

export interface StockCountLine {
  id: string;
  variantId: string;
  expectedQuantity: string;
  countedQuantity: string | null;
  difference: string | null;
}

export interface StockCount {
  id: string;
  warehouseId: string;
  type: StockCountType;
  status: StockCountStatus;
  notes: string | null;
  cancelReason: string | null;
  startedAt: string;
  closedAt: string | null;
  cancelledAt: string | null;
  updatedAt: string;
  lines: StockCountLine[];
}

export interface ListCountsFilters {
  warehouseId?: string;
  status?: StockCountStatus;
  type?: StockCountType;
  limit?: number;
}

export interface CreateCountInput {
  warehouseId: string;
  type: StockCountType;
  notes?: string;
  variantIds?: string[];
}

export interface UpsertCountLineInput {
  variantId: string;
  countedQuantity: string;
}

export interface UpsertCountLinesInput {
  lines: UpsertCountLineInput[];
}

export interface CancelCountInput {
  reason: string;
}

export type StockLotExpiryStatus = 'expired' | 'expiring_soon' | 'ok' | 'none';

export interface StockLot {
  id: string;
  variantId: string;
  warehouseId: string;
  lotNumber: string;
  expiresAt: string | null;
  quantity: string;
  expiryStatus: StockLotExpiryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ListLotsFilters {
  warehouseId?: string;
  variantId?: string;
  onlyAvailable?: boolean;
  expiringWithinDays?: number;
}

export interface StockSerial {
  id: string;
  variantId: string;
  warehouseId: string;
  serialNumber: string;
  status: StockSerialStatus;
  lotId: string | null;
  lastMovementId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListSerialsFilters {
  warehouseId?: string;
  variantId?: string;
  status?: StockSerialStatus;
  search?: string;
  limit?: number;
}
