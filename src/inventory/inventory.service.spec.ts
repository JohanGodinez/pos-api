import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import { Test, type TestingModule } from '@nestjs/testing';
import { InventoryService } from './inventory.service.js';

const WAREHOUSE_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const BALANCE_ID = '33333333-3333-4333-8333-333333333333';
const MOVEMENT_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-01-01T00:00:00.000Z');

interface MockDbOptions {
  currentBalance?: string;
  insertBalanceError?: Error;
  warehouseRows?: Array<{
    id: string;
    code: string;
    name: string;
    active: boolean;
    createdAt: Date;
    updatedAt: Date;
  }>;
  balanceRows?: Array<{
    id: string;
    variantId: string;
    warehouseId: string;
    quantity: string;
    updatedAt: Date;
  }>;
  movementRows?: Array<{
    id: string;
    variantId: string;
    warehouseId: string;
    type: 'in' | 'out' | 'adjustment';
    quantity: string;
    balanceAfter: string;
    unitCost: string | null;
    reason: string | null;
    referenceType: string | null;
    referenceId: string | null;
    createdAt: Date;
  }>;
}

function createMockDb(options: MockDbOptions = {}) {
  const insertedMovements: Array<Record<string, unknown>> = [];
  const updatedBalances: Array<Record<string, unknown>> = [];
  let appliedLimit: number | undefined;
  let callIndex = 0;

  const tx = {
    insert: vi.fn(() => {
      const idx = callIndex++;
      if (idx === 0) {
        return {
          values: vi.fn(() => ({
            onConflictDoNothing: vi.fn(async () => {
              if (options.insertBalanceError) throw options.insertBalanceError;
              return undefined;
            }),
          })),
        };
      }
      return {
        values: vi.fn((payload: Record<string, unknown>) => {
          insertedMovements.push(payload);
          return {
            returning: vi.fn(async () => [
              {
                id: MOVEMENT_ID,
                variantId: payload.variantId,
                warehouseId: payload.warehouseId,
                type: payload.type,
                quantity: payload.quantity,
                balanceAfter: payload.balanceAfter,
                unitCost: payload.unitCost,
                reason: payload.reason,
                referenceType: payload.referenceType,
                referenceId: payload.referenceId,
                createdAt: NOW,
              },
            ]),
          };
        }),
      };
    }),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          for: vi.fn(async () => [{ id: BALANCE_ID, quantity: options.currentBalance ?? '0.000' }]),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((payload: Record<string, unknown>) => {
        updatedBalances.push(payload);
        return {
          where: vi.fn(async () => undefined),
        };
      }),
    })),
  };

  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          orderBy: vi.fn(() => {
            const rows = options.warehouseRows ?? options.balanceRows ?? options.movementRows ?? [];
            const result = Promise.resolve(rows);
            return Object.assign(result, {
              limit: vi.fn(async (n: number) => {
                appliedLimit = n;
                return options.movementRows ?? [];
              }),
            });
          }),
        })),
      })),
    })),
    transaction: vi.fn(async <T>(work: (transaction: typeof tx) => Promise<T>) => work(tx)),
  };

  return {
    db: db as unknown as DrizzleDatabase,
    tx,
    insertedMovements,
    updatedBalances,
    getAppliedLimit: () => appliedLimit,
  };
}

async function createService(db: DrizzleDatabase): Promise<InventoryService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [InventoryService, { provide: DRIZZLE, useValue: db }],
  }).compile();
  return module.get(InventoryService);
}

describe('InventoryService', () => {
  it('lista almacenes y saldos mapeando fechas a ISO y manteniendo cantidades como cadena', async () => {
    const whMock = createMockDb({
      warehouseRows: [
        { id: WAREHOUSE_ID, code: 'MAIN', name: 'Principal', active: true, createdAt: NOW, updatedAt: NOW },
      ],
    });
    const whService = await createService(whMock.db);
    expect(await whService.listWarehouses({ active: true })).toEqual([
      {
        id: WAREHOUSE_ID,
        code: 'MAIN',
        name: 'Principal',
        active: true,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      },
    ]);

    const balMock = createMockDb({
      balanceRows: [
        { id: BALANCE_ID, variantId: VARIANT_ID, warehouseId: WAREHOUSE_ID, quantity: '12.500', updatedAt: NOW },
      ],
    });
    const balService = await createService(balMock.db);
    expect(await balService.listBalances({ warehouseId: WAREHOUSE_ID })).toEqual([
      {
        id: BALANCE_ID,
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        quantity: '12.500',
        updatedAt: NOW.toISOString(),
      },
    ]);
  });

  it('lista movimientos aplicando el límite por defecto o el indicado', async () => {
    const mock = createMockDb({ movementRows: [] });
    const service = await createService(mock.db);

    await service.listMovements();
    expect(mock.getAppliedLimit()).toBe(50);

    await service.listMovements({ warehouseId: WAREHOUSE_ID, variantId: VARIANT_ID, limit: 10 });
    expect(mock.getAppliedLimit()).toBe(10);
  });

  it('registra una entrada manual con referenceType por defecto y actualiza el saldo', async () => {
    const mock = createMockDb({ currentBalance: '4.000' });
    const service = await createService(mock.db);

    const movement = await service.registerAdjustment({
      variantId: VARIANT_ID,
      warehouseId: WAREHOUSE_ID,
      type: 'in',
      quantity: '2.500',
      unitCost: '9.95',
      reason: 'Recepción manual',
    });

    expect(movement.quantity).toBe('2.500');
    expect(movement.balanceAfter).toBe('6.500');
    expect(movement.referenceType).toBe('manual_adjustment');
    expect(movement.unitCost).toBe('9.95');
    expect(mock.updatedBalances[0]).toMatchObject({ quantity: '6.500' });
  });

  it('registra un ajuste negativo cuando hay saldo suficiente', async () => {
    const mock = createMockDb({ currentBalance: '5.000' });
    const service = await createService(mock.db);

    const movement = await service.registerAdjustment({
      variantId: VARIANT_ID,
      warehouseId: WAREHOUSE_ID,
      type: 'adjustment',
      quantity: '-1.250',
      reason: 'Merma',
    });

    expect(movement.quantity).toBe('-1.250');
    expect(movement.balanceAfter).toBe('3.750');
  });

  it('rechaza saldo negativo con ConflictException sin insertar movimiento ni actualizar saldo', async () => {
    const mock = createMockDb({ currentBalance: '2.000' });
    const service = await createService(mock.db);

    await expect(
      service.registerAdjustment({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'adjustment',
        quantity: '-2.001',
        reason: 'Ajuste excesivo',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mock.insertedMovements).toHaveLength(0);
    expect(mock.updatedBalances).toHaveLength(0);
  });

  it('rechaza cantidad cero en ajuste y negativa en entrada con BadRequestException', async () => {
    const mock = createMockDb({ currentBalance: '5.000' });
    const service = await createService(mock.db);

    await expect(
      service.registerAdjustment({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'adjustment',
        quantity: '0.000',
        reason: 'Cero',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.registerAdjustment({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'in',
        quantity: '-1.000',
        reason: 'Negativo',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('traduce la violación de clave foránea (23503) a NotFoundException', async () => {
    const pgError = Object.assign(new Error('insert failed'), { cause: { code: '23503' } });
    const mock = createMockDb({ insertBalanceError: pgError });
    const service = await createService(mock.db);

    await expect(
      service.registerAdjustment({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'in',
        quantity: '1.000',
        reason: 'Referencia inexistente',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
