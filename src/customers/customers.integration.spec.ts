import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { AuthModule } from '../auth/auth.module.js';
import { USER_REPOSITORY, type UserRepository } from '../auth/users.repository.js';
import { DRIZZLE, DatabaseModule, type DrizzleDatabase } from '../database/database.module.js';
import {
  cashSession,
  product,
  productVariant,
  stockBalance,
  warehouse,
  type UserRole,
} from '../database/schema.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { SalesModule } from '../sales/sales.module.js';
import type { CreateSaleResult } from '../sales/sales.types.js';
import { CustomersModule } from './customers.module.js';
import type {
  CustomerCreditLedgerDto,
  CustomerDto,
  CustomerSalesHistoryDto,
  RegisterCustomerPaymentResult,
} from './customers.types.js';

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const BOOTSTRAP_TIMEOUT = 120_000;
const TEST_TIMEOUT = 30_000;
const PASSWORD = 'Contraseña-de-pruebas-1';
const ROLES: readonly UserRole[] = ['admin', 'supervisor', 'cajero', 'bodeguero'];

function connectionString(database: string): string {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv');
  url.pathname = `/${database}`;
  return url.toString();
}

describe('Clientes HTTP y asociación con ventas (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  const tokensByRole = new Map<UserRole, string>();

  beforeAll(async () => {
    databaseName = `pos_tpv_cust_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    adminPool = new Pool({ connectionString: connectionString('postgres') });
    await adminPool.query(`CREATE DATABASE "${databaseName}"`);

    const migrationPool = new Pool({ connectionString: connectionString(databaseName) });
    try {
      await migrate(drizzle(migrationPool), { migrationsFolder: MIGRATIONS_FOLDER });
    } finally {
      await migrationPool.end();
    }

    previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = connectionString(databaseName);

    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, InventoryModule, CustomersModule, SalesModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    db = app.get<DrizzleDatabase>(DRIZZLE);

    const repository = app.get<UserRepository>(USER_REPOSITORY);
    const passwordHash = await app.get(PasswordHasher).hash(PASSWORD);
    const tokens = app.get(TokenService);
    for (const role of ROLES) {
      const created = await repository.create({
        email: `${role}-${randomUUID().slice(0, 8)}@tpv.local`,
        passwordHash,
        role,
      });
      const { accessToken } = await tokens.issue(created.id, { method: 'password' });
      tokensByRole.set(role, accessToken);
    }
  }, BOOTSTRAP_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl;
    }
    if (adminPool && databaseName) {
      await adminPool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [databaseName],
      );
      await adminPool.query(`DROP DATABASE IF EXISTS "${databaseName}"`);
    }
    await adminPool?.end();
  }, BOOTSTRAP_TIMEOUT);

  function server() {
    if (!app) throw new Error('App no inicializada');
    return app.getHttpServer();
  }

  function bearer(role: UserRole): string {
    const token = tokensByRole.get(role);
    if (!token) throw new Error(`Falta token para ${role}`);
    return `Bearer ${token}`;
  }

  it('crea, busca, edita clientes y asocia ventas en historial', async () => {
    const httpServer = server();
    const suffix = randomUUID().slice(0, 6).toUpperCase();

    // Bodeguero no tiene permisos de ventas/clientes -> 403
    const forbidden = await request(httpServer)
      .get('/customers')
      .set('Authorization', bearer('bodeguero'));
    expect(forbidden.status).toBe(403);

    // Crear cliente como cajero
    const createdRes = await request(httpServer)
      .post('/customers')
      .set('Authorization', bearer('cajero'))
      .send({
        code: `CLI-${suffix}`,
        name: 'Laura Gómez',
        taxId: `RFC-${suffix}`,
        email: 'laura@ejemplo.com',
        phone: '555-1234',
        creditLimit: '1500.00',
      });
    expect(createdRes.status).toBe(201);
    const created = createdRes.body as CustomerDto;
    expect(created.code).toBe(`CLI-${suffix}`);
    expect(created.creditLimit).toBe('1500.00');
    expect(created.availableCredit).toBe('1500.00');

    // Código duplicado -> 409
    const dupRes = await request(httpServer)
      .post('/customers')
      .set('Authorization', bearer('admin'))
      .send({ code: `CLI-${suffix}`, name: 'Otro' });
    expect(dupRes.status).toBe(409);

    // Buscar cliente por nombre
    const searchRes = await request(httpServer)
      .get('/customers')
      .query({ search: 'Laura', active: 'true' })
      .set('Authorization', bearer('cajero'));
    expect(searchRes.status).toBe(200);
    expect((searchRes.body as CustomerDto[]).some((c) => c.id === created.id)).toBe(true);

    // Sembrar almacén, sesión abierta, producto y stock para registrar venta asociada al cliente
    const [wh] = await db
      .insert(warehouse)
      .values({ code: `WH-C-${suffix}`, name: `Sucursal ${suffix}`, active: true })
      .returning();
    const [session] = await db
      .insert(cashSession)
      .values({ warehouseId: wh.id, status: 'open', openingAmount: '100.00' })
      .returning();
    const [prod] = await db
      .insert(product)
      .values({ sku: `P-C-${suffix}`, name: 'Café grano', status: 'active' })
      .returning();
    const [variant] = await db
      .insert(productVariant)
      .values({ productId: prod.id, sku: `V-C-${suffix}`, name: '1kg', price: '120.00' })
      .returning();
    await db
      .insert(stockBalance)
      .values({ variantId: variant.id, warehouseId: wh.id, quantity: '10.000' });

    // Registrar venta asociada al cliente
    const saleRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: session.id,
        customerId: created.id,
        lines: [{ variantId: variant.id, quantity: '2.000', unitPrice: '120.00' }],
        payments: [{ method: 'cash', amount: '240.00', tendered: '250.00' }],
      });
    expect(saleRes.status).toBe(201);
    const saleResult = saleRes.body as CreateSaleResult;
    expect(saleResult.sale.customerId).toBe(created.id);

    // Historial de ventas del cliente
    const historyRes = await request(httpServer)
      .get(`/customers/${created.id}/sales`)
      .set('Authorization', bearer('supervisor'));
    expect(historyRes.status).toBe(200);
    const history = historyRes.body as CustomerSalesHistoryDto;
    expect(history.totalSales).toBe(1);
    expect(history.totalSpent).toBe('240.00');
    expect(history.sales).toHaveLength(1);
    expect(history.sales[0].id).toBe(saleResult.sale.id);

    // Desactivar cliente -> venta con cliente inactivo responde 409
    const patchRes = await request(httpServer)
      .patch(`/customers/${created.id}`)
      .set('Authorization', bearer('supervisor'))
      .send({ active: false });
    expect(patchRes.status).toBe(200);
    expect((patchRes.body as CustomerDto).active).toBe(false);

    const inactiveSaleRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: session.id,
        customerId: created.id,
        lines: [{ variantId: variant.id, quantity: '1.000', unitPrice: '120.00' }],
        payments: [{ method: 'cash', amount: '120.00', tendered: '120.00' }],
      });
    expect(inactiveSaleRes.status).toBe(409);
  }, TEST_TIMEOUT);

  it('gestiona ventas a crédito, límite disponible, abonos con caja y reversa al anular', async () => {
    const httpServer = server();
    const suffix = randomUUID().slice(0, 6).toUpperCase();

    const [wh] = await db
      .insert(warehouse)
      .values({ code: `WH-CR-${suffix}`, name: `Sucursal Crédito ${suffix}`, active: true })
      .returning();
    const [session] = await db
      .insert(cashSession)
      .values({ warehouseId: wh.id, status: 'open', openingAmount: '100.00' })
      .returning();
    const [prod] = await db
      .insert(product)
      .values({ sku: `P-CR-${suffix}`, name: 'Herramienta', status: 'active' })
      .returning();
    const [variant] = await db
      .insert(productVariant)
      .values({ productId: prod.id, sku: `V-CR-${suffix}`, name: 'Estándar', price: '100.00' })
      .returning();
    await db
      .insert(stockBalance)
      .values({ variantId: variant.id, warehouseId: wh.id, quantity: '20.000' });

    // Cliente con límite de crédito 250.00
    const custRes = await request(httpServer)
      .post('/customers')
      .set('Authorization', bearer('admin'))
      .send({ code: `CR-${suffix}`, name: 'Ferretería Sur', creditLimit: '250.00' });
    expect(custRes.status).toBe(201);
    const cust = custRes.body as CustomerDto;

    // Venta a crédito sin cliente -> 400
    const noCustomerCredit = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: session.id,
        lines: [{ variantId: variant.id, quantity: '1.000', unitPrice: '100.00' }],
        payments: [{ method: 'credit', amount: '100.00' }],
      });
    expect(noCustomerCredit.status).toBe(400);

    // Venta a crédito que supera el límite (300 > 250) -> 409
    const overLimit = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: session.id,
        customerId: cust.id,
        lines: [{ variantId: variant.id, quantity: '3.000', unitPrice: '100.00' }],
        payments: [{ method: 'credit', amount: '300.00' }],
      });
    expect(overLimit.status).toBe(409);

    // Venta a crédito válida por 200.00 -> saldo 200.00, disponible 50.00
    const creditSaleRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: session.id,
        customerId: cust.id,
        lines: [{ variantId: variant.id, quantity: '2.000', unitPrice: '100.00' }],
        payments: [{ method: 'credit', amount: '200.00' }],
      });
    expect(creditSaleRes.status).toBe(201);
    const creditSaleId = (creditSaleRes.body as CreateSaleResult).sale.id;

    // Abono que excede deuda (250 > 200) -> 409
    const overPay = await request(httpServer)
      .post(`/customers/${cust.id}/payments`)
      .set('Authorization', bearer('cajero'))
      .send({ amount: '250.00', method: 'cash', cashSessionId: session.id });
    expect(overPay.status).toBe(409);

    // Abono en efectivo de 80.00 -> saldo baja a 120.00, disponible 130.00
    const payRes = await request(httpServer)
      .post(`/customers/${cust.id}/payments`)
      .set('Authorization', bearer('cajero'))
      .send({
        amount: '80.00',
        method: 'cash',
        cashSessionId: session.id,
        notes: 'Primer abono',
      });
    expect(payRes.status).toBe(201);
    const payBody = payRes.body as RegisterCustomerPaymentResult;
    expect(payBody.customer.creditBalance).toBe('120.00');
    expect(payBody.customer.availableCredit).toBe('130.00');
    expect(payBody.movement.type).toBe('payment');

    // Estado de cuenta tiene 2 movimientos (payment y charge)
    const ledgerRes = await request(httpServer)
      .get(`/customers/${cust.id}/credit-movements`)
      .set('Authorization', bearer('supervisor'));
    expect(ledgerRes.status).toBe(200);
    const ledger = ledgerRes.body as CustomerCreditLedgerDto;
    expect(ledger.movements).toHaveLength(2);

    // Anular la venta a crédito -> revierte saldo a 0.00 y registra void_refund
    const voidRes = await request(httpServer)
      .post(`/sales/${creditSaleId}/void`)
      .set('Authorization', bearer('supervisor'))
      .send({ reason: 'Devolución total' });
    expect(voidRes.status).toBe(200);

    const afterVoid = await request(httpServer)
      .get(`/customers/${cust.id}/credit-movements`)
      .set('Authorization', bearer('supervisor'));
    expect(afterVoid.status).toBe(200);
    const ledgerAfterVoid = afterVoid.body as CustomerCreditLedgerDto;
    expect(ledgerAfterVoid.customer.creditBalance).toBe('0.00');
    expect(ledgerAfterVoid.movements[0].type).toBe('void_refund');
  }, TEST_TIMEOUT);
});
