import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { AuthModule } from '../auth/auth.module.js';
import { USER_REPOSITORY, type UserRepository } from '../auth/users.repository.js';
import { DRIZZLE, DatabaseModule, type DrizzleDatabase } from '../database/database.module.js';
import {
  cashMovement,
  cashSession,
  payment,
  product,
  productVariant,
  sale,
  saleLine,
  stockBalance,
  stockMovement,
  warehouse,
} from '../database/schema.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { SalesModule } from './sales.module.js';
import type { CreateSaleResult, SaleDto, SaleSummaryDto } from './sales.types.js';

/**
 * Pruebas de integración contra un PostgreSQL real: se crea una base temporal,
 * se aplican las migraciones de `drizzle/` y se levanta el módulo de ventas con
 * la misma pila que producción (DatabaseModule + AuthModule + InventoryModule +
 * SalesModule).
 */

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const BOOTSTRAP_TIMEOUT = 120_000;
const TEST_TIMEOUT = 30_000;
const ENTRY_REASON = 'Carga inicial de pruebas';
const PASSWORD = 'Contraseña-de-pruebas-1';

interface Fixture {
  warehouseId: string;
  cashSessionId: string;
  variantId: string;
}

/** URL de conexión a la base indicada, reutilizando credenciales y host del entorno. */
function connectionString(database: string): string {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv');
  url.pathname = `/${database}`;
  return url.toString();
}

