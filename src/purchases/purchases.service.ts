import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import { writeAuditLog, type AuditActor } from '../database/audit.js';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation } from '../database/pg-errors.js';
import {
  purchaseOrder,
  purchaseOrderLine,
  supplier,
  warehouse,
  type PurchaseOrderLineRow,
  type PurchaseOrderRow,
  type PurchaseOrderStatus,
  type SupplierRow,
} from '../database/schema.js';
import { InventoryService } from '../inventory/inventory.service.js';
import type {
  CancelPurchaseOrderInput,
  CreatePurchaseOrderInput,
  CreateSupplierInput,
  ListPurchaseOrdersFilters,
  ListSuppliersFilters,
  PurchaseOrderDto,
  PurchaseOrderLineDto,
  ReceivePurchaseOrderInput,
  SupplierDto,
  UpdateSupplierInput,
} from './purchases.types.js';

const DEFAULT_LIMIT = 50;

function toSupplierDto(row: SupplierRow): SupplierDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    taxId: row.taxId,
    email: row.email,
    phone: row.phone,
    address: row.address,
    notes: row.notes,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toOrderLineDto(row: PurchaseOrderLineRow): PurchaseOrderLineDto {
  const ordered = new Decimal(row.orderedQuantity);
  const received = new Decimal(row.receivedQuantity);
  const pending = Decimal.max(0, ordered.minus(received));

  return {
    id: row.id,
    variantId: row.variantId,
    orderedQuantity: row.orderedQuantity,
    receivedQuantity: row.receivedQuantity,
    pendingQuantity: pending.toFixed(3),
    unitCost: row.unitCost,
    taxRate: row.taxRate,
    lineTotal: row.lineTotal,
  };
}

function toOrderDto(row: PurchaseOrderRow, lines: PurchaseOrderLineRow[]): PurchaseOrderDto {
  return {
    id: row.id,
    supplierId: row.supplierId,
    warehouseId: row.warehouseId,
    status: row.status,
    subtotal: row.subtotal,
    taxTotal: row.taxTotal,
    total: row.total,
    notes: row.notes,
    cancelReason: row.cancelReason,
    orderedAt: row.orderedAt.toISOString(),
    receivedAt: row.receivedAt ? row.receivedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    lines: lines.map(toOrderLineDto),
  };
}

