import type { CashMovementType, CashSessionStatus } from '../database/schema.js';

/** Importes siempre como cadenas: el cliente solo los formatea. */
export interface CashMovementDto {
  id: string;
  cashSessionId: string;
  type: CashMovementType;
  amount: string;
  reason: string;
  saleId: string | null;
  createdAt: string;
}

export interface CashSessionSummary {
  id: string;
  warehouseId: string;
  status: CashSessionStatus;
  openingAmount: string;
  closingAmount: string | null;
  cashInTotal: string;
  cashOutTotal: string;
  expectedAmount: string;
  /** Diferencia de arqueo (`closingAmount - expectedAmount`); `null` mientras el turno siga abierto. */
  difference: string | null;
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
}

export interface CashSessionDetail extends CashSessionSummary {
  movements: CashMovementDto[];
}

export interface CurrentCashSessionFilters {
  warehouseId?: string;
}

export interface ListCashSessionsFilters {
  warehouseId?: string;
  status?: CashSessionStatus;
  limit?: number;
}