describe('Ventas (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  let inventory: InventoryService;
  let cashierToken = '';
  let supervisorToken = '';

  beforeAll(async () => {
    databaseName = `pos_tpv_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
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
      imports: [DatabaseModule, AuthModule, InventoryModule, SalesModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    db = app.get<DrizzleDatabase>(DRIZZLE);
    inventory = app.get(InventoryService);

    // `POST /sales` está protegido: la prueba se autentica como cajero.
    const repository = app.get<UserRepository>(USER_REPOSITORY);
    const cashier = await repository.create({
      email: `caja-${randomUUID().slice(0, 8)}@tpv.local`,
      passwordHash: await app.get(PasswordHasher).hash(PASSWORD),
      role: 'cajero',
    });
    const { accessToken } = await app.get(TokenService).issue(cashier.id, { method: 'password' });
    cashierToken = accessToken;

    const supervisor = await repository.create({
      email: `supervisor-${randomUUID().slice(0, 8)}@tpv.local`,
      passwordHash: await app.get(PasswordHasher).hash(PASSWORD),
      role: 'supervisor',
    });
    const supervisorTokens = await app.get(TokenService).issue(supervisor.id, { method: 'password' });
    supervisorToken = supervisorTokens.accessToken;
  }, BOOTSTRAP_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl;
    }
    if (adminPool) {
      if (databaseName) {
        await adminPool.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
      }
      await adminPool.end();
    }
  }, BOOTSTRAP_TIMEOUT);

  function server() {
    if (!app) {
      throw new Error('La aplicación de pruebas no se inicializó');
    }
    return app.getHttpServer();
  }

  /** Almacén, sesión de caja abierta, variante y una entrada de stock inicial. */
  async function seedFixture(stock: string): Promise<Fixture> {
    const suffix = randomUUID().slice(0, 8);
    const [warehouseRow] = await db
      .insert(warehouse)
      .values({ code: `WH-${suffix}`, name: 'Almacén de pruebas' })
      .returning();
    const [session] = await db
      .insert(cashSession)
      .values({ warehouseId: warehouseRow.id, status: 'open', openingAmount: '0.00' })
      .returning();
    const [productRow] = await db
      .insert(product)
      .values({ sku: `SKU-${suffix}`, name: 'Producto de pruebas', status: 'active' })
      .returning();
    const [variant] = await db
      .insert(productVariant)
      .values({ productId: productRow.id, sku: `VAR-${suffix}`, name: 'Variante de pruebas', price: '10.00' })
      .returning();

    // El stock solo lo escribe el módulo de inventario.
    await db.transaction(async (tx) => {
      await inventory.registerEntry(tx, {
        variantId: variant.id,
        warehouseId: warehouseRow.id,
        quantity: stock,
        reason: ENTRY_REASON,
        referenceType: 'test',
      });
    });

    return { warehouseId: warehouseRow.id, cashSessionId: session.id, variantId: variant.id };
  }

  /** Venta de una unidad a 10.00 pagada en efectivo. */
  function salePayload(fixture: Fixture, clientUuid: string) {
    return {
      clientUuid,
      cashSessionId: fixture.cashSessionId,
      lines: [
        {
          variantId: fixture.variantId,
          quantity: '1.000',
          unitPrice: '10.00',
          discountAmount: '0.00',
          taxRate: '0.00',
        },
      ],
      payments: [{ method: 'cash', amount: '10.00', tendered: '20.00' }],
    };
  }

  /** Drizzle envuelve el error de PostgreSQL: se recorre la cadena de `cause` para leer el mensaje real. */
  function errorText(error: unknown): string {
    const messages: string[] = [];
    let current: unknown = error;
    while (current instanceof Error) {
      messages.push(current.message);
      current = (current as { cause?: unknown }).cause;
    }
    return messages.join(' | ');
  }

  async function balanceOf(fixture: Fixture): Promise<string> {
    const [balance] = await db
      .select()
      .from(stockBalance)
      .where(
        and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)),
      );
    return balance.quantity;
  }

  it('un reintento con el mismo client_uuid devuelve la misma venta sin duplicar movimientos', async () => {
    const fixture = await seedFixture('1.000');
    const clientUuid = randomUUID();
    const payload = salePayload(fixture, clientUuid);
    const httpServer = server();

    const first = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(payload);
    expect(first.status).toBe(201);
    const created = first.body as CreateSaleResult;
    expect(created.replayed).toBe(false);

    const retry = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(payload);
    expect(retry.status).toBe(201);
    const replayed = retry.body as CreateSaleResult;
    expect(replayed.replayed).toBe(true);
    expect(replayed.sale.id).toBe(created.sale.id);
    expect(replayed.sale.clientUuid).toBe(clientUuid);

    const sales = await db.select().from(sale).where(eq(sale.clientUuid, clientUuid));
    expect(sales).toHaveLength(1);

    const movements = await db
      .select()
      .from(stockMovement)
      .where(eq(stockMovement.referenceId, created.sale.id));
    expect(movements).toHaveLength(1);

    const lines = await db.select().from(saleLine).where(eq(saleLine.saleId, created.sale.id));
    expect(lines).toHaveLength(1);

    const payments = await db.select().from(payment).where(eq(payment.saleId, created.sale.id));
    expect(payments).toHaveLength(1);

    const cashMovements = await db
      .select()
      .from(cashMovement)
      .where(eq(cashMovement.saleId, created.sale.id));
    expect(cashMovements).toHaveLength(1);

    // La unidad se descontó una sola vez.
    expect(await balanceOf(fixture)).toBe('0.000');
  }, TEST_TIMEOUT);

  it('dos ventas concurrentes por la última unidad: una responde 201 y la otra 409', async () => {
    const fixture = await seedFixture('1.000');
    const httpServer = server();

    const [first, second] = await Promise.all([
      request(httpServer)
        .post('/sales')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(salePayload(fixture, randomUUID())),
      request(httpServer)
        .post('/sales')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(salePayload(fixture, randomUUID())),
    ]);

    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);

    const rejected = first.status === 409 ? first : second;
    expect(String(rejected.body.message)).toMatch(/Stock insuficiente/);

    const sales = await db.select().from(sale).where(eq(sale.cashSessionId, fixture.cashSessionId));
    expect(sales).toHaveLength(1);

    // Entrada inicial más una única salida: la venta rechazada no dejó rastro.
    const movements = await db
      .select()
      .from(stockMovement)
      .where(
        and(eq(stockMovement.variantId, fixture.variantId), eq(stockMovement.warehouseId, fixture.warehouseId)),
      );
    expect(movements).toHaveLength(2);
    expect(await balanceOf(fixture)).toBe('0.000');
  }, TEST_TIMEOUT);

  it('el kardex es inmutable: UPDATE y DELETE sobre stock_movement fallan por el trigger', async () => {
    const fixture = await seedFixture('2.000');
    const movements = await db
      .select()
      .from(stockMovement)
      .where(eq(stockMovement.variantId, fixture.variantId));
    expect(movements).toHaveLength(1);
    const movement = movements[0];

    const updateError = await db
      .execute(sql`UPDATE stock_movement SET reason = 'alterado' WHERE id = ${movement.id}`)
      .catch((e: unknown) => e);
    expect(errorText(updateError)).toMatch(/inmutables/);

    const deleteError = await db
      .execute(sql`DELETE FROM stock_movement WHERE id = ${movement.id}`)
      .catch((e: unknown) => e);
    expect(errorText(deleteError)).toMatch(/inmutables/);

    const after = await db.select().from(stockMovement).where(eq(stockMovement.id, movement.id));
    expect(after).toHaveLength(1);
    expect(after[0].reason).toBe(ENTRY_REASON);
    expect(await balanceOf(fixture)).toBe('2.000');
  }, TEST_TIMEOUT);

  it('lista historial filtrado y devuelve detalle completo o 404', async () => {
    const fixture = await seedFixture('5.000');
    const httpServer = server();

    const first = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(salePayload(fixture, randomUUID()));
    expect(first.status).toBe(201);
    const firstSale = (first.body as CreateSaleResult).sale;

    const second = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(salePayload(fixture, randomUUID()));
    expect(second.status).toBe(201);
    const secondSale = (second.body as CreateSaleResult).sale;

    const forbiddenListRes = await request(httpServer)
      .get('/sales')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(forbiddenListRes.status).toBe(403);

    const forbiddenDetailRes = await request(httpServer)
      .get(`/sales/${firstSale.id}`)
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(forbiddenDetailRes.status).toBe(403);

    const listRes = await request(httpServer)
      .get('/sales')
      .query({ warehouseId: fixture.warehouseId, status: 'completed', limit: 10 })
      .set('Authorization', `Bearer ${supervisorToken}`);
    expect(listRes.status).toBe(200);
    const listed = listRes.body as SaleSummaryDto[];
    expect(listed.map((item) => item.id)).toEqual([secondSale.id, firstSale.id]);
    expect(listed[0]).toMatchObject({
      lineCount: 1,
      paymentCount: 1,
      payments: [{ method: 'cash', amount: '10.00' }],
    });

    const detailRes = await request(httpServer)
      .get(`/sales/${firstSale.id}`)
      .set('Authorization', `Bearer ${supervisorToken}`);
    expect(detailRes.status).toBe(200);
    expect((detailRes.body as SaleDto).lines).toHaveLength(1);
    expect((detailRes.body as SaleDto).payments).toHaveLength(1);

    const missingRes = await request(httpServer)
      .get(`/sales/${randomUUID()}`)
      .set('Authorization', `Bearer ${supervisorToken}`);
    expect(missingRes.status).toBe(404);
  }, TEST_TIMEOUT);

  it('anula venta solo para supervisor/admin, revierte inventario y caja, y rechaza doble anulación', async () => {
    const fixture = await seedFixture('3.000');
    const httpServer = server();

    const createRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(salePayload(fixture, randomUUID()));
    expect(createRes.status).toBe(201);
    const createdSale = (createRes.body as CreateSaleResult).sale;
    expect(await balanceOf(fixture)).toBe('2.000');

    const forbiddenRes = await request(httpServer)
      .post(`/sales/${createdSale.id}/void`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ reason: 'Intento sin permiso' });
    expect(forbiddenRes.status).toBe(403);

    const voidRes = await request(httpServer)
      .post(`/sales/${createdSale.id}/void`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({ reason: 'Producto defectuoso' });
    expect(voidRes.status).toBe(200);
    const voided = voidRes.body as SaleDto;
    expect(voided.status).toBe('voided');
    expect(voided.notes).toContain('Producto defectuoso');
    expect(await balanceOf(fixture)).toBe('3.000');

    const stockMovements = await db
      .select()
      .from(stockMovement)
      .where(eq(stockMovement.referenceId, createdSale.id));
    expect(
      stockMovements.map((m) => m.referenceType).sort((a, b) => a.localeCompare(b)),
    ).toEqual(['sale', 'sale_void']);

    const cashMovements = await db
      .select()
      .from(cashMovement)
      .where(eq(cashMovement.saleId, createdSale.id));
    expect(cashMovements.map((m) => `${m.type}:${m.amount}`).sort()).toEqual(['in:10.00', 'out:10.00']);

    const doubleVoidRes = await request(httpServer)
      .post(`/sales/${createdSale.id}/void`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({ reason: 'Segundo intento' });
    expect(doubleVoidRes.status).toBe(409);
  }, TEST_TIMEOUT);

  it('registra devoluciones parciales con reingreso a stock y reembolso en caja, rechazando excedentes', async () => {
    const fixture = await seedFixture('5.000');
    const httpServer = server();

    // Venta de 3 unidades a $10.00 = $30.00 en efectivo (stock baja de 5 a 2)
    const createRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        clientUuid: randomUUID(),
        cashSessionId: fixture.cashSessionId,
        lines: [{ variantId: fixture.variantId, quantity: '3.000', unitPrice: '10.00' }],
        payments: [{ method: 'cash', amount: '30.00', tendered: '30.00' }],
      });
    expect(createRes.status).toBe(201);
    const createdSale = (createRes.body as CreateSaleResult).sale;
    const saleLineId = createdSale.lines[0].id;

    // Cajero no puede registrar devolución -> 403
    const forbidden = await request(httpServer)
      .post(`/sales/${createdSale.id}/returns`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        refundMethod: 'cash',
        reason: 'Defecto',
        lines: [{ saleLineId, quantity: '1.000' }],
      });
    expect(forbidden.status).toBe(403);

    // Devolución parcial de 1 unidad -> reembolso $10.00, stock sube de 2 a 3
    const partialRes = await request(httpServer)
      .post(`/sales/${createdSale.id}/returns`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({
        refundMethod: 'cash',
        reason: 'Unidad dañada',
        lines: [{ saleLineId, quantity: '1.000' }],
      });
    expect(partialRes.status).toBe(201);
    expect((partialRes.body as { total: string }).total).toBe('10.00');

    // Intentar devolver 3 más (solo quedan 2 devolvibles) -> 409
    const overReturn = await request(httpServer)
      .post(`/sales/${createdSale.id}/returns`)
      .set('Authorization', `Bearer ${supervisorToken}`)
      .send({
        refundMethod: 'cash',
        reason: 'Excedente',
        lines: [{ saleLineId, quantity: '3.000' }],
      });
    expect(overReturn.status).toBe(409);

    // Saldo actual debe ser 3.000
    const [balance] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)));
    expect(balance.quantity).toBe('3.000');

    // Listado de devoluciones devuelve 1 registro
    const listRes = await request(httpServer)
      .get(`/sales/${createdSale.id}/returns`)
      .set('Authorization', `Bearer ${supervisorToken}`);
    expect(listRes.status).toBe(200);
    expect((listRes.body as unknown[]).length).toBe(1);
  }, TEST_TIMEOUT);

  it('acepta venta sincronizada sin conexión con saldo negativo temporal marcada pending_review e idempotente', async () => {
    const fixture = await seedFixture('1.000');
    const httpServer = server();
    const clientUuid = randomUUID();

    // Sin conexión (`offlineSynced: true`): vende 3 teniendo solo 1 -> saldo queda -2.000 y sale.status = pending_review
    const syncRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        clientUuid,
        cashSessionId: fixture.cashSessionId,
        offlineSynced: true,
        lines: [{ variantId: fixture.variantId, quantity: '3.000', unitPrice: '10.00' }],
        payments: [{ method: 'cash', amount: '30.00', tendered: '30.00' }],
      });
    expect(syncRes.status).toBe(201);
    const body = syncRes.body as CreateSaleResult;
    expect(body.replayed).toBe(false);
    expect(body.sale.status).toBe('pending_review');
    expect(body.sale.needsReview).toBe(true);

    const [balance] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)));
    expect(balance.quantity).toBe('-2.000');

    // Reintento con el mismo clientUuid devuelve replayed: true sin descontar de nuevo
    const retryRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        clientUuid,
        cashSessionId: fixture.cashSessionId,
        offlineSynced: true,
        lines: [{ variantId: fixture.variantId, quantity: '3.000', unitPrice: '10.00' }],
        payments: [{ method: 'cash', amount: '30.00', tendered: '30.00' }],
      });
    expect(retryRes.status).toBe(201);
    expect((retryRes.body as CreateSaleResult).replayed).toBe(true);
  }, TEST_TIMEOUT);
});
