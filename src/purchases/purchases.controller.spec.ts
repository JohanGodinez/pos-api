import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { PurchasesController } from './purchases.controller.js';
import {
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  createSupplierSchema,
  receivePurchaseOrderSchema,
} from './purchases.schema.js';
import { PurchasesService } from './purchases.service.js';
import type { PurchaseOrderDto, SupplierDto } from './purchases.types.js';

const SUPPLIER_ID = '11111111-1111-4111-8111-111111111111';
const WAREHOUSE_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const ORDER_ID = '44444444-4444-4444-8444-444444444444';

const supplierFixture: SupplierDto = {
  id: SUPPLIER_ID,
  code: 'PROV-01',
  name: 'Distribuidora Central',
  taxId: 'RFC-999',
  email: 'ventas@central.test',
  phone: '555-0200',
  address: null,
  notes: null,
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const orderFixture: PurchaseOrderDto = {
  id: ORDER_ID,
  supplierId: SUPPLIER_ID,
  warehouseId: WAREHOUSE_ID,
  status: 'ordered',
  subtotal: '100.00',
  taxTotal: '15.00',
  total: '115.00',
  notes: null,
  cancelReason: null,
  orderedAt: '2026-01-01T00:00:00.000Z',
  receivedAt: null,
  cancelledAt: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
  lines: [
    {
      id: '55555555-5555-4555-8555-555555555555',
      variantId: VARIANT_ID,
      orderedQuantity: '10.000',
      receivedQuantity: '0.000',
      pendingQuantity: '10.000',
      unitCost: '10.00',
      taxRate: '15.00',
      lineTotal: '115.00',
    },
  ],
};

function createServiceMock() {
  return {
    listSuppliers: vi.fn(async () => [supplierFixture]),
    findSupplier: vi.fn(async () => supplierFixture),
    createSupplier: vi.fn(async () => supplierFixture),
    updateSupplier: vi.fn(async () => supplierFixture),
    listOrders: vi.fn(async () => [orderFixture]),
    findOrder: vi.fn(async () => orderFixture),
    createOrder: vi.fn(async () => orderFixture),
    receiveOrder: vi.fn(async () => ({ ...orderFixture, status: 'received' as const })),
    cancelOrder: vi.fn(async () => ({ ...orderFixture, status: 'cancelled' as const })),
  };
}

async function createController(
  serviceMock: ReturnType<typeof createServiceMock>,
): Promise<PurchasesController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [PurchasesController],
    providers: [{ provide: PurchasesService, useValue: serviceMock }],
  })
    .overrideGuard(AuthenticationGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AuthorizationGuard)
    .useValue({ canActivate: () => true })
    .compile();
  return module.get(PurchasesController);
}

describe('PurchasesController', () => {
  it('delega operaciones de proveedores y órdenes de compra al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    expect(await controller.listSuppliers({ limit: 25 })).toEqual([supplierFixture]);
    expect(await controller.findSupplier(SUPPLIER_ID)).toEqual(supplierFixture);
    await controller.createSupplier({ code: 'PROV-01', name: 'Distribuidora Central' });
    await controller.updateSupplier(SUPPLIER_ID, { active: false });

    expect(await controller.listOrders({ status: 'ordered', limit: 20 })).toEqual([orderFixture]);
    expect(await controller.findOrder(ORDER_ID)).toEqual(orderFixture);
    await controller.createOrder({
      supplierId: SUPPLIER_ID,
      warehouseId: WAREHOUSE_ID,
      lines: [{ variantId: VARIANT_ID, quantity: '10', unitCost: '10.00', taxRate: '15.00' }],
    });
    await controller.receiveOrder(ORDER_ID, {
      lines: [{ variantId: VARIANT_ID, quantity: '5' }],
    });
    await controller.cancelOrder(ORDER_ID, { reason: 'Sin stock del proveedor' });

    expect(service.receiveOrder).toHaveBeenCalledTimes(1);
    expect(service.cancelOrder).toHaveBeenCalledTimes(1);
  });
});

describe('Esquemas de validación de compras', () => {
  it('valida proveedores, órdenes, recepción y cancelación', () => {
    expect(createSupplierSchema.safeParse({ code: 'P1', name: 'Proveedor 1' }).success).toBe(true);
    expect(createSupplierSchema.safeParse({ code: '', name: 'Proveedor 1' }).success).toBe(false);

    expect(
      createPurchaseOrderSchema.safeParse({
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
        lines: [{ variantId: VARIANT_ID, quantity: '5', unitCost: '12.50' }],
      }).success,
    ).toBe(true);
    expect(
      createPurchaseOrderSchema.safeParse({
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
        lines: [
          { variantId: VARIANT_ID, quantity: '5', unitCost: '12.50' },
          { variantId: VARIANT_ID, quantity: '2', unitCost: '12.50' },
        ],
      }).success,
    ).toBe(false);

    expect(
      receivePurchaseOrderSchema.safeParse({
        lines: [{ variantId: VARIANT_ID, quantity: '0' }],
      }).success,
    ).toBe(false);
    expect(cancelPurchaseOrderSchema.safeParse({ reason: 'Cancelada' }).success).toBe(true);
    expect(cancelPurchaseOrderSchema.safeParse({ reason: '' }).success).toBe(false);
  });
});
