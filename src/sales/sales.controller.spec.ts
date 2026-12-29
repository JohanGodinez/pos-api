import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { SalesPolicy } from '../auth/access.policy.js';
import type { AuthUser } from '../auth/auth.types.js';
import { DEFAULT_ROLE_PERMISSIONS, type Permission } from '../auth/permissions.js';
import { SalesController } from './sales.controller.js';
import { createSaleSchema, listSalesQuerySchema, voidSaleSchema } from './sales.schema.js';
import { SalesService } from './sales.service.js';
import {
  DISCOUNT_LIMIT_PERCENT_BY_ROLE,
  type CreateSaleResult,
  type DiscountPolicyDto,
  type SaleDto,
  type SaleSummaryDto,
} from './sales.types.js';

const SALE_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_UUID = '22222222-2222-4222-8222-222222222222';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '55555555-5555-4555-8555-555555555555';
const LINE_ID = '66666666-6666-4666-8666-666666666666';
const PAYMENT_ID = '77777777-7777-4777-8777-777777777777';

const summaryFixture: SaleSummaryDto = {
  id: SALE_ID,
  clientUuid: CLIENT_UUID,
  cashSessionId: SESSION_ID,
  warehouseId: WAREHOUSE_ID,
  status: 'completed',
  needsReview: false,
  subtotal: '25.00',
  lineDiscountTotal: '0.00',
  ticketDiscountAmount: '0.00',
  discountTotal: '0.00',
  taxTotal: '0.00',
  total: '25.00',
  notes: null,
  createdAt: '2026-01-10T10:00:00.000Z',
  lineCount: 1,
  paymentCount: 1,
  payments: [{ method: 'cash', amount: '25.00' }],
};

const saleFixture: SaleDto = {
  id: SALE_ID,
  clientUuid: CLIENT_UUID,
  cashSessionId: SESSION_ID,
  warehouseId: WAREHOUSE_ID,
  status: 'completed',
  needsReview: false,
  subtotal: '25.00',
  lineDiscountTotal: '0.00',
  ticketDiscountAmount: '0.00',
  discountTotal: '0.00',
  taxTotal: '0.00',
  total: '25.00',
  notes: null,
  createdAt: '2026-01-10T10:00:00.000Z',
  lines: [
    {
      id: LINE_ID,
      variantId: VARIANT_ID,
      quantity: '1.000',
      unitPrice: '25.00',
      discountAmount: '0.00',
      taxRate: '0.00',
      taxAmount: '0.00',
      lineTotal: '25.00',
    },
  ],
  payments: [
    {
      id: PAYMENT_ID,
      method: 'cash',
      amount: '25.00',
      tendered: '30.00',
      changeAmount: '5.00',
      reference: null,
      createdAt: '2026-01-10T10:00:00.000Z',
    },
  ],
};

const createResultFixture: CreateSaleResult = {
  sale: saleFixture,
  replayed: false,
};

function makeUser(
  roles: AuthUser['roles'],
  permissions: Permission[] = [...DEFAULT_ROLE_PERMISSIONS[roles[0] ?? 'cajero']],
): AuthUser {
  return {
    id: '88888888-8888-4888-8888-888888888888',
    email: 'usuario@tpv.local',
    roles,
    permissions,
  };
}

const discountPolicyFixture: DiscountPolicyDto = {
  maxDiscountPercent: '5.00',
  limitsByRole: DISCOUNT_LIMIT_PERCENT_BY_ROLE,
};

function createServiceMock() {
  return {
    list: vi.fn(async () => [summaryFixture]),
    findOne: vi.fn(async () => saleFixture),
    getDiscountPolicy: vi.fn(() => discountPolicyFixture),
    create: vi.fn(async () => createResultFixture),
    void: vi.fn(async () => ({ ...saleFixture, status: 'voided' as const, notes: 'Anulación: Error de cobro' })),
  };
}