@Injectable()
export class PurchasesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    private readonly inventory: InventoryService,
  ) {}

  async listSuppliers(filters: ListSuppliersFilters = {}): Promise<SupplierDto[]> {
    const limit = filters.limit ?? DEFAULT_LIMIT;
    const search = filters.search?.trim();
    const searchCondition = search
      ? or(
          ilike(supplier.code, `%${search}%`),
          ilike(supplier.name, `%${search}%`),
          ilike(supplier.taxId, `%${search}%`),
          ilike(supplier.email, `%${search}%`),
          ilike(supplier.phone, `%${search}%`),
        )
      : undefined;

    const where = and(
      filters.active === undefined ? undefined : eq(supplier.active, filters.active),
      searchCondition,
    );

    const rows = await this.db
      .select()
      .from(supplier)
      .where(where)
      .orderBy(asc(supplier.name), asc(supplier.id))
      .limit(limit);

    return rows.map(toSupplierDto);
  }

  async findSupplier(id: string): Promise<SupplierDto> {
    const [row] = await this.db.select().from(supplier).where(eq(supplier.id, id));
    if (!row) {
      throw new NotFoundException('El proveedor indicado no existe');
    }
    return toSupplierDto(row);
  }

  async createSupplier(input: CreateSupplierInput): Promise<SupplierDto> {
    const code = input.code.trim();
    const name = input.name.trim();
    try {
      const [created] = await this.db
        .insert(supplier)
        .values({
          code,
          name,
          taxId: input.taxId ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
          notes: input.notes ?? null,
          active: input.active ?? true,
        })
        .returning();
      return toSupplierDto(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un proveedor con el código "${code}"`);
      }
      throw error;
    }
  }

  async updateSupplier(id: string, input: UpdateSupplierInput): Promise<SupplierDto> {
    const patch: Partial<typeof supplier.$inferInsert> = { updatedAt: new Date() };
    if (input.code !== undefined) patch.code = input.code.trim();
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.taxId !== undefined) patch.taxId = input.taxId;
    if (input.email !== undefined) patch.email = input.email;
    if (input.phone !== undefined) patch.phone = input.phone;
    if (input.address !== undefined) patch.address = input.address;
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.active !== undefined) patch.active = input.active;

    try {
      const [updated] = await this.db
        .update(supplier)
        .set(patch)
        .where(eq(supplier.id, id))
        .returning();
      if (!updated) {
        throw new NotFoundException('El proveedor indicado no existe');
      }
      return toSupplierDto(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un proveedor con el código "${patch.code ?? ''}"`);
      }
      throw error;
    }
  }

  async listOrders(filters: ListPurchaseOrdersFilters = {}): Promise<PurchaseOrderDto[]> {
    const limit = filters.limit ?? DEFAULT_LIMIT;
    const where = and(
      filters.supplierId ? eq(purchaseOrder.supplierId, filters.supplierId) : undefined,
      filters.warehouseId ? eq(purchaseOrder.warehouseId, filters.warehouseId) : undefined,
      filters.status ? eq(purchaseOrder.status, filters.status) : undefined,
    );

    const orders = await this.db
      .select()
      .from(purchaseOrder)
      .where(where)
      .orderBy(desc(purchaseOrder.orderedAt), desc(purchaseOrder.id))
      .limit(limit);

    if (orders.length === 0) {
      return [];
    }

    const lines = await this.db
      .select()
      .from(purchaseOrderLine)
      .where(inArray(purchaseOrderLine.orderId, orders.map((o) => o.id)))
      .orderBy(asc(purchaseOrderLine.variantId));

    const linesByOrder = new Map<string, PurchaseOrderLineRow[]>();
    for (const line of lines) {
      const bucket = linesByOrder.get(line.orderId) ?? [];
      bucket.push(line);
      linesByOrder.set(line.orderId, bucket);
    }

    return orders.map((row) => toOrderDto(row, linesByOrder.get(row.id) ?? []));
  }

  async findOrder(id: string): Promise<PurchaseOrderDto> {
    const [row] = await this.db.select().from(purchaseOrder).where(eq(purchaseOrder.id, id));
    if (!row) {
      throw new NotFoundException('La orden de compra indicada no existe');
    }
    const lines = await this.db
      .select()
      .from(purchaseOrderLine)
      .where(eq(purchaseOrderLine.orderId, id))
      .orderBy(asc(purchaseOrderLine.variantId));
    return toOrderDto(row, lines);
  }

  async createOrder(input: CreatePurchaseOrderInput): Promise<PurchaseOrderDto> {
    if (input.lines.length === 0) {
      throw new BadRequestException('La orden de compra necesita al menos una línea');
    }

    let subtotal = new Decimal(0);
    let taxTotal = new Decimal(0);
    let total = new Decimal(0);

    const preparedLines = input.lines.map((line) => {
      const qty = new Decimal(line.quantity);
      const unitCost = new Decimal(line.unitCost);
      const taxRate = new Decimal(line.taxRate ?? '0.00');
      const net = qty.mul(unitCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const tax = net.mul(taxRate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const lineTotal = net.plus(tax);

      subtotal = subtotal.plus(net);
      taxTotal = taxTotal.plus(tax);
      total = total.plus(lineTotal);

      return {
        variantId: line.variantId,
        orderedQuantity: qty.toFixed(3),
        unitCost: unitCost.toFixed(2),
        taxRate: taxRate.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
      };
    });

    return this.db.transaction(async (tx) => {
      const [sup] = await tx.select().from(supplier).where(eq(supplier.id, input.supplierId));
      if (!sup) {
        throw new NotFoundException('El proveedor indicado no existe');
      }
      if (!sup.active) {
        throw new ConflictException('El proveedor indicado está inactivo');
      }

      const [wh] = await tx.select().from(warehouse).where(eq(warehouse.id, input.warehouseId));
      if (!wh) {
        throw new NotFoundException('El almacén indicado no existe');
      }
      if (!wh.active) {
        throw new ConflictException('El almacén indicado está inactivo');
      }

      const [created] = await tx
        .insert(purchaseOrder)
        .values({
          supplierId: input.supplierId,
          warehouseId: input.warehouseId,
          status: 'ordered',
          subtotal: subtotal.toFixed(2),
          taxTotal: taxTotal.toFixed(2),
          total: total.toFixed(2),
          notes: input.notes?.trim() || null,
        })
        .returning();

      let insertedLines: PurchaseOrderLineRow[];
      try {
        insertedLines = await tx
          .insert(purchaseOrderLine)
          .values(
            preparedLines.map((line) => ({
              orderId: created.id,
              variantId: line.variantId,
              orderedQuantity: line.orderedQuantity,
              receivedQuantity: '0.000',
              unitCost: line.unitCost,
              taxRate: line.taxRate,
              lineTotal: line.lineTotal,
            })),
          )
          .returning();
      } catch (error) {
        if (isForeignKeyViolation(error)) {
          throw new NotFoundException('Alguna de las variantes indicadas no existe');
        }
        throw error;
      }

      return toOrderDto(
        created,
        insertedLines.sort((a, b) => a.variantId.localeCompare(b.variantId)),
      );
    });
  }

  /**
   * Recepción parcial o total de una orden de compra en una sola transacción:
   * bloquea la orden (`FOR UPDATE`), valida pendientes e ingresa la mercancía
   * a través de `InventoryService.registerEntry` (actualizando kardex, saldos,
   * costo promedio ponderado y lotes/series si aplican).
   */
  async receiveOrder(
    id: string,
    input: ReceivePurchaseOrderInput,
    actor?: AuditActor,
  ): Promise<PurchaseOrderDto> {
    if (input.lines.length === 0) {
      throw new BadRequestException('Debes indicar al menos una línea a recibir');
    }

    const updated = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(purchaseOrder)
        .where(eq(purchaseOrder.id, id))
        .for('update');

      if (!order) {
        throw new NotFoundException('La orden de compra indicada no existe');
      }
      if (order.status !== 'ordered' && order.status !== 'partial') {
        throw new ConflictException('Solo se puede recibir mercancía en órdenes pendientes o parciales');
      }

      const [sup] = await tx
        .select({ name: supplier.name })
        .from(supplier)
        .where(eq(supplier.id, order.supplierId));

      const orderLines = await tx
        .select()
        .from(purchaseOrderLine)
        .where(eq(purchaseOrderLine.orderId, id))
        .orderBy(asc(purchaseOrderLine.variantId));

      const lineMap = new Map(orderLines.map((line) => [line.variantId, line]));
      const orderedIncoming = [...input.lines].sort((a, b) => a.variantId.localeCompare(b.variantId));

      const reasonPrefix = `Recepción OC ${order.id.slice(0, 8)}${sup ? ` (${sup.name})` : ''}`;
      const reason = input.notes?.trim() ? `${reasonPrefix}: ${input.notes.trim()}` : reasonPrefix;

      for (const incoming of orderedIncoming) {
        const line = lineMap.get(incoming.variantId);
        if (!line) {
          throw new BadRequestException(`La variante ${incoming.variantId} no pertenece a esta orden de compra`);
        }
        const qty = new Decimal(incoming.quantity);
        const alreadyReceived = new Decimal(line.receivedQuantity);
        const orderedQty = new Decimal(line.orderedQuantity);
        const nextReceived = alreadyReceived.plus(qty);

        if (nextReceived.gt(orderedQty)) {
          const pending = orderedQty.minus(alreadyReceived);
          throw new ConflictException(
            `La cantidad recibida (${qty.toFixed(3)}) supera el pendiente (${pending.toFixed(3)}) para la variante ${incoming.variantId}`,
          );
        }

        const unitCost = incoming.unitCost ? new Decimal(incoming.unitCost).toFixed(2) : line.unitCost;

        await this.inventory.registerEntry(tx, {
          variantId: line.variantId,
          warehouseId: order.warehouseId,
          quantity: qty.toFixed(3),
          unitCost,
          reason,
          referenceType: 'purchase',
          referenceId: order.id,
          lotNumber: incoming.lotNumber,
          expiresAt: incoming.expiresAt,
          serialNumbers: incoming.serialNumbers,
        });

        await tx
          .update(purchaseOrderLine)
          .set({ receivedQuantity: nextReceived.toFixed(3) })
          .where(eq(purchaseOrderLine.id, line.id));

        line.receivedQuantity = nextReceived.toFixed(3);
      }

      const allReceived = orderLines.every((line) =>
        new Decimal(line.receivedQuantity).gte(new Decimal(line.orderedQuantity)),
      );
      const nextStatus: PurchaseOrderStatus = allReceived ? 'received' : 'partial';
      const now = new Date();

      const [updatedOrder] = await tx
        .update(purchaseOrder)
        .set({
          status: nextStatus,
          receivedAt: allReceived ? now : order.receivedAt,
          updatedAt: now,
        })
        .where(eq(purchaseOrder.id, id))
        .returning();

      return toOrderDto(updatedOrder, orderLines);
    });

    await writeAuditLog(this.db, {
      actor,
      action: 'purchase.receive',
      entityType: 'purchase_order',
      entityId: updated.id,
      summary: `Recepción de orden de compra ${updated.id.slice(0, 8)} (${updated.status})`,
      metadata: { warehouseId: updated.warehouseId, status: updated.status },
    });

    return updated;
  }

  async cancelOrder(
    id: string,
    input: CancelPurchaseOrderInput,
    actor?: AuditActor,
  ): Promise<PurchaseOrderDto> {
    const reason = input.reason.trim();
    if (!reason) {
      throw new BadRequestException('El motivo de cancelación es obligatorio');
    }

    const cancelled = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(purchaseOrder)
        .where(eq(purchaseOrder.id, id))
        .for('update');

      if (!order) {
        throw new NotFoundException('La orden de compra indicada no existe');
      }
      if (order.status !== 'ordered') {
        throw new ConflictException(
          'Solo se pueden cancelar órdenes de compra que aún no han recibido mercancía',
        );
      }

      const now = new Date();
      const [updated] = await tx
        .update(purchaseOrder)
        .set({
          status: 'cancelled',
          cancelReason: reason,
          cancelledAt: now,
          updatedAt: now,
        })
        .where(eq(purchaseOrder.id, id))
        .returning();

      const lines = await tx
        .select()
        .from(purchaseOrderLine)
        .where(eq(purchaseOrderLine.orderId, id))
        .orderBy(asc(purchaseOrderLine.variantId));

      return toOrderDto(updated, lines);
    });

    await writeAuditLog(this.db, {
      actor,
      action: 'purchase.cancel',
      entityType: 'purchase_order',
      entityId: cancelled.id,
      summary: `Cancelación de orden de compra ${cancelled.id.slice(0, 8)}: ${reason}`,
      metadata: { warehouseId: cancelled.warehouseId },
    });

    return cancelled;
  }
}
