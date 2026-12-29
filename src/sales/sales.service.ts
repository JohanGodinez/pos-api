import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import { writeAuditLog, type AuditActor } from '../database/audit.js';
import {
  DRIZZLE,
  type DrizzleDatabase,
  type DrizzleTransaction,
} from '../database/database.module.js';
import {
  auditLog,
  cashMovement,
  cashSession,
  customer,
  customerCreditMovement,
  payment,
  productVariant,
  sale,
  saleLine,
  saleReturn,
  saleReturnLine,
  type PaymentMethod,
  type PaymentRow,
  type SaleLineRow,
  type SaleReturnLineRow,
  type SaleReturnRow,
  type SaleRow,
  type UserRole,
} from '../database/schema.js';
import { InventoryService } from '../inventory/inventory.service.js';
import {
  parseSalesBoundaryDate,
  type CreateSale,
  type CreateSaleReturn,
  type VoidSale,
} from './sales.schema.js';
import {
  DISCOUNT_LIMIT_PERCENT_BY_ROLE,
  type CreateSaleResult,
  type DiscountPolicyDto,
  type ListSalesFilters,
  type PaymentDto,
  type SaleDto,
  type SaleLineDto,
  type SalePaymentSummaryDto,
  type SaleReturnDto,
  type SaleReturnLineDto,
  type SaleSummaryDto,
} from './sales.types.js';

const MONEY_DECIMALS = 2;
const QUANTITY_DECIMALS = 3;
const DEFAULT_SALES_LIMIT = 50;

interface ComputedLine {
  variantId: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
}

interface ComputedLineCheck {
  gross: Decimal;
  discount: Decimal;
}

interface ComputedTotals {
  lines: ComputedLine[];
  lineChecks: ComputedLineCheck[];
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

interface ComputedPayment {
  method: PaymentMethod;
  amount: string;
  tendered: string | null;
  changeAmount: string | null;
  reference: string | null;
}

function toSaleLineDto(row: SaleLineRow): SaleLineDto {
  return {
    id: row.id,
    variantId: row.variantId,
    quantity: row.quantity,
    unitPrice: row.unitPrice,
    discountAmount: row.discountAmount,
    taxRate: row.taxRate,
    taxAmount: row.taxAmount,
    lineTotal: row.lineTotal,
  };
}

function toPaymentDto(row: PaymentRow): PaymentDto {
  return {
    id: row.id,
    method: row.method,
    amount: row.amount,
    tendered: row.tendered,
    changeAmount: row.changeAmount,
    reference: row.reference,
    createdAt: row.createdAt.toISOString(),
  };
}

function splitDiscountAmounts(
  discountTotal: string,
  lineDiscounts: readonly string[],
): { lineDiscountTotal: string; ticketDiscountAmount: string } {
  const linesSum = lineDiscounts.reduce((sum, value) => sum.plus(new Decimal(value)), new Decimal(0));
  const ticket = new Decimal(discountTotal).minus(linesSum);
  return {
    lineDiscountTotal: linesSum.toFixed(MONEY_DECIMALS),
    ticketDiscountAmount: ticket.toFixed(MONEY_DECIMALS),
  };
}

/**
 * Obtiene el porcentaje máximo de descuento permitido para un conjunto de roles.
 * Si el usuario tiene varios roles, aplica el límite más alto entre ellos.
 */
export function resolveMaxDiscountPercent(roles: readonly UserRole[]): Decimal {
  return roles.reduce((max, role) => {
    const raw = DISCOUNT_LIMIT_PERCENT_BY_ROLE[role];
    if (raw === undefined) {
      return max;
    }
    const limit = new Decimal(raw);
    return limit.gt(max) ? limit : max;
  }, new Decimal(0));
}

/**
 * Prorratea el descuento a nivel de ticket entre las líneas con importe neto
 * positivo usando `decimal.js`, garantizando que la suma asignada coincida con
 * `ticketDiscount` y que ninguna línea reciba más que su importe neto.
 */
function allocateTicketDiscount(netLines: readonly Decimal[], ticketDiscount: Decimal): Decimal[] {
  const allocations = netLines.map(() => new Decimal(0));
  if (ticketDiscount.eq(0)) {
    return allocations;
  }

  const netSubtotal = netLines.reduce((sum, value) => sum.plus(value), new Decimal(0));
  if (netSubtotal.eq(0)) {
    return allocations;
  }

  if (ticketDiscount.equals(netSubtotal)) {
    return netLines.map((value) => new Decimal(value));
  }

  let allocatedSum = new Decimal(0);
  for (let i = 0; i < netLines.length; i += 1) {
    if (netLines[i].eq(0)) {
      continue;
    }
    const share = ticketDiscount
      .times(netLines[i])
      .div(netSubtotal)
      .toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_DOWN);
    const bounded = Decimal.min(share, netLines[i]);
    allocations[i] = bounded;
    allocatedSum = allocatedSum.plus(bounded);
  }

