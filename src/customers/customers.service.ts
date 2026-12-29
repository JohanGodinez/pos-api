import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, ilike, or } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import { writeAuditLog, type AuditActor } from '../database/audit.js';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import { isUniqueViolation } from '../database/pg-errors.js';
import {
  cashMovement,
  cashSession,
  customer,
  customerCreditMovement,
  sale,
  type CustomerCreditMovementRow,
  type CustomerRow,
} from '../database/schema.js';
import type {
  CreateCustomerInput,
  CustomerCreditLedgerDto,
  CustomerCreditMovementDto,
  CustomerDto,
  CustomerSalesHistoryDto,
  ListCustomersFilters,
  RegisterCustomerPaymentInput,
  RegisterCustomerPaymentResult,
  UpdateCustomerInput,
} from './customers.types.js';

const DEFAULT_LIMIT = 50;

function toCustomerDto(row: CustomerRow): CustomerDto {
  const limit = new Decimal(row.creditLimit);
  const balance = new Decimal(row.creditBalance);
  const available = Decimal.max(0, limit.minus(balance));

  return {
    id: row.id,
    code: row.code,
    name: row.name,
    taxId: row.taxId,
    email: row.email,
    phone: row.phone,
    address: row.address,
    priceListId: row.priceListId,
    creditLimit: row.creditLimit,
    creditBalance: row.creditBalance,
    availableCredit: available.toFixed(2),
    notes: row.notes,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toCustomerCreditMovementDto(row: CustomerCreditMovementRow): CustomerCreditMovementDto {
  return {
    id: row.id,
    customerId: row.customerId,
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    paymentMethod: row.paymentMethod,
    saleId: row.saleId,
    cashSessionId: row.cashSessionId,
    reference: row.reference,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class CustomersService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async list(filters: ListCustomersFilters = {}): Promise<CustomerDto[]> {
    const limit = filters.limit ?? DEFAULT_LIMIT;
    const search = filters.search?.trim();
    const searchCondition = search
      ? or(
          ilike(customer.code, `%${search}%`),
          ilike(customer.name, `%${search}%`),
          ilike(customer.taxId, `%${search}%`),
          ilike(customer.email, `%${search}%`),
          ilike(customer.phone, `%${search}%`),
        )
      : undefined;

    const where = and(
      filters.active === undefined ? undefined : eq(customer.active, filters.active),
      searchCondition,
    );

    const rows = await this.db
      .select()
      .from(customer)
      .where(where)
      .orderBy(asc(customer.name), asc(customer.id))
      .limit(limit);

    return rows.map(toCustomerDto);
  }

  async findOne(id: string): Promise<CustomerDto> {
    const [row] = await this.db.select().from(customer).where(eq(customer.id, id));
    if (!row) {
      throw new NotFoundException('El cliente indicado no existe');
    }
    return toCustomerDto(row);
  }

  async create(input: CreateCustomerInput): Promise<CustomerDto> {
    const code = input.code.trim();
    const name = input.name.trim();
    const creditLimit =
      input.creditLimit !== undefined ? new Decimal(input.creditLimit).toFixed(2) : '0.00';

    try {
      const [created] = await this.db
        .insert(customer)
        .values({
          code,
          name,
          taxId: input.taxId ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
          priceListId: input.priceListId ?? null,
          creditLimit,
          notes: input.notes ?? null,
          active: input.active ?? true,
        })
        .returning();
      return toCustomerDto(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un cliente con el código "${code}"`);
      }
      throw error;
    }
  }

  async update(id: string, input: UpdateCustomerInput): Promise<CustomerDto> {
    const patch: Partial<typeof customer.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.code !== undefined) patch.code = input.code.trim();
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.taxId !== undefined) patch.taxId = input.taxId;
    if (input.email !== undefined) patch.email = input.email;
    if (input.phone !== undefined) patch.phone = input.phone;
    if (input.address !== undefined) patch.address = input.address;
    if (input.priceListId !== undefined) patch.priceListId = input.priceListId;
    if (input.creditLimit !== undefined) {
      patch.creditLimit = new Decimal(input.creditLimit).toFixed(2);
    }
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.active !== undefined) patch.active = input.active;

    try {
      const [updated] = await this.db
        .update(customer)
        .set(patch)
        .where(eq(customer.id, id))
        .returning();
      if (!updated) {
        throw new NotFoundException('El cliente indicado no existe');
      }
      return toCustomerDto(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un cliente con el código "${patch.code ?? ''}"`);
      }
      throw error;
    }
  }

  async listSales(id: string, limit = DEFAULT_LIMIT): Promise<CustomerSalesHistoryDto> {
    const customerDto = await this.findOne(id);
    const rows = await this.db
      .select()
      .from(sale)
      .where(eq(sale.customerId, id))
      .orderBy(desc(sale.createdAt), desc(sale.id))
      .limit(limit);

    let totalSpent = new Decimal(0);
    let completedCount = 0;
    for (const row of rows) {
      if (row.status !== 'voided') {
        totalSpent = totalSpent.plus(new Decimal(row.total));
        completedCount += 1;
      }
    }

    return {
      customer: customerDto,
      totalSales: completedCount,
      totalSpent: totalSpent.toFixed(2),
      sales: rows.map((row) => ({
        id: row.id,
        clientUuid: row.clientUuid,
        warehouseId: row.warehouseId,
        status: row.status,
        subtotal: row.subtotal,
        discountTotal: row.discountTotal,
        taxTotal: row.taxTotal,
        total: row.total,
        notes: row.notes,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async listCreditMovements(id: string, limit = DEFAULT_LIMIT): Promise<CustomerCreditLedgerDto> {
    const customerDto = await this.findOne(id);
    const rows = await this.db
      .select()
      .from(customerCreditMovement)
      .where(eq(customerCreditMovement.customerId, id))
      .orderBy(desc(customerCreditMovement.createdAt), desc(customerCreditMovement.id))
      .limit(limit);

    return {
      customer: customerDto,
      movements: rows.map(toCustomerCreditMovementDto),
    };
  }

  /**
   * Registra un abono a la cuenta por cobrar del cliente en una sola transacción:
   * bloquea al cliente (`FOR UPDATE`), descuenta su deuda, registra el movimiento
   * de crédito y (si es efectivo con sesión de caja abierta) ingresa el efectivo al cajón.
   */
  async registerPayment(
    id: string,
    input: RegisterCustomerPaymentInput,
    actor?: AuditActor,
  ): Promise<RegisterCustomerPaymentResult> {
    const amount = new Decimal(input.amount);
    if (amount.lte(0)) {
      throw new BadRequestException('El importe del abono debe ser mayor que cero');
    }

    const result = await this.db.transaction(async (tx) => {
      const [cust] = await tx
        .select()
        .from(customer)
        .where(eq(customer.id, id))
        .for('update');

      if (!cust) {
        throw new NotFoundException('El cliente indicado no existe');
      }

      const currentBalance = new Decimal(cust.creditBalance);
      if (currentBalance.lte(0)) {
        throw new ConflictException('El cliente no tiene saldo pendiente por cobrar');
      }
      if (amount.gt(currentBalance)) {
        throw new ConflictException(
          `El abono (${amount.toFixed(2)}) supera el saldo pendiente del cliente (${currentBalance.toFixed(2)})`,
        );
      }

      let targetCashSessionId: string | null = null;
      if (input.cashSessionId) {
        const [session] = await tx
          .select({ id: cashSession.id, status: cashSession.status })
          .from(cashSession)
          .where(eq(cashSession.id, input.cashSessionId));
        if (!session) {
          throw new NotFoundException('La sesión de caja indicada no existe');
        }
        if (session.status !== 'open') {
          throw new ConflictException('La sesión de caja indicada está cerrada');
        }
        targetCashSessionId = session.id;
      }

      const nextBalance = currentBalance.minus(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const now = new Date();
      const [updatedCustomer] = await tx
        .update(customer)
        .set({ creditBalance: nextBalance.toFixed(2), updatedAt: now })
        .where(eq(customer.id, id))
        .returning();

      const reference = input.reference?.trim() || null;
      const notes = input.notes?.trim() || null;
      const reason = notes ? `Abono de cliente: ${notes}` : `Abono de cliente ${cust.name}`;

      const [movement] = await tx
        .insert(customerCreditMovement)
        .values({
          customerId: id,
          type: 'payment',
          amount: amount.toFixed(2),
          balanceAfter: nextBalance.toFixed(2),
          paymentMethod: input.method,
          cashSessionId: targetCashSessionId,
          reference,
          reason,
        })
        .returning();

      if (input.method === 'cash' && targetCashSessionId !== null) {
        await tx.insert(cashMovement).values({
          cashSessionId: targetCashSessionId,
          type: 'in',
          amount: amount.toFixed(2),
          reason,
        });
      }

      return {
        customer: toCustomerDto(updatedCustomer),
        movement: toCustomerCreditMovementDto(movement),
      };
    });

    await writeAuditLog(this.db, {
      actor,
      action: 'customer.payment',
      entityType: 'customer_credit_movement',
      entityId: result.movement.id,
      summary: `Abono de ${result.movement.amount} a cliente ${result.customer.name}`,
      metadata: {
        customerId: result.customer.id,
        amount: result.movement.amount,
        method: input.method,
      },
    });

    return result;
  }
}
