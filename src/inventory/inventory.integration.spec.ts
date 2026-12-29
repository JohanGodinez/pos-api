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
  product,
  productVariant,
  stockBalance,
  stockMovement,
  warehouse,
  type UserRole,
} from '../database/schema.js';
import { InventoryModule } from './inventory.module.js';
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

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const BOOTSTRAP_TIMEOUT = 120_000;
const TEST_TIMEOUT = 30_000;
const PASSWORD = 'Contraseña-de-pruebas-1';
const ROLES: readonly UserRole[] = ['admin', 'supervisor', 'cajero', 'bodeguero'];

interface VariantFixture {
  warehouseId: string;
  otherWarehouseId: string;
  variantId: string;
  otherVariantId: string;
}

function connectionString(database: string): string {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv');
  url.pathname = `/${database}`;
  return url.toString();
}

describe('Inventario HTTP (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let previousSeedEmail: string | undefined;
  let previousSeedPassword: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  const tokensByRole = new Map<UserRole, string>();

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

    previousSeedEmail = process.env.SEED_ADMIN_EMAIL;
    previousSeedPassword = process.env.SEED_ADMIN_PASSWORD;
    delete process.env.SEED_ADMIN_EMAIL;
    delete process.env.SEED_ADMIN_PASSWORD;

    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, InventoryModule],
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
    restoreEnv('DATABASE_URL', previousDatabaseUrl);
    restoreEnv('SEED_ADMIN_EMAIL', previousSeedEmail);
    restoreEnv('SEED_ADMIN_PASSWORD', previousSeedPassword);
    if (adminPool) {
      if (databaseName) {
        await adminPool.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
      }
      await adminPool.end();
    }
  }, BOOTSTRAP_TIMEOUT);

  function restoreEnv(name: string, value: string | undefined): void {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }

  function server() {
    if (!app) {
      throw new Error('La aplicación de pruebas no se inicializó');
    }
    return app.getHttpServer();
  }

  function bearer(role: UserRole): string {
    const token = tokensByRole.get(role);
    if (!token) {
      throw new Error(`No se emitió ningún token para el rol ${role}`);
    }
    return `Bearer ${token}`;
  }

  function errorText(error: unknown): string {
    const messages: string[] = [];
    let current: unknown = error;
    while (current instanceof Error) {
      messages.push(current.message);
      current = (current as { cause?: unknown }).cause;
    }
    return messages.join(' | ');
  }

  async function seedFixture(): Promise<VariantFixture> {
    const suffix = randomUUID().slice(0, 8);
    const [wh1] = await db
      .insert(warehouse)
      .values({ code: `WH1-${suffix}`, name: `Almacén A ${suffix}`, active: true })
      .returning();
    const [wh2] = await db
      .insert(warehouse)
      .values({ code: `WH2-${suffix}`, name: `Almacén B ${suffix}`, active: false })
      .returning();
    const [productRow] = await db
      .insert(product)
      .values({ sku: `SKU-${suffix}`, name: 'Producto inventario', status: 'active' })
      .returning();
    const [v1] = await db
      .insert(productVariant)
      .values({ productId: productRow.id, sku: `V1-${suffix}`, name: 'Variante 1', price: '10.00' })
      .returning();
    const [v2] = await db
      .insert(productVariant)
      .values({ productId: productRow.id, sku: `V2-${suffix}`, name: 'Variante 2', price: '12.00' })
      .returning();

    return {
      warehouseId: wh1.id,
      otherWarehouseId: wh2.id,
      variantId: v1.id,
      otherVariantId: v2.id,
    };
  }

  it('sin token responde 401 en todas las rutas de /inventory', async () => {
    const httpServer = server();

    expect((await request(httpServer).get('/inventory/warehouses')).status).toBe(401);
    expect((await request(httpServer).get('/inventory/balances')).status).toBe(401);
    expect((await request(httpServer).get('/inventory/movements')).status).toBe(401);
    expect((await request(httpServer).post('/inventory/adjustments').send({})).status).toBe(401);
  }, TEST_TIMEOUT);

  it('cajero consulta almacenes y saldos pero recibe 403 en kardex y ajustes; bodeguero consulta y puede ajustar', async () => {
    const httpServer = server();

    expect((await request(httpServer).get('/inventory/warehouses').set('Authorization', bearer('cajero'))).status).toBe(
      200,
    );
    expect((await request(httpServer).get('/inventory/balances').set('Authorization', bearer('cajero'))).status).toBe(
      200,
    );
    expect((await request(httpServer).get('/inventory/movements').set('Authorization', bearer('cajero'))).status).toBe(
      403,
    );
    expect(
      (await request(httpServer).post('/inventory/adjustments').set('Authorization', bearer('cajero')).send({})).status,
    ).toBe(403);

    expect(
      (await request(httpServer).get('/inventory/warehouses').set('Authorization', bearer('bodeguero'))).status,
    ).toBe(200);
    expect(
      (await request(httpServer).get('/inventory/balances').set('Authorization', bearer('bodeguero'))).status,
    ).toBe(200);
    expect(
      (await request(httpServer).get('/inventory/movements').set('Authorization', bearer('bodeguero'))).status,
    ).toBe(200);
    expect(
      (await request(httpServer).post('/inventory/adjustments').set('Authorization', bearer('bodeguero')).send({}))
        .status,
    ).toBe(400);
  }, TEST_TIMEOUT);

  it('admin y supervisor pueden registrar ajustes manuales', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    const adminRes = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '5.000',
        unitCost: '8.50',
        reason: 'Carga inicial por admin',
      });
    expect(adminRes.status).toBe(201);
    const adminMovement = adminRes.body as StockMovement;
    expect(adminMovement.quantity).toBe('5.000');
    expect(adminMovement.balanceAfter).toBe('5.000');
    expect(adminMovement.unitCost).toBe('8.50');
    expect(adminMovement.referenceType).toBe('manual_adjustment');

    const supervisorRes = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('supervisor'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'adjustment',
        quantity: '-2.250',
        reason: 'Ajuste por conteo físico',
      });
    expect(supervisorRes.status).toBe(201);
    const supervisorMovement = supervisorRes.body as StockMovement;
    expect(supervisorMovement.quantity).toBe('-2.250');
    expect(supervisorMovement.balanceAfter).toBe('2.750');
  }, TEST_TIMEOUT);

  it('lista almacenes y permite filtrar por active', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    const allRes = await request(httpServer).get('/inventory/warehouses').set('Authorization', bearer('cajero'));
    expect(allRes.status).toBe(200);
    const allIds = (allRes.body as Warehouse[]).map((w) => w.id);
    expect(allIds).toContain(fixture.warehouseId);
    expect(allIds).toContain(fixture.otherWarehouseId);

    const activeRes = await request(httpServer)
      .get('/inventory/warehouses?active=true')
      .set('Authorization', bearer('cajero'));
    expect(activeRes.status).toBe(200);
    const activeIds = (activeRes.body as Warehouse[]).map((w) => w.id);
    expect(activeIds).toContain(fixture.warehouseId);
    expect(activeIds).not.toContain(fixture.otherWarehouseId);
  }, TEST_TIMEOUT);

  it('filtra saldos y kardex, y ordena los movimientos del más reciente al más antiguo', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    const first = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '10.000',
        reason: 'Entrada 1',
      });
    expect(first.status).toBe(201);

    await new Promise((resolve) => setTimeout(resolve, 10));

    const second = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'out',
        quantity: '3.000',
        reason: 'Salida 2',
      });
    expect(second.status).toBe(201);

    await new Promise((resolve) => setTimeout(resolve, 10));

    const third = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'adjustment',
        quantity: '1.500',
        reason: 'Ajuste 3',
      });
    expect(third.status).toBe(201);

    const other = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.otherVariantId,
        warehouseId: fixture.otherWarehouseId,
        type: 'in',
        quantity: '4.000',
        reason: 'Otro almacén',
      });
    expect(other.status).toBe(201);

    const balancesRes = await request(httpServer)
      .get(`/inventory/balances?warehouseId=${fixture.warehouseId}&variantId=${fixture.variantId}`)
      .set('Authorization', bearer('bodeguero'));
    expect(balancesRes.status).toBe(200);
    const balances = balancesRes.body as StockBalance[];
    expect(balances).toHaveLength(1);
    expect(balances[0].quantity).toBe('8.500');

    const movementsRes = await request(httpServer)
      .get(`/inventory/movements?warehouseId=${fixture.warehouseId}&variantId=${fixture.variantId}&limit=2`)
      .set('Authorization', bearer('bodeguero'));
    expect(movementsRes.status).toBe(200);
    const movements = movementsRes.body as StockMovement[];
    expect(movements).toHaveLength(2);
    expect(movements.map((m) => m.id)).toEqual([(third.body as StockMovement).id, (second.body as StockMovement).id]);
  }, TEST_TIMEOUT);

  it('rechaza stock insuficiente con 409, payload inválido con 400 y referencia inexistente con 404', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '2.000',
        reason: 'Stock inicial',
      });

    const insufficient = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'adjustment',
        quantity: '-3.000',
        reason: 'Ajuste excesivo',
      });
    expect(insufficient.status).toBe(409);
    expect(String(insufficient.body.message)).toMatch(/Stock insuficiente/);

    const [balance] = await db
      .select()
      .from(stockBalance)
      .where(
        and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)),
      );
    expect(balance.quantity).toBe('2.000');

    const movements = await db
      .select()
      .from(stockMovement)
      .where(
        and(eq(stockMovement.variantId, fixture.variantId), eq(stockMovement.warehouseId, fixture.warehouseId)),
      );
    expect(movements).toHaveLength(1);

    const invalid = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '-1.000',
        reason: 'Negativo en entrada',
      });
    expect(invalid.status).toBe(400);

    const notFound = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: randomUUID(),
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '1.000',
        reason: 'Variante inexistente',
      });
    expect(notFound.status).toBe(404);
  }, TEST_TIMEOUT);

  it('preserva concurrencia con bloqueo e inmutabilidad del kardex', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '1.000',
        reason: 'Última unidad',
      });

    const [first, second] = await Promise.all([
      request(httpServer)
        .post('/inventory/adjustments')
        .set('Authorization', bearer('admin'))
        .send({
          variantId: fixture.variantId,
          warehouseId: fixture.warehouseId,
          type: 'out',
          quantity: '1.000',
          reason: 'Salida concurrente 1',
        }),
      request(httpServer)
        .post('/inventory/adjustments')
        .set('Authorization', bearer('supervisor'))
        .send({
          variantId: fixture.variantId,
          warehouseId: fixture.warehouseId,
          type: 'adjustment',
          quantity: '-1.000',
          reason: 'Salida concurrente 2',
        }),
    ]);

    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);

    const movements = await db
      .select()
      .from(stockMovement)
      .where(
        and(eq(stockMovement.variantId, fixture.variantId), eq(stockMovement.warehouseId, fixture.warehouseId)),
      );
    expect(movements).toHaveLength(2);

    const [balance] = await db
      .select()
      .from(stockBalance)
      .where(
        and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)),
      );
    expect(balance.quantity).toBe('0.000');

    const movementId = movements[0].id;
    const updateError = await db
      .execute(sql`UPDATE stock_movement SET reason = 'alterado' WHERE id = ${movementId}`)
      .catch((e: unknown) => e);
    expect(errorText(updateError)).toMatch(/inmutables/);

    const deleteError = await db
      .execute(sql`DELETE FROM stock_movement WHERE id = ${movementId}`)
      .catch((e: unknown) => e);
    expect(errorText(deleteError)).toMatch(/inmutables/);
  }, TEST_TIMEOUT);

  it('crea, consulta y edita almacenes validando código único y permisos', async () => {
    const httpServer = server();
    const uniqueCode = `BOD-${randomUUID().slice(0, 6).toUpperCase()}`;

    const forbidden = await request(httpServer)
      .post('/inventory/warehouses')
      .set('Authorization', bearer('cajero'))
      .send({ code: uniqueCode, name: 'Bodega restringida' });
    expect(forbidden.status).toBe(403);

    const created = await request(httpServer)
      .post('/inventory/warehouses')
      .set('Authorization', bearer('bodeguero'))
      .send({ code: ` ${uniqueCode} `, name: ' Bodega Norte ' });
    expect(created.status).toBe(201);
    const createdWarehouse = created.body as Warehouse;
    expect(createdWarehouse.code).toBe(uniqueCode);
    expect(createdWarehouse.name).toBe('Bodega Norte');
    expect(createdWarehouse.active).toBe(true);

    const duplicate = await request(httpServer)
      .post('/inventory/warehouses')
      .set('Authorization', bearer('admin'))
      .send({ code: uniqueCode, name: 'Otro nombre' });
    expect(duplicate.status).toBe(409);

    const fetched = await request(httpServer)
      .get(`/inventory/warehouses/${createdWarehouse.id}`)
      .set('Authorization', bearer('cajero'));
    expect(fetched.status).toBe(200);
    expect((fetched.body as Warehouse).id).toBe(createdWarehouse.id);

    const updated = await request(httpServer)
      .patch(`/inventory/warehouses/${createdWarehouse.id}`)
      .set('Authorization', bearer('supervisor'))
      .send({ name: 'Bodega Norte Actualizada', active: false });
    expect(updated.status).toBe(200);
    expect((updated.body as Warehouse).name).toBe('Bodega Norte Actualizada');
    expect((updated.body as Warehouse).active).toBe(false);

    const missing = await request(httpServer)
      .get(`/inventory/warehouses/${randomUUID()}`)
      .set('Authorization', bearer('admin'));
    expect(missing.status).toBe(404);
  }, TEST_TIMEOUT);

  it('configura stock mínimo sin tocar el kardex y genera alertas de reposición', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    // Configurar mínimo en una variante sin saldo previo crea la fila en stock_balance con 0.000
    const createdMin = await request(httpServer)
      .patch('/inventory/balances/min-stock')
      .set('Authorization', bearer('bodeguero'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        minStock: '10.000',
      });
    expect(createdMin.status).toBe(200);
    expect((createdMin.body as StockBalance).quantity).toBe('0.000');
    expect((createdMin.body as StockBalance).minStock).toBe('10.000');

    // No debe haber creado ningún movimiento en el kardex
    const movementsBefore = await db
      .select()
      .from(stockMovement)
      .where(
        and(eq(stockMovement.variantId, fixture.variantId), eq(stockMovement.warehouseId, fixture.warehouseId)),
      );
    expect(movementsBefore).toHaveLength(0);

    // Con saldo 0 y mínimo 10 aparece como out_of_stock con déficit 10.000
    const alertsOut = await request(httpServer)
      .get('/inventory/alerts')
      .query({ warehouseId: fixture.warehouseId })
      .set('Authorization', bearer('admin'));
    expect(alertsOut.status).toBe(200);
    const outAlert = (alertsOut.body as StockAlert[]).find((a) => a.variantId === fixture.variantId);
    expect(outAlert).toMatchObject({
      quantity: '0.000',
      minStock: '10.000',
      deficit: '10.000',
      status: 'out_of_stock',
    });

    // Ingresar 4 unidades -> pasa a low_stock con déficit 6.000
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '4.000',
        reason: 'Carga parcial',
      });

    const alertsLow = await request(httpServer)
      .get('/inventory/alerts')
      .query({ warehouseId: fixture.warehouseId })
      .set('Authorization', bearer('admin'));
    expect(alertsLow.status).toBe(200);
    const lowAlert = (alertsLow.body as StockAlert[]).find((a) => a.variantId === fixture.variantId);
    expect(lowAlert).toMatchObject({
      quantity: '4.000',
      minStock: '10.000',
      deficit: '6.000',
      status: 'low_stock',
    });

    // Ingresar 7 más (saldo 11 > mínimo 10) -> desaparece de alertas
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '7.000',
        reason: 'Reposición',
      });

    const alertsAfter = await request(httpServer)
      .get('/inventory/alerts')
      .query({ warehouseId: fixture.warehouseId })
      .set('Authorization', bearer('admin'));
    expect(alertsAfter.status).toBe(200);
    expect((alertsAfter.body as StockAlert[]).some((a) => a.variantId === fixture.variantId)).toBe(false);

    // Variante inexistente -> 404
    const notFound = await request(httpServer)
      .patch('/inventory/balances/min-stock')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: randomUUID(),
        warehouseId: fixture.warehouseId,
        minStock: '5',
      });
    expect(notFound.status).toBe(404);
  }, TEST_TIMEOUT);

  it('despacha, recibe y cancela transferencias manteniendo kardex y concurrencia', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    // Cargar 10 unidades en almacén origen
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '10.000',
        reason: 'Stock inicial para transferencia',
      });

    // Cajero no puede crear ni leer transferencias
    const forbidden = await request(httpServer)
      .post('/inventory/transfers')
      .set('Authorization', bearer('cajero'))
      .send({
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        lines: [{ variantId: fixture.variantId, quantity: '2.000' }],
      });
    expect(forbidden.status).toBe(403);

    // Almacén destino inactivo -> 409
    const inactiveDest = await request(httpServer)
      .post('/inventory/transfers')
      .set('Authorization', bearer('bodeguero'))
      .send({
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        lines: [{ variantId: fixture.variantId, quantity: '2.000' }],
      });
    expect(inactiveDest.status).toBe(409);

    // Activar almacén destino para continuar con el flujo
    const activateDest = await request(httpServer)
      .patch(`/inventory/warehouses/${fixture.otherWarehouseId}`)
      .set('Authorization', bearer('admin'))
      .send({ active: true });
    expect(activateDest.status).toBe(200);

    // Stock insuficiente -> 409 y no se crea nada
    const insufficient = await request(httpServer)
      .post('/inventory/transfers')
      .set('Authorization', bearer('bodeguero'))
      .send({
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        lines: [{ variantId: fixture.variantId, quantity: '15.000' }],
      });
    expect(insufficient.status).toBe(409);

    // 1) Despacho de 4 unidades -> origen queda en 6, destino aún sin entrada, estado in_transit
    const dispatchRes = await request(httpServer)
      .post('/inventory/transfers')
      .set('Authorization', bearer('bodeguero'))
      .send({
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        notes: 'Reposición semanal',
        lines: [{ variantId: fixture.variantId, quantity: '4.000' }],
      });
    expect(dispatchRes.status).toBe(201);
    const dispatched = dispatchRes.body as StockTransfer;
    expect(dispatched.status).toBe('in_transit');
    expect(dispatched.lines).toHaveLength(1);
    expect(dispatched.lines[0].quantity).toBe('4.000');

    const [originAfterDispatch] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)));
    expect(originAfterDispatch.quantity).toBe('6.000');

    // 2) Recepción -> destino pasa a 4, estado received
    const receiveRes = await request(httpServer)
      .post(`/inventory/transfers/${dispatched.id}/receive`)
      .set('Authorization', bearer('supervisor'));
    expect(receiveRes.status).toBe(200);
    expect((receiveRes.body as StockTransfer).status).toBe('received');
    expect((receiveRes.body as StockTransfer).receivedAt).not.toBeNull();

    const [destAfterReceive] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.otherWarehouseId)));
    expect(destAfterReceive.quantity).toBe('4.000');

    // No se puede recibir dos veces ni cancelar una ya recibida
    const doubleReceive = await request(httpServer)
      .post(`/inventory/transfers/${dispatched.id}/receive`)
      .set('Authorization', bearer('admin'));
    expect(doubleReceive.status).toBe(409);

    // 3) Segunda transferencia de 3 unidades + carrera concurrente entre recibir y cancelar
    const secondDispatch = await request(httpServer)
      .post('/inventory/transfers')
      .set('Authorization', bearer('admin'))
      .send({
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        lines: [{ variantId: fixture.variantId, quantity: '3.000' }],
      });
    expect(secondDispatch.status).toBe(201);
    const secondId = (secondDispatch.body as StockTransfer).id;

    const [raceReceive, raceCancel] = await Promise.all([
      request(httpServer)
        .post(`/inventory/transfers/${secondId}/receive`)
        .set('Authorization', bearer('admin')),
      request(httpServer)
        .post(`/inventory/transfers/${secondId}/cancel`)
        .set('Authorization', bearer('supervisor'))
        .send({ reason: 'Despacho cancelado' }),
    ]);
    expect([raceReceive.status, raceCancel.status].sort((a, b) => a - b)).toEqual([200, 409]);

    // 4) Tercera transferencia de 2 unidades -> cancelación explícita devuelve stock al origen
    const thirdDispatch = await request(httpServer)
      .post('/inventory/transfers')
      .set('Authorization', bearer('admin'))
      .send({
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        lines: [{ variantId: fixture.variantId, quantity: '2.000' }],
      });
    expect(thirdDispatch.status).toBe(201);
    const thirdId = (thirdDispatch.body as StockTransfer).id;

    const [originBeforeCancel] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)));

    const cancelRes = await request(httpServer)
      .post(`/inventory/transfers/${thirdId}/cancel`)
      .set('Authorization', bearer('admin'))
      .send({ reason: 'Error de almacén destino' });
    expect(cancelRes.status).toBe(200);
    const cancelled = cancelRes.body as StockTransfer;
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelReason).toBe('Error de almacén destino');

    const [originAfterCancel] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)));
    expect(Number(originAfterCancel.quantity) - Number(originBeforeCancel.quantity)).toBe(2);

    // Listado filtrado por almacén devuelve las 3 transferencias
    const listRes = await request(httpServer)
      .get('/inventory/transfers')
      .query({ warehouseId: fixture.warehouseId })
      .set('Authorization', bearer('bodeguero'));
    expect(listRes.status).toBe(200);
    expect((listRes.body as StockTransfer[]).length).toBeGreaterThanOrEqual(3);
  }, TEST_TIMEOUT);

  it('ejecuta conteo físico total aplicando ajustes al kardex y permite cancelar conteo cíclico', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    // Cargar 10 unidades de variantId y 5 de otherVariantId en warehouseId
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '10.000',
        reason: 'Carga inicial v1',
      });
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.otherVariantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '5.000',
        reason: 'Carga inicial v2',
      });

    // 1) Abrir conteo total: precarga ambas variantes con countedQuantity = null
    const fullCreate = await request(httpServer)
      .post('/inventory/counts')
      .set('Authorization', bearer('bodeguero'))
      .send({
        warehouseId: fixture.warehouseId,
        type: 'full',
        notes: 'Inventario mensual',
      });
    expect(fullCreate.status).toBe(201);
    const fullCount = fullCreate.body as StockCount;
    expect(fullCount.status).toBe('open');
    expect(fullCount.lines).toHaveLength(2);
    expect(fullCount.lines.every((l) => l.countedQuantity === null)).toBe(true);

    // Cerrar sin haber contado todas las líneas -> 400
    const prematureClose = await request(httpServer)
      .post(`/inventory/counts/${fullCount.id}/close`)
      .set('Authorization', bearer('supervisor'));
    expect(prematureClose.status).toBe(400);

    // Capturar: v1 tiene 8 (faltante -2), v2 tiene 5 (sin diferencia)
    const upsertRes = await request(httpServer)
      .put(`/inventory/counts/${fullCount.id}/lines`)
      .set('Authorization', bearer('bodeguero'))
      .send({
        lines: [
          { variantId: fixture.variantId, countedQuantity: '8.000' },
          { variantId: fixture.otherVariantId, countedQuantity: '5.000' },
        ],
      });
    expect(upsertRes.status).toBe(200);

    // Cerrar conteo -> aplica ajuste de -2.000 solo para v1
    const closeRes = await request(httpServer)
      .post(`/inventory/counts/${fullCount.id}/close`)
      .set('Authorization', bearer('supervisor'));
    expect(closeRes.status).toBe(200);
    const closed = closeRes.body as StockCount;
    expect(closed.status).toBe('closed');
    expect(closed.closedAt).not.toBeNull();
    const v1Line = closed.lines.find((l) => l.variantId === fixture.variantId);
    const v2Line = closed.lines.find((l) => l.variantId === fixture.otherVariantId);
    expect(v1Line).toMatchObject({ expectedQuantity: '10.000', countedQuantity: '8.000', difference: '-2.000' });
    expect(v2Line).toMatchObject({ expectedQuantity: '5.000', countedQuantity: '5.000', difference: '0.000' });

    // Saldo de v1 ahora es 8.000 y solo se generó 1 movimiento stock_count
    const [v1Balance] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, fixture.variantId), eq(stockBalance.warehouseId, fixture.warehouseId)));
    expect(v1Balance.quantity).toBe('8.000');

    const countMovements = await db
      .select()
      .from(stockMovement)
      .where(and(eq(stockMovement.referenceType, 'stock_count'), eq(stockMovement.referenceId, fullCount.id)));
    expect(countMovements).toHaveLength(1);
    expect(countMovements[0].quantity).toBe('-2.000');

    // No se puede volver a cerrar ni editar líneas de un conteo cerrado -> 409
    const editClosed = await request(httpServer)
      .put(`/inventory/counts/${fullCount.id}/lines`)
      .set('Authorization', bearer('admin'))
      .send({ lines: [{ variantId: fixture.variantId, countedQuantity: '9.000' }] });
    expect(editClosed.status).toBe(409);

    // 2) Conteo cíclico abierto y cancelado sin modificar existencias
    const cycleCreate = await request(httpServer)
      .post('/inventory/counts')
      .set('Authorization', bearer('admin'))
      .send({ warehouseId: fixture.warehouseId, type: 'cycle' });
    expect(cycleCreate.status).toBe(201);
    const cycleId = (cycleCreate.body as StockCount).id;

    const cancelRes = await request(httpServer)
      .post(`/inventory/counts/${cycleId}/cancel`)
      .set('Authorization', bearer('admin'))
      .send({ reason: 'Se pospone para el siguiente turno' });
    expect(cancelRes.status).toBe(200);
    expect((cancelRes.body as StockCount).status).toBe('cancelled');
    expect((cancelRes.body as StockCount).cancelReason).toBe('Se pospone para el siguiente turno');
  }, TEST_TIMEOUT);

  it('calcula costo promedio ponderado en entradas, lo conserva en salidas y genera valorización', async () => {
    const fixture = await seedFixture();
    const httpServer = server();

    // Activar almacén destino para probar propagación de costo en transferencia
    await request(httpServer)
      .patch(`/inventory/warehouses/${fixture.otherWarehouseId}`)
      .set('Authorization', bearer('admin'))
      .send({ active: true });

    // 1) Entrada de 10 unidades a $10.00 -> promedio = $10.00
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '10.000',
        unitCost: '10.00',
        reason: 'Compra lote 1',
      });

    // 2) Entrada de 10 unidades a $20.00 -> promedio = (10*10 + 10*20)/20 = $15.00
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'in',
        quantity: '10.000',
        unitCost: '20.00',
        reason: 'Compra lote 2',
      });

    // 3) Salida de 5 unidades sin unitCost explícito -> queda valorizada a $15.00 y el promedio sigue en $15.00
    const exitRes = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: fixture.variantId,
        warehouseId: fixture.warehouseId,
        type: 'out',
        quantity: '5.000',
        reason: 'Salida de prueba',
      });
    expect(exitRes.status).toBe(201);
    expect((exitRes.body as StockMovement).unitCost).toBe('15.00');

    // 4) Valorización del almacén origen: 15 unidades * $15.00 = $225.00
    const valRes = await request(httpServer)
      .get('/inventory/valuation')
      .query({ warehouseId: fixture.warehouseId })
      .set('Authorization', bearer('bodeguero'));
    expect(valRes.status).toBe(200);
    const report = valRes.body as StockValuationReport;
    expect(report.totalVariants).toBe(1);
    expect(report.totalUnits).toBe('15.000');
    expect(report.totalValue).toBe('225.00');
    expect(report.items[0]).toMatchObject({
      variantId: fixture.variantId,
      quantity: '15.000',
      averageCost: '15.00',
      totalValue: '225.00',
    });

    // 5) Transferir 5 unidades al otro almacén -> el destino recibe con averageCost = $15.00
    const dispatchRes = await request(httpServer)
      .post('/inventory/transfers')
      .set('Authorization', bearer('admin'))
      .send({
        fromWarehouseId: fixture.warehouseId,
        toWarehouseId: fixture.otherWarehouseId,
        lines: [{ variantId: fixture.variantId, quantity: '5.000' }],
      });
    expect(dispatchRes.status).toBe(201);
    const transferId = (dispatchRes.body as StockTransfer).id;

    const receiveRes = await request(httpServer)
      .post(`/inventory/transfers/${transferId}/receive`)
      .set('Authorization', bearer('admin'));
    expect(receiveRes.status).toBe(200);

    const destVal = await request(httpServer)
      .get('/inventory/valuation')
      .query({ warehouseId: fixture.otherWarehouseId })
      .set('Authorization', bearer('admin'));
    expect(destVal.status).toBe(200);
    expect((destVal.body as StockValuationReport).totalValue).toBe('75.00');
    expect((destVal.body as StockValuationReport).items[0].averageCost).toBe('15.00');
  }, TEST_TIMEOUT);

  it('controla lotes con salida FEFO automática y trazabilidad de números de serie', async () => {
    const httpServer = server();
    const suffix = randomUUID().slice(0, 8);

    const [wh] = await db
      .insert(warehouse)
      .values({ code: `WH-LS-${suffix}`, name: `Almacén Lotes ${suffix}`, active: true })
      .returning();

    // Producto con lotes (FEFO)
    const [lotProduct] = await db
      .insert(product)
      .values({ sku: `LOT-P-${suffix}`, name: 'Medicamento', status: 'active', trackLots: true })
      .returning();
    const [lotVariant] = await db
      .insert(productVariant)
      .values({ productId: lotProduct.id, sku: `LOT-V-${suffix}`, name: 'Caja 10', price: '25.00' })
      .returning();

    // Entrada sin lote -> 400
    const missingLot = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: lotVariant.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '5.000',
        reason: 'Intento sin lote',
      });
    expect(missingLot.status).toBe(400);

    // Lote B vence después (2027-06-01), Lote A vence antes (2027-01-15)
    const inB = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: lotVariant.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '5.000',
        lotNumber: 'LOTE-B',
        expiresAt: '2027-06-01T00:00:00.000Z',
        reason: 'Ingreso lote B',
      });
    expect(inB.status).toBe(201);

    const inA = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: lotVariant.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '4.000',
        lotNumber: 'LOTE-A',
        expiresAt: '2027-01-15T00:00:00.000Z',
        reason: 'Ingreso lote A',
      });
    expect(inA.status).toBe(201);

    // Salida de 6 sin lote explícito -> FEFO consume los 4 de LOTE-A y 2 de LOTE-B
    const outFefo = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: lotVariant.id,
        warehouseId: wh.id,
        type: 'out',
        quantity: '6.000',
        reason: 'Despacho FEFO',
      });
    expect(outFefo.status).toBe(201);

    const lotsRes = await request(httpServer)
      .get('/inventory/lots')
      .query({ warehouseId: wh.id, variantId: lotVariant.id })
      .set('Authorization', bearer('bodeguero'));
    expect(lotsRes.status).toBe(200);
    const lots = lotsRes.body as StockLot[];
    expect(lots.map((l) => [l.lotNumber, l.quantity])).toEqual([
      ['LOTE-A', '0.000'],
      ['LOTE-B', '3.000'],
    ]);

    // Producto con números de serie
    const [serialProduct] = await db
      .insert(product)
      .values({ sku: `SER-P-${suffix}`, name: 'Teléfono', status: 'active', trackSerials: true })
      .returning();
    const [serialVariant] = await db
      .insert(productVariant)
      .values({ productId: serialProduct.id, sku: `SER-V-${suffix}`, name: '128GB', price: '400.00' })
      .returning();

    // Cantidad fraccionaria o series faltantes -> 400
    const badSerialQty = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: serialVariant.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '1.500',
        serialNumbers: ['SN-1'],
        reason: 'Fraccionaria inválida',
      });
    expect(badSerialQty.status).toBe(400);

    // Ingreso de 2 series únicas
    const serialIn = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: serialVariant.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '2.000',
        serialNumbers: [`SN-${suffix}-1`, `SN-${suffix}-2`],
        reason: 'Ingreso equipos',
      });
    expect(serialIn.status).toBe(201);

    // Serie duplicada -> 409
    const dupSerial = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: serialVariant.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '1.000',
        serialNumbers: [`SN-${suffix}-1`],
        reason: 'Serie repetida',
      });
    expect(dupSerial.status).toBe(409);

    // Salida de 1 serie específica -> pasa a adjusted_out y la otra sigue available
    const serialOut = await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: serialVariant.id,
        warehouseId: wh.id,
        type: 'out',
        quantity: '1.000',
        serialNumbers: [`SN-${suffix}-1`],
        reason: 'Garantía',
      });
    expect(serialOut.status).toBe(201);

    const serialsRes = await request(httpServer)
      .get('/inventory/serials')
      .query({ warehouseId: wh.id, variantId: serialVariant.id })
      .set('Authorization', bearer('bodeguero'));
    expect(serialsRes.status).toBe(200);
    const serials = serialsRes.body as StockSerial[];
    expect(serials.find((s) => s.serialNumber === `SN-${suffix}-1`)?.status).toBe('adjusted_out');
    expect(serials.find((s) => s.serialNumber === `SN-${suffix}-2`)?.status).toBe('available');
  }, TEST_TIMEOUT);
});
