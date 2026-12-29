import { ConflictException } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { InventoryPolicy } from '../auth/access.policy.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { Permission } from '../auth/permissions.js';
import { InventoryController } from './inventory.controller.js';
import {
  cancelCountSchema,
  cancelTransferSchema,
  createAdjustmentSchema,
  createCountSchema,
  createTransferSchema,
  createWarehouseSchema,
  listAlertsQuerySchema,
  listBalancesQuerySchema,
  listCountsQuerySchema,
  listLotsQuerySchema,
  listMovementsQuerySchema,
  listSerialsQuerySchema,
  listTransfersQuerySchema,
  listWarehousesQuerySchema,
  setMinStockSchema,
  updateWarehouseSchema,
  upsertCountLinesSchema,
} from './inventory.schema.js';
import { InventoryService } from './inventory.service.js';
import type {
  StockAlert,
  StockBalance,
  StockCount,
  StockLot,
  StockMovement,
  StockSerial,
  StockTransfer,
  StockValuationReport,
  Warehouse,
} from './inventory.types.js';

const WAREHOUSE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_WAREHOUSE_ID = '66666666-6666-4666-8666-666666666666';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const TRANSFER_ID = '77777777-7777-4777-8777-777777777777';
const COUNT_ID = '99999999-9999-4999-8999-999999999999';

