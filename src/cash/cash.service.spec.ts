import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import type { CashMovementRow, CashSessionRow } from '../database/schema.js';
import { CashService } from './cash.service.js';

const WAREHOUSE_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const SESSION_ID_2 = '33333333-3333-4333-8333-333333333333';
const MOVEMENT_ID = '44444444-4444-4444-8444-444444444444';
const OPENED_AT = new Date('2026-01-01T08:00:00.000Z');
const CLOSED_AT = new Date('2026-01-01T16:00:00.000Z');

function makeSession(overrides: Partial<CashSessionRow> = {}): CashSessionRow {
  return {
    id: SESSION_ID,
    warehouseId: WAREHOUSE_ID,
    status: 'open',
    openingAmount: '100.00',
    closingAmount: null,
    notes: 'Turno inicial',
    openedAt: OPENED_AT,
    closedAt: null,
    ...overrides,
  };
}

function makeMovement(overrides: Partial<CashMovementRow> = {}): CashMovementRow {
  return {
    id: MOVEMENT_ID,
    cashSessionId: SESSION_ID,
    type: 'in',
    amount: '10.00',
    reason: 'Movimiento de prueba',
    saleId: null,
    createdAt: OPENED_AT,
    ...overrides,
  };
}

async function createService(db: DrizzleDatabase): Promise<CashService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [CashService, { provide: DRIZZLE, useValue: db }],
  }).compile();
  return module.get(CashService);
}

