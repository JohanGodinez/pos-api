import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { AuthModule } from '../auth/auth.module.js';
import { USER_REPOSITORY, type UserRepository } from '../auth/users.repository.js';
import { DRIZZLE, DatabaseModule, type DrizzleDatabase } from '../database/database.module.js';
import { cashSession, product, productVariant, warehouse, type UserRole } from '../database/schema.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { SalesModule } from '../sales/sales.module.js';
import { CashModule } from './cash.module.js';
import type { CashMovementDto, CashSessionDetail, CashSessionSummary } from './cash.types.js';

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

describe('Caja HTTP (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let previousSeedEmail: string | undefined;
  let previousSeedPassword: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  let inventory: InventoryService;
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
      imports: [DatabaseModule, AuthModule, InventoryModule, SalesModule, CashModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    db = app.get<DrizzleDatabase>(DRIZZLE);
    inventory = app.get(InventoryService);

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

  async function seedWarehouse(): Promise<string> {
    const suffix = randomUUID().slice(0, 8);
    const [wh] = await db
      .insert(warehouse)
      .values({ code: `WH-${suffix}`, name: `Almacén caja ${suffix}`, active: true })
      .returning();
    return wh.id;
  }

  async function seedVariantWithStock(warehouseId: string, stock: string): Promise<string> {
    const suffix = randomUUID().slice(0, 8);
    const [productRow] = await db
      .insert(product)
      .values({ sku: `SKU-${suffix}`, name: 'Producto caja', status: 'active' })
      .returning();
    const [variant] = await db
      .insert(productVariant)
      .values({ productId: productRow.id, sku: `VAR-${suffix}`, name: 'Variante caja', price: '25.00' })
      .returning();
    await db.transaction(async (tx) => {
      await inventory.registerEntry(tx, {
        variantId: variant.id,
        warehouseId,
        quantity: stock,
        reason: 'Carga inicial de pruebas',
        referenceType: 'test',
      });
    });
    return variant.id;
  }

  it('sin token responde 401 y con rol bodeguero responde 403 en todas las rutas de /cash-sessions', async () => {
    const httpServer = server();
    const sessionId = randomUUID();

    expect((await request(httpServer).post('/cash-sessions/open').send({})).status).toBe(401);
    expect((await request(httpServer).get('/cash-sessions/current')).status).toBe(401);
    expect((await request(httpServer).get('/cash-sessions')).status).toBe(401);
    expect((await request(httpServer).get(`/cash-sessions/${sessionId}`)).status).toBe(401);
    expect((await request(httpServer).post(`/cash-sessions/${sessionId}/movements`).send({})).status).toBe(401);
    expect((await request(httpServer).post(`/cash-sessions/${sessionId}/close`).send({})).status).toBe(401);

    const auth = bearer('bodeguero');
    expect((await request(httpServer).post('/cash-sessions/open').set('Authorization', auth).send({})).status).toBe(403);
    expect((await request(httpServer).get('/cash-sessions/current').set('Authorization', auth)).status).toBe(403);
    expect((await request(httpServer).get('/cash-sessions').set('Authorization', auth)).status).toBe(403);
    expect((await request(httpServer).get(`/cash-sessions/${sessionId}`).set('Authorization', auth)).status).toBe(403);
    expect(
      (await request(httpServer).post(`/cash-sessions/${sessionId}/movements`).set('Authorization', auth).send({}))
        .status,
    ).toBe(403);
    expect(
      (await request(httpServer).post(`/cash-sessions/${sessionId}/close`).set('Authorization', auth).send({})).status,
    ).toBe(403);
  }, TEST_TIMEOUT);

  it('ejecuta el ciclo completo de turno integrando ventas en efectivo y arqueo exacto', async () => {
    const warehouseId = await seedWarehouse();
    const variantId = await seedVariantWithStock(warehouseId, '5.000');
    const httpServer = server();

    // Antes de abrir no hay turno activo.
    const emptyCurrent = await request(httpServer)
      .get(`/cash-sessions/current?warehouseId=${warehouseId}`)
      .set('Authorization', bearer('cajero'));
    expect(emptyCurrent.status).toBe(404);

    // Apertura con fondo inicial.
    const openRes = await request(httpServer)
      .post('/cash-sessions/open')
      .set('Authorization', bearer('cajero'))
      .send({ warehouseId, openingAmount: '100.00', notes: 'Turno de prueba' });
    expect(openRes.status).toBe(201);
    const opened = openRes.body as CashSessionDetail;
    expect(opened.status).toBe('open');
    expect(opened.expectedAmount).toBe('100.00');

    // Venta mixta: 20.00 efectivo + 5.00 tarjeta (solo 20.00 entra al cajón).
    const saleRes = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: opened.id,
        lines: [{ variantId, quantity: '1.000', unitPrice: '25.00', discountAmount: '0.00', taxRate: '0.00' }],
        payments: [
          { method: 'cash', amount: '20.00', tendered: '50.00' },
          { method: 'card', amount: '5.00' },
        ],
      });
    expect(saleRes.status).toBe(201);

    // Entrada y salida manual.
    const inRes = await request(httpServer)
      .post(`/cash-sessions/${opened.id}/movements`)
      .set('Authorization', bearer('supervisor'))
      .send({ type: 'in', amount: '15.25', reason: 'Refuerzo de sencillo' });
    expect(inRes.status).toBe(201);
    expect((inRes.body as CashMovementDto).saleId).toBeNull();

    const outRes = await request(httpServer)
      .post(`/cash-sessions/${opened.id}/movements`)
      .set('Authorization', bearer('admin'))
      .send({ type: 'out', amount: '5.10', reason: 'Retiro parcial' });
    expect(outRes.status).toBe(201);

    // Esperado: 100.00 + (20.00 + 15.25) - 5.10 = 130.15
    const currentRes = await request(httpServer)
      .get(`/cash-sessions/current?warehouseId=${warehouseId}`)
      .set('Authorization', bearer('cajero'));
    expect(currentRes.status).toBe(200);
    const current = currentRes.body as CashSessionDetail;
    expect(current.cashInTotal).toBe('35.25');
    expect(current.cashOutTotal).toBe('5.10');
    expect(current.expectedAmount).toBe('130.15');
    expect(current.difference).toBeNull();
    expect(current.movements).toHaveLength(3);

    // Cierre con sobrante de 1.00 (contado: 131.15).
    const closeRes = await request(httpServer)
      .post(`/cash-sessions/${opened.id}/close`)
      .set('Authorization', bearer('cajero'))
      .send({ closingAmount: '131.15', notes: 'Sobrante verificado' });
    expect(closeRes.status).toBe(200);
    const closed = closeRes.body as CashSessionDetail;
    expect(closed.status).toBe('closed');
    expect(closed.expectedAmount).toBe('130.15');
    expect(closed.closingAmount).toBe('131.15');
    expect(closed.difference).toBe('1.00');
    expect(closed.notes).toBe('Sobrante verificado');
    expect(closed.closedAt).not.toBeNull();

    // Una sesión cerrada rechaza nuevos movimientos y un segundo cierre.
    const afterCloseMovement = await request(httpServer)
      .post(`/cash-sessions/${opened.id}/movements`)
      .set('Authorization', bearer('cajero'))
      .send({ type: 'in', amount: '1.00', reason: 'Tarde' });
    expect(afterCloseMovement.status).toBe(409);

    const secondClose = await request(httpServer)
      .post(`/cash-sessions/${opened.id}/close`)
      .set('Authorization', bearer('cajero'))
      .send({ closingAmount: '131.15' });
    expect(secondClose.status).toBe(409);

    // Listado filtrado por estado closed incluye el resumen exacto.
    const listRes = await request(httpServer)
      .get(`/cash-sessions?warehouseId=${warehouseId}&status=closed`)
      .set('Authorization', bearer('supervisor'));
    expect(listRes.status).toBe(200);
    const summaries = listRes.body as CashSessionSummary[];
    expect(summaries).toHaveLength(1);
    expect(summaries[0].difference).toBe('1.00');
  }, TEST_TIMEOUT);

  it('dos aperturas concurrentes en el mismo almacén: solo una responde 201 y la otra 409', async () => {
    const warehouseId = await seedWarehouse();
    const httpServer = server();

    const [first, second] = await Promise.all([
      request(httpServer)
        .post('/cash-sessions/open')
        .set('Authorization', bearer('cajero'))
        .send({ warehouseId, openingAmount: '50.00' }),
      request(httpServer)
        .post('/cash-sessions/open')
        .set('Authorization', bearer('supervisor'))
        .send({ warehouseId, openingAmount: '50.00' }),
    ]);

    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);

    const openRows = await db
      .select()
      .from(cashSession)
      .where(and(eq(cashSession.warehouseId, warehouseId), eq(cashSession.status, 'open')));
    expect(openRows).toHaveLength(1);
  }, TEST_TIMEOUT);

  it('serializa movimiento manual concurrente con el cierre para que el arqueo no pierda movimientos', async () => {
    const warehouseId = await seedWarehouse();
    const httpServer = server();

    const openRes = await request(httpServer)
      .post('/cash-sessions/open')
      .set('Authorization', bearer('cajero'))
      .send({ warehouseId, openingAmount: '100.00' });
    expect(openRes.status).toBe(201);
    const sessionId = (openRes.body as CashSessionDetail).id;

    const [movementRes, closeRes] = await Promise.all([
      request(httpServer)
        .post(`/cash-sessions/${sessionId}/movements`)
        .set('Authorization', bearer('cajero'))
        .send({ type: 'in', amount: '20.00', reason: 'Movimiento concurrente' }),
      request(httpServer)
        .post(`/cash-sessions/${sessionId}/close`)
        .set('Authorization', bearer('supervisor'))
        .send({ closingAmount: '120.00' }),
    ]);

    expect(closeRes.status).toBe(200);
    expect([201, 409]).toContain(movementRes.status);

    const detailRes = await request(httpServer)
      .get(`/cash-sessions/${sessionId}`)
      .set('Authorization', bearer('admin'));
    expect(detailRes.status).toBe(200);
    const detail = detailRes.body as CashSessionDetail;
    expect(detail.status).toBe('closed');
    if (movementRes.status === 201) {
      expect(detail.expectedAmount).toBe('120.00');
      expect(detail.difference).toBe('0.00');
      expect(detail.movements).toHaveLength(1);
    } else {
      expect(detail.expectedAmount).toBe('100.00');
      expect(detail.difference).toBe('20.00');
      expect(detail.movements).toHaveLength(0);
    }
  }, TEST_TIMEOUT);
});
