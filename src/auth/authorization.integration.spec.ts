import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { CatalogModule } from '../catalog/catalog.module.js';
import { DatabaseModule } from '../database/database.module.js';
import type { UserRole } from '../database/schema.js';
import { SalesModule } from '../sales/sales.module.js';
import { AuthModule } from './auth.module.js';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  type Permission,
} from './permissions.js';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/**
 * Pruebas de integración de los guards de catálogo y ventas contra un
 * PostgreSQL real: se crea una base temporal, se aplican las migraciones de
 * `drizzle/` y se levanta la misma pila que producción (DatabaseModule +
 * AuthModule + CatalogModule + SalesModule).
 */

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const BOOTSTRAP_TIMEOUT = 120_000;
const TEST_TIMEOUT = 30_000;
const PASSWORD = 'Contraseña-de-pruebas-1';
const ROLES: readonly UserRole[] = ['admin', 'cajero', 'bodeguero', 'supervisor'];

/** URL de conexión a la base indicada, reutilizando credenciales y host del entorno. */
function connectionString(database: string): string {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv');
  url.pathname = `/${database}`;
  return url.toString();
}

describe('Autorización (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let previousSeedEmail: string | undefined;
  let previousSeedPassword: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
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

    // Sin seed: los usuarios de la prueba se crean aquí y son los únicos de la base.
    previousSeedEmail = process.env.SEED_ADMIN_EMAIL;
    previousSeedPassword = process.env.SEED_ADMIN_PASSWORD;
    delete process.env.SEED_ADMIN_EMAIL;
    delete process.env.SEED_ADMIN_PASSWORD;

    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, CatalogModule, SalesModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();

    // El token solo lleva el `sub`: los roles se leen de la base en cada petición.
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

  /** Cabecera `Authorization` con el access token del usuario de ese rol. */
  function bearer(role: UserRole): string {
    const token = tokensByRole.get(role);
    if (!token) {
      throw new Error(`No se emitió ningún token para el rol ${role}`);
    }
    return `Bearer ${token}`;
  }

  /** Producto válido y único: el SKU cambia en cada llamada. */
  function productPayload(): { sku: string; name: string } {
    const suffix = randomUUID().slice(0, 8);
    return { sku: `SKU-${suffix}`, name: 'Producto de pruebas' };
  }

  it('sin token el catálogo responde 401', async () => {
    const httpServer = server();

    const list = await request(httpServer).get('/catalog/products');
    const create = await request(httpServer).post('/catalog/products').send(productPayload());

    expect(list.status).toBe(401);
    expect(create.status).toBe(401);
  }, TEST_TIMEOUT);

  it('sin token POST /sales responde 401', async () => {
    const response = await request(server()).post('/sales').send({});

    expect(response.status).toBe(401);
  }, TEST_TIMEOUT);

  it('un cajero no puede crear productos: 403', async () => {
    const response = await request(server())
      .post('/catalog/products')
      .set('Authorization', bearer('cajero'))
      .send(productPayload());

    expect(response.status).toBe(403);
  }, TEST_TIMEOUT);

  it('un cajero llega al handler de POST /sales: ni 401 ni 403', async () => {
    const response = await request(server()).post('/sales').set('Authorization', bearer('cajero')).send({});

    expect([401, 403]).not.toContain(response.status);
    // Los guards dejaron pasar la petición: el cuerpo vacío lo rechaza la validación.
    expect(response.status).toBe(400);
  }, TEST_TIMEOUT);

  it('un bodeguero no puede registrar ventas: 403', async () => {
    const response = await request(server()).post('/sales').set('Authorization', bearer('bodeguero')).send({});

    expect(response.status).toBe(403);
  }, TEST_TIMEOUT);

  it('un supervisor puede crear productos: 201 o 400, nunca 401 ni 403', async () => {
    const response = await request(server())
      .post('/catalog/products')
      .set('Authorization', bearer('supervisor'))
      .send(productPayload());

    expect([401, 403]).not.toContain(response.status);
    expect([201, 400]).toContain(response.status);
  }, TEST_TIMEOUT);

  it('un cajero puede leer catálogo por sales:create pero no modificarlo', async () => {
    const response = await request(server())
      .get('/catalog/products')
      .set('Authorization', bearer('cajero'));

    expect(response.status).toBe(200);
  }, TEST_TIMEOUT);

  it('admin gestiona permisos por rol con efecto inmediato y separación create/update/delete', async () => {
    const httpServer = server();

    expect((await request(httpServer).get('/roles/permissions')).status).toBe(401);
    expect(
      (await request(httpServer).get('/roles/permissions').set('Authorization', bearer('cajero')))
        .status,
    ).toBe(403);

    const listed = await request(httpServer)
      .get('/roles/permissions')
      .set('Authorization', bearer('admin'));
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({
      catalog: PERMISSION_CATALOG,
      roles: {
        admin: DEFAULT_ROLE_PERMISSIONS.admin,
        supervisor: DEFAULT_ROLE_PERMISSIONS.supervisor,
        cajero: DEFAULT_ROLE_PERMISSIONS.cajero,
        bodeguero: DEFAULT_ROLE_PERMISSIONS.bodeguero,
      },
    });

    const removeAdminGuard = await request(httpServer)
      .put('/roles/admin/permissions')
      .set('Authorization', bearer('admin'))
      .send({ permissions: ['users:read'] });
    expect(removeAdminGuard.status).toBe(400);

    const created = await request(httpServer)
      .post('/catalog/products')
      .set('Authorization', bearer('admin'))
      .send(productPayload());
    expect(created.status).toBe(201);
    const productId = (created.body as { id: string }).id;

    // Deja a supervisor únicamente con catalog:update (sin create ni delete).
    const updatedRole = await request(httpServer)
      .put('/roles/supervisor/permissions')
      .set('Authorization', bearer('admin'))
      .send({ permissions: ['catalog:read', 'catalog:update'] });
    expect(updatedRole.status).toBe(200);
    expect(updatedRole.body).toEqual({
      role: 'supervisor',
      permissions: ['catalog:read', 'catalog:update'],
    });

    expect(
      (
        await request(httpServer)
          .post('/catalog/products')
          .set('Authorization', bearer('supervisor'))
          .send(productPayload())
      ).status,
    ).toBe(403);
    expect(
      (
        await request(httpServer)
          .patch(`/catalog/products/${productId}`)
          .set('Authorization', bearer('supervisor'))
          .send({ name: 'Actualizado por supervisor' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(httpServer)
          .delete(`/catalog/products/${productId}`)
          .set('Authorization', bearer('supervisor'))
      ).status,
    ).toBe(403);

    // Restaurar permisos por defecto de supervisor para dejar la matriz limpia.
    const restored = await request(httpServer)
      .put('/roles/supervisor/permissions')
      .set('Authorization', bearer('admin'))
      .send({ permissions: [...DEFAULT_ROLE_PERMISSIONS.supervisor] as Permission[] });
    expect(restored.status).toBe(200);
  }, TEST_TIMEOUT);
});