  let remainder = ticketDiscount.minus(allocatedSum);
  for (let i = netLines.length - 1; i >= 0 && remainder.gt(0); i -= 1) {
    const available = netLines[i].minus(allocations[i]);
    if (available.lte(0)) {
      continue;
    }
    const extra = Decimal.min(available, remainder);
    allocations[i] = allocations[i].plus(extra);
    remainder = remainder.minus(extra);
  }

  return allocations;
}

function toSaleSummaryDto(
  row: SaleRow,
  lineCount: number,
  lineDiscounts: readonly string[],
  payments: SalePaymentSummaryDto[],
): SaleSummaryDto {
  const discounts = splitDiscountAmounts(row.discountTotal, lineDiscounts);
  return {
    id: row.id,
    clientUuid: row.clientUuid,
    cashSessionId: row.cashSessionId,
    warehouseId: row.warehouseId,
    customerId: row.customerId ?? null,
    status: row.status,
    needsReview: row.needsReview,
    subtotal: row.subtotal,
    lineDiscountTotal: discounts.lineDiscountTotal,
    ticketDiscountAmount: discounts.ticketDiscountAmount,
    discountTotal: row.discountTotal,
    taxTotal: row.taxTotal,
    total: row.total,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    lineCount,
    paymentCount: payments.length,
    payments,
  };
}

function toSaleDto(row: SaleRow, lines: SaleLineRow[], payments: PaymentRow[]): SaleDto {
  const discounts = splitDiscountAmounts(
    row.discountTotal,
    lines.map((line) => line.discountAmount),
  );
  return {
    id: row.id,
    clientUuid: row.clientUuid,
    cashSessionId: row.cashSessionId,
    warehouseId: row.warehouseId,
    customerId: row.customerId ?? null,
    status: row.status,
    needsReview: row.needsReview,
    subtotal: row.subtotal,
    lineDiscountTotal: discounts.lineDiscountTotal,
    ticketDiscountAmount: discounts.ticketDiscountAmount,
    discountTotal: row.discountTotal,
    taxTotal: row.taxTotal,
    total: row.total,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    lines: lines.map(toSaleLineDto),
    payments: payments.map(toPaymentDto),
  };
}

function toSaleReturnLineDto(row: SaleReturnLineRow): SaleReturnLineDto {
  return {
    id: row.id,
    saleLineId: row.saleLineId,
    variantId: row.variantId,
    quantity: row.quantity,
    refundAmount: row.refundAmount,
  };
}

function toSaleReturnDto(row: SaleReturnRow, lines: SaleReturnLineRow[]): SaleReturnDto {
  return {
    id: row.id,
    saleId: row.saleId,
    warehouseId: row.warehouseId,
    cashSessionId: row.cashSessionId,
    refundMethod: row.refundMethod,
    total: row.total,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    lines: lines.map(toSaleReturnLineDto),
  };
}

