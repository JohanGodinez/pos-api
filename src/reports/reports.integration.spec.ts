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
  warehouse,
  type UserRole,
} from '../database/schema.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { SalesModule } from '../sales/sales.module.js';
import type { CreateSaleResult } from '../sales/sales.types.js';
import { ReportsModule } from './reports.module.js';
import type {
  AuditLogDto,
  InventoryReconciliationReport,
  NoRotationItem,
  SalesSummaryReport,
  TopProductMarginItem,
} from './reports.types.js';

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

describe('Reportes y Auditoría HTTP (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  const tokensByRole = new Map<UserRole, string>();

  beforeAll(async () => {
    databaseName = `pos_tpv_rep_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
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
      imports: [DatabaseModule, AuthModule, InventoryModule, SalesModule, ReportsModule],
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

  it('genera resumen de ventas, márgenes, sin rotación, conciliación exacta y bitácora de auditoría', async () => {
    const httpServer = server();
    const suffix = randomUUID().slice(0, 6).toUpperCase();

    // Cajero no tiene sales:read -> 403
    const forbidden = await request(httpServer)
      .get('/reports/sales-summary')
      .set('Authorization', bearer('cajero'));
    expect(forbidden.status).toBe(403);

    const [wh] = await db
      .insert(warehouse)
      .values({ code: `WH-R-${suffix}`, name: `Almacén Reportes ${suffix}`, active: true })
      .returning();
    const [session] = await db
      .insert(cashSession)
      .values({ warehouseId: wh.id, status: 'open', openingAmount: '100.00' })
      .returning();
    const [p1] = await db
      .insert(product)
      .values({ sku: `PR1-${suffix}`, name: 'Producto Top', status: 'active' })
      .returning();
    const [v1] = await db
      .insert(productVariant)
      .values({ productId: p1.id, sku: `VR1-${suffix}`, name: 'Estándar', price: '100.00', cost: '60.00' })
      .returning();
    const [p2] = await db
      .insert(product)
      .values({ sku: `PR2-${suffix}`, name: 'Producto Sin Rotación', status: 'active' })
      .returning();
    const [v2] = await db
      .insert(productVariant)
      .values({ productId: p2.id, sku: `VR2-${suffix}`, name: 'Estándar', price: '50.00', cost: '30.00' })
      .returning();

    // Ingresar stock vía inventario (kardex + costo promedio)
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: v1.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '10.000',
        unitCost: '60.00',
        reason: 'Carga v1',
      });
    await request(httpServer)
      .post('/inventory/adjustments')
      .set('Authorization', bearer('admin'))
      .send({
        variantId: v2.id,
        warehouseId: wh.id,
        type: 'in',
        quantity: '5.000',
        unitCost: '30.00',
        reason: 'Carga v2',
      });

    // Registrar 2 ventas de v1 (una completada por $200 y otra anulada por $100)
    const saleOk = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: session.id,
        lines: [{ variantId: v1.id, quantity: '2.000', unitPrice: '100.00' }],
        payments: [{ method: 'cash', amount: '200.00', tendered: '200.00' }],
      });
    expect(saleOk.status).toBe(201);

    const saleToVoid = await request(httpServer)
      .post('/sales')
      .set('Authorization', bearer('cajero'))
      .send({
        clientUuid: randomUUID(),
        cashSessionId: session.id,
        lines: [{ variantId: v1.id, quantity: '1.000', unitPrice: '100.00' }],
        payments: [{ method: 'cash', amount: '100.00', tendered: '100.00' }],
      });
    expect(saleToVoid.status).toBe(201);
    const voidSaleId = (saleToVoid.body as CreateSaleResult).sale.id;

    await request(httpServer)
      .post(`/sales/${voidSaleId}/void`)
      .set('Authorization', bearer('supervisor'))
      .send({ reason: 'Error de cobro' });

    // 1) Resumen de ventas
    const summaryRes = await request(httpServer)
      .get('/reports/sales-summary')
      .query({ warehouseId: wh.id })
      .set('Authorization', bearer('supervisor'));
    expect(summaryRes.status).toBe(200);
    const summary = summaryRes.body as SalesSummaryReport;
    expect(summary.saleCount).toBe(1);
    expect(summary.voidedCount).toBe(1);
    expect(summary.netSales).toBe('200.00');
    expect(summary.averageTicket).toBe('200.00');

    // 2) Top productos y márgenes: 2 * 100 = 200 ingresos, 2 * 60 = 120 costo, 80 margen (40%)
    const topRes = await request(httpServer)
      .get('/reports/top-products')
      .query({ warehouseId: wh.id })
      .set('Authorization', bearer('supervisor'));
    expect(topRes.status).toBe(200);
    const top = topRes.body as TopProductMarginItem[];
    expect(top).toHaveLength(1);
    expect(top[0]).toMatchObject({
      variantId: v1.id,
      revenue: '200.00',
      estimatedCost: '120.00',
      grossMargin: '80.00',
      marginPercent: '40.00',
    });

    // 3) Productos sin rotación: v2 tiene 5 unidades y 0 ventas
    const noRotRes = await request(httpServer)
      .get('/reports/no-rotation')
      .query({ warehouseId: wh.id, days: 30 })
      .set('Authorization', bearer('supervisor'));
    expect(noRotRes.status).toBe(200);
    const noRot = noRotRes.body as NoRotationItem[];
    expect(noRot.some((item) => item.variantId === v2.id)).toBe(true);
    expect(noRot.some((item) => item.variantId === v1.id)).toBe(false);

    // 4) Conciliación kardex vs saldo: 0 discrepancias
    const recRes = await request(httpServer)
      .get('/reports/inventory-reconciliation')
      .query({ warehouseId: wh.id })
      .set('Authorization', bearer('admin'));
    expect(recRes.status).toBe(200);
    const rec = recRes.body as InventoryReconciliationReport;
    expect(rec.checkedCount).toBe(2);
    expect(rec.discrepanciesCount).toBe(0);

    // 5) Bitácora de auditoría: contiene el evento sale.void
    const auditRes = await request(httpServer)
      .get('/reports/audit-logs')
      .query({ action: 'sale.void' })
      .set('Authorization', bearer('admin'));
    expect(auditRes.status).toBe(200);
    const logs = auditRes.body as AuditLogDto[];
    expect(logs.some((l) => l.entityId === voidSaleId && l.action === 'sale.void')).toBe(true);
  }, TEST_TIMEOUT);
});
