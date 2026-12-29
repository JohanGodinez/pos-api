import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import {
  cashMovement,
  cashSession,
  warehouse,
  type CashMovementRow,
  type CashMovementType,
  type CashSessionRow,
} from '../database/schema.js';
import type { CloseCashSession, CreateCashMovement, OpenCashSession } from './cash.schema.js';
import type {
  CashMovementDto,
  CashSessionDetail,
  CashSessionSummary,
  CurrentCashSessionFilters,
  ListCashSessionsFilters,
} from './cash.types.js';

const MONEY_DECIMALS = 2;
const MONEY_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const DEFAULT_SESSIONS_LIMIT = 50;

interface MovementAmount {
  type: CashMovementType;
  amount: string;
}

function toCashMovementDto(row: CashMovementRow): CashMovementDto {
  return {
    id: row.id,
    cashSessionId: row.cashSessionId,
    type: row.type,
    amount: row.amount,
    reason: row.reason,
    saleId: row.saleId,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Calcula los totales del turno con `decimal.js`:
 * `expectedAmount = openingAmount + cashInTotal - cashOutTotal`
 * `difference = closingAmount - expectedAmount` (positivo: sobrante, negativo: faltante).
 */
function toCashSessionSummary(row: CashSessionRow, movements: readonly MovementAmount[]): CashSessionSummary {
  const opening = new Decimal(row.openingAmount);
  let cashIn = new Decimal(0);
  let cashOut = new Decimal(0);

  for (const movement of movements) {
    const amount = new Decimal(movement.amount);
    if (movement.type === 'in') {
      cashIn = cashIn.plus(amount);
    } else {
      cashOut = cashOut.plus(amount);
    }
  }

  const expected = opening.plus(cashIn).minus(cashOut);
  const difference =
    row.closingAmount !== null ? new Decimal(row.closingAmount).minus(expected).toFixed(MONEY_DECIMALS) : null;

  return {
    id: row.id,
    warehouseId: row.warehouseId,
    status: row.status,
    openingAmount: opening.toFixed(MONEY_DECIMALS),
    closingAmount: row.closingAmount !== null ? new Decimal(row.closingAmount).toFixed(MONEY_DECIMALS) : null,
    cashInTotal: cashIn.toFixed(MONEY_DECIMALS),
    cashOutTotal: cashOut.toFixed(MONEY_DECIMALS),
    expectedAmount: expected.toFixed(MONEY_DECIMALS),
    difference,
    notes: row.notes,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
  };
}

function toCashSessionDetail(row: CashSessionRow, movements: readonly CashMovementRow[]): CashSessionDetail {
  return {
    ...toCashSessionSummary(row, movements),
    movements: movements.map(toCashMovementDto),
  };
}

@Injectable()
export class CashService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  /**
   * Abre un turno de caja para un almacén. Bloquea la fila del almacén para
   * serializar aperturas concurrentes y evitar dos sesiones abiertas a la vez.
   */
  async open(input: OpenCashSession): Promise<CashSessionDetail> {
    const openingAmount = this.parseMoney(input.openingAmount, 'El fondo inicial').toFixed(MONEY_DECIMALS);

    return this.db.transaction(async (tx) => {
      const [warehouseRow] = await tx
        .select({ id: warehouse.id })
        .from(warehouse)
        .where(eq(warehouse.id, input.warehouseId))
        .for('no key update');

      if (!warehouseRow) {
        throw new NotFoundException('El almacén indicado no existe');
      }

      const [existingOpen] = await tx
        .select({ id: cashSession.id })
        .from(cashSession)
        .where(and(eq(cashSession.warehouseId, input.warehouseId), eq(cashSession.status, 'open')))
        .limit(1);

      if (existingOpen) {
        throw new ConflictException('Ya existe una sesión de caja abierta para este almacén');
      }

      const [created] = await tx
        .insert(cashSession)
        .values({
          warehouseId: input.warehouseId,
          status: 'open',
          openingAmount,
          notes: input.notes ?? null,
        })
        .returning();

      return toCashSessionDetail(created, []);
    });
  }

  /** Devuelve el turno abierto actual (opcionalmente filtrado por almacén) con sus movimientos. */
  async getCurrent(filters: CurrentCashSessionFilters = {}): Promise<CashSessionDetail> {
    const where = and(
      eq(cashSession.status, 'open'),
      filters.warehouseId ? eq(cashSession.warehouseId, filters.warehouseId) : undefined,
    );

    const [session] = await this.db
      .select()
      .from(cashSession)
      .where(where)
      .orderBy(desc(cashSession.openedAt), desc(cashSession.id))
      .limit(1);

    if (!session) {
      throw new NotFoundException('No hay una sesión de caja abierta');
    }

    const movements = await this.db
      .select()
      .from(cashMovement)
      .where(eq(cashMovement.cashSessionId, session.id))
      .orderBy(asc(cashMovement.createdAt), asc(cashMovement.id));

    return toCashSessionDetail(session, movements);
  }

  /** Lista turnos de caja con resumen de entradas, salidas, saldo esperado y diferencia. */
  async list(filters: ListCashSessionsFilters = {}): Promise<CashSessionSummary[]> {
    const limit = filters.limit ?? DEFAULT_SESSIONS_LIMIT;
    const where = and(
      filters.warehouseId ? eq(cashSession.warehouseId, filters.warehouseId) : undefined,
      filters.status ? eq(cashSession.status, filters.status) : undefined,
    );

    const sessions = await this.db
      .select()
      .from(cashSession)
      .where(where)
      .orderBy(desc(cashSession.openedAt), desc(cashSession.id))
      .limit(limit);

    if (sessions.length === 0) {
      return [];
    }

    const movements = await this.db
      .select({
        cashSessionId: cashMovement.cashSessionId,
        type: cashMovement.type,
        amount: cashMovement.amount,
      })
      .from(cashMovement)
      .where(
        inArray(
          cashMovement.cashSessionId,
          sessions.map((row) => row.id),
        ),
      );

    const movementsBySession = new Map<string, MovementAmount[]>();
    for (const movement of movements) {
      const bucket = movementsBySession.get(movement.cashSessionId) ?? [];
      bucket.push({ type: movement.type, amount: movement.amount });
      movementsBySession.set(movement.cashSessionId, bucket);
    }

    return sessions.map((session) => toCashSessionSummary(session, movementsBySession.get(session.id) ?? []));
  }

  /** Devuelve el detalle de una sesión de caja con todos sus movimientos y resumen de arqueo. */
  async findOne(id: string): Promise<CashSessionDetail> {
    const [session] = await this.db.select().from(cashSession).where(eq(cashSession.id, id));
    if (!session) {
      throw new NotFoundException('La sesión de caja no existe');
    }

    const movements = await this.db
      .select()
      .from(cashMovement)
      .where(eq(cashMovement.cashSessionId, session.id))
      .orderBy(asc(cashMovement.createdAt), asc(cashMovement.id));

    return toCashSessionDetail(session, movements);
  }

  /**
   * Registra una entrada o salida manual de efectivo. Bloquea la fila de la
   * sesión para evitar movimientos concurrentes con el cierre del turno.
   */
  async addMovement(sessionId: string, input: CreateCashMovement): Promise<CashMovementDto> {
    const amount = this.parsePositiveMoney(input.amount).toFixed(MONEY_DECIMALS);
    const reason = input.reason.trim();
    if (reason.length === 0) {
      throw new BadRequestException('El motivo es obligatorio');
    }

    return this.db.transaction(async (tx) => {
      const [session] = await tx
        .select({ id: cashSession.id, status: cashSession.status })
        .from(cashSession)
        .where(eq(cashSession.id, sessionId))
        .for('update');

      if (!session) {
        throw new NotFoundException('La sesión de caja no existe');
      }
      if (session.status !== 'open') {
        throw new ConflictException('La sesión de caja está cerrada');
      }

      const [created] = await tx
        .insert(cashMovement)
        .values({
          cashSessionId: session.id,
          type: input.type,
          amount,
          reason,
          saleId: null,
        })
        .returning();

      return toCashMovementDto(created);
    });
  }

  /**
   * Cierra un turno de caja con arqueo atómico: bloquea la sesión con
   * `SELECT ... FOR UPDATE`, calcula saldo esperado y diferencia con `decimal.js`
   * y marca la sesión como cerrada en la misma transacción.
   */
  async close(sessionId: string, input: CloseCashSession): Promise<CashSessionDetail> {
    const closingAmount = this.parseMoney(input.closingAmount, 'El monto contado').toFixed(MONEY_DECIMALS);

    return this.db.transaction(async (tx) => {
      const [session] = await tx
        .select()
        .from(cashSession)
        .where(eq(cashSession.id, sessionId))
        .for('update');

      if (!session) {
        throw new NotFoundException('La sesión de caja no existe');
      }
      if (session.status !== 'open') {
        throw new ConflictException('La sesión de caja ya está cerrada');
      }

      const movements = await tx
        .select()
        .from(cashMovement)
        .where(eq(cashMovement.cashSessionId, session.id))
        .orderBy(asc(cashMovement.createdAt), asc(cashMovement.id));

      const [closed] = await tx
        .update(cashSession)
        .set({
          status: 'closed',
          closingAmount,
          closedAt: new Date(),
          notes: input.notes !== undefined ? input.notes : session.notes,
        })
        .where(eq(cashSession.id, session.id))
        .returning();

      return toCashSessionDetail(closed, movements);
    });
  }

  private parseMoney(value: string, label: string): Decimal {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!MONEY_PATTERN.test(trimmed)) {
      throw new BadRequestException(`${label} debe ser un decimal con hasta 10 enteros y 2 decimales`);
    }
    return new Decimal(trimmed);
  }

  private parsePositiveMoney(value: string): Decimal {
    const amount = this.parseMoney(value, 'El importe');
    if (amount.lte(0)) {
      throw new BadRequestException('El importe debe ser mayor que cero');
    }
    return amount;
  }
}
