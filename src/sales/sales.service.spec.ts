import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import type { PaymentRow, SaleLineRow, SaleRow } from '../database/schema.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { SalesService } from './sales.service.js';

const SALE_ID = '11111111-1111-4111-8111-111111111111';
const SALE_ID_2 = '11111111-1111-4111-8111-222222222222';
const CLIENT_UUID = '22222222-2222-4222-8222-222222222222';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const OPEN_SESSION_ID = '33333333-3333-4333-8333-999999999999';
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_A = '55555555-5555-4555-8555-000000000001';
const VARIANT_B = '55555555-5555-4555-8555-000000000002';
const CREATED_AT = new Date('2026-01-10T10:00:00.000Z');

function makeSale(overrides: Partial<SaleRow> = {}): SaleRow {
  return {
    id: SALE_ID,
    clientUuid: CLIENT_UUID,
    cashSessionId: SESSION_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'completed',
    needsReview: false,
    subtotal: '30.00',
    discountTotal: '0.00',
    taxTotal: '0.00',
    total: '30.00',
    notes: null,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

function makeLine(overrides: Partial<SaleLineRow> = {}): SaleLineRow {
  return {
    id: '66666666-6666-4666-8666-000000000001',
    saleId: SALE_ID,
    variantId: VARIANT_A,
    quantity: '2.000',
    unitPrice: '15.00',
    discountAmount: '0.00',
    taxRate: '0.00',
    taxAmount: '0.00',
    lineTotal: '30.00',
    ...overrides,
  };
}

function makePayment(overrides: Partial<PaymentRow> = {}): PaymentRow {
  return {
    id: '77777777-7777-4777-8777-000000000001',
    saleId: SALE_ID,
    method: 'cash',
    amount: '30.00',
    tendered: '50.00',
    changeAmount: '20.00',
    reference: null,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

function createInventoryMock() {
  return {
    registerEntry: vi.fn(async () => ({})),
    registerExit: vi.fn(async () => ({})),
  };
}

async function createService(
  db: DrizzleDatabase,
  inventoryMock: ReturnType<typeof createInventoryMock> = createInventoryMock(),
): Promise<{ service: SalesService; inventory: ReturnType<typeof createInventoryMock> }> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      SalesService,
      { provide: DRIZZLE, useValue: db },
      { provide: InventoryService, useValue: inventoryMock },
    ],
  }).compile();
  return { service: module.get(SalesService), inventory: inventoryMock };
}