async function createController(serviceMock: ReturnType<typeof createServiceMock>): Promise<SalesController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [SalesController],
    providers: [{ provide: SalesService, useValue: serviceMock }],
  })
    .overrideGuard(AuthenticationGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AuthorizationGuard)
    .useValue({ canActivate: () => true })
    .compile();
  return module.get(SalesController);
}

describe('SalesController', () => {
  it('delega el listado con filtros al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const query = {
      status: 'completed' as const,
      warehouseId: WAREHOUSE_ID,
      cashSessionId: SESSION_ID,
      from: '2026-01-01',
      to: '2026-01-31',
      limit: 25,
    };

    const result = await controller.list(query);

    expect(service.list).toHaveBeenCalledWith(query);
    expect(result).toEqual([summaryFixture]);
  });

  it('delega la consulta de detalle al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const result = await controller.findOne(SALE_ID);

    expect(service.findOne).toHaveBeenCalledWith(SALE_ID);
    expect(result).toEqual(saleFixture);
  });

  it('delega la política de descuentos con los roles del usuario autenticado', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const user = makeUser(['cajero']);

    const result = controller.discountPolicy(user);

    expect(service.getDiscountPolicy).toHaveBeenCalledWith(['cajero']);
    expect(result).toEqual(discountPolicyFixture);
  });

  it('delega la creación de ventas al servicio pasando los roles del usuario', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const user = makeUser(['supervisor']);
    const body = {
      clientUuid: CLIENT_UUID,
      cashSessionId: SESSION_ID,
      discountAmount: '1.00',
      lines: [
        {
          variantId: VARIANT_ID,
          quantity: '1.000',
          unitPrice: '25.00',
          discountAmount: '0.50',
          taxRate: '0.00',
        },
      ],
      payments: [{ method: 'cash' as const, amount: '23.50', tendered: '30.00' }],
    };

    const result = await controller.create(body, user);

    expect(service.create).toHaveBeenCalledWith(body, ['supervisor']);
    expect(result).toEqual(createResultFixture);
  });

  it('delega la anulación al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const body = { reason: 'Error de cobro' };

    const result = await controller.void(SALE_ID, body);

    expect(service.void).toHaveBeenCalledWith(SALE_ID, body);
    expect(result.status).toBe('voided');
  });

  it('propaga NotFoundException, ConflictException y ForbiddenException del servicio', async () => {
    const service = createServiceMock();
    service.findOne.mockRejectedValueOnce(new NotFoundException('La venta no existe'));
    service.void.mockRejectedValueOnce(new ConflictException('La venta ya está anulada'));
    service.create.mockRejectedValueOnce(
      new ForbiddenException('El descuento total del ticket supera el máximo permitido para su rol (5%)'),
    );
    const controller = await createController(service);

    await expect(controller.findOne(SALE_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.void(SALE_ID, { reason: 'Duplicada' })).rejects.toBeInstanceOf(ConflictException);
    await expect(
      controller.create(
        {
          clientUuid: CLIENT_UUID,
          cashSessionId: SESSION_ID,
          discountAmount: '5.00',
          lines: [
            {
              variantId: VARIANT_ID,
              quantity: '1.000',
              unitPrice: '25.00',
              discountAmount: '0.00',
              taxRate: '0.00',
            },
          ],
          payments: [{ method: 'cash', amount: '20.00' }],
        },
        makeUser(['cajero']),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('SalesPolicy', () => {
  const policy = new SalesPolicy();

  it('deniega todas las operaciones sin sesión y sin permisos de ventas', () => {
    expect(policy.read(null)).toBe(false);
    expect(policy.readDiscountPolicy(null)).toBe(false);
    expect(policy.create(null)).toBe(false);
    expect(policy.void(null)).toBe(false);

    const bodeguero = makeUser(['bodeguero'], [...DEFAULT_ROLE_PERMISSIONS.bodeguero]);
    expect(policy.read(bodeguero)).toBe(false);
    expect(policy.readDiscountPolicy(bodeguero)).toBe(false);
    expect(policy.create(bodeguero)).toBe(false);
    expect(policy.void(bodeguero)).toBe(false);
  });

  it('evalúa sales:read, sales:create y sales:void de forma granular', () => {
    const creator = makeUser(['cajero'], ['sales:create']);
    expect(policy.read(creator)).toBe(false);
    expect(policy.readDiscountPolicy(creator)).toBe(true);
    expect(policy.create(creator)).toBe(true);
    expect(policy.void(creator)).toBe(false);

    const reader = makeUser(['supervisor'], ['sales:read']);
    expect(policy.read(reader)).toBe(true);
    expect(policy.readDiscountPolicy(reader)).toBe(true);
    expect(policy.create(reader)).toBe(false);
    expect(policy.void(reader)).toBe(false);

    const voider = makeUser(['supervisor'], ['sales:void']);
    expect(policy.read(voider)).toBe(false);
    expect(policy.readDiscountPolicy(voider)).toBe(false);
    expect(policy.create(voider)).toBe(false);
    expect(policy.void(voider)).toBe(true);
  });
});

describe('Esquemas de validación de historial y anulación de ventas', () => {
  it('valida filtros opcionales y rango de fechas en listSalesQuerySchema', () => {
    expect(listSalesQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(
      listSalesQuerySchema.parse({
        status: 'voided',
        warehouseId: WAREHOUSE_ID,
        cashSessionId: SESSION_ID,
        from: '2026-01-01',
        to: '2026-01-31T23:59:59Z',
        limit: '15',
      }),
    ).toEqual({
      status: 'voided',
      warehouseId: WAREHOUSE_ID,
      cashSessionId: SESSION_ID,
      from: '2026-01-01',
      to: '2026-01-31T23:59:59Z',
      limit: 15,
    });

    expect(listSalesQuerySchema.safeParse({ status: 'cancelled' }).success).toBe(false);
    expect(listSalesQuerySchema.safeParse({ warehouseId: 'invalido' }).success).toBe(false);
    expect(listSalesQuerySchema.safeParse({ cashSessionId: 'invalido' }).success).toBe(false);
    expect(listSalesQuerySchema.safeParse({ from: '2026-02-31' }).success).toBe(false);
    expect(listSalesQuerySchema.safeParse({ to: 'no-es-fecha' }).success).toBe(false);
    expect(listSalesQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(false);
    expect(listSalesQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listSalesQuerySchema.safeParse({ limit: '201' }).success).toBe(false);
  });

  it('exige un motivo no vacío al anular en voidSaleSchema', () => {
    expect(voidSaleSchema.parse({ reason: '  Devolución del cliente  ' })).toEqual({
      reason: 'Devolución del cliente',
    });
    expect(voidSaleSchema.safeParse({}).success).toBe(false);
    expect(voidSaleSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(voidSaleSchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(voidSaleSchema.safeParse({ reason: 'a'.repeat(501) }).success).toBe(false);
  });

  it('aplica descuento por defecto 0.00 en createSaleSchema y rechaza importes inválidos', () => {
    const base = {
      clientUuid: CLIENT_UUID,
      cashSessionId: SESSION_ID,
      lines: [
        {
          variantId: VARIANT_ID,
          quantity: '1.000',
          unitPrice: '25.00',
        },
      ],
      payments: [{ method: 'cash' as const, amount: '25.00' }],
    };

    const parsed = createSaleSchema.parse(base);
    expect(parsed.discountAmount).toBe('0.00');
    expect(parsed.lines[0].discountAmount).toBe('0.00');

    expect(createSaleSchema.parse({ ...base, discountAmount: '1.25' }).discountAmount).toBe('1.25');
    expect(createSaleSchema.safeParse({ ...base, discountAmount: '-1.00' }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...base, discountAmount: 1.25 }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...base, discountAmount: '1.234' }).success).toBe(false);
  });
});
