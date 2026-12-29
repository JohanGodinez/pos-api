import { ConflictException, NotFoundException } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { CashPolicy } from '../auth/access.policy.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { Permission } from '../auth/permissions.js';
import { CashController } from './cash.controller.js';
import {
  closeCashSessionSchema,
  createCashMovementSchema,
  currentCashSessionQuerySchema,
  listCashSessionsQuerySchema,
  openCashSessionSchema,
} from './cash.schema.js';
import { CashService } from './cash.service.js';
import type { CashMovementDto, CashSessionDetail, CashSessionSummary } from './cash.types.js';

const WAREHOUSE_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';
const MOVEMENT_ID = '33333333-3333-4333-8333-333333333333';

const movementFixture: CashMovementDto = {
  id: MOVEMENT_ID,
  cashSessionId: SESSION_ID,
  type: 'in',
  amount: '25.50',
  reason: 'Ingreso de cambio',
  saleId: null,
  createdAt: '2026-01-01T00:05:00.000Z',
};

const summaryFixture: CashSessionSummary = {
  id: SESSION_ID,
  warehouseId: WAREHOUSE_ID,
  status: 'open',
  openingAmount: '100.00',
  closingAmount: null,
  cashInTotal: '25.50',
  cashOutTotal: '0.00',
  expectedAmount: '125.50',
  difference: null,
  notes: 'Turno mañana',
  openedAt: '2026-01-01T00:00:00.000Z',
  closedAt: null,
};

const detailFixture: CashSessionDetail = {
  ...summaryFixture,
  movements: [movementFixture],
};

function makeUser(roles: AuthUser['roles'], permissions: Permission[]): AuthUser {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'usuario@tpv.local',
    roles,
    permissions,
  };
}

function createServiceMock() {
  return {
    open: vi.fn(async () => detailFixture),
    getCurrent: vi.fn(async () => detailFixture),
    list: vi.fn(async () => [summaryFixture]),
    findOne: vi.fn(async () => detailFixture),
    addMovement: vi.fn(async () => movementFixture),
    close: vi.fn(async () => ({
      ...detailFixture,
      status: 'closed' as const,
      closingAmount: '125.00',
      difference: '-0.50',
      closedAt: '2026-01-01T08:00:00.000Z',
    })),
  };
}

async function createController(serviceMock: ReturnType<typeof createServiceMock>): Promise<CashController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [CashController],
    providers: [{ provide: CashService, useValue: serviceMock }],
  })
    .overrideGuard(AuthenticationGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AuthorizationGuard)
    .useValue({ canActivate: () => true })
    .compile();
  return module.get(CashController);
}