describe('SalesService', () => {
  describe('list', () => {
    it('devuelve [] sin consultas adicionales cuando no hay ventas', async () => {
      let appliedLimit: number | undefined;
      const select = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            orderBy: vi.fn(() => ({
              limit: vi.fn(async (n: number) => {
                appliedLimit = n;
                return [];
              }),
            })),
          })),
        })),
      }));

      const { service } = await createService({ select } as unknown as DrizzleDatabase);
      const result = await service.list();

      expect(result).toEqual([]);
      expect(appliedLimit).toBe(50);
      expect(select).toHaveBeenCalledTimes(1);
    });

    it('agrega conteo de líneas y resumen de pagos por venta sin consultas N+1', async () => {
      const sales = [
        makeSale({ id: SALE_ID_2, total: '8.00', subtotal: '10.00', discountTotal: '2.00' }),
        makeSale({ id: SALE_ID, total: '27.50', subtotal: '30.00', discountTotal: '2.50', status: 'voided' }),
      ];
      const lines = [
        { saleId: SALE_ID, discountAmount: '1.00' },
        { saleId: SALE_ID, discountAmount: '0.50' },
        { saleId: SALE_ID_2, discountAmount: '0.00' },
      ];
      const payments = [
        { saleId: SALE_ID, method: 'cash' as const, amount: '12.50' },
        { saleId: SALE_ID, method: 'card' as const, amount: '17.50' },
        { saleId: SALE_ID_2, method: 'transfer' as const, amount: '10.00' },
      ];

      let selectCall = 0;
      let appliedLimit: number | undefined;
      const select = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => {
            const step = selectCall++;
            if (step === 0) {
              return {
                orderBy: vi.fn(() => ({
                  limit: vi.fn(async (n: number) => {
                    appliedLimit = n;
                    return sales;
                  }),
                })),
              };
            }
            if (step === 1) {
              return Promise.resolve(lines);
            }
            return {
              orderBy: vi.fn(async () => payments),
            };
          }),
        })),
      }));

      const { service } = await createService({ select } as unknown as DrizzleDatabase);
      const result = await service.list({ limit: 20, warehouseId: WAREHOUSE_ID });

      expect(appliedLimit).toBe(20);
      expect(select).toHaveBeenCalledTimes(3);
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        id: SALE_ID_2,
        subtotal: '10.00',
        lineDiscountTotal: '0.00',
        ticketDiscountAmount: '2.00',
        discountTotal: '2.00',
        total: '8.00',
        lineCount: 1,
        paymentCount: 1,
        payments: [{ method: 'transfer', amount: '10.00' }],
      });
      expect(result[1]).toMatchObject({
        id: SALE_ID,
        status: 'voided',
        subtotal: '30.00',
        lineDiscountTotal: '1.50',
        ticketDiscountAmount: '1.00',
        discountTotal: '2.50',
        total: '27.50',
        lineCount: 2,
        paymentCount: 2,
        payments: [
          { method: 'cash', amount: '12.50' },
          { method: 'card', amount: '17.50' },
        ],
      });
    });
  });

  describe('findOne', () => {
    it('devuelve la venta completa con líneas, pagos y desglose de descuentos', async () => {
      const saleRow = makeSale({ subtotal: '30.00', discountTotal: '3.50', total: '26.50' });
      const lines = [makeLine({ discountAmount: '1.50', lineTotal: '26.50' })];
      const payments = [makePayment({ amount: '26.50', changeAmount: '23.50' })];
      let selectCall = 0;

      const select = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => {
            const step = selectCall++;
            if (step === 0) return Promise.resolve([saleRow]);
            if (step === 1) return { orderBy: vi.fn(async () => lines) };
            return { orderBy: vi.fn(async () => payments) };
          }),
        })),
      }));

      const { service } = await createService({ select } as unknown as DrizzleDatabase);
      const detail = await service.findOne(SALE_ID);

      expect(detail.id).toBe(SALE_ID);
      expect(detail.lines).toHaveLength(1);
      expect(detail.payments).toHaveLength(1);
      expect(detail.subtotal).toBe('30.00');
      expect(detail.lineDiscountTotal).toBe('1.50');
      expect(detail.ticketDiscountAmount).toBe('2.00');
      expect(detail.discountTotal).toBe('3.50');
      expect(detail.total).toBe('26.50');
    });

    it('lanza NotFoundException cuando la venta no existe', async () => {
      const select = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => []),
        })),
      }));

      const { service } = await createService({ select } as unknown as DrizzleDatabase);
      await expect(service.findOne(SALE_ID)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('void', () => {
    it('rechaza motivo en blanco con BadRequestException sin abrir transacción', async () => {
      const transaction = vi.fn();
      const { service } = await createService({ transaction } as unknown as DrizzleDatabase);

      await expect(service.void(SALE_ID, { reason: '   ' })).rejects.toBeInstanceOf(BadRequestException);
      expect(transaction).not.toHaveBeenCalled();
    });

    it('bloquea la venta con FOR UPDATE y lanza NotFoundException si no existe', async () => {
      let lockedMode: string | undefined;
      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              for: vi.fn(async (mode: string) => {
                lockedMode = mode;
                return [];
              }),
            })),
          })),
        })),
      };
      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const { service, inventory } = await createService(db);
      await expect(service.void(SALE_ID, { reason: 'Error' })).rejects.toBeInstanceOf(NotFoundException);
      expect(lockedMode).toBe('update');
      expect(inventory.registerEntry).not.toHaveBeenCalled();
    });

    it('bloquea la venta con FOR UPDATE y lanza ConflictException si ya está anulada', async () => {
      const update = vi.fn();
      const insert = vi.fn();
      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              for: vi.fn(async () => [makeSale({ status: 'voided' })]),
            })),
          })),
        })),
        update,
        insert,
      };
      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const { service, inventory } = await createService(db);
      await expect(service.void(SALE_ID, { reason: 'Segundo intento' })).rejects.toBeInstanceOf(ConflictException);
      expect(update).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
      expect(inventory.registerEntry).not.toHaveBeenCalled();
    });

    it('anula una venta con pago mixto: revierte stock ordenado por variante y suma solo el efectivo con decimal.js', async () => {
      const saleRow = makeSale({ total: '10.30', subtotal: '10.30', notes: 'Ticket original' });
      const lines = [
        makeLine({ id: 'l1', variantId: VARIANT_B, quantity: '2.000' }),
        makeLine({ id: 'l2', variantId: VARIANT_A, quantity: '1.500' }),
      ];
      // 0.10 + 0.20 = 0.30 exacto con decimal.js; la tarjeta no toca caja.
      const payments = [
        makePayment({ id: 'p1', method: 'cash', amount: '0.10' }),
        makePayment({ id: 'p2', method: 'cash', amount: '0.20' }),
        makePayment({ id: 'p3', method: 'card', amount: '10.00', tendered: null, changeAmount: null }),
      ];

      let selectCall = 0;
      let saleLockMode: string | undefined;
      let sessionLockMode: string | undefined;
      let updatedValues: Record<string, unknown> | undefined;
      let insertedCashMovement: Record<string, unknown> | undefined;

      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              const step = selectCall++;
              if (step === 0) {
                return {
                  for: vi.fn(async (mode: string) => {
                    saleLockMode = mode;
                    return [saleRow];
                  }),
                };
              }
              if (step === 1) return { orderBy: vi.fn(async () => lines) };
              if (step === 2) return { orderBy: vi.fn(async () => payments) };
              return {
                for: vi.fn(async (mode: string) => {
                  sessionLockMode = mode;
                  return [{ id: SESSION_ID, status: 'open' }];
                }),
              };
            }),
          })),
        })),
        update: vi.fn(() => ({
          set: vi.fn((payload: Record<string, unknown>) => {
            updatedValues = payload;
            return {
              where: vi.fn(() => ({
                returning: vi.fn(async () => [
                  { ...saleRow, status: payload.status as 'voided', notes: payload.notes as string | null },
                ]),
              })),
            };
          }),
        })),
        insert: vi.fn(() => ({
          values: vi.fn(async (payload: Record<string, unknown>) => {
            insertedCashMovement = payload;
          }),
        })),
      };

      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const { service, inventory } = await createService(db);
      const result = await service.void(SALE_ID, { reason: '  Devolución total  ' });

      expect(saleLockMode).toBe('update');
      expect(sessionLockMode).toBe('update');
      expect(updatedValues).toEqual({
        status: 'voided',
        notes: 'Ticket original\nAnulación: Devolución total',
      });
      expect(inventory.registerEntry).toHaveBeenCalledTimes(2);
      expect(inventory.registerEntry).toHaveBeenNthCalledWith(1, tx, {
        variantId: VARIANT_A,
        warehouseId: WAREHOUSE_ID,
        quantity: '1.500',
        reason: `Anulación venta ${SALE_ID}: Devolución total`,
        referenceType: 'sale_void',
        referenceId: SALE_ID,
      });
      expect(inventory.registerEntry).toHaveBeenNthCalledWith(2, tx, {
        variantId: VARIANT_B,
        warehouseId: WAREHOUSE_ID,
        quantity: '2.000',
        reason: `Anulación venta ${SALE_ID}: Devolución total`,
        referenceType: 'sale_void',
        referenceId: SALE_ID,
      });
      expect(insertedCashMovement).toEqual({
        cashSessionId: SESSION_ID,
        type: 'out',
        amount: '0.30',
        reason: `Anulación venta ${SALE_ID}: Devolución total`,
        saleId: SALE_ID,
      });
      expect(result.status).toBe('voided');
      expect(result.notes).toBe('Ticket original\nAnulación: Devolución total');
    });

    it('si el turno original está cerrado, registra el egreso en el turno abierto actual del almacén', async () => {
      const saleRow = makeSale();
      const lines = [makeLine()];
      const payments = [makePayment({ method: 'cash', amount: '30.00' })];
      let selectCall = 0;
      let insertedCashMovement: Record<string, unknown> | undefined;

      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              const step = selectCall++;
              if (step === 0) return { for: vi.fn(async () => [saleRow]) };
              if (step === 1) return { orderBy: vi.fn(async () => lines) };
              if (step === 2) return { orderBy: vi.fn(async () => payments) };
              if (step === 3) return { for: vi.fn(async () => [{ id: SESSION_ID, status: 'closed' }]) };
              return {
                orderBy: vi.fn(() => ({
                  limit: vi.fn(() => ({
                    for: vi.fn(async () => [{ id: OPEN_SESSION_ID }]),
                  })),
                })),
              };
            }),
          })),
        })),
        update: vi.fn(() => ({
          set: vi.fn((payload: Record<string, unknown>) => ({
            where: vi.fn(() => ({
              returning: vi.fn(async () => [
                { ...saleRow, status: payload.status as 'voided', notes: payload.notes as string | null },
              ]),
            })),
          })),
        })),
        insert: vi.fn(() => ({
          values: vi.fn(async (payload: Record<string, unknown>) => {
            insertedCashMovement = payload;
          }),
        })),
      };

      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const { service } = await createService(db);
      await service.void(SALE_ID, { reason: 'Devolución día siguiente' });

      expect(insertedCashMovement).toMatchObject({
        cashSessionId: OPEN_SESSION_ID,
        type: 'out',
        amount: '30.00',
        saleId: SALE_ID,
      });
    });

    it('rechaza con ConflictException si hubo efectivo y no hay sesión abierta en el almacén', async () => {
      const saleRow = makeSale();
      const lines = [makeLine()];
      const payments = [makePayment({ method: 'cash', amount: '30.00' })];
      const update = vi.fn();
      const insert = vi.fn();
      let selectCall = 0;

      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              const step = selectCall++;
              if (step === 0) return { for: vi.fn(async () => [saleRow]) };
              if (step === 1) return { orderBy: vi.fn(async () => lines) };
              if (step === 2) return { orderBy: vi.fn(async () => payments) };
              if (step === 3) return { for: vi.fn(async () => [{ id: SESSION_ID, status: 'closed' }]) };
              return {
                orderBy: vi.fn(() => ({
                  limit: vi.fn(() => ({
                    for: vi.fn(async () => []),
                  })),
                })),
              };
            }),
          })),
        })),
        update,
        insert,
      };

      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const { service, inventory } = await createService(db);
      await expect(service.void(SALE_ID, { reason: 'Sin turno abierto' })).rejects.toBeInstanceOf(ConflictException);
      expect(update).not.toHaveBeenCalled();
      expect(insert).not.toHaveBeenCalled();
      expect(inventory.registerEntry).not.toHaveBeenCalled();
    });

    it('no toca caja al anular una venta pagada únicamente con tarjeta', async () => {
      const saleRow = makeSale();
      const lines = [makeLine()];
      const payments = [makePayment({ method: 'card', amount: '30.00', tendered: null, changeAmount: null })];
      const insert = vi.fn();
      let selectCall = 0;

      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              const step = selectCall++;
              if (step === 0) return { for: vi.fn(async () => [saleRow]) };
              if (step === 1) return { orderBy: vi.fn(async () => lines) };
              return { orderBy: vi.fn(async () => payments) };
            }),
          })),
        })),
        update: vi.fn(() => ({
          set: vi.fn((payload: Record<string, unknown>) => ({
            where: vi.fn(() => ({
              returning: vi.fn(async () => [
                { ...saleRow, status: payload.status as 'voided', notes: payload.notes as string | null },
              ]),
            })),
          })),
        })),
        insert,
      };

      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const { service, inventory } = await createService(db);
      const result = await service.void(SALE_ID, { reason: 'Contracargo' });

      expect(result.status).toBe('voided');
      expect(inventory.registerEntry).toHaveBeenCalledTimes(1);
      expect(insert).not.toHaveBeenCalled();
    });
  });

  describe('getDiscountPolicy', () => {
    it('devuelve el límite más alto entre los roles del usuario', async () => {
      const { service } = await createService({} as DrizzleDatabase);

      expect(service.getDiscountPolicy(['cajero']).maxDiscountPercent).toBe('5.00');
      expect(service.getDiscountPolicy(['supervisor']).maxDiscountPercent).toBe('20.00');
      expect(service.getDiscountPolicy(['admin']).maxDiscountPercent).toBe('100.00');
      expect(service.getDiscountPolicy(['cajero', 'supervisor']).maxDiscountPercent).toBe('20.00');
      expect(service.getDiscountPolicy(['bodeguero']).maxDiscountPercent).toBe('0.00');
      expect(service.getDiscountPolicy([]).maxDiscountPercent).toBe('0.00');
      expect(service.getDiscountPolicy(['cajero']).limitsByRole).toEqual({
        cajero: '5.00',
        supervisor: '20.00',
        admin: '100.00',
      });
    });
  });

  describe('create (descuentos y límites por rol)', () => {
    function createSaleTxDb(variantIds: readonly string[]) {
      let insertedSale: Record<string, unknown> | undefined;
      let insertedLines: Array<Record<string, unknown>> = [];
      let insertedPayments: Array<Record<string, unknown>> = [];
      let insertedCashMovements: Array<Record<string, unknown>> = [];

      const buildSaleRow = (): SaleRow => ({
        id: SALE_ID,
        clientUuid: CLIENT_UUID,
        cashSessionId: SESSION_ID,
        warehouseId: WAREHOUSE_ID,
        status: 'completed',
        needsReview: false,
        subtotal: (insertedSale?.subtotal as string | undefined) ?? '0.00',
        discountTotal: (insertedSale?.discountTotal as string | undefined) ?? '0.00',
        taxTotal: (insertedSale?.taxTotal as string | undefined) ?? '0.00',
        total: (insertedSale?.total as string | undefined) ?? '0.00',
        notes: (insertedSale?.notes as string | null) ?? null,
        createdAt: CREATED_AT,
      });

      const buildLineRows = (): SaleLineRow[] =>
        insertedLines.map((line, index) => ({
          id: `66666666-6666-4666-8666-00000000000${index + 1}`,
          saleId: SALE_ID,
          variantId: String(line.variantId),
          quantity: String(line.quantity),
          unitPrice: String(line.unitPrice),
          discountAmount: String(line.discountAmount),
          taxRate: String(line.taxRate),
          taxAmount: String(line.taxAmount),
          lineTotal: String(line.lineTotal),
        }));

      const buildPaymentRows = (): PaymentRow[] =>
        insertedPayments.map((item, index) => ({
          id: `77777777-7777-4777-8777-00000000000${index + 1}`,
          saleId: SALE_ID,
          method: item.method as PaymentRow['method'],
          amount: String(item.amount),
          tendered: (item.tendered as string | null) ?? null,
          changeAmount: (item.changeAmount as string | null) ?? null,
          reference: (item.reference as string | null) ?? null,
          createdAt: CREATED_AT,
        }));

      const dbSelect = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => []),
        })),
      }));

      let txSelectStep = 0;
      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              const step = txSelectStep++;
              // 0: sesión de caja
              if (step === 0) {
                return Promise.resolve([{ id: SESSION_ID, warehouseId: WAREHOUSE_ID, status: 'open' }]);
              }
              // 1: variantes existentes
              if (step === 1) {
                return Promise.resolve(variantIds.map((id) => ({ id })));
              }
              // 2: findSale(sale)
              if (step === 2) {
                return Promise.resolve([buildSaleRow()]);
              }
              // 3: findSale(saleLine)
              if (step === 3) {
                return { orderBy: vi.fn(async () => buildLineRows()) };
              }
              // 4: findSale(payment)
              return { orderBy: vi.fn(async () => buildPaymentRows()) };
            }),
          })),
        })),
        insert: vi.fn(() => ({
          values: vi.fn((payload: Record<string, unknown> | Array<Record<string, unknown>>) => {
            if (!Array.isArray(payload)) {
              insertedSale = payload;
              return {
                onConflictDoNothing: vi.fn(() => ({
                  returning: vi.fn(async () => [{ id: SALE_ID }]),
                })),
              };
            }
            const first = payload[0];
            if (first && 'variantId' in first) {
              insertedLines = payload;
            } else if (first && 'method' in first) {
              insertedPayments = payload;
            } else {
              insertedCashMovements = payload;
            }
            return Promise.resolve();
          }),
        })),
      };

      const db = {
        select: dbSelect,
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      return {
        db,
        getInsertedSale: () => insertedSale,
        getInsertedLines: () => insertedLines,
        getInsertedCashMovements: () => insertedCashMovements,
      };
    }

    it('mantiene retrocompatibilidad sin descuentos', async () => {
      const fixture = createSaleTxDb([VARIANT_A]);
      const { service } = await createService(fixture.db);

      const result = await service.create(
        {
          clientUuid: CLIENT_UUID,
          cashSessionId: SESSION_ID,
          discountAmount: '0.00',
          lines: [
            {
              variantId: VARIANT_A,
              quantity: '2.000',
              unitPrice: '15.00',
              discountAmount: '0.00',
              taxRate: '0.00',
            },
          ],
          payments: [{ method: 'cash', amount: '30.00', tendered: '30.00' }],
        },
        ['cajero'],
      );

      expect(result.replayed).toBe(false);
      expect(result.sale).toMatchObject({
        subtotal: '30.00',
        lineDiscountTotal: '0.00',
        ticketDiscountAmount: '0.00',
        discountTotal: '0.00',
        taxTotal: '0.00',
        total: '30.00',
      });
    });

    it('permite a cajero descuento combinado por línea y ticket hasta 5% exacto y prorratea IVA con decimal.js', async () => {
      const fixture = createSaleTxDb([VARIANT_A, VARIANT_B]);
      const { service } = await createService(fixture.db);

      // Subtotal bruto: 50.00 + 50.00 = 100.00
      // Descuento línea A: 2.50 (5.00% de 50.00), línea B: 0.50 (1.00% de 50.00) -> 3.00
      // Descuento ticket: 2.00 -> total descuento: 5.00 (5.00% exacto de 100.00)
      // Prorrateo sobre netos [47.50, 49.50] (suma 97.00):
      // A: floor(2.00 * 47.50 / 97.00, 2) = 0.97; B: floor(2.00 * 49.50 / 97.00, 2) = 1.02; remanente 0.01 -> B = 1.03
      // Bases imponibles: A = 46.53, B = 48.47 (suma 95.00)
      // IVA 16%: A = 7.4448 -> 7.44, B = 7.7552 -> 7.76 (suma 15.20)
      // Total: 95.00 + 15.20 = 110.20
      const result = await service.create(
        {
          clientUuid: CLIENT_UUID,
          cashSessionId: SESSION_ID,
          discountAmount: '2.00',
          lines: [
            {
              variantId: VARIANT_A,
              quantity: '1.000',
              unitPrice: '50.00',
              discountAmount: '2.50',
              taxRate: '16.00',
            },
            {
              variantId: VARIANT_B,
              quantity: '1.000',
              unitPrice: '50.00',
              discountAmount: '0.50',
              taxRate: '16.00',
            },
          ],
          payments: [{ method: 'cash', amount: '110.20', tendered: '120.00' }],
        },
        ['cajero'],
      );

      expect(result.sale).toMatchObject({
        subtotal: '100.00',
        lineDiscountTotal: '3.00',
        ticketDiscountAmount: '2.00',
        discountTotal: '5.00',
        taxTotal: '15.20',
        total: '110.20',
      });
      expect(result.sale.lines).toMatchObject([
        { variantId: VARIANT_A, discountAmount: '2.50', taxAmount: '7.44', lineTotal: '53.97' },
        { variantId: VARIANT_B, discountAmount: '0.50', taxAmount: '7.76', lineTotal: '56.23' },
      ]);
      expect(fixture.getInsertedSale()).toMatchObject({
        subtotal: '100.00',
        discountTotal: '5.00',
        taxTotal: '15.20',
        total: '110.20',
      });
    });

    it('rechaza con 403 cuando cajero supera 5% en una línea o en el total del ticket', async () => {
      const fixture = createSaleTxDb([VARIANT_A, VARIANT_B]);
      const { service } = await createService(fixture.db);
      const transaction = vi.spyOn(fixture.db, 'transaction');

      // Línea A al 6% aunque el total del ticket sea 0.6%
      await expect(
        service.create(
          {
            clientUuid: CLIENT_UUID,
            cashSessionId: SESSION_ID,
            discountAmount: '0.00',
            lines: [
              {
                variantId: VARIANT_A,
                quantity: '1.000',
                unitPrice: '10.00',
                discountAmount: '0.60',
                taxRate: '0.00',
              },
              {
                variantId: VARIANT_B,
                quantity: '1.000',
                unitPrice: '90.00',
                discountAmount: '0.00',
                taxRate: '0.00',
              },
            ],
            payments: [{ method: 'cash', amount: '99.40' }],
          },
          ['cajero'],
        ),
      ).rejects.toThrow(new ForbiddenException('El descuento de una línea supera el máximo permitido para su rol (5%)'));

      // Líneas al 3% + ticket 2.01% = 5.01% > 5%
      await expect(
        service.create(
          {
            clientUuid: CLIENT_UUID,
            cashSessionId: SESSION_ID,
            discountAmount: '2.01',
            lines: [
              {
                variantId: VARIANT_A,
                quantity: '1.000',
                unitPrice: '100.00',
                discountAmount: '3.00',
                taxRate: '0.00',
              },
            ],
            payments: [{ method: 'cash', amount: '94.99' }],
          },
          ['cajero'],
        ),
      ).rejects.toThrow(
        new ForbiddenException('El descuento total del ticket supera el máximo permitido para su rol (5%)'),
      );

      expect(transaction).not.toHaveBeenCalled();
    });

    it('permite 20% a supervisor (y a múltiples roles con supervisor) y rechaza más de 20% con 403', async () => {
      const fixture = createSaleTxDb([VARIANT_A]);
      const { service } = await createService(fixture.db);

      const allowed = await service.create(
        {
          clientUuid: CLIENT_UUID,
          cashSessionId: SESSION_ID,
          discountAmount: '20.00',
          lines: [
            {
              variantId: VARIANT_A,
              quantity: '1.000',
              unitPrice: '100.00',
              discountAmount: '0.00',
              taxRate: '0.00',
            },
          ],
          payments: [{ method: 'cash', amount: '80.00' }],
        },
        ['cajero', 'supervisor'],
      );
      expect(allowed.sale.discountTotal).toBe('20.00');
      expect(allowed.sale.total).toBe('80.00');

      const rejectedFixture = createSaleTxDb([VARIANT_A]);
      const { service: rejectedService } = await createService(rejectedFixture.db);
      await expect(
        rejectedService.create(
          {
            clientUuid: CLIENT_UUID,
            cashSessionId: SESSION_ID,
            discountAmount: '20.01',
            lines: [
              {
                variantId: VARIANT_A,
                quantity: '1.000',
                unitPrice: '100.00',
                discountAmount: '0.00',
                taxRate: '0.00',
              },
            ],
            payments: [{ method: 'cash', amount: '79.99' }],
          },
          ['supervisor'],
        ),
      ).rejects.toThrow(
        new ForbiddenException('El descuento total del ticket supera el máximo permitido para su rol (20%)'),
      );
    });

    it('permite a admin descuento de hasta 100% con IVA en 0.00 y sin movimiento de caja de 0', async () => {
      const fixture = createSaleTxDb([VARIANT_A]);
      const { service } = await createService(fixture.db);

      const result = await service.create(
        {
          clientUuid: CLIENT_UUID,
          cashSessionId: SESSION_ID,
          discountAmount: '100.00',
          lines: [
            {
              variantId: VARIANT_A,
              quantity: '1.000',
              unitPrice: '100.00',
              discountAmount: '0.00',
              taxRate: '16.00',
            },
          ],
          payments: [{ method: 'cash', amount: '0.00' }],
        },
        ['admin'],
      );

      expect(result.sale).toMatchObject({
        subtotal: '100.00',
        lineDiscountTotal: '0.00',
        ticketDiscountAmount: '100.00',
        discountTotal: '100.00',
        taxTotal: '0.00',
        total: '0.00',
      });
      expect(fixture.getInsertedCashMovements()).toHaveLength(0);
    });

    it('rechaza con 400 si el descuento de línea supera el bruto, el de ticket supera el neto o los pagos no cuadran', async () => {
      const fixture = createSaleTxDb([VARIANT_A]);
      const { service } = await createService(fixture.db);
      const transaction = vi.spyOn(fixture.db, 'transaction');

      await expect(
        service.create(
          {
            clientUuid: CLIENT_UUID,
            cashSessionId: SESSION_ID,
            discountAmount: '0.00',
            lines: [
              {
                variantId: VARIANT_A,
                quantity: '2.000',
                unitPrice: '10.00',
                discountAmount: '20.01',
                taxRate: '0.00',
              },
            ],
            payments: [{ method: 'cash', amount: '0.00' }],
          },
          ['admin'],
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Bruto 20.00 - descuento línea 5.00 = neto 15.00; descuento ticket 15.01 excede el neto
      await expect(
        service.create(
          {
            clientUuid: CLIENT_UUID,
            cashSessionId: SESSION_ID,
            discountAmount: '15.01',
            lines: [
              {
                variantId: VARIANT_A,
                quantity: '2.000',
                unitPrice: '10.00',
                discountAmount: '5.00',
                taxRate: '0.00',
              },
            ],
            payments: [{ method: 'cash', amount: '0.00' }],
          },
          ['admin'],
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Pago sin descontar (20.00 vs total final 19.00)
      await expect(
        service.create(
          {
            clientUuid: CLIENT_UUID,
            cashSessionId: SESSION_ID,
            discountAmount: '1.00',
            lines: [
              {
                variantId: VARIANT_A,
                quantity: '2.000',
                unitPrice: '10.00',
                discountAmount: '0.00',
                taxRate: '0.00',
              },
            ],
            payments: [{ method: 'cash', amount: '20.00' }],
          },
          ['cajero'],
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(transaction).not.toHaveBeenCalled();
    });

    it('reproduce venta idempotente con descuento mayor sin rechazar al reintento', async () => {
      const existingSale = makeSale({ subtotal: '100.00', discountTotal: '20.00', total: '80.00' });
      const lines = [makeLine({ unitPrice: '100.00', quantity: '1.000', discountAmount: '0.00', lineTotal: '80.00' })];
      const payments = [makePayment({ amount: '80.00', tendered: '80.00', changeAmount: '0.00' })];
      let step = 0;
      const select = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => {
            const current = step++;
            if (current === 0) return Promise.resolve([existingSale]);
            if (current === 1) return { orderBy: vi.fn(async () => lines) };
            return { orderBy: vi.fn(async () => payments) };
          }),
        })),
      }));
      const transaction = vi.fn();
      const { service } = await createService({ select, transaction } as unknown as DrizzleDatabase);

      const result = await service.create(
        {
          clientUuid: CLIENT_UUID,
          cashSessionId: SESSION_ID,
          discountAmount: '20.00',
          lines: [
            {
              variantId: VARIANT_A,
              quantity: '1.000',
              unitPrice: '100.00',
              discountAmount: '0.00',
              taxRate: '0.00',
            },
          ],
          payments: [{ method: 'cash', amount: '80.00' }],
        },
        ['cajero'],
      );

      expect(result.replayed).toBe(true);
      expect(result.sale.ticketDiscountAmount).toBe('20.00');
      expect(result.sale.discountTotal).toBe('20.00');
      expect(transaction).not.toHaveBeenCalled();
    });
  });
});
