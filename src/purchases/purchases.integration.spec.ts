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
import {
  product,
  productVariant,
  stockBalance,
  stockMovement,
  warehouse,
  type UserRole,
} from '../database/schema.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PurchasesModule } from './purchases.module.js';
import type { PurchaseOrderDto, SupplierDto } from './purchases.types.js';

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

describe('Compras HTTP (integración con PostgreSQL e Inventario)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  const tokensByRole = new Map<UserRole, string>();

  beforeAll(async () => {
    databaseName = `pos_tpv_pur_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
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
      imports: [DatabaseModule, AuthModule, InventoryModule, PurchasesModule],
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

  it('crea proveedores, órdenes de compra, recibe parcialmente actualizando costo promedio y cancela órdenes abiertas', async () => {
    const httpServer = server();
    const suffix = randomUUID().slice(0, 6).toUpperCase();

    // Cajero no tiene permisos de inventario/compras -> 403
    const forbidden = await request(httpServer)
      .get('/purchases/suppliers')
      .set('Authorization', bearer('cajero'));
    expect(forbidden.status).toBe(403);

    // Crear proveedor como bodeguero
    const supRes = await request(httpServer)
      .post('/purchases/suppliers')
      .set('Authorization', bearer('bodeguero'))
      .send({
        code: `PROV-${suffix}`,
        name: 'Mayorista Alfa',
        phone: '555-3000',
      });
    expect(supRes.status).toBe(201);
    const sup = supRes.body as SupplierDto;

    // Código duplicado -> 409
    const dupSup = await request(httpServer)
      .post('/purchases/suppliers')
      .set('Authorization', bearer('admin'))
      .send({ code: `PROV-${suffix}`, name: 'Duplicado' });
    expect(dupSup.status).toBe(409);

    // Sembrar almacén y variante
    const [wh] = await db
      .insert(warehouse)
      .values({ code: `WH-P-${suffix}`, name: `Bodega Compras ${suffix}`, active: true })
      .returning();
    const [prod] = await db
      .insert(product)
      .values({ sku: `PROD-P-${suffix}`, name: 'Harina', status: 'active' })
      .returning();
    const [variant] = await db
      .insert(productVariant)
      .values({ productId: prod.id, sku: `VAR-P-${suffix}`, name: 'Saco 25kg', price: '40.00' })
      .returning();

    // Crear orden de compra: 10 unidades a $10.00 + 15% IVA = $115.00
    const orderRes = await request(httpServer)
      .post('/purchases/orders')
      .set('Authorization', bearer('bodeguero'))
      .send({
        supplierId: sup.id,
        warehouseId: wh.id,
        notes: 'Pedido mensual',
        lines: [{ variantId: variant.id, quantity: '10.000', unitCost: '10.00', taxRate: '15.00' }],
      });
    expect(orderRes.status).toBe(201);
    const order = orderRes.body as PurchaseOrderDto;
    expect(order.status).toBe('ordered');
    expect(order.subtotal).toBe('100.00');
    expect(order.taxTotal).toBe('15.00');
    expect(order.total).toBe('115.00');

    // Recepción parcial: 4 unidades a $10.00 -> estado 'partial'
    const partialRes = await request(httpServer)
      .post(`/purchases/orders/${order.id}/receive`)
      .set('Authorization', bearer('bodeguero'))
      .send({
        lines: [{ variantId: variant.id, quantity: '4.000' }],
        notes: 'Primera entrega',
      });
    expect(partialRes.status).toBe(200);
    const partial = partialRes.body as PurchaseOrderDto;
    expect(partial.status).toBe('partial');
    expect(partial.lines[0].receivedQuantity).toBe('4.000');
    expect(partial.lines[0].pendingQuantity).toBe('6.000');

    // No se puede cancelar una orden con recepción parcial -> 409
    const cancelPartial = await request(httpServer)
      .post(`/purchases/orders/${order.id}/cancel`)
      .set('Authorization', bearer('admin'))
      .send({ reason: 'Intento cancelar parcial' });
    expect(cancelPartial.status).toBe(409);

    // No se puede recibir más del pendiente (7 > 6) -> 409
    const overReceive = await request(httpServer)
      .post(`/purchases/orders/${order.id}/receive`)
      .set('Authorization', bearer('bodeguero'))
      .send({ lines: [{ variantId: variant.id, quantity: '7.000' }] });
    expect(overReceive.status).toBe(409);

    // Recepción final: 6 unidades a $20.00 -> estado 'received', saldo 10, costo promedio = (4*10 + 6*20)/10 = $16.00
    const finalRes = await request(httpServer)
      .post(`/purchases/orders/${order.id}/receive`)
      .set('Authorization', bearer('supervisor'))
      .send({
        lines: [{ variantId: variant.id, quantity: '6.000', unitCost: '20.00' }],
        notes: 'Entrega final',
      });
    expect(finalRes.status).toBe(200);
    expect((finalRes.body as PurchaseOrderDto).status).toBe('received');

    const [balance] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.variantId, variant.id), eq(stockBalance.warehouseId, wh.id)));
    expect(balance.quantity).toBe('10.000');
    expect(balance.averageCost).toBe('16.00');

    const movements = await db
      .select()
      .from(stockMovement)
      .where(and(eq(stockMovement.referenceType, 'purchase'), eq(stockMovement.referenceId, order.id)));
    expect(movements).toHaveLength(2);

    // Crear segunda orden y cancelarla antes de recibir -> 'cancelled'
    const secondOrder = await request(httpServer)
      .post('/purchases/orders')
      .set('Authorization', bearer('admin'))
      .send({
        supplierId: sup.id,
        warehouseId: wh.id,
        lines: [{ variantId: variant.id, quantity: '2.000', unitCost: '15.00' }],
      });
    expect(secondOrder.status).toBe(201);
    const secondId = (secondOrder.body as PurchaseOrderDto).id;

    const cancelOk = await request(httpServer)
      .post(`/purchases/orders/${secondId}/cancel`)
      .set('Authorization', bearer('admin'))
      .send({ reason: 'Cambio de proveedor' });
    expect(cancelOk.status).toBe(200);
    expect((cancelOk.body as PurchaseOrderDto).status).toBe('cancelled');
  }, TEST_TIMEOUT);
});