describe('CashController', () => {
  it('delega la apertura de turno al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const body = { warehouseId: WAREHOUSE_ID, openingAmount: '100.00', notes: 'Turno mañana' };

    const result = await controller.open(body);

    expect(service.open).toHaveBeenCalledWith(body);
    expect(result).toEqual(detailFixture);
  });

  it('delega la consulta del turno activo al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const result = await controller.getCurrent({ warehouseId: WAREHOUSE_ID });

    expect(service.getCurrent).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID });
    expect(result).toEqual(detailFixture);
  });

  it('delega el listado y el detalle de sesiones al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const list = await controller.list({ warehouseId: WAREHOUSE_ID, status: 'open', limit: 20 });
    expect(service.list).toHaveBeenCalledWith({ warehouseId: WAREHOUSE_ID, status: 'open', limit: 20 });
    expect(list).toEqual([summaryFixture]);

    const detail = await controller.findOne(SESSION_ID);
    expect(service.findOne).toHaveBeenCalledWith(SESSION_ID);
    expect(detail).toEqual(detailFixture);
  });

  it('delega movimientos manuales y cierre con arqueo al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const movementBody = { type: 'in' as const, amount: '25.50', reason: 'Ingreso de cambio' };

    const movement = await controller.addMovement(SESSION_ID, movementBody);
    expect(service.addMovement).toHaveBeenCalledWith(SESSION_ID, movementBody);
    expect(movement).toEqual(movementFixture);

    const closeBody = { closingAmount: '125.00', notes: 'Arqueo con faltante' };
    const closed = await controller.close(SESSION_ID, closeBody);
    expect(service.close).toHaveBeenCalledWith(SESSION_ID, closeBody);
    expect(closed.status).toBe('closed');
    expect(closed.difference).toBe('-0.50');
  });

  it('propaga ConflictException y NotFoundException del servicio', async () => {
    const service = createServiceMock();
    service.open.mockRejectedValueOnce(new ConflictException('Ya existe una sesión de caja abierta'));
    service.getCurrent.mockRejectedValueOnce(new NotFoundException('No hay una sesión de caja abierta'));
    const controller = await createController(service);

    await expect(controller.open({ warehouseId: WAREHOUSE_ID, openingAmount: '0.00' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(controller.getCurrent({})).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('CashPolicy', () => {
  const policy = new CashPolicy();

  it('deniega lectura, creación y cierre sin sesión o sin permisos de caja', () => {
    expect(policy.read(null)).toBe(false);
    expect(policy.create(null)).toBe(false);
    expect(policy.update(null)).toBe(false);

    const noCash = makeUser(['bodeguero'], ['catalog:read', 'inventory:read']);
    expect(policy.read(noCash)).toBe(false);
    expect(policy.create(noCash)).toBe(false);
    expect(policy.update(noCash)).toBe(false);
  });

  it('evalúa cash:read, cash:create y cash:update por separado', () => {
    const reader = makeUser(['cajero'], ['cash:read']);
    expect(policy.read(reader)).toBe(true);
    expect(policy.create(reader)).toBe(false);
    expect(policy.update(reader)).toBe(false);

    const creator = makeUser(['cajero'], ['cash:create']);
    expect(policy.read(creator)).toBe(false);
    expect(policy.create(creator)).toBe(true);
    expect(policy.update(creator)).toBe(false);

    const updater = makeUser(['cajero'], ['cash:update']);
    expect(policy.read(updater)).toBe(false);
    expect(policy.create(updater)).toBe(false);
    expect(policy.update(updater)).toBe(true);
  });
});

describe('Esquemas de validación de caja', () => {
  it('valida la apertura de turno con fondo inicial >= 0 como cadena', () => {
    expect(openCashSessionSchema.parse({ warehouseId: WAREHOUSE_ID })).toEqual({
      warehouseId: WAREHOUSE_ID,
      openingAmount: '0.00',
    });
    expect(openCashSessionSchema.safeParse({ warehouseId: WAREHOUSE_ID, openingAmount: '150.5' }).success).toBe(true);
    expect(openCashSessionSchema.safeParse({ warehouseId: WAREHOUSE_ID, openingAmount: '-1.00' }).success).toBe(false);
    expect(openCashSessionSchema.safeParse({ warehouseId: WAREHOUSE_ID, openingAmount: 100 }).success).toBe(false);
    expect(openCashSessionSchema.safeParse({ warehouseId: WAREHOUSE_ID, openingAmount: '10.123' }).success).toBe(false);
    expect(openCashSessionSchema.safeParse({ warehouseId: 'invalido', openingAmount: '10.00' }).success).toBe(false);
  });

  it('valida filtros de turno activo y listado', () => {
    expect(currentCashSessionQuerySchema.parse({})).toEqual({});
    expect(currentCashSessionQuerySchema.parse({ warehouseId: WAREHOUSE_ID })).toEqual({ warehouseId: WAREHOUSE_ID });
    expect(currentCashSessionQuerySchema.safeParse({ warehouseId: 'mal' }).success).toBe(false);

    expect(listCashSessionsQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(listCashSessionsQuerySchema.parse({ status: 'closed', limit: '10' })).toEqual({
      status: 'closed',
      limit: 10,
    });
    expect(listCashSessionsQuerySchema.safeParse({ status: 'paused' }).success).toBe(false);
    expect(listCashSessionsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listCashSessionsQuerySchema.safeParse({ limit: '201' }).success).toBe(false);
  });

  it('valida movimientos manuales con importe > 0 como cadena y motivo obligatorio', () => {
    expect(createCashMovementSchema.safeParse({ type: 'in', amount: '10.00', reason: 'Fondo extra' }).success).toBe(
      true,
    );
    expect(createCashMovementSchema.safeParse({ type: 'out', amount: '0.01', reason: 'Pago taxi' }).success).toBe(true);
    expect(createCashMovementSchema.safeParse({ type: 'in', amount: '0.00', reason: 'Cero' }).success).toBe(false);
    expect(createCashMovementSchema.safeParse({ type: 'out', amount: '-5.00', reason: 'Negativo' }).success).toBe(
      false,
    );
    expect(createCashMovementSchema.safeParse({ type: 'in', amount: 10, reason: 'Número' }).success).toBe(false);
    expect(createCashMovementSchema.safeParse({ type: 'in', amount: '10.00', reason: '   ' }).success).toBe(false);
  });

  it('valida cierre con monto contado >= 0 como cadena', () => {
    expect(closeCashSessionSchema.safeParse({ closingAmount: '0.00' }).success).toBe(true);
    expect(closeCashSessionSchema.safeParse({ closingAmount: '250.75', notes: 'OK' }).success).toBe(true);
    expect(closeCashSessionSchema.safeParse({ closingAmount: '-0.01' }).success).toBe(false);
    expect(closeCashSessionSchema.safeParse({ closingAmount: 250.75 }).success).toBe(false);
    expect(closeCashSessionSchema.safeParse({ closingAmount: '250.755' }).success).toBe(false);
  });
});