describe('CashService', () => {
  describe('open', () => {
    it('abre un turno nuevo normalizando el fondo inicial y bloqueando el almacén', async () => {
      let lockedMode: string | undefined;
      let insertedPayload: Record<string, unknown> | undefined;
      let selectCall = 0;

      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              if (selectCall++ === 0) {
                return {
                  for: vi.fn(async (mode: string) => {
                    lockedMode = mode;
                    return [{ id: WAREHOUSE_ID }];
                  }),
                };
              }
              return {
                limit: vi.fn(async () => []),
              };
            }),
          })),
        })),
        insert: vi.fn(() => ({
          values: vi.fn((payload: Record<string, unknown>) => {
            insertedPayload = payload;
            return {
              returning: vi.fn(async () => [
                makeSession({
                  openingAmount: payload.openingAmount as string,
                  notes: payload.notes as string | null,
                }),
              ]),
            };
          }),
        })),
      };

      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      const result = await service.open({ warehouseId: WAREHOUSE_ID, openingAmount: '50.5', notes: 'Mañana' });

      expect(lockedMode).toBe('no key update');
      expect(insertedPayload).toEqual({
        warehouseId: WAREHOUSE_ID,
        status: 'open',
        openingAmount: '50.50',
        notes: 'Mañana',
      });
      expect(result).toMatchObject({
        id: SESSION_ID,
        status: 'open',
        openingAmount: '50.50',
        closingAmount: null,
        cashInTotal: '0.00',
        cashOutTotal: '0.00',
        expectedAmount: '50.50',
        difference: null,
        notes: 'Mañana',
        movements: [],
      });
    });

    it('rechaza abrir turno cuando el almacén no existe', async () => {
      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              for: vi.fn(async () => []),
            })),
          })),
        })),
      };
      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      await expect(service.open({ warehouseId: WAREHOUSE_ID, openingAmount: '0.00' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rechaza abrir turno si ya existe uno abierto para el mismo almacén', async () => {
      let selectCall = 0;
      const insertSpy = vi.fn();
      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              if (selectCall++ === 0) {
                return { for: vi.fn(async () => [{ id: WAREHOUSE_ID }]) };
              }
              return { limit: vi.fn(async () => [{ id: SESSION_ID }]) };
            }),
          })),
        })),
        insert: insertSpy,
      };
      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      await expect(service.open({ warehouseId: WAREHOUSE_ID, openingAmount: '20.00' })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(insertSpy).not.toHaveBeenCalled();
    });
  });

  describe('getCurrent, list y findOne', () => {
    it('getCurrent devuelve el turno abierto con totales y movimientos', async () => {
      const session = makeSession({ openingAmount: '10.00' });
      const movements = [
        makeMovement({ id: 'm1', type: 'in', amount: '0.10' }),
        makeMovement({ id: 'm2', type: 'in', amount: '0.20' }),
        makeMovement({ id: 'm3', type: 'out', amount: '0.30' }),
      ];

      let selectCall = 0;
      const db = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn(() => {
                if (selectCall++ === 0) {
                  return { limit: vi.fn(async () => [session]) };
                }
                return Promise.resolve(movements);
              }),
            })),
          })),
        })),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      const current = await service.getCurrent({ warehouseId: WAREHOUSE_ID });

      expect(current.cashInTotal).toBe('0.30');
      expect(current.cashOutTotal).toBe('0.30');
      expect(current.expectedAmount).toBe('10.00');
      expect(current.difference).toBeNull();
      expect(current.movements).toHaveLength(3);
    });

    it('getCurrent lanza NotFoundException si no hay turno abierto', async () => {
      const db = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn(() => ({
                limit: vi.fn(async () => []),
              })),
            })),
          })),
        })),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      await expect(service.getCurrent()).rejects.toBeInstanceOf(NotFoundException);
    });

    it('list calcula resúmenes por sesión sin hacer consultas extra si no hay sesiones', async () => {
      let appliedLimit: number | undefined;
      const selectEmpty = vi.fn(() => ({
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

      const emptyService = await createService({ select: selectEmpty } as unknown as DrizzleDatabase);
      expect(await emptyService.list()).toEqual([]);
      expect(appliedLimit).toBe(50);
      expect(selectEmpty).toHaveBeenCalledTimes(1);

      const sessions = [
        makeSession({ id: SESSION_ID, openingAmount: '50.00', status: 'open' }),
        makeSession({
          id: SESSION_ID_2,
          openingAmount: '100.00',
          status: 'closed',
          closingAmount: '115.50',
          closedAt: CLOSED_AT,
        }),
      ];
      const movementRows = [
        { cashSessionId: SESSION_ID, type: 'in', amount: '12.25' },
        { cashSessionId: SESSION_ID_2, type: 'in', amount: '20.00' },
        { cashSessionId: SESSION_ID_2, type: 'out', amount: '5.00' },
      ];

      let listCall = 0;
      const selectList = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => {
            if (listCall++ === 0) {
              return {
                orderBy: vi.fn(() => ({
                  limit: vi.fn(async (n: number) => {
                    appliedLimit = n;
                    return sessions;
                  }),
                })),
              };
            }
            return Promise.resolve(movementRows);
          }),
        })),
      }));

      const service = await createService({ select: selectList } as unknown as DrizzleDatabase);
      const result = await service.list({ limit: 10 });

      expect(appliedLimit).toBe(10);
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        id: SESSION_ID,
        cashInTotal: '12.25',
        cashOutTotal: '0.00',
        expectedAmount: '62.25',
        difference: null,
      });
      expect(result[1]).toMatchObject({
        id: SESSION_ID_2,
        cashInTotal: '20.00',
        cashOutTotal: '5.00',
        expectedAmount: '115.00',
        closingAmount: '115.50',
        difference: '0.50',
      });
    });

    it('findOne lanza NotFoundException si la sesión no existe', async () => {
      const db = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => []),
          })),
        })),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      await expect(service.findOne(SESSION_ID)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('addMovement', () => {
    it('registra un movimiento manual en sesión abierta bloqueando la fila con FOR UPDATE', async () => {
      let lockedMode: string | undefined;
      let inserted: Record<string, unknown> | undefined;

      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              for: vi.fn(async (mode: string) => {
                lockedMode = mode;
                return [{ id: SESSION_ID, status: 'open' }];
              }),
            })),
          })),
        })),
        insert: vi.fn(() => ({
          values: vi.fn((payload: Record<string, unknown>) => {
            inserted = payload;
            return {
              returning: vi.fn(async () => [
                makeMovement({
                  type: payload.type as 'in' | 'out',
                  amount: payload.amount as string,
                  reason: payload.reason as string,
                }),
              ]),
            };
          }),
        })),
      };

      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      const result = await service.addMovement(SESSION_ID, {
        type: 'out',
        amount: '15.5',
        reason: '  Pago mensajería  ',
      });

      expect(lockedMode).toBe('update');
      expect(inserted).toEqual({
        cashSessionId: SESSION_ID,
        type: 'out',
        amount: '15.50',
        reason: 'Pago mensajería',
        saleId: null,
      });
      expect(result.saleId).toBeNull();
      expect(result.amount).toBe('15.50');
    });

    it('rechaza movimiento en sesión inexistente (404), cerrada (409) o con importe inválido (400)', async () => {
      const notFoundTx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({ for: vi.fn(async () => []) })),
          })),
        })),
      };
      const closedInsert = vi.fn();
      const closedTx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({ for: vi.fn(async () => [{ id: SESSION_ID, status: 'closed' }]) })),
          })),
        })),
        insert: closedInsert,
      };

      const notFoundService = await createService({
        transaction: vi.fn(async <T>(work: (t: typeof notFoundTx) => Promise<T>) => work(notFoundTx)),
      } as unknown as DrizzleDatabase);
      await expect(
        notFoundService.addMovement(SESSION_ID, { type: 'in', amount: '5.00', reason: 'Ingreso' }),
      ).rejects.toBeInstanceOf(NotFoundException);

      const closedService = await createService({
        transaction: vi.fn(async <T>(work: (t: typeof closedTx) => Promise<T>) => work(closedTx)),
      } as unknown as DrizzleDatabase);
      await expect(
        closedService.addMovement(SESSION_ID, { type: 'out', amount: '5.00', reason: 'Retiro' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(closedInsert).not.toHaveBeenCalled();

      await expect(
        closedService.addMovement(SESSION_ID, { type: 'in', amount: '0.00', reason: 'Cero' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        closedService.addMovement(SESSION_ID, { type: 'in', amount: '5.00', reason: '   ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('close', () => {
    it.each([
      { label: 'exacto', closingAmount: '119.90', expectedDiff: '0.00' },
      { label: 'sobrante', closingAmount: '122.45', expectedDiff: '2.55' },
      { label: 'faltante', closingAmount: '118.85', expectedDiff: '-1.05' },
    ])('cierra con arqueo preciso ($label) usando decimal.js y FOR UPDATE', async ({ closingAmount, expectedDiff }) => {
      let lockedMode: string | undefined;
      let updatePayload: Record<string, unknown> | undefined;
      const openSession = makeSession({ openingAmount: '100.00', notes: 'Nota previa' });
      const movements = [
        makeMovement({ id: 'm1', type: 'in', amount: '0.10' }),
        makeMovement({ id: 'm2', type: 'in', amount: '0.20' }),
        makeMovement({ id: 'm3', type: 'in', amount: '30.00' }),
        makeMovement({ id: 'm4', type: 'out', amount: '10.40' }),
      ];

      let selectCall = 0;
      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              if (selectCall++ === 0) {
                return {
                  for: vi.fn(async (mode: string) => {
                    lockedMode = mode;
                    return [openSession];
                  }),
                };
              }
              return { orderBy: vi.fn(async () => movements) };
            }),
          })),
        })),
        update: vi.fn(() => ({
          set: vi.fn((payload: Record<string, unknown>) => {
            updatePayload = payload;
            return {
              where: vi.fn(() => ({
                returning: vi.fn(async () => [
                  {
                    ...openSession,
                    status: payload.status as 'closed',
                    closingAmount: payload.closingAmount as string,
                    closedAt: payload.closedAt as Date,
                    notes: payload.notes as string | null,
                  },
                ]),
              })),
            };
          }),
        })),
      };

      const db = {
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase;

      const service = await createService(db);
      const closed = await service.close(SESSION_ID, { closingAmount });

      expect(lockedMode).toBe('update');
      expect(updatePayload).toMatchObject({
        status: 'closed',
        closingAmount,
        notes: 'Nota previa',
      });
      expect(closed.cashInTotal).toBe('30.30');
      expect(closed.cashOutTotal).toBe('10.40');
      expect(closed.expectedAmount).toBe('119.90');
      expect(closed.closingAmount).toBe(closingAmount);
      expect(closed.difference).toBe(expectedDiff);
      expect(closed.status).toBe('closed');
      expect(closed.closedAt).not.toBeNull();
    });

    it('sobrescribe notas cuando se envían en el cierre y rechaza cerrar sesión ya cerrada o inexistente', async () => {
      const openSession = makeSession({ notes: 'Nota previa' });
      let savedNotes: string | null | undefined;
      let selectCall = 0;

      const tx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => {
              if (selectCall++ === 0) {
                return { for: vi.fn(async () => [openSession]) };
              }
              return { orderBy: vi.fn(async () => []) };
            }),
          })),
        })),
        update: vi.fn(() => ({
          set: vi.fn((payload: Record<string, unknown>) => {
            savedNotes = payload.notes as string | null;
            return {
              where: vi.fn(() => ({
                returning: vi.fn(async () => [
                  { ...openSession, status: 'closed' as const, closingAmount: '100.00', closedAt: CLOSED_AT, notes: savedNotes },
                ]),
              })),
            };
          }),
        })),
      };

      const service = await createService({
        transaction: vi.fn(async <T>(work: (t: typeof tx) => Promise<T>) => work(tx)),
      } as unknown as DrizzleDatabase);
      const closed = await service.close(SESSION_ID, { closingAmount: '100.00', notes: 'Cierre sin novedad' });
      expect(savedNotes).toBe('Cierre sin novedad');
      expect(closed.notes).toBe('Cierre sin novedad');

      const updateSpy = vi.fn();
      const alreadyClosedTx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({ for: vi.fn(async () => [makeSession({ status: 'closed', closedAt: CLOSED_AT })]) })),
          })),
        })),
        update: updateSpy,
      };
      const alreadyClosedService = await createService({
        transaction: vi.fn(async <T>(work: (t: typeof alreadyClosedTx) => Promise<T>) => work(alreadyClosedTx)),
      } as unknown as DrizzleDatabase);
      await expect(alreadyClosedService.close(SESSION_ID, { closingAmount: '100.00' })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(updateSpy).not.toHaveBeenCalled();

      const missingTx = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({ for: vi.fn(async () => []) })),
          })),
        })),
      };
      const missingService = await createService({
        transaction: vi.fn(async <T>(work: (t: typeof missingTx) => Promise<T>) => work(missingTx)),
      } as unknown as DrizzleDatabase);
      await expect(missingService.close(SESSION_ID, { closingAmount: '100.00' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