@Injectable()
export class SalesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    private readonly inventory: InventoryService,
  ) {}

  /** Devuelve la política de descuentos vigente y el límite máximo del usuario. */
  getDiscountPolicy(userRoles: readonly UserRole[]): DiscountPolicyDto {
    return {
      maxDiscountPercent: resolveMaxDiscountPercent(userRoles).toFixed(MONEY_DECIMALS),
      limitsByRole: DISCOUNT_LIMIT_PERCENT_BY_ROLE,
    };
  }

  /**
   * Lista ventas de la más reciente a la más antigua con filtros opcionales y
   * resumen de líneas y pagos sin consultas N+1.
   */
  async list(filters: ListSalesFilters = {}): Promise<SaleSummaryDto[]> {
    const limit = filters.limit ?? DEFAULT_SALES_LIMIT;
    const where = and(
      filters.status ? eq(sale.status, filters.status) : undefined,
      filters.warehouseId ? eq(sale.warehouseId, filters.warehouseId) : undefined,
      filters.cashSessionId ? eq(sale.cashSessionId, filters.cashSessionId) : undefined,
      filters.customerId ? eq(sale.customerId, filters.customerId) : undefined,
      filters.from ? gte(sale.createdAt, parseSalesBoundaryDate(filters.from, 'from')) : undefined,
      filters.to ? lte(sale.createdAt, parseSalesBoundaryDate(filters.to, 'to')) : undefined,
    );

    const rows = await this.db
      .select()
      .from(sale)
      .where(where)
      .orderBy(desc(sale.createdAt), desc(sale.id))
      .limit(limit);

    if (rows.length === 0) {
      return [];
    }

    const saleIds = rows.map((row) => row.id);
    const lineRows = await this.db
      .select({ saleId: saleLine.saleId, discountAmount: saleLine.discountAmount })
      .from(saleLine)
      .where(inArray(saleLine.saleId, saleIds));
    const paymentRows = await this.db
      .select({
        saleId: payment.saleId,
        method: payment.method,
        amount: payment.amount,
      })
      .from(payment)
      .where(inArray(payment.saleId, saleIds))
      .orderBy(asc(payment.id));

    const lineDiscountsBySale = new Map<string, string[]>();
    for (const line of lineRows) {
      const bucket = lineDiscountsBySale.get(line.saleId) ?? [];
      bucket.push(line.discountAmount);
      lineDiscountsBySale.set(line.saleId, bucket);
    }

    const paymentsBySale = new Map<string, SalePaymentSummaryDto[]>();
    for (const item of paymentRows) {
      const bucket = paymentsBySale.get(item.saleId) ?? [];
      bucket.push({ method: item.method, amount: item.amount });
      paymentsBySale.set(item.saleId, bucket);
    }

    return rows.map((row) => {
      const lineDiscounts = lineDiscountsBySale.get(row.id) ?? [];
      return toSaleSummaryDto(
        row,
        lineDiscounts.length,
        lineDiscounts,
        paymentsBySale.get(row.id) ?? [],
      );
    });
  }

  /** Devuelve el detalle completo de una venta con sus líneas y pagos. */
  async findOne(id: string): Promise<SaleDto> {
    const found = await this.findSale(this.db, eq(sale.id, id));
    if (!found) {
      throw new NotFoundException('La venta no existe');
    }
    return found;
  }

  /**
   * Anula una venta de forma atómica: bloquea la venta con `SELECT ... FOR UPDATE`,
   * actualiza su estado a `voided`, revierte existencias mediante movimientos de
   * entrada inmutables en `InventoryService` y, si hubo efectivo, registra el
   * egreso inverso en la sesión de caja abierta correspondiente.
   */
  async void(id: string, input: VoidSale, actor?: AuditActor): Promise<SaleDto> {
    const reason = input.reason.trim();
    if (reason.length === 0) {
      throw new BadRequestException('El motivo de anulación es obligatorio');
    }

    const voided = await this.db.transaction(async (tx) => {
      const [saleRow] = await tx.select().from(sale).where(eq(sale.id, id)).for('update');
      if (!saleRow) {
        throw new NotFoundException('La venta no existe');
      }
      if (saleRow.status === 'voided') {
        throw new ConflictException('La venta ya está anulada');
      }

      const lines = await tx
        .select()
        .from(saleLine)
        .where(eq(saleLine.saleId, saleRow.id))
        .orderBy(asc(saleLine.id));
      const payments = await tx
        .select()
        .from(payment)
        .where(eq(payment.saleId, saleRow.id))
        .orderBy(asc(payment.id));

      const cashRefundTotal = payments
        .filter((item) => item.method === 'cash')
        .reduce((sum, item) => sum.plus(new Decimal(item.amount)), new Decimal(0));

      let targetCashSessionId: string | null = null;
      if (cashRefundTotal.gt(0)) {
        targetCashSessionId = await this.resolveOpenCashSessionForRefund(
          tx,
          saleRow.cashSessionId,
          saleRow.warehouseId,
        );
      }

      const detailReason = `Anulación venta ${saleRow.id}: ${reason}`;
      const updatedNotes = saleRow.notes ? `${saleRow.notes}\nAnulación: ${reason}` : `Anulación: ${reason}`;

      const [updatedSale] = await tx
        .update(sale)
        .set({ status: 'voided', notes: updatedNotes })
        .where(eq(sale.id, saleRow.id))
        .returning();

      // Reversa de inventario en orden de variante para evitar interbloqueos.
      const orderedLines = [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
      for (const line of orderedLines) {
        await this.inventory.registerEntry(tx, {
          variantId: line.variantId,
          warehouseId: saleRow.warehouseId,
          quantity: line.quantity,
          reason: detailReason,
          referenceType: 'sale_void',
          referenceId: saleRow.id,
        });
      }

      if (targetCashSessionId !== null) {
        await tx.insert(cashMovement).values({
          cashSessionId: targetCashSessionId,
          type: 'out',
          amount: cashRefundTotal.toFixed(MONEY_DECIMALS),
          reason: detailReason,
          saleId: saleRow.id,
        });
      }

      // Si la venta tenía cobro a crédito, se revierte el saldo del cliente.
      const creditRefundTotal = payments
        .filter((item) => item.method === 'credit')
        .reduce((sum, item) => sum.plus(new Decimal(item.amount)), new Decimal(0));
      if (saleRow.customerId && creditRefundTotal.gt(0)) {
        const [cust] = await tx
          .select()
          .from(customer)
          .where(eq(customer.id, saleRow.customerId))
          .for('update');
        if (cust) {
          const nextBalance = Decimal.max(
            0,
            new Decimal(cust.creditBalance).minus(creditRefundTotal),
          ).toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_HALF_UP);
          await tx
            .update(customer)
            .set({ creditBalance: nextBalance.toFixed(MONEY_DECIMALS), updatedAt: new Date() })
            .where(eq(customer.id, cust.id));
          await tx.insert(customerCreditMovement).values({
            customerId: cust.id,
            type: 'void_refund',
            amount: creditRefundTotal.toFixed(MONEY_DECIMALS),
            balanceAfter: nextBalance.toFixed(MONEY_DECIMALS),
            saleId: saleRow.id,
            reason: detailReason,
          });
        }
      }

      return toSaleDto(updatedSale, lines, payments);
    });

    await writeAuditLog(this.db, {
      actor,
      action: 'sale.void',
      entityType: 'sale',
      entityId: voided.id,
      summary: `Anulación venta ${voided.id}: ${reason}`,
      metadata: { total: voided.total, warehouseId: voided.warehouseId },
    });

    return voided;
  }

  /** Lista las devoluciones registradas para una venta. */
  async listReturns(saleId: string): Promise<SaleReturnDto[]> {
    const [existingSale] = await this.db
      .select({ id: sale.id })
      .from(sale)
      .where(eq(sale.id, saleId));
    if (!existingSale) {
      throw new NotFoundException('La venta indicada no existe');
    }

    const returns = await this.db
      .select()
      .from(saleReturn)
      .where(eq(saleReturn.saleId, saleId))
      .orderBy(desc(saleReturn.createdAt), desc(saleReturn.id));

    if (returns.length === 0) {
      return [];
    }

    const lines = await this.db
      .select()
      .from(saleReturnLine)
      .where(inArray(saleReturnLine.returnId, returns.map((r) => r.id)))
      .orderBy(asc(saleReturnLine.id));

    const linesByReturn = new Map<string, SaleReturnLineRow[]>();
    for (const line of lines) {
      const bucket = linesByReturn.get(line.returnId) ?? [];
      bucket.push(line);
      linesByReturn.set(line.returnId, bucket);
    }

    return returns.map((row) => toSaleReturnDto(row, linesByReturn.get(row.id) ?? []));
  }

  /**
   * Registra una devolución parcial o total de una venta en una sola transacción:
   * valida cantidades disponibles, reingresa existencias al inventario
   * (`reference_type = 'return'`) y registra el reembolso en caja o crédito.
   */
  async createReturn(
    saleId: string,
    input: CreateSaleReturn,
    actor?: AuditActor,
  ): Promise<SaleReturnDto> {
    const reason = input.reason.trim();
    if (!reason) {
      throw new BadRequestException('El motivo de la devolución es obligatorio');
    }

    return this.db.transaction(async (tx) => {
      const [saleRow] = await tx.select().from(sale).where(eq(sale.id, saleId)).for('update');
      if (!saleRow) {
        throw new NotFoundException('La venta indicada no existe');
      }
      if (saleRow.status === 'voided') {
        throw new ConflictException('No se pueden registrar devoluciones sobre una venta anulada');
      }
      if (input.refundMethod === 'credit' && !saleRow.customerId) {
        throw new BadRequestException(
          'El reembolso a crédito requiere que la venta esté asociada a un cliente',
        );
      }

      const saleLines = await tx
        .select()
        .from(saleLine)
        .where(eq(saleLine.saleId, saleId));
      const saleLineMap = new Map(saleLines.map((line) => [line.id, line]));

      const previousReturns = await tx
        .select({ id: saleReturn.id })
        .from(saleReturn)
        .where(eq(saleReturn.saleId, saleId));
      const previousReturnLines =
        previousReturns.length > 0
          ? await tx
              .select()
              .from(saleReturnLine)
              .where(inArray(saleReturnLine.returnId, previousReturns.map((r) => r.id)))
          : [];

      const returnedQtyByLine = new Map<string, Decimal>();
      const returnedAmountByLine = new Map<string, Decimal>();
      for (const prev of previousReturnLines) {
        returnedQtyByLine.set(
          prev.saleLineId,
          (returnedQtyByLine.get(prev.saleLineId) ?? new Decimal(0)).plus(new Decimal(prev.quantity)),
        );
        returnedAmountByLine.set(
          prev.saleLineId,
          (returnedAmountByLine.get(prev.saleLineId) ?? new Decimal(0)).plus(new Decimal(prev.refundAmount)),
        );
      }

      const preparedLines: Array<{
        saleLineId: string;
        variantId: string;
        quantity: string;
        refundAmount: string;
      }> = [];
      let totalRefund = new Decimal(0);

      for (const reqLine of input.lines) {
        const original = saleLineMap.get(reqLine.saleLineId);
        if (!original) {
          throw new BadRequestException(`La línea ${reqLine.saleLineId} no pertenece a esta venta`);
        }

        const origQty = new Decimal(original.quantity);
        const origTotal = new Decimal(original.lineTotal);
        const prevQty = returnedQtyByLine.get(original.id) ?? new Decimal(0);
        const prevAmt = returnedAmountByLine.get(original.id) ?? new Decimal(0);
        const returnQty = new Decimal(reqLine.quantity);
        const remainingQty = origQty.minus(prevQty);

        if (returnQty.gt(remainingQty)) {
          throw new ConflictException(
            `La cantidad a devolver (${returnQty.toFixed(3)}) supera el saldo devolvible (${remainingQty.toFixed(3)})`,
          );
        }

        const refundAmount = returnQty.eq(remainingQty)
          ? Decimal.max(0, origTotal.minus(prevAmt)).toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_HALF_UP)
          : origTotal.mul(returnQty).div(origQty).toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_HALF_UP);

        totalRefund = totalRefund.plus(refundAmount);
        preparedLines.push({
          saleLineId: original.id,
          variantId: original.variantId,
          quantity: returnQty.toFixed(QUANTITY_DECIMALS),
          refundAmount: refundAmount.toFixed(MONEY_DECIMALS),
        });
      }

      if (totalRefund.lte(0)) {
        throw new BadRequestException('El importe total a devolver debe ser mayor que cero');
      }

      let targetCashSessionId: string | null = null;
      if (input.refundMethod === 'cash') {
        const [origSession] = await tx
          .select({ id: cashSession.id, status: cashSession.status })
          .from(cashSession)
          .where(eq(cashSession.id, saleRow.cashSessionId));
        if (origSession && origSession.status === 'open') {
          targetCashSessionId = origSession.id;
        } else {
          const [openSession] = await tx
            .select({ id: cashSession.id })
            .from(cashSession)
            .where(and(eq(cashSession.warehouseId, saleRow.warehouseId), eq(cashSession.status, 'open')))
            .orderBy(desc(cashSession.openedAt))
            .limit(1);
          if (!openSession) {
            throw new ConflictException(
              'No hay un turno de caja abierto en el almacén para registrar el reembolso en efectivo',
            );
          }
          targetCashSessionId = openSession.id;
        }
      }

      const [createdReturn] = await tx
        .insert(saleReturn)
        .values({
          saleId: saleRow.id,
          warehouseId: saleRow.warehouseId,
          cashSessionId: targetCashSessionId,
          refundMethod: input.refundMethod,
          total: totalRefund.toFixed(MONEY_DECIMALS),
          reason,
        })
        .returning();

      const insertedLines = await tx
        .insert(saleReturnLine)
        .values(
          preparedLines.map((line) => ({
            returnId: createdReturn.id,
            saleLineId: line.saleLineId,
            variantId: line.variantId,
            quantity: line.quantity,
            refundAmount: line.refundAmount,
          })),
        )
        .returning();

      const detailReason = `Devolución venta ${saleRow.id}: ${reason}`;
      const ordered = [...preparedLines].sort((a, b) => a.variantId.localeCompare(b.variantId));
      for (const line of ordered) {
        await this.inventory.registerEntry(tx, {
          variantId: line.variantId,
          warehouseId: saleRow.warehouseId,
          quantity: line.quantity,
          reason: detailReason,
          referenceType: 'return',
          referenceId: createdReturn.id,
        });
      }

      if (input.refundMethod === 'cash' && targetCashSessionId !== null) {
        await tx.insert(cashMovement).values({
          cashSessionId: targetCashSessionId,
          type: 'out',
          amount: totalRefund.toFixed(MONEY_DECIMALS),
          reason: detailReason,
          saleId: saleRow.id,
        });
      }

      if (input.refundMethod === 'credit' && saleRow.customerId) {
        const [cust] = await tx
          .select()
          .from(customer)
          .where(eq(customer.id, saleRow.customerId))
          .for('update');
        if (cust) {
          const nextBalance = Decimal.max(
            0,
            new Decimal(cust.creditBalance).minus(totalRefund),
          ).toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_HALF_UP);
          await tx
            .update(customer)
            .set({ creditBalance: nextBalance.toFixed(MONEY_DECIMALS), updatedAt: new Date() })
            .where(eq(customer.id, cust.id));
          await tx.insert(customerCreditMovement).values({
            customerId: cust.id,
            type: 'void_refund',
            amount: totalRefund.toFixed(MONEY_DECIMALS),
            balanceAfter: nextBalance.toFixed(MONEY_DECIMALS),
            saleId: saleRow.id,
            reason: detailReason,
          });
        }
      }

      await tx.insert(auditLog).values({
        userId: actor?.id ?? null,
        userEmail: actor?.email ?? null,
        action: 'sale.return',
        entityType: 'sale_return',
        entityId: createdReturn.id,
        summary: detailReason,
        metadata: {
          saleId: saleRow.id,
          refundMethod: input.refundMethod,
          total: totalRefund.toFixed(MONEY_DECIMALS),
        },
      });

      return toSaleReturnDto(createdReturn, insertedLines);
    });
  }

  /**
   * Registra una venta completa. Venta, líneas, pagos, salidas de inventario y
   * movimientos de caja se guardan en la misma transacción. Si llega un reintento
   * con el mismo `clientUuid`, devuelve la venta existente sin duplicar nada.
   */
  async create(input: CreateSale, userRoles: readonly UserRole[]): Promise<CreateSaleResult> {
    const existing = await this.findSale(this.db, eq(sale.clientUuid, input.clientUuid));
    if (existing) {
      return { sale: existing, replayed: true };
    }

    const totals = this.computeTotals(input.lines, input.discountAmount);
    this.assertDiscountLimits(totals, userRoles);
    const payments = this.computePayments(input.payments, new Decimal(totals.total));
    const creditTotal = payments
      .filter((item) => item.method === 'credit')
      .reduce((sum, item) => sum.plus(new Decimal(item.amount)), new Decimal(0));

    if (creditTotal.gt(0) && !input.customerId) {
      throw new BadRequestException('Las ventas a crédito requieren seleccionar un cliente');
    }

    return this.db.transaction(async (tx) => {
      const [session] = await tx.select().from(cashSession).where(eq(cashSession.id, input.cashSessionId));
      if (!session) {
        throw new NotFoundException('La sesión de caja no existe');
      }

      let lockedCustomer: { id: string; active: boolean; creditLimit: string; creditBalance: string } | null = null;
      if (input.customerId) {
        const query = tx
          .select({
            id: customer.id,
            active: customer.active,
            creditLimit: customer.creditLimit,
            creditBalance: customer.creditBalance,
          })
          .from(customer)
          .where(eq(customer.id, input.customerId));
        const [customerRow] = creditTotal.gt(0) ? await query.for('update') : await query;
        if (!customerRow) {
          throw new NotFoundException('El cliente indicado no existe');
        }
        if (!customerRow.active) {
          throw new ConflictException('El cliente indicado está inactivo');
        }
        if (creditTotal.gt(0)) {
          const limit = new Decimal(customerRow.creditLimit);
          const balance = new Decimal(customerRow.creditBalance);
          const available = Decimal.max(0, limit.minus(balance));
          if (creditTotal.gt(available)) {
            throw new ConflictException(
              `El cliente no tiene crédito disponible suficiente (disponible: ${available.toFixed(2)}, requerido: ${creditTotal.toFixed(2)})`,
            );
          }
        }
        lockedCustomer = customerRow;
      }

      // Se reclama el `clientUuid` antes de tocar nada: si otra petición ya insertó
      // la venta, el índice único lo detecta y aquí no se duplica ningún efecto.
      const claimed = await tx
        .insert(sale)
        .values({
          clientUuid: input.clientUuid,
          cashSessionId: session.id,
          warehouseId: session.warehouseId,
          customerId: input.customerId ?? null,
          status: 'completed',
          subtotal: totals.subtotal,
          discountTotal: totals.discountTotal,
          taxTotal: totals.taxTotal,
          total: totals.total,
          notes: input.notes ?? null,
        })
        .onConflictDoNothing({ target: sale.clientUuid })
        .returning();

      if (claimed.length === 0) {
        const replayed = await this.findSale(tx, eq(sale.clientUuid, input.clientUuid));
        if (!replayed) {
          throw new ConflictException('No se pudo registrar la venta');
        }
        return { sale: replayed, replayed: true };
      }
      const saleId = claimed[0].id;
      const isOfflineSync = input.offlineSynced === true;
      let needsReview = false;

      if (session.status !== 'open') {
        if (!isOfflineSync) {
          throw new ConflictException('La sesión de caja está cerrada');
        }
        needsReview = true;
      }

      const variantIds = totals.lines.map((line) => line.variantId);
      const variants = await tx
        .select({ id: productVariant.id })
        .from(productVariant)
        .where(inArray(productVariant.id, variantIds));
      if (variants.length !== variantIds.length) {
        throw new NotFoundException('Una o más variantes de la venta no existen');
      }

      await tx.insert(saleLine).values(totals.lines.map((line) => ({ saleId, ...line })));
      await tx.insert(payment).values(payments.map((item) => ({ saleId, ...item })));

      // Salidas de inventario en orden de variante: dos ventas con las mismas
      // variantes bloquean las filas del saldo en el mismo orden y no se interbloquean.
      const ordered = [...totals.lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
      for (const line of ordered) {
        const movement = await this.inventory.registerExit(tx, {
          variantId: line.variantId,
          warehouseId: session.warehouseId,
          quantity: line.quantity,
          reason: `Venta ${saleId}`,
          referenceType: 'sale',
          referenceId: saleId,
          allowNegativeStock: isOfflineSync,
        });
        if (movement?.balanceAfter && new Decimal(movement.balanceAfter).isNegative()) {
          needsReview = true;
        }
      }

      if (needsReview) {
        await tx
          .update(sale)
          .set({ status: 'pending_review', needsReview: true })
          .where(eq(sale.id, saleId));
      }

      // Solo el efectivo entra o sale del cajón; tarjeta, transferencia y crédito no lo tocan.
      const cash = payments.filter((item) => item.method === 'cash' && new Decimal(item.amount).gt(0));
      if (cash.length > 0) {
        await tx.insert(cashMovement).values(
          cash.map((item) => ({
            cashSessionId: session.id,
            type: 'in' as const,
            amount: item.amount,
            reason: `Venta ${saleId}`,
            saleId,
          })),
        );
      }

      if (lockedCustomer && creditTotal.gt(0)) {
        const nextBalance = new Decimal(lockedCustomer.creditBalance)
          .plus(creditTotal)
          .toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_HALF_UP);
        await tx
          .update(customer)
          .set({ creditBalance: nextBalance.toFixed(MONEY_DECIMALS), updatedAt: new Date() })
          .where(eq(customer.id, lockedCustomer.id));
        await tx.insert(customerCreditMovement).values({
          customerId: lockedCustomer.id,
          type: 'charge',
          amount: creditTotal.toFixed(MONEY_DECIMALS),
          balanceAfter: nextBalance.toFixed(MONEY_DECIMALS),
          saleId,
          reason: `Venta a crédito ${saleId}`,
        });
      }

      const created = await this.findSale(tx, eq(sale.id, saleId));
      if (!created) {
        throw new ConflictException('No se pudo registrar la venta');
      }
      return { sale: created, replayed: false };
    });
  }

  /** Importes con decimal.js: nunca se suman como `number`. */
  private computeTotals(lines: CreateSale['lines'], ticketDiscountInput: string): ComputedTotals {
    let subtotal = new Decimal(0);
    let lineDiscountTotal = new Decimal(0);
    let taxTotal = new Decimal(0);
    let total = new Decimal(0);

    const prepared = lines.map((line) => {
      const quantity = new Decimal(line.quantity);
      const unitPrice = new Decimal(line.unitPrice);
      const discount = new Decimal(line.discountAmount);
      const taxRate = new Decimal(line.taxRate);

      const gross = unitPrice.times(quantity).toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_HALF_UP);
      if (discount.gt(gross)) {
        throw new BadRequestException('El descuento de una línea no puede superar el importe de la línea');
      }
      const net = gross.minus(discount);
      subtotal = subtotal.plus(gross);
      lineDiscountTotal = lineDiscountTotal.plus(discount);

      return { line, quantity, unitPrice, discount, taxRate, gross, net };
    });

    const netSubtotal = subtotal.minus(lineDiscountTotal);
    const ticketDiscount = new Decimal(ticketDiscountInput);
    if (ticketDiscount.gt(netSubtotal)) {
      throw new BadRequestException(
        'El descuento del ticket no puede superar el subtotal neto de las líneas',
      );
    }

    const allocatedTicketDiscounts = allocateTicketDiscount(
      prepared.map((item) => item.net),
      ticketDiscount,
    );

    const computed: ComputedLine[] = prepared.map((item, index) => {
      const taxable = item.net.minus(allocatedTicketDiscounts[index]);
      const tax = taxable
        .times(item.taxRate)
        .div(100)
        .toDecimalPlaces(MONEY_DECIMALS, Decimal.ROUND_HALF_UP);
      const lineTotal = taxable.plus(tax);

      taxTotal = taxTotal.plus(tax);
      total = total.plus(lineTotal);

      return {
        variantId: item.line.variantId,
        quantity: item.quantity.toFixed(QUANTITY_DECIMALS),
        unitPrice: item.unitPrice.toFixed(MONEY_DECIMALS),
        discountAmount: item.discount.toFixed(MONEY_DECIMALS),
        taxRate: item.taxRate.toFixed(MONEY_DECIMALS),
        taxAmount: tax.toFixed(MONEY_DECIMALS),
        lineTotal: lineTotal.toFixed(MONEY_DECIMALS),
      };
    });

    const discountTotal = lineDiscountTotal.plus(ticketDiscount);

    return {
      lines: computed,
      lineChecks: prepared.map((item) => ({ gross: item.gross, discount: item.discount })),
      subtotal: subtotal.toFixed(MONEY_DECIMALS),
      discountTotal: discountTotal.toFixed(MONEY_DECIMALS),
      taxTotal: taxTotal.toFixed(MONEY_DECIMALS),
      total: total.toFixed(MONEY_DECIMALS),
    };
  }

  /** Valida límites de descuento por rol sin redondeos usando multiplicación cruzada en `decimal.js`. */
  private assertDiscountLimits(totals: ComputedTotals, userRoles: readonly UserRole[]): void {
    const maxPercent = resolveMaxDiscountPercent(userRoles);
    const maxLabel = maxPercent.toString();

    for (const check of totals.lineChecks) {
      if (check.discount.gt(0) && check.discount.times(100).gt(check.gross.times(maxPercent))) {
        throw new ForbiddenException(
          `El descuento de una línea supera el máximo permitido para su rol (${maxLabel}%)`,
        );
      }
    }

    const discountTotal = new Decimal(totals.discountTotal);
    const subtotal = new Decimal(totals.subtotal);
    if (discountTotal.gt(0) && discountTotal.times(100).gt(subtotal.times(maxPercent))) {
      throw new ForbiddenException(
        `El descuento total del ticket supera el máximo permitido para su rol (${maxLabel}%)`,
      );
    }
  }

  private computePayments(payments: CreateSale['payments'], total: Decimal): ComputedPayment[] {
    const paid = payments.reduce((sum, item) => sum.plus(new Decimal(item.amount)), new Decimal(0));
    if (!paid.equals(total)) {
      throw new BadRequestException(
        `El total de los pagos (${paid.toFixed(MONEY_DECIMALS)}) no coincide con el total de la venta (${total.toFixed(MONEY_DECIMALS)})`,
      );
    }

    return payments.map((item) => {
      const amount = new Decimal(item.amount);
      let tendered: string | null = null;
      let changeAmount: string | null = null;
      if (item.tendered !== undefined) {
        const delivered = new Decimal(item.tendered);
        const change = delivered.minus(amount);
        if (change.isNegative()) {
          throw new BadRequestException('El efectivo entregado no puede ser menor que el importe del pago');
        }
        tendered = delivered.toFixed(MONEY_DECIMALS);
        changeAmount = change.toFixed(MONEY_DECIMALS);
      }

      return {
        method: item.method,
        amount: amount.toFixed(MONEY_DECIMALS),
        tendered,
        changeAmount,
        reference: item.reference ?? null,
      };
    });
  }

  private async resolveOpenCashSessionForRefund(
    tx: DrizzleTransaction,
    originalSessionId: string,
    warehouseId: string,
  ): Promise<string> {
    const [original] = await tx
      .select({ id: cashSession.id, status: cashSession.status })
      .from(cashSession)
      .where(eq(cashSession.id, originalSessionId))
      .for('update');

    if (original?.status === 'open') {
      return original.id;
    }

    // Si el turno original ya está cerrado, el efectivo sale del turno abierto actual del almacén.
    const [currentOpen] = await tx
      .select({ id: cashSession.id })
      .from(cashSession)
      .where(and(eq(cashSession.warehouseId, warehouseId), eq(cashSession.status, 'open')))
      .orderBy(desc(cashSession.openedAt), desc(cashSession.id))
      .limit(1)
      .for('update');

    if (!currentOpen) {
      throw new ConflictException(
        'No hay una sesión de caja abierta en el almacén para registrar la devolución en efectivo',
      );
    }

    return currentOpen.id;
  }

  private async findSale(
    db: DrizzleDatabase | DrizzleTransaction,
    where: SQL,
  ): Promise<SaleDto | null> {
    const [row] = await db.select().from(sale).where(where);
    if (!row) {
      return null;
    }
    const lines = await db
      .select()
      .from(saleLine)
      .where(eq(saleLine.saleId, row.id))
      .orderBy(asc(saleLine.id));
    const payments = await db
      .select()
      .from(payment)
      .where(eq(payment.saleId, row.id))
      .orderBy(asc(payment.id));
    return toSaleDto(row, lines, payments);
  }
}