const warehouseFixture: Warehouse = {
  id: WAREHOUSE_ID,
  code: 'MAIN',
  name: 'Almacén principal',
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const balanceFixture: StockBalance = {
  id: '33333333-3333-4333-8333-333333333333',
  variantId: VARIANT_ID,
  warehouseId: WAREHOUSE_ID,
  quantity: '10.000',
  minStock: '5.000',
  averageCost: '15.00',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const valuationFixture: StockValuationReport = {
  warehouseId: WAREHOUSE_ID,
  totalVariants: 1,
  totalUnits: '10.000',
  totalValue: '150.00',
  items: [
    {
      id: balanceFixture.id,
      variantId: VARIANT_ID,
      warehouseId: WAREHOUSE_ID,
      quantity: '10.000',
      averageCost: '15.00',
      totalValue: '150.00',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
};

const alertFixture: StockAlert = {
  id: '33333333-3333-4333-8333-333333333333',
  variantId: VARIANT_ID,
  warehouseId: WAREHOUSE_ID,
  quantity: '2.000',
  minStock: '5.000',
  deficit: '3.000',
  status: 'low_stock',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const transferFixture: StockTransfer = {
  id: TRANSFER_ID,
  fromWarehouseId: WAREHOUSE_ID,
  toWarehouseId: OTHER_WAREHOUSE_ID,
  status: 'in_transit',
  notes: 'Reposición de sucursal',
  cancelReason: null,
  dispatchedAt: '2026-01-01T00:00:00.000Z',
  receivedAt: null,
  cancelledAt: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
  lines: [
    {
      id: '88888888-8888-4888-8888-888888888888',
      variantId: VARIANT_ID,
      quantity: '5.000',
    },
  ],
};

const countFixture: StockCount = {
  id: COUNT_ID,
  warehouseId: WAREHOUSE_ID,
  type: 'cycle',
  status: 'open',
  notes: 'Conteo semanal',
  cancelReason: null,
  startedAt: '2026-01-01T00:00:00.000Z',
  closedAt: null,
  cancelledAt: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
  lines: [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      variantId: VARIANT_ID,
      expectedQuantity: '10.000',
      countedQuantity: '8.000',
      difference: '-2.000',
    },
  ],
};

const movementFixture: StockMovement = {
  id: '44444444-4444-4444-8444-444444444444',
  variantId: VARIANT_ID,
  warehouseId: WAREHOUSE_ID,
  type: 'adjustment',
  quantity: '-2.500',
  balanceAfter: '7.500',
  unitCost: '15.00',
  reason: 'Merma por rotura',
  referenceType: 'manual_adjustment',
  referenceId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makeUser(roles: AuthUser['roles'], permissions: Permission[]): AuthUser {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    email: 'usuario@tpv.local',
    roles,
    permissions,
  };
}

function createServiceMock() {
  return {
    listWarehouses: vi.fn(async () => [warehouseFixture]),
    findWarehouse: vi.fn(async () => warehouseFixture),
    createWarehouse: vi.fn(async () => warehouseFixture),
    updateWarehouse: vi.fn(async () => warehouseFixture),
    listBalances: vi.fn(async () => [balanceFixture]),
    setMinStock: vi.fn(async () => balanceFixture),
    listAlerts: vi.fn(async () => [alertFixture]),
    getValuation: vi.fn(async () => valuationFixture),
    listMovements: vi.fn(async () => [movementFixture]),
    listLots: vi.fn(async (): Promise<StockLot[]> => []),
    listSerials: vi.fn(async (): Promise<StockSerial[]> => []),
    registerAdjustment: vi.fn(async () => movementFixture),
    listTransfers: vi.fn(async () => [transferFixture]),
    findTransfer: vi.fn(async () => transferFixture),
    createTransfer: vi.fn(async () => transferFixture),
    receiveTransfer: vi.fn(async () => ({ ...transferFixture, status: 'received' as const })),
    cancelTransfer: vi.fn(async () => ({ ...transferFixture, status: 'cancelled' as const })),
    listCounts: vi.fn(async () => [countFixture]),
    findCount: vi.fn(async () => countFixture),
    createCount: vi.fn(async () => countFixture),
    upsertCountLines: vi.fn(async () => countFixture),
    closeCount: vi.fn(async () => ({ ...countFixture, status: 'closed' as const })),
    cancelCount: vi.fn(async () => ({ ...countFixture, status: 'cancelled' as const })),
  };
}

async function createController(serviceMock: ReturnType<typeof createServiceMock>): Promise<InventoryController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [InventoryController],
    providers: [{ provide: InventoryService, useValue: serviceMock }],
  })
    .overrideGuard(AuthenticationGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AuthorizationGuard)
    .useValue({ canActivate: () => true })
    .compile();
  return module.get(InventoryController);
}

describe('InventoryController', () => {
  it('delega la consulta de almacenes al servicio con el filtro recibido', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const result = await controller.listWarehouses({ active: true });

    expect(service.listWarehouses).toHaveBeenCalledWith({ active: true });
    expect(result).toEqual([warehouseFixture]);
  });

  it('delega la creación, lectura y actualización de almacenes al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    expect(await controller.findWarehouse(WAREHOUSE_ID)).toEqual(warehouseFixture);
    expect(service.findWarehouse).toHaveBeenCalledWith(WAREHOUSE_ID);

    const created = await controller.createWarehouse({ code: 'BOD-2', name: 'Bodega Norte' });
    expect(service.createWarehouse).toHaveBeenCalledWith({ code: 'BOD-2', name: 'Bodega Norte' });
    expect(created).toEqual(warehouseFixture);

    const updated = await controller.updateWarehouse(WAREHOUSE_ID, { active: false });
    expect(service.updateWarehouse).toHaveBeenCalledWith(WAREHOUSE_ID, { active: false });
    expect(updated).toEqual(warehouseFixture);
  });

  it('delega la configuración de stock mínimo y la consulta de alertas al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const balance = await controller.setMinStock({
      variantId: VARIANT_ID,
      warehouseId: WAREHOUSE_ID,
      minStock: '5.000',
    });
    expect(service.setMinStock).toHaveBeenCalledWith({
      variantId: VARIANT_ID,
      warehouseId: WAREHOUSE_ID,
      minStock: '5.000',
    });
    expect(balance).toEqual(balanceFixture);

    const alerts = await controller.listAlerts({ warehouseId: WAREHOUSE_ID });
    expect(service.listAlerts).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID });
    expect(alerts).toEqual([alertFixture]);

    const valuation = await controller.getValuation({ warehouseId: WAREHOUSE_ID });
    expect(service.getValuation).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID });
    expect(valuation).toEqual(valuationFixture);

    await controller.listLots({ warehouseId: WAREHOUSE_ID, onlyAvailable: true });
    expect(service.listLots).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID, onlyAvailable: true });

    await controller.listSerials({ warehouseId: WAREHOUSE_ID, status: 'available', limit: 25 });
    expect(service.listSerials).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID, status: 'available', limit: 25 });
  });

  it('delega las operaciones de transferencias al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    expect(await controller.listTransfers({ status: 'in_transit', limit: 20 })).toEqual([transferFixture]);
    expect(service.listTransfers).toHaveBeenCalledWith({ status: 'in_transit', limit: 20 });

    expect(await controller.findTransfer(TRANSFER_ID)).toEqual(transferFixture);
    expect(service.findTransfer).toHaveBeenCalledWith(TRANSFER_ID);

    const payload = {
      fromWarehouseId: WAREHOUSE_ID,
      toWarehouseId: OTHER_WAREHOUSE_ID,
      lines: [{ variantId: VARIANT_ID, quantity: '5.000' }],
    };
    expect(await controller.createTransfer(payload)).toEqual(transferFixture);
    expect(service.createTransfer).toHaveBeenCalledWith(payload);

    await controller.receiveTransfer(TRANSFER_ID);
    expect(service.receiveTransfer).toHaveBeenCalledWith(TRANSFER_ID);

    await controller.cancelTransfer(TRANSFER_ID, { reason: 'Error de despacho' });
    expect(service.cancelTransfer).toHaveBeenCalledWith(TRANSFER_ID, { reason: 'Error de despacho' });
  });

  it('delega las operaciones de conteos físicos al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    expect(await controller.listCounts({ status: 'open', limit: 25 })).toEqual([countFixture]);
    expect(service.listCounts).toHaveBeenCalledWith({ status: 'open', limit: 25 });

    expect(await controller.findCount(COUNT_ID)).toEqual(countFixture);
    expect(service.findCount).toHaveBeenCalledWith(COUNT_ID);

    await controller.createCount({ warehouseId: WAREHOUSE_ID, type: 'full' });
    expect(service.createCount).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID, type: 'full' });

    await controller.upsertCountLines(COUNT_ID, {
      lines: [{ variantId: VARIANT_ID, countedQuantity: '8.000' }],
    });
    expect(service.upsertCountLines).toHaveBeenCalledWith(COUNT_ID, {
      lines: [{ variantId: VARIANT_ID, countedQuantity: '8.000' }],
    });

    await controller.closeCount(COUNT_ID);
    expect(service.closeCount).toHaveBeenCalledWith(COUNT_ID);

    await controller.cancelCount(COUNT_ID, { reason: 'Conteo duplicado' });
    expect(service.cancelCount).toHaveBeenCalledWith(COUNT_ID, { reason: 'Conteo duplicado' });
  });

  it('delega la consulta de saldos al servicio con filtros opcionales', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const result = await controller.listBalances({ warehouseId: WAREHOUSE_ID, variantId: VARIANT_ID });

    expect(service.listBalances).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID, variantId: VARIANT_ID });
    expect(result).toEqual([balanceFixture]);
  });

  it('delega la consulta de movimientos al servicio con filtros y límite', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const result = await controller.listMovements({
      warehouseId: WAREHOUSE_ID,
      variantId: VARIANT_ID,
      limit: 25,
    });

    expect(service.listMovements).toHaveBeenCalledWith({
      warehouseId: WAREHOUSE_ID,
      variantId: VARIANT_ID,
      limit: 25,
    });
    expect(result).toEqual([movementFixture]);
  });

  it('delega el registro de ajustes exclusivamente a InventoryService', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const body = {
      variantId: VARIANT_ID,
      warehouseId: WAREHOUSE_ID,
      type: 'adjustment' as const,
      quantity: '-2.500',
      unitCost: '15.00',
      reason: 'Merma por rotura',
    };

    const result = await controller.registerAdjustment(body);

    expect(service.registerAdjustment).toHaveBeenCalledWith(body);
    expect(result).toEqual(movementFixture);
  });

  it('propaga ConflictException cuando el servicio rechaza stock insuficiente', async () => {
    const service = createServiceMock();
    service.registerAdjustment.mockRejectedValueOnce(new ConflictException('Stock insuficiente'));
    const controller = await createController(service);

    await expect(
      controller.registerAdjustment({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'out',
        quantity: '50.000',
        reason: 'Salida manual',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('InventoryPolicy', () => {
  const policy = new InventoryPolicy();

  it('deniega todas las operaciones sin sesión', () => {
    expect(policy.readWarehousesAndBalances(null)).toBe(false);
    expect(policy.readMovements(null)).toBe(false);
    expect(policy.create(null)).toBe(false);
  });

  it('permite almacenes y saldos con inventory:read, sales:create o cash:read', () => {
    expect(policy.readWarehousesAndBalances(makeUser(['bodeguero'], ['inventory:read']))).toBe(true);
    expect(policy.readWarehousesAndBalances(makeUser(['cajero'], ['sales:create']))).toBe(true);
    expect(policy.readWarehousesAndBalances(makeUser(['cajero'], ['cash:read']))).toBe(true);
    expect(policy.readWarehousesAndBalances(makeUser(['cajero'], ['catalog:read']))).toBe(false);
  });

  it('exige inventory:read para kardex e inventory:create para ajustes', () => {
    const cashier = makeUser(['cajero'], ['sales:create', 'cash:read']);
    expect(policy.readMovements(cashier)).toBe(false);
    expect(policy.create(cashier)).toBe(false);

    const reader = makeUser(['bodeguero'], ['inventory:read']);
    expect(policy.readMovements(reader)).toBe(true);
    expect(policy.create(reader)).toBe(false);

    const creator = makeUser(['bodeguero'], ['inventory:create']);
    expect(policy.readMovements(creator)).toBe(false);
    expect(policy.create(creator)).toBe(true);
  });
});

describe('Esquemas de validación de inventario', () => {
  it('transforma el filtro active de almacenes', () => {
    expect(listWarehousesQuerySchema.parse({})).toEqual({});
    expect(listWarehousesQuerySchema.parse({ active: 'true' })).toEqual({ active: true });
    expect(listWarehousesQuerySchema.parse({ active: '0' })).toEqual({ active: false });
  });

  it('valida UUIDs opcionales en saldos', () => {
    expect(listBalancesQuerySchema.parse({ warehouseId: WAREHOUSE_ID })).toEqual({ warehouseId: WAREHOUSE_ID });
    expect(listBalancesQuerySchema.safeParse({ variantId: 'invalido' }).success).toBe(false);
  });

  it('valida límite y filtros del kardex', () => {
    expect(listMovementsQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(listMovementsQuerySchema.parse({ limit: '10' })).toEqual({ limit: 10 });
    expect(listMovementsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listMovementsQuerySchema.safeParse({ limit: '201' }).success).toBe(false);
    expect(listMovementsQuerySchema.safeParse({ limit: '1.5' }).success).toBe(false);
    expect(listMovementsQuerySchema.safeParse({ limit: 'abc' }).success).toBe(false);
  });

  it('acepta entradas, salidas positivas y ajustes con signo como cadenas', () => {
    expect(
      createAdjustmentSchema.safeParse({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'in',
        quantity: '5.250',
        unitCost: '12.50',
        reason: 'Carga inicial',
      }).success,
    ).toBe(true);

    expect(
      createAdjustmentSchema.safeParse({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'out',
        quantity: '1',
        reason: 'Merma',
      }).success,
    ).toBe(true);

    expect(
      createAdjustmentSchema.safeParse({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        type: 'adjustment',
        quantity: '-3.125',
        reason: 'Diferencia en conteo físico',
      }).success,
    ).toBe(true);
  });

  it('rechaza cantidades inválidas, importes numéricos y motivos vacíos', () => {
    const base = {
      variantId: VARIANT_ID,
      warehouseId: WAREHOUSE_ID,
      reason: 'Ajuste de prueba',
    };

    expect(createAdjustmentSchema.safeParse({ ...base, type: 'in', quantity: '-1' }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'out', quantity: '0.000' }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'adjustment', quantity: '0' }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'adjustment', quantity: '-0.000' }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'in', quantity: '1.2345' }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'in', quantity: 5 }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'in', quantity: '5', unitCost: 12.5 }).success).toBe(false);
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'in', quantity: '5', unitCost: '12.555' }).success).toBe(
      false,
    );
    expect(createAdjustmentSchema.safeParse({ ...base, type: 'in', quantity: '5', reason: '   ' }).success).toBe(false);
  });

  it('valida creación y actualización de almacenes', () => {
    expect(createWarehouseSchema.parse({ code: ' BOD-1 ', name: ' Bodega 1 ' })).toEqual({
      code: 'BOD-1',
      name: 'Bodega 1',
    });
    expect(createWarehouseSchema.safeParse({ code: '  ', name: 'Bodega' }).success).toBe(false);
    expect(createWarehouseSchema.safeParse({ code: 'BOD', name: '' }).success).toBe(false);

    expect(updateWarehouseSchema.safeParse({}).success).toBe(false);
    expect(updateWarehouseSchema.parse({ active: false })).toEqual({ active: false });
    expect(updateWarehouseSchema.parse({ name: ' Nueva ' })).toEqual({ name: 'Nueva' });
  });

  it('valida stock mínimo y filtro de alertas', () => {
    expect(
      setMinStockSchema.safeParse({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        minStock: '0',
      }).success,
    ).toBe(true);
    expect(
      setMinStockSchema.safeParse({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        minStock: '12.500',
      }).success,
    ).toBe(true);
    expect(
      setMinStockSchema.safeParse({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        minStock: '-1',
      }).success,
    ).toBe(false);
    expect(
      setMinStockSchema.safeParse({
        variantId: VARIANT_ID,
        warehouseId: WAREHOUSE_ID,
        minStock: 5,
      }).success,
    ).toBe(false);

    expect(listAlertsQuerySchema.parse({ warehouseId: WAREHOUSE_ID })).toEqual({ warehouseId: WAREHOUSE_ID });
    expect(listAlertsQuerySchema.safeParse({ warehouseId: 'invalido' }).success).toBe(false);
  });

  it('valida esquemas de transferencias entre almacenes', () => {
    expect(listTransfersQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(listTransfersQuerySchema.parse({ status: 'in_transit', limit: '15' })).toEqual({
      status: 'in_transit',
      limit: 15,
    });
    expect(listTransfersQuerySchema.safeParse({ status: 'otro' }).success).toBe(false);

    expect(
      createTransferSchema.safeParse({
        fromWarehouseId: WAREHOUSE_ID,
        toWarehouseId: OTHER_WAREHOUSE_ID,
        lines: [{ variantId: VARIANT_ID, quantity: '3.500' }],
      }).success,
    ).toBe(true);

    // Mismo almacén origen y destino
    expect(
      createTransferSchema.safeParse({
        fromWarehouseId: WAREHOUSE_ID,
        toWarehouseId: WAREHOUSE_ID,
        lines: [{ variantId: VARIANT_ID, quantity: '1' }],
      }).success,
    ).toBe(false);

    // Variantes duplicadas
    expect(
      createTransferSchema.safeParse({
        fromWarehouseId: WAREHOUSE_ID,
        toWarehouseId: OTHER_WAREHOUSE_ID,
        lines: [
          { variantId: VARIANT_ID, quantity: '1' },
          { variantId: VARIANT_ID, quantity: '2' },
        ],
      }).success,
    ).toBe(false);

    // Sin líneas o cantidad cero
    expect(
      createTransferSchema.safeParse({
        fromWarehouseId: WAREHOUSE_ID,
        toWarehouseId: OTHER_WAREHOUSE_ID,
        lines: [],
      }).success,
    ).toBe(false);
    expect(
      createTransferSchema.safeParse({
        fromWarehouseId: WAREHOUSE_ID,
        toWarehouseId: OTHER_WAREHOUSE_ID,
        lines: [{ variantId: VARIANT_ID, quantity: '0' }],
      }).success,
    ).toBe(false);

    expect(cancelTransferSchema.safeParse({ reason: 'Mercancía dañada' }).success).toBe(true);
    expect(cancelTransferSchema.safeParse({ reason: '   ' }).success).toBe(false);
  });

  it('valida esquemas de conteos físicos', () => {
    expect(listCountsQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(listCountsQuerySchema.parse({ status: 'open', type: 'cycle' })).toEqual({
      status: 'open',
      type: 'cycle',
      limit: 50,
    });
    expect(listCountsQuerySchema.safeParse({ type: 'parcial' }).success).toBe(false);

    expect(createCountSchema.safeParse({ warehouseId: WAREHOUSE_ID, type: 'full' }).success).toBe(true);
    expect(createCountSchema.safeParse({ warehouseId: 'invalido', type: 'cycle' }).success).toBe(false);

    expect(
      upsertCountLinesSchema.safeParse({
        lines: [{ variantId: VARIANT_ID, countedQuantity: '0' }],
      }).success,
    ).toBe(true);
    expect(
      upsertCountLinesSchema.safeParse({
        lines: [{ variantId: VARIANT_ID, countedQuantity: '-1' }],
      }).success,
    ).toBe(false);
    expect(
      upsertCountLinesSchema.safeParse({
        lines: [
          { variantId: VARIANT_ID, countedQuantity: '1' },
          { variantId: VARIANT_ID, countedQuantity: '2' },
        ],
      }).success,
    ).toBe(false);

    expect(cancelCountSchema.safeParse({ reason: 'Error de turno' }).success).toBe(true);
    expect(cancelCountSchema.safeParse({ reason: '' }).success).toBe(false);
  });

  it('valida filtros de lotes y números de serie', () => {
    expect(listLotsQuerySchema.parse({ onlyAvailable: 'true', expiringWithinDays: '30' })).toEqual({
      onlyAvailable: true,
      expiringWithinDays: 30,
    });
    expect(listLotsQuerySchema.safeParse({ expiringWithinDays: '-1' }).success).toBe(false);

    expect(listSerialsQuerySchema.parse({ status: 'available', search: 'SN-01' })).toEqual({
      status: 'available',
      search: 'SN-01',
      limit: 50,
    });
    expect(listSerialsQuerySchema.safeParse({ status: 'desconocido' }).success).toBe(false);
  });
});
