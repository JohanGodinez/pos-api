import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { CustomersController } from './customers.controller.js';
import {
  createCustomerSchema,
  listCustomersQuerySchema,
  registerCustomerPaymentSchema,
  updateCustomerSchema,
} from './customers.schema.js';
import { CustomersService } from './customers.service.js';
import type {
  CustomerCreditLedgerDto,
  CustomerDto,
  CustomerSalesHistoryDto,
  RegisterCustomerPaymentResult,
} from './customers.types.js';

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';

const customerFixture: CustomerDto = {
  id: CUSTOMER_ID,
  code: 'CLI-001',
  name: 'Comercializadora Norte',
  taxId: 'RFC123456',
  email: 'compras@norte.test',
  phone: '555-0100',
  address: 'Av. Central 100',
  creditLimit: '5000.00',
  creditBalance: '1200.00',
  availableCredit: '3800.00',
  notes: null,
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const historyFixture: CustomerSalesHistoryDto = {
  customer: customerFixture,
  totalSales: 1,
  totalSpent: '250.00',
  sales: [],
};

function createServiceMock() {
  return {
    list: vi.fn(async () => [customerFixture]),
    findOne: vi.fn(async () => customerFixture),
    listSales: vi.fn(async () => historyFixture),
    listCreditMovements: vi.fn(async (): Promise<CustomerCreditLedgerDto> => ({
      customer: customerFixture,
      movements: [],
    })),
    registerPayment: vi.fn(async (): Promise<RegisterCustomerPaymentResult> => ({
      customer: customerFixture,
      movement: {
        id: '22222222-2222-4222-8222-222222222222',
        customerId: CUSTOMER_ID,
        type: 'payment',
        amount: '200.00',
        balanceAfter: '1000.00',
        paymentMethod: 'cash',
        saleId: null,
        cashSessionId: null,
        reference: null,
        reason: 'Abono',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    })),
    create: vi.fn(async () => customerFixture),
    update: vi.fn(async () => customerFixture),
  };
}

async function createController(
  serviceMock: ReturnType<typeof createServiceMock>,
): Promise<CustomersController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [CustomersController],
    providers: [{ provide: CustomersService, useValue: serviceMock }],
  })
    .overrideGuard(AuthenticationGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AuthorizationGuard)
    .useValue({ canActivate: () => true })
    .compile();
  return module.get(CustomersController);
}

describe('CustomersController', () => {
  it('delega listado, detalle, historial, creación y actualización al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    expect(await controller.list({ search: 'Norte', active: true, limit: 25 })).toEqual([
      customerFixture,
    ]);
    expect(service.list).toHaveBeenCalledWith({ search: 'Norte', active: true, limit: 25 });

    expect(await controller.findOne(CUSTOMER_ID)).toEqual(customerFixture);
    expect(service.findOne).toHaveBeenCalledWith(CUSTOMER_ID);

    expect(await controller.listSales(CUSTOMER_ID, { limit: 20 })).toEqual(historyFixture);
    expect(service.listSales).toHaveBeenCalledWith(CUSTOMER_ID, 20);

    await controller.listCreditMovements(CUSTOMER_ID, { limit: 30 });
    expect(service.listCreditMovements).toHaveBeenCalledWith(CUSTOMER_ID, 30);

    await controller.registerPayment(CUSTOMER_ID, { amount: '200.00', method: 'cash' });
    expect(service.registerPayment).toHaveBeenCalledWith(CUSTOMER_ID, {
      amount: '200.00',
      method: 'cash',
    });

    await controller.create({ code: 'CLI-001', name: 'Comercializadora Norte' });
    expect(service.create).toHaveBeenCalledWith({
      code: 'CLI-001',
      name: 'Comercializadora Norte',
    });

    await controller.update(CUSTOMER_ID, { active: false });
    expect(service.update).toHaveBeenCalledWith(CUSTOMER_ID, { active: false });
  });
});

describe('Esquemas de validación de clientes', () => {
  it('valida filtros y creación/actualización de clientes', () => {
    expect(listCustomersQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(listCustomersQuerySchema.parse({ active: 'true', search: 'Ana' })).toEqual({
      active: true,
      search: 'Ana',
      limit: 50,
    });

    expect(
      createCustomerSchema.parse({
        code: ' CLI-01 ',
        name: ' Ana Pérez ',
        email: '',
        creditLimit: '1000.00',
      }),
    ).toEqual({
      code: 'CLI-01',
      name: 'Ana Pérez',
      email: null,
      creditLimit: '1000.00',
    });

    expect(createCustomerSchema.safeParse({ code: '', name: 'Ana' }).success).toBe(false);
    expect(
      createCustomerSchema.safeParse({ code: 'C1', name: 'Ana', email: 'correo-invalido' }).success,
    ).toBe(false);
    expect(
      createCustomerSchema.safeParse({ code: 'C1', name: 'Ana', creditLimit: '-10.00' }).success,
    ).toBe(false);

    expect(updateCustomerSchema.safeParse({}).success).toBe(false);
    expect(updateCustomerSchema.safeParse({ active: false }).success).toBe(true);

    expect(registerCustomerPaymentSchema.safeParse({ amount: '100.00', method: 'cash' }).success).toBe(true);
    expect(registerCustomerPaymentSchema.safeParse({ amount: '0.00', method: 'cash' }).success).toBe(false);
    expect(registerCustomerPaymentSchema.safeParse({ amount: '50.00', method: 'credit' }).success).toBe(false);
  });
});
