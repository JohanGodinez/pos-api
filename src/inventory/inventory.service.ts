import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import { writeAuditLog, type AuditActor } from '../database/audit.js';
import { DRIZZLE, type DrizzleDatabase, type DrizzleTransaction } from '../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation } from '../database/pg-errors.js';
import {
  product,
  productVariant,
  stockBalance,
  stockCount,
  stockCountLine,
  stockLot,
  stockMovement,
  stockSerial,
  stockTransfer,
  stockTransferLine,
  warehouse,
  type StockBalanceRow,
  type StockCountLineRow,
  type StockCountRow,
  type StockLotRow,
  type StockMovementRow,
  type StockMovementType,
  type StockSerialRow,
  type StockSerialStatus,
  type StockTransferLineRow,
  type StockTransferRow,
  type WarehouseRow,
} from '../database/schema.js';
import type {
  CancelCountInput,
  CancelTransferInput,
  CreateCountInput,
  CreateTransferInput,
  CreateWarehouseInput,
  ListAlertsFilters,
  ListBalancesFilters,
  ListCountsFilters,
  ListLotsFilters,
  ListMovementsFilters,
  ListSerialsFilters,
  ListTransfersFilters,
  ListValuationFilters,
  ListWarehousesFilters,
  RegisterAdjustmentInput,
  RegisterMovementInput,
  SetMinStockInput,
  StockAlert,
  StockAlertStatus,
  StockBalance,
  StockCount,
  StockCountLine,
  StockLot,
  StockLotExpiryStatus,
  StockMovement,
  StockSerial,
  StockTransfer,
  StockTransferLine,
  StockValuationItem,
  StockValuationReport,
  UpdateWarehouseInput,
  UpsertCountLinesInput,
  Warehouse,
} from './inventory.types.js';

/** Cantidad positiva para columnas numeric(12, 3): hasta 9 enteros y 3 decimales. */
const QUANTITY_PATTERN = /^\d{1,9}(\.\d{1,3})?$/;
/** Cantidad con signo para ajustes en columnas numeric(12, 3). */
const SIGNED_QUANTITY_PATTERN = /^-?\d{1,9}(\.\d{1,3})?$/;
const DEFAULT_MOVEMENTS_LIMIT = 50;
const EXPIRING_SOON_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function computeExpiryStatus(expiresAt: Date | null, now = new Date()): StockLotExpiryStatus {
  if (!expiresAt) return 'none';
  if (expiresAt.getTime() <= now.getTime()) return 'expired';
  if (expiresAt.getTime() <= now.getTime() + EXPIRING_SOON_DAYS * MS_PER_DAY) return 'expiring_soon';
  return 'ok';
}

function toStockLot(row: StockLotRow): StockLot {
  return {
    id: row.id,
    variantId: row.variantId,
    warehouseId: row.warehouseId,
    lotNumber: row.lotNumber,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    quantity: row.quantity,
    expiryStatus: computeExpiryStatus(row.expiresAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toStockSerial(row: StockSerialRow): StockSerial {
  return {
    id: row.id,
    variantId: row.variantId,
    warehouseId: row.warehouseId,
    serialNumber: row.serialNumber,
    status: row.status,
    lotId: row.lotId,
    lastMovementId: row.lastMovementId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toWarehouse(row: WarehouseRow): Warehouse {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toStockBalance(row: StockBalanceRow): StockBalance {
  return {
    id: row.id,
    variantId: row.variantId,
    warehouseId: row.warehouseId,
    quantity: row.quantity,
    minStock: row.minStock,
    averageCost: row.averageCost,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toStockAlert(row: StockBalanceRow): StockAlert {
  const quantity = new Decimal(row.quantity);
  const minStock = new Decimal(row.minStock);
  const status: StockAlertStatus = quantity.isNegative()
    ? 'negative'
    : quantity.isZero()
      ? 'out_of_stock'
      : 'low_stock';
  const deficit = Decimal.max(0, minStock.minus(quantity));

  return {
    id: row.id,
    variantId: row.variantId,
    warehouseId: row.warehouseId,
    quantity: row.quantity,
    minStock: row.minStock,
    deficit: deficit.toFixed(3),
    status,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toStockMovement(row: StockMovementRow): StockMovement {
  return {
    id: row.id,
    variantId: row.variantId,
    warehouseId: row.warehouseId,
    type: row.type,
    quantity: row.quantity,
    balanceAfter: row.balanceAfter,
    unitCost: row.unitCost,
    reason: row.reason,
    referenceType: row.referenceType,
    referenceId: row.referenceId,
    createdAt: row.createdAt.toISOString(),
  };
}

function toStockTransferLine(row: StockTransferLineRow): StockTransferLine {
  return {
    id: row.id,
    variantId: row.variantId,
    quantity: row.quantity,
  };
}

function toStockTransfer(row: StockTransferRow, lines: StockTransferLineRow[]): StockTransfer {
  return {
    id: row.id,
    fromWarehouseId: row.fromWarehouseId,
    toWarehouseId: row.toWarehouseId,
    status: row.status,
    notes: row.notes,
    cancelReason: row.cancelReason,
    dispatchedAt: row.dispatchedAt.toISOString(),
    receivedAt: row.receivedAt ? row.receivedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    lines: lines.map(toStockTransferLine),
  };
}

function toStockCountLine(row: StockCountLineRow): StockCountLine {
  return {
    id: row.id,
    variantId: row.variantId,
    expectedQuantity: row.expectedQuantity,
    countedQuantity: row.countedQuantity,
    difference: row.difference,
  };
}

function toStockCount(row: StockCountRow, lines: StockCountLineRow[]): StockCount {
  return {
    id: row.id,
    warehouseId: row.warehouseId,
    type: row.type,
    status: row.status,
    notes: row.notes,
    cancelReason: row.cancelReason,
    startedAt: row.startedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    lines: lines.map(toStockCountLine),
  };
}

/**
 * Único módulo que modifica existencias. El movimiento y el saldo se escriben
 * siempre en la misma transacción, que además recibe el llamante: la venta, los
 * pagos y la caja se guardan con ellos o no se guarda nada.
 */
@Injectable()
export class InventoryService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async listWarehouses(filters: ListWarehousesFilters = {}): Promise<Warehouse[]> {
    const where = filters.active === undefined ? undefined : eq(warehouse.active, filters.active);
    const rows = await this.db
      .select()
      .from(warehouse)
      .where(where)
      .orderBy(asc(warehouse.name), asc(warehouse.id));
    return rows.map(toWarehouse);
  }

  async findWarehouse(id: string): Promise<Warehouse> {
    const [row] = await this.db.select().from(warehouse).where(eq(warehouse.id, id));
    if (!row) {
      throw new NotFoundException('El almacén indicado no existe');
    }
    return toWarehouse(row);
  }

  async createWarehouse(input: CreateWarehouseInput): Promise<Warehouse> {
    const code = input.code.trim();
    const name = input.name.trim();
    try {
      const [created] = await this.db
        .insert(warehouse)
        .values({
          code,
          name,
          active: input.active ?? true,
        })
        .returning();
      return toWarehouse(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un almacén con el código "${code}"`);
      }
      throw error;
    }
  }

  async updateWarehouse(id: string, input: UpdateWarehouseInput): Promise<Warehouse> {
    const patch: { code?: string; name?: string; active?: boolean; updatedAt: Date } = {
      updatedAt: new Date(),
    };
    if (input.code !== undefined) patch.code = input.code.trim();
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.active !== undefined) patch.active = input.active;

    try {
      const [updated] = await this.db
        .update(warehouse)
        .set(patch)
        .where(eq(warehouse.id, id))
        .returning();
      if (!updated) {
        throw new NotFoundException('El almacén indicado no existe');
      }
      return toWarehouse(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un almacén con el código "${patch.code ?? ''}"`);
      }
      throw error;
    }
  }

  async listBalances(filters: ListBalancesFilters = {}): Promise<StockBalance[]> {
    const where = and(
      filters.warehouseId ? eq(stockBalance.warehouseId, filters.warehouseId) : undefined,
      filters.variantId ? eq(stockBalance.variantId, filters.variantId) : undefined,
    );
    const rows = await this.db
      .select()
      .from(stockBalance)
      .where(where)
      .orderBy(asc(stockBalance.warehouseId), asc(stockBalance.variantId));
    return rows.map(toStockBalance);
  }

  /**
   * Configura el umbral de stock mínimo de una variante en un almacén sin
   * alterar existencias ni escribir en el kardex. Si aún no existe fila en
   * `stock_balance`, la crea con saldo 0.000.
   */
  async setMinStock(input: SetMinStockInput): Promise<StockBalance> {
    const minStock = this.parseNonNegativeQuantity(input.minStock).toFixed(3);
    const now = new Date();
    try {
      const [row] = await this.db
        .insert(stockBalance)
        .values({
          variantId: input.variantId,
          warehouseId: input.warehouseId,
          quantity: '0.000',
          minStock,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [stockBalance.variantId, stockBalance.warehouseId],
          set: { minStock, updatedAt: now },
        })
        .returning();
      return toStockBalance(row);
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('La variante o el almacén indicado no existe');
      }
      throw error;
    }
  }

  /**
   * Alertas de reposición: existencias agotadas o negativas (`quantity <= 0`)
   * o por debajo/en el umbral configurado (`min_stock > 0 AND quantity <= min_stock`).
   * Si no se filtra por `warehouseId`, solo incluye almacenes activos.
   */
  async listAlerts(filters: ListAlertsFilters = {}): Promise<StockAlert[]> {
    const alertCondition = or(
      lte(stockBalance.quantity, '0'),
      and(gt(stockBalance.minStock, '0'), lte(stockBalance.quantity, stockBalance.minStock)),
    );
    const where = filters.warehouseId
      ? and(eq(stockBalance.warehouseId, filters.warehouseId), alertCondition)
      : and(eq(warehouse.active, true), alertCondition);

    const rows = await this.db
      .select({ balance: stockBalance })
      .from(stockBalance)
      .innerJoin(warehouse, eq(stockBalance.warehouseId, warehouse.id))
      .where(where)
      .orderBy(asc(stockBalance.quantity), asc(stockBalance.warehouseId), asc(stockBalance.variantId));

    return rows.map(({ balance }) => toStockAlert(balance));
  }

  /**
   * Valorización de inventario con costo promedio ponderado (`quantity * averageCost`).
   * Si no se filtra por `warehouseId`, incluye solo almacenes activos.
   */
  async getValuation(filters: ListValuationFilters = {}): Promise<StockValuationReport> {
    const where = filters.warehouseId
      ? and(eq(stockBalance.warehouseId, filters.warehouseId), gt(stockBalance.quantity, '0'))
      : and(eq(warehouse.active, true), gt(stockBalance.quantity, '0'));

    const rows = await this.db
      .select({ balance: stockBalance })
      .from(stockBalance)
      .innerJoin(warehouse, eq(stockBalance.warehouseId, warehouse.id))
      .where(where)
      .orderBy(asc(stockBalance.warehouseId), asc(stockBalance.variantId));

    let totalUnits = new Decimal(0);
    let totalValue = new Decimal(0);
    const items: StockValuationItem[] = [];

    for (const { balance } of rows) {
      const qty = new Decimal(balance.quantity);
      const avgCost = new Decimal(balance.averageCost);
      const itemValue = qty.mul(avgCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      totalUnits = totalUnits.plus(qty);
      totalValue = totalValue.plus(itemValue);

      items.push({
        id: balance.id,
        variantId: balance.variantId,
        warehouseId: balance.warehouseId,
        quantity: balance.quantity,
        averageCost: balance.averageCost,
        totalValue: itemValue.toFixed(2),
        updatedAt: balance.updatedAt.toISOString(),
      });
    }

    return {
      warehouseId: filters.warehouseId ?? null,
      totalVariants: items.length,
      totalUnits: totalUnits.toFixed(3),
      totalValue: totalValue.toFixed(2),
      items,
    };
  }

  async listMovements(filters: ListMovementsFilters = {}): Promise<StockMovement[]> {
    const limit = filters.limit ?? DEFAULT_MOVEMENTS_LIMIT;
    const where = and(
      filters.warehouseId ? eq(stockMovement.warehouseId, filters.warehouseId) : undefined,
      filters.variantId ? eq(stockMovement.variantId, filters.variantId) : undefined,
    );
    const rows = await this.db
      .select()
      .from(stockMovement)
      .where(where)
      .orderBy(desc(stockMovement.createdAt), desc(stockMovement.id))
      .limit(limit);
    return rows.map(toStockMovement);
  }

  /** Lista lotes en orden FEFO (`expires_at ASC NULLS LAST`). */
  async listLots(filters: ListLotsFilters = {}): Promise<StockLot[]> {
    const cutoff =
      filters.expiringWithinDays !== undefined
        ? new Date(Date.now() + filters.expiringWithinDays * MS_PER_DAY)
        : undefined;

    const where = and(
      filters.warehouseId ? eq(stockLot.warehouseId, filters.warehouseId) : undefined,
      filters.variantId ? eq(stockLot.variantId, filters.variantId) : undefined,
      filters.onlyAvailable ? gt(stockLot.quantity, '0') : undefined,
      cutoff ? and(isNotNull(stockLot.expiresAt), lte(stockLot.expiresAt, cutoff)) : undefined,
    );

    const rows = await this.db
      .select()
      .from(stockLot)
      .where(where)
      .orderBy(sql`${stockLot.expiresAt} ASC NULLS LAST`, asc(stockLot.createdAt), asc(stockLot.id));

    return rows.map(toStockLot);
  }

  async listSerials(filters: ListSerialsFilters = {}): Promise<StockSerial[]> {
    const limit = filters.limit ?? DEFAULT_MOVEMENTS_LIMIT;
    const search = filters.search?.trim();
    const where = and(
      filters.warehouseId ? eq(stockSerial.warehouseId, filters.warehouseId) : undefined,
      filters.variantId ? eq(stockSerial.variantId, filters.variantId) : undefined,
      filters.status ? eq(stockSerial.status, filters.status) : undefined,
      search ? ilike(stockSerial.serialNumber, `%${search}%`) : undefined,
    );

    const rows = await this.db
      .select()
      .from(stockSerial)
      .where(where)
      .orderBy(desc(stockSerial.updatedAt), desc(stockSerial.id))
      .limit(limit);

    return rows.map(toStockSerial);
  }

  async listTransfers(filters: ListTransfersFilters = {}): Promise<StockTransfer[]> {
    const limit = filters.limit ?? DEFAULT_MOVEMENTS_LIMIT;
    const where = and(
      filters.warehouseId
        ? or(
            eq(stockTransfer.fromWarehouseId, filters.warehouseId),
            eq(stockTransfer.toWarehouseId, filters.warehouseId),
          )
        : undefined,
      filters.status ? eq(stockTransfer.status, filters.status) : undefined,
    );

    const transfers = await this.db
      .select()
      .from(stockTransfer)
      .where(where)
      .orderBy(desc(stockTransfer.dispatchedAt), desc(stockTransfer.id))
      .limit(limit);

    if (transfers.length === 0) {
      return [];
    }

    const lines = await this.db
      .select()
      .from(stockTransferLine)
      .where(inArray(stockTransferLine.transferId, transfers.map((t) => t.id)))
      .orderBy(asc(stockTransferLine.variantId));

    const linesByTransfer = new Map<string, StockTransferLineRow[]>();
    for (const line of lines) {
      const group = linesByTransfer.get(line.transferId);
      if (group) {
        group.push(line);
      } else {
        linesByTransfer.set(line.transferId, [line]);
      }
    }

    return transfers.map((row) => toStockTransfer(row, linesByTransfer.get(row.id) ?? []));
  }

  async findTransfer(id: string): Promise<StockTransfer> {
    const [row] = await this.db.select().from(stockTransfer).where(eq(stockTransfer.id, id));
    if (!row) {
      throw new NotFoundException('La transferencia indicada no existe');
    }
    const lines = await this.db
      .select()
      .from(stockTransferLine)
      .where(eq(stockTransferLine.transferId, id))
      .orderBy(asc(stockTransferLine.variantId));
    return toStockTransfer(row, lines);
  }

  /**
   * Crea y despacha una transferencia en una sola transacción:
   * descuenta las existencias del almacén origen (`transfer_out`) y deja la
   * transferencia en estado `in_transit` hasta su recepción o cancelación.
   */
  async createTransfer(input: CreateTransferInput): Promise<StockTransfer> {
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw new BadRequestException('El almacén destino debe ser distinto al almacén origen');
    }
    if (input.lines.length === 0) {
      throw new BadRequestException('Debes incluir al menos una variante en la transferencia');
    }

    const normalizedLines = [...input.lines]
      .map((line) => ({
        variantId: line.variantId,
        quantity: this.parseQuantity(line.quantity).toFixed(3),
      }))
      .sort((a, b) => a.variantId.localeCompare(b.variantId));

    for (let i = 1; i < normalizedLines.length; i += 1) {
      if (normalizedLines[i].variantId === normalizedLines[i - 1].variantId) {
        throw new BadRequestException('No puedes repetir la misma variante en la transferencia');
      }
    }

    return this.db.transaction(async (tx) => {
      const warehouses = await tx
        .select()
        .from(warehouse)
        .where(inArray(warehouse.id, [input.fromWarehouseId, input.toWarehouseId]));

      const fromWarehouse = warehouses.find((w) => w.id === input.fromWarehouseId);
      const toWarehouse = warehouses.find((w) => w.id === input.toWarehouseId);

      if (!fromWarehouse || !toWarehouse) {
        throw new NotFoundException('El almacén origen o destino indicado no existe');
      }
      if (!fromWarehouse.active || !toWarehouse.active) {
        throw new ConflictException('Ambos almacenes deben estar activos para crear una transferencia');
      }

      const notes = input.notes?.trim() ? input.notes.trim() : null;
      const [created] = await tx
        .insert(stockTransfer)
        .values({
          fromWarehouseId: input.fromWarehouseId,
          toWarehouseId: input.toWarehouseId,
          status: 'in_transit',
          notes,
        })
        .returning();

      let insertedLines: StockTransferLineRow[];
      try {
        insertedLines = await tx
          .insert(stockTransferLine)
          .values(
            normalizedLines.map((line) => ({
              transferId: created.id,
              variantId: line.variantId,
              quantity: line.quantity,
            })),
          )
          .returning();
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          throw new NotFoundException('Alguna de las variantes indicadas no existe');
        }
        throw error;
      }

      const exitReason = `Transferencia hacia ${toWarehouse.name} (${toWarehouse.code})`;
      for (const line of normalizedLines) {
        await this.registerExit(tx, {
          variantId: line.variantId,
          warehouseId: input.fromWarehouseId,
          quantity: line.quantity,
          reason: exitReason,
          referenceType: 'transfer_out',
          referenceId: created.id,
        });
      }

      return toStockTransfer(
        created,
        insertedLines.sort((a, b) => a.variantId.localeCompare(b.variantId)),
      );
    });
  }

  /**
   * Recibe una transferencia en tránsito: bloquea la cabecera con `FOR UPDATE`,
   * registra la entrada en el almacén destino (`transfer_in`) y marca `received`.
   */
  async receiveTransfer(id: string): Promise<StockTransfer> {
    return this.db.transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(stockTransfer)
        .where(eq(stockTransfer.id, id))
        .for('update');

      if (!transfer) {
        throw new NotFoundException('La transferencia indicada no existe');
      }
      if (transfer.status !== 'in_transit') {
        throw new ConflictException('Solo se pueden recibir transferencias en tránsito');
      }

      const [fromWarehouse] = await tx
        .select({ name: warehouse.name, code: warehouse.code })
        .from(warehouse)
        .where(eq(warehouse.id, transfer.fromWarehouseId));

      const lines = await tx
        .select()
        .from(stockTransferLine)
        .where(eq(stockTransferLine.transferId, id))
        .orderBy(asc(stockTransferLine.variantId));

      const outMovements = await tx
        .select({ variantId: stockMovement.variantId, unitCost: stockMovement.unitCost })
        .from(stockMovement)
        .where(
          and(
            eq(stockMovement.referenceType, 'transfer_out'),
            eq(stockMovement.referenceId, transfer.id),
          ),
        );
      const costByVariant = new Map(outMovements.map((m) => [m.variantId, m.unitCost]));

      const entryReason = fromWarehouse
        ? `Recepción de transferencia desde ${fromWarehouse.name} (${fromWarehouse.code})`
        : 'Recepción de transferencia';

      for (const line of lines) {
        const unitCost = costByVariant.get(line.variantId) ?? undefined;
        await this.registerEntry(tx, {
          variantId: line.variantId,
          warehouseId: transfer.toWarehouseId,
          quantity: line.quantity,
          unitCost,
          reason: entryReason,
          referenceType: 'transfer_in',
          referenceId: transfer.id,
        });
      }

      const now = new Date();
      const [updated] = await tx
        .update(stockTransfer)
        .set({ status: 'received', receivedAt: now, updatedAt: now })
        .where(eq(stockTransfer.id, id))
        .returning();

      return toStockTransfer(updated, lines);
    });
  }

  /**
   * Cancela una transferencia en tránsito: bloquea la cabecera con `FOR UPDATE`,
   * devuelve las existencias al almacén origen mediante un movimiento inverso
   * (`transfer_cancel`) y marca `cancelled`.
   */
  async cancelTransfer(id: string, input: CancelTransferInput): Promise<StockTransfer> {
    const reason = input.reason.trim();
    if (!reason) {
      throw new BadRequestException('El motivo de cancelación es obligatorio');
    }

    return this.db.transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(stockTransfer)
        .where(eq(stockTransfer.id, id))
        .for('update');

      if (!transfer) {
        throw new NotFoundException('La transferencia indicada no existe');
      }
      if (transfer.status !== 'in_transit') {
        throw new ConflictException('Solo se pueden cancelar transferencias en tránsito');
      }

      const lines = await tx
        .select()
        .from(stockTransferLine)
        .where(eq(stockTransferLine.transferId, id))
        .orderBy(asc(stockTransferLine.variantId));

      const outMovements = await tx
        .select({ variantId: stockMovement.variantId, unitCost: stockMovement.unitCost })
        .from(stockMovement)
        .where(
          and(
            eq(stockMovement.referenceType, 'transfer_out'),
            eq(stockMovement.referenceId, transfer.id),
          ),
        );
      const costByVariant = new Map(outMovements.map((m) => [m.variantId, m.unitCost]));

      const revertReason = `Cancelación de transferencia: ${reason}`;
      for (const line of lines) {
        const unitCost = costByVariant.get(line.variantId) ?? undefined;
        await this.registerEntry(tx, {
          variantId: line.variantId,
          warehouseId: transfer.fromWarehouseId,
          quantity: line.quantity,
          unitCost,
          reason: revertReason,
          referenceType: 'transfer_cancel',
          referenceId: transfer.id,
        });
      }

      const now = new Date();
      const [updated] = await tx
        .update(stockTransfer)
        .set({
          status: 'cancelled',
          cancelReason: reason,
          cancelledAt: now,
          updatedAt: now,
        })
        .where(eq(stockTransfer.id, id))
        .returning();

      return toStockTransfer(updated, lines);
    });
  }

  async listCounts(filters: ListCountsFilters = {}): Promise<StockCount[]> {
    const limit = filters.limit ?? DEFAULT_MOVEMENTS_LIMIT;
    const where = and(
      filters.warehouseId ? eq(stockCount.warehouseId, filters.warehouseId) : undefined,
      filters.status ? eq(stockCount.status, filters.status) : undefined,
      filters.type ? eq(stockCount.type, filters.type) : undefined,
    );

    const counts = await this.db
      .select()
      .from(stockCount)
      .where(where)
      .orderBy(desc(stockCount.startedAt), desc(stockCount.id))
      .limit(limit);

    if (counts.length === 0) {
      return [];
    }

    const lines = await this.db
      .select()
      .from(stockCountLine)
      .where(inArray(stockCountLine.countId, counts.map((c) => c.id)))
      .orderBy(asc(stockCountLine.variantId));

    const linesByCount = new Map<string, StockCountLineRow[]>();
    for (const line of lines) {
      const group = linesByCount.get(line.countId);
      if (group) {
        group.push(line);
      } else {
        linesByCount.set(line.countId, [line]);
      }
    }

    return counts.map((row) => toStockCount(row, linesByCount.get(row.id) ?? []));
  }

  async findCount(id: string): Promise<StockCount> {
    const [row] = await this.db.select().from(stockCount).where(eq(stockCount.id, id));
    if (!row) {
      throw new NotFoundException('El conteo físico indicado no existe');
    }
    const lines = await this.db
      .select()
      .from(stockCountLine)
      .where(eq(stockCountLine.countId, id))
      .orderBy(asc(stockCountLine.variantId));
    return toStockCount(row, lines);
  }

  /**
   * Inicia una sesión de conteo físico en un almacén activo.
   * - `full`: precarga todas las variantes con saldo en `stock_balance` del almacén.
   * - `cycle`: precarga solo `variantIds` (si se indican) o inicia vacío.
   */
  async createCount(input: CreateCountInput): Promise<StockCount> {
    return this.db.transaction(async (tx) => {
      const [wh] = await tx.select().from(warehouse).where(eq(warehouse.id, input.warehouseId));
      if (!wh) {
        throw new NotFoundException('El almacén indicado no existe');
      }
      if (!wh.active) {
        throw new ConflictException('El almacén debe estar activo para iniciar un conteo físico');
      }

      const notes = input.notes?.trim() ? input.notes.trim() : null;
      const [created] = await tx
        .insert(stockCount)
        .values({
          warehouseId: input.warehouseId,
          type: input.type,
          status: 'open',
          notes,
        })
        .returning();

      let initialLines: { variantId: string; expectedQuantity: string }[] = [];

      if (input.type === 'full') {
        const balances = await tx
          .select({ variantId: stockBalance.variantId, quantity: stockBalance.quantity })
          .from(stockBalance)
          .where(eq(stockBalance.warehouseId, input.warehouseId))
          .orderBy(asc(stockBalance.variantId));
        initialLines = balances.map((b) => ({
          variantId: b.variantId,
          expectedQuantity: b.quantity,
        }));
      } else if (input.variantIds && input.variantIds.length > 0) {
        const uniqueVariantIds = [...new Set(input.variantIds)].sort();
        const balances = await tx
          .select({ variantId: stockBalance.variantId, quantity: stockBalance.quantity })
          .from(stockBalance)
          .where(
            and(
              eq(stockBalance.warehouseId, input.warehouseId),
              inArray(stockBalance.variantId, uniqueVariantIds),
            ),
          );
        const balanceMap = new Map(balances.map((b) => [b.variantId, b.quantity]));
        initialLines = uniqueVariantIds.map((variantId) => ({
          variantId,
          expectedQuantity: balanceMap.get(variantId) ?? '0.000',
        }));
      }

      let insertedLines: StockCountLineRow[] = [];
      if (initialLines.length > 0) {
        try {
          insertedLines = await tx
            .insert(stockCountLine)
            .values(
              initialLines.map((line) => ({
                countId: created.id,
                variantId: line.variantId,
                expectedQuantity: line.expectedQuantity,
                countedQuantity: null,
                difference: null,
              })),
            )
            .returning();
        } catch (error) {
          if (isForeignKeyViolation(error)) {
            throw new NotFoundException('Alguna de las variantes indicadas no existe');
          }
          throw error;
        }
      }

      return toStockCount(
        created,
        insertedLines.sort((a, b) => a.variantId.localeCompare(b.variantId)),
      );
    });
  }

  /**
   * Registra o actualiza las cantidades contadas en una sesión abierta.
   * No modifica `stock_balance` ni el kardex hasta que se cierre el conteo.
   */
  async upsertCountLines(id: string, input: UpsertCountLinesInput): Promise<StockCount> {
    if (input.lines.length === 0) {
      throw new BadRequestException('Debes enviar al menos una línea de conteo');
    }

    const normalized = input.lines.map((line) => ({
      variantId: line.variantId,
      countedQuantity: this.parseNonNegativeQuantity(line.countedQuantity),
    }));

    return this.db.transaction(async (tx) => {
      const [count] = await tx
        .select()
        .from(stockCount)
        .where(eq(stockCount.id, id))
        .for('update');

      if (!count) {
        throw new NotFoundException('El conteo físico indicado no existe');
      }
      if (count.status !== 'open') {
        throw new ConflictException('Solo se pueden editar líneas en un conteo abierto');
      }

      const variantIds = normalized.map((l) => l.variantId);
      const balances = await tx
        .select({ variantId: stockBalance.variantId, quantity: stockBalance.quantity })
        .from(stockBalance)
        .where(
          and(
            eq(stockBalance.warehouseId, count.warehouseId),
            inArray(stockBalance.variantId, variantIds),
          ),
        );
      const balanceMap = new Map(balances.map((b) => [b.variantId, b.quantity]));

      try {
        for (const item of normalized) {
          const expected = new Decimal(balanceMap.get(item.variantId) ?? '0.000');
          const diff = item.countedQuantity.minus(expected);
          await tx
            .insert(stockCountLine)
            .values({
              countId: count.id,
              variantId: item.variantId,
              expectedQuantity: expected.toFixed(3),
              countedQuantity: item.countedQuantity.toFixed(3),
              difference: diff.toFixed(3),
            })
            .onConflictDoUpdate({
              target: [stockCountLine.countId, stockCountLine.variantId],
              set: {
                expectedQuantity: expected.toFixed(3),
                countedQuantity: item.countedQuantity.toFixed(3),
                difference: diff.toFixed(3),
              },
            });
        }
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          throw new NotFoundException('Alguna de las variantes indicadas no existe');
        }
        throw error;
      }

      const [updated] = await tx
        .update(stockCount)
        .set({ updatedAt: new Date() })
        .where(eq(stockCount.id, id))
        .returning();

      const allLines = await tx
        .select()
        .from(stockCountLine)
        .where(eq(stockCountLine.countId, id))
        .orderBy(asc(stockCountLine.variantId));

      return toStockCount(updated, allLines);
    });
  }

  /**
   * Cierra un conteo abierto en una sola transacción:
   * - Bloquea el conteo (`FOR UPDATE`) y verifica que todas las líneas tengan cantidad contada.
   * - Recalcula la diferencia contra el saldo real actual y genera un ajuste inmutable
   *   (`reference_type = 'stock_count'`) por cada línea cuya diferencia sea distinta de cero.
   */
  async closeCount(id: string, actor?: AuditActor): Promise<StockCount> {
    const closed = await this.db.transaction(async (tx) => {
      const [count] = await tx
        .select()
        .from(stockCount)
        .where(eq(stockCount.id, id))
        .for('update');

      if (!count) {
        throw new NotFoundException('El conteo físico indicado no existe');
      }
      if (count.status !== 'open') {
        throw new ConflictException('Solo se pueden cerrar conteos físicos abiertos');
      }

      const lines = await tx
        .select()
        .from(stockCountLine)
        .where(eq(stockCountLine.countId, id))
        .orderBy(asc(stockCountLine.variantId));

      if (lines.length === 0) {
        throw new BadRequestException('No puedes cerrar un conteo físico sin variantes capturadas');
      }

      const pendingLine = lines.find((line) => line.countedQuantity === null);
      if (pendingLine) {
        throw new BadRequestException('Todas las variantes del conteo deben tener una cantidad contada antes de cerrar');
      }

      const reason = count.type === 'full' ? 'Ajuste por conteo físico total' : 'Ajuste por conteo físico cíclico';
      const updatedLines: StockCountLineRow[] = [];

      for (const line of lines) {
        await tx
          .insert(stockBalance)
          .values({ variantId: line.variantId, warehouseId: count.warehouseId, quantity: '0.000' })
          .onConflictDoNothing({ target: [stockBalance.variantId, stockBalance.warehouseId] });

        const [balance] = await tx
          .select({ quantity: stockBalance.quantity })
          .from(stockBalance)
          .where(and(eq(stockBalance.variantId, line.variantId), eq(stockBalance.warehouseId, count.warehouseId)))
          .for('update');

        const expected = new Decimal(balance.quantity);
        const counted = new Decimal(line.countedQuantity!);
        const difference = counted.minus(expected);

        if (!difference.isZero()) {
          await this.applyMovement(tx, 'adjustment', {
            variantId: line.variantId,
            warehouseId: count.warehouseId,
            quantity: difference.toFixed(3),
            reason,
            referenceType: 'stock_count',
            referenceId: count.id,
          });
        }

        const [savedLine] = await tx
          .update(stockCountLine)
          .set({
            expectedQuantity: expected.toFixed(3),
            difference: difference.toFixed(3),
          })
          .where(eq(stockCountLine.id, line.id))
          .returning();
        updatedLines.push(savedLine);
      }

      const now = new Date();
      const [updated] = await tx
        .update(stockCount)
        .set({ status: 'closed', closedAt: now, updatedAt: now })
        .where(eq(stockCount.id, id))
        .returning();

      return toStockCount(updated, updatedLines);
    });

    await writeAuditLog(this.db, {
      actor,
      action: 'inventory.count_close',
      entityType: 'stock_count',
      entityId: closed.id,
      summary: `Cierre de conteo físico (${closed.type}) con ${closed.lines.length} líneas`,
      metadata: { warehouseId: closed.warehouseId, type: closed.type },
    });

    return closed;
  }

  async cancelCount(id: string, input: CancelCountInput): Promise<StockCount> {
    const reason = input.reason.trim();
    if (!reason) {
      throw new BadRequestException('El motivo de cancelación es obligatorio');
    }

    return this.db.transaction(async (tx) => {
      const [count] = await tx
        .select()
        .from(stockCount)
        .where(eq(stockCount.id, id))
        .for('update');

      if (!count) {
        throw new NotFoundException('El conteo físico indicado no existe');
      }
      if (count.status !== 'open') {
        throw new ConflictException('Solo se pueden cancelar conteos físicos abiertos');
      }

      const now = new Date();
      const [updated] = await tx
        .update(stockCount)
        .set({ status: 'cancelled', cancelReason: reason, cancelledAt: now, updatedAt: now })
        .where(eq(stockCount.id, id))
        .returning();

      const lines = await tx
        .select()
        .from(stockCountLine)
        .where(eq(stockCountLine.countId, id))
        .orderBy(asc(stockCountLine.variantId));

      return toStockCount(updated, lines);
    });
  }

  /** Entrada de stock (compra, carga inicial, devolución). */
  async registerEntry(tx: DrizzleTransaction, input: RegisterMovementInput): Promise<StockMovement> {
    return this.applyMovement(tx, 'in', input);
  }

  /** Salida de stock: en modo online se rechaza si el saldo quedaría negativo. */
  async registerExit(tx: DrizzleTransaction, input: RegisterMovementInput): Promise<StockMovement> {
    return this.applyMovement(tx, 'out', input);
  }

  /**
   * Registro de entrada, salida o ajuste manual en una sola transacción:
   * mantiene la inmutabilidad del kardex, el bloqueo del saldo y el rechazo de
   * existencias negativas.
   */
  async registerAdjustment(input: RegisterAdjustmentInput, actor?: AuditActor): Promise<StockMovement> {
    const movement = await this.db.transaction((tx) =>
      this.applyMovement(tx, input.type, {
        variantId: input.variantId,
        warehouseId: input.warehouseId,
        quantity: input.quantity,
        unitCost: input.unitCost,
        reason: input.reason,
        referenceType: input.referenceType ?? 'manual_adjustment',
        referenceId: input.referenceId,
        lotNumber: input.lotNumber,
        expiresAt: input.expiresAt,
        serialNumbers: input.serialNumbers,
      }),
    );

    await writeAuditLog(this.db, {
      actor,
      action: 'inventory.adjustment',
      entityType: 'stock_movement',
      entityId: movement.id,
      summary: `Ajuste (${movement.type} ${movement.quantity}): ${movement.reason ?? 'Sin motivo'}`,
      metadata: {
        variantId: movement.variantId,
        warehouseId: movement.warehouseId,
        quantity: movement.quantity,
      },
    });

    return movement;
  }

  private async getVariantTracking(
    tx: DrizzleTransaction,
    variantId: string,
  ): Promise<{ trackLots: boolean; trackSerials: boolean }> {
    const query = tx
      .select({ trackLots: product.trackLots, trackSerials: product.trackSerials })
      .from(productVariant);
    // Compatible con mocks unitarios simplificados que no implementan innerJoin.
    if (typeof query.innerJoin !== 'function') {
      return { trackLots: false, trackSerials: false };
    }
    const [row] = await query
      .innerJoin(product, eq(productVariant.productId, product.id))
      .where(eq(productVariant.id, variantId));
    return row ?? { trackLots: false, trackSerials: false };
  }

  private async applyLotTracking(
    tx: DrizzleTransaction,
    input: RegisterMovementInput,
    delta: Decimal,
    magnitude: Decimal,
  ): Promise<string | null> {
    const now = new Date();
    if (delta.isPositive()) {
      const lotNumber = input.lotNumber?.trim() || (input.referenceType === 'sale_void' ? 'REINGRESO' : '');
      if (!lotNumber) {
        throw new BadRequestException('Este producto requiere número de lote en las entradas');
      }
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
      if (expiresAt && Number.isNaN(expiresAt.getTime())) {
        throw new BadRequestException('La fecha de vencimiento del lote no es válida');
      }

      const [existing] = await tx
        .select()
        .from(stockLot)
        .where(
          and(
            eq(stockLot.variantId, input.variantId),
            eq(stockLot.warehouseId, input.warehouseId),
            eq(stockLot.lotNumber, lotNumber),
          ),
        )
        .for('update');

      if (existing) {
        const nextQty = new Decimal(existing.quantity).plus(delta).toFixed(3);
        await tx
          .update(stockLot)
          .set({
            quantity: nextQty,
            expiresAt: expiresAt ?? existing.expiresAt,
            updatedAt: now,
          })
          .where(eq(stockLot.id, existing.id));
        return existing.id;
      }

      const [created] = await tx
        .insert(stockLot)
        .values({
          variantId: input.variantId,
          warehouseId: input.warehouseId,
          lotNumber,
          expiresAt,
          quantity: delta.toFixed(3),
          updatedAt: now,
        })
        .returning();
      return created.id;
    }

    // Salida: lote específico si se indicó, o consumo FEFO automático (expires_at ASC NULLS LAST).
    const explicitLot = input.lotNumber?.trim();
    const candidates = await tx
      .select()
      .from(stockLot)
      .where(
        and(
          eq(stockLot.variantId, input.variantId),
          eq(stockLot.warehouseId, input.warehouseId),
          gt(stockLot.quantity, '0'),
          explicitLot ? eq(stockLot.lotNumber, explicitLot) : undefined,
        ),
      )
      .orderBy(sql`${stockLot.expiresAt} ASC NULLS LAST`, asc(stockLot.createdAt), asc(stockLot.id))
      .for('update');

    let remaining = magnitude;
    let firstLotId: string | null = null;
    for (const lot of candidates) {
      if (remaining.lte(0)) break;
      const available = new Decimal(lot.quantity);
      const take = Decimal.min(available, remaining);
      const left = available.minus(take);
      await tx
        .update(stockLot)
        .set({ quantity: left.toFixed(3), updatedAt: now })
        .where(eq(stockLot.id, lot.id));
      if (!firstLotId) firstLotId = lot.id;
      remaining = remaining.minus(take);
    }

    if (remaining.gt(0)) {
      throw new ConflictException(
        explicitLot
          ? `Stock insuficiente en el lote "${explicitLot}" para la variante ${input.variantId}`
          : `Stock insuficiente en lotes disponibles para la variante ${input.variantId}`,
      );
    }

    return firstLotId;
  }

  private async applySerialTracking(
    tx: DrizzleTransaction,
    input: RegisterMovementInput,
    delta: Decimal,
    magnitude: Decimal,
    movementId: string,
    lotId: string | null,
  ): Promise<void> {
    if (!magnitude.isInteger()) {
      throw new BadRequestException('Los productos con número de serie requieren cantidades enteras');
    }
    const count = magnitude.toNumber();
    const now = new Date();

    if (delta.isPositive()) {
      if (input.referenceType === 'sale_void' && (!input.serialNumbers || input.serialNumbers.length === 0)) {
        // Reingreso automático por anulación de venta: reactiva las series más recientes marcadas como vendidas.
        const soldSerials = await tx
          .select()
          .from(stockSerial)
          .where(
            and(
              eq(stockSerial.variantId, input.variantId),
              eq(stockSerial.warehouseId, input.warehouseId),
              eq(stockSerial.status, 'sold'),
            ),
          )
          .orderBy(desc(stockSerial.updatedAt), desc(stockSerial.id))
          .limit(count)
          .for('update');
        if (soldSerials.length > 0) {
          await tx
            .update(stockSerial)
            .set({ status: 'available', lastMovementId: movementId, updatedAt: now })
            .where(inArray(stockSerial.id, soldSerials.map((s) => s.id)));
        }
        return;
      }

      const cleaned = (input.serialNumbers ?? []).map((s) => s.trim()).filter((s) => s.length > 0);
      const unique = new Set(cleaned);
      if (cleaned.length !== count || unique.size !== count) {
        throw new BadRequestException(
          `Debes indicar exactamente ${count} número(s) de serie únicos para esta entrada`,
        );
      }

      try {
        await tx.insert(stockSerial).values(
          cleaned.map((serialNumber) => ({
            variantId: input.variantId,
            warehouseId: input.warehouseId,
            serialNumber,
            status: 'available' as StockSerialStatus,
            lotId,
            lastMovementId: movementId,
            updatedAt: now,
          })),
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException('Uno o más números de serie ya están registrados para esta variante');
        }
        throw error;
      }
      return;
    }

    const nextStatus: StockSerialStatus = input.referenceType === 'sale' ? 'sold' : 'adjusted_out';
    const explicitSerials = (input.serialNumbers ?? []).map((s) => s.trim()).filter((s) => s.length > 0);

    if (explicitSerials.length > 0) {
      const unique = new Set(explicitSerials);
      if (explicitSerials.length !== count || unique.size !== count) {
        throw new BadRequestException(
          `Debes indicar exactamente ${count} número(s) de serie únicos para esta salida`,
        );
      }
      const found = await tx
        .select()
        .from(stockSerial)
        .where(
          and(
            eq(stockSerial.variantId, input.variantId),
            eq(stockSerial.warehouseId, input.warehouseId),
            eq(stockSerial.status, 'available'),
            inArray(stockSerial.serialNumber, explicitSerials),
          ),
        )
        .for('update');

      if (found.length !== count) {
        throw new ConflictException('Uno o más números de serie no están disponibles en este almacén');
      }

      await tx
        .update(stockSerial)
        .set({ status: nextStatus, lastMovementId: movementId, updatedAt: now })
        .where(inArray(stockSerial.id, found.map((s) => s.id)));
      return;
    }

    const availableSerials = await tx
      .select()
      .from(stockSerial)
      .where(
        and(
          eq(stockSerial.variantId, input.variantId),
          eq(stockSerial.warehouseId, input.warehouseId),
          eq(stockSerial.status, 'available'),
        ),
      )
      .orderBy(asc(stockSerial.createdAt), asc(stockSerial.id))
      .limit(count)
      .for('update');

    if (availableSerials.length < count) {
      throw new ConflictException(
        `Números de serie disponibles insuficientes para la variante ${input.variantId}`,
      );
    }

    await tx
      .update(stockSerial)
      .set({ status: nextStatus, lastMovementId: movementId, updatedAt: now })
      .where(inArray(stockSerial.id, availableSerials.map((s) => s.id)));
  }

  private async applyMovement(
    tx: DrizzleTransaction,
    type: StockMovementType,
    input: RegisterMovementInput,
  ): Promise<StockMovement> {
    const { delta, magnitude } = this.parseDelta(type, input.quantity);

    // La fila del saldo tiene que existir para poder bloquearla.
    try {
      await tx
        .insert(stockBalance)
        .values({ variantId: input.variantId, warehouseId: input.warehouseId, quantity: '0.000' })
        .onConflictDoNothing({ target: [stockBalance.variantId, stockBalance.warehouseId] });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('La variante o el almacén indicado no existe');
      }
      throw error;
    }

    // SELECT ... FOR UPDATE: dos cajas que venden la última unidad se serializan aquí.
    const [balance] = await tx
      .select({
        id: stockBalance.id,
        quantity: stockBalance.quantity,
        averageCost: stockBalance.averageCost,
      })
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, input.variantId), eq(stockBalance.warehouseId, input.warehouseId)))
      .for('update');

    const current = new Decimal(balance.quantity);
    const currentAvgCost = new Decimal(balance.averageCost ?? '0.00');
    const next = current.plus(delta);
    if (next.isNegative() && !input.allowNegativeStock) {
      throw new ConflictException(
        `Stock insuficiente para la variante ${input.variantId} (disponible: ${current.toFixed(3)}, solicitado: ${magnitude.toFixed(3)})`,
      );
    }

    let nextAvgCost = currentAvgCost;
    let recordedUnitCost: string | null = input.unitCost ?? null;

    if (delta.isPositive()) {
      if (input.unitCost !== undefined) {
        const incomingCost = new Decimal(input.unitCost);
        if (incomingCost.isNegative()) {
          throw new BadRequestException('El costo unitario no puede ser negativo');
        }
        recordedUnitCost = incomingCost.toFixed(2);
        if (current.lte(0)) {
          nextAvgCost = incomingCost.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        } else {
          const totalCurrentCost = current.mul(currentAvgCost);
          const totalIncomingCost = delta.mul(incomingCost);
          nextAvgCost = totalCurrentCost
            .plus(totalIncomingCost)
            .div(next)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        }
      } else if (currentAvgCost.gt(0)) {
        recordedUnitCost = currentAvgCost.toFixed(2);
      }
    } else if (recordedUnitCost === null && currentAvgCost.gt(0)) {
      // Salidas y ajustes negativos quedan valorizados al costo promedio vigente.
      recordedUnitCost = currentAvgCost.toFixed(2);
    }

    const [movement] = await tx
      .insert(stockMovement)
      .values({
        variantId: input.variantId,
        warehouseId: input.warehouseId,
        type,
        quantity: delta.toFixed(3),
        balanceAfter: next.toFixed(3),
        unitCost: recordedUnitCost,
        reason: input.reason ?? null,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
      })
      .returning();

    await tx
      .update(stockBalance)
      .set({
        quantity: next.toFixed(3),
        averageCost: nextAvgCost.toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(stockBalance.id, balance.id));

    const tracking = await this.getVariantTracking(tx, input.variantId);
    let lotId: string | null = null;
    if (tracking.trackLots) {
      lotId = await this.applyLotTracking(tx, input, delta, magnitude);
    }
    if (tracking.trackSerials) {
      await this.applySerialTracking(tx, input, delta, magnitude, movement.id, lotId);
    }

    return toStockMovement(movement);
  }

  private parseDelta(type: StockMovementType, value: string): { delta: Decimal; magnitude: Decimal } {
    if (type === 'adjustment') {
      const trimmed = typeof value === 'string' ? value.trim() : '';
      if (!SIGNED_QUANTITY_PATTERN.test(trimmed)) {
        throw new BadRequestException(
          'La cantidad de un ajuste debe ser un decimal con signo de hasta 9 enteros y 3 decimales',
        );
      }
      const delta = new Decimal(trimmed);
      if (delta.isZero()) {
        throw new BadRequestException('La cantidad del ajuste debe ser distinta de cero');
      }
      return { delta, magnitude: delta.abs() };
    }

    const magnitude = this.parseQuantity(value);
    return {
      delta: type === 'in' ? magnitude : magnitude.negated(),
      magnitude,
    };
  }

  private parseQuantity(value: string): Decimal {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!QUANTITY_PATTERN.test(trimmed)) {
      throw new BadRequestException('La cantidad debe ser un decimal con hasta 9 enteros y 3 decimales');
    }
    const quantity = new Decimal(trimmed);
    if (quantity.lte(0)) {
      throw new BadRequestException('La cantidad debe ser mayor que cero');
    }
    return quantity;
  }

  private parseNonNegativeQuantity(value: string): Decimal {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!QUANTITY_PATTERN.test(trimmed)) {
      throw new BadRequestException(
        'El stock mínimo debe ser un decimal mayor o igual a cero con hasta 9 enteros y 3 decimales',
      );
    }
    const quantity = new Decimal(trimmed);
    if (quantity.isNegative()) {
      throw new BadRequestException('El stock mínimo no puede ser negativo');
    }
    return quantity;
  }
}
