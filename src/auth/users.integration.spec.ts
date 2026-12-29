import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { DRIZZLE, DatabaseModule, type DrizzleDatabase } from '../database/database.module.js';
import { user, type UserRole } from '../database/schema.js';
import { AuthModule } from './auth.module.js';
import type { UserSummary } from './auth.types.js';
import { DEFAULT_ROLE_PERMISSIONS, sortPermissions, type Permission } from './permissions.js';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/**
 * Pruebas de integración de la gestión de usuarios (/users) contra un
 * PostgreSQL real con la misma pila que producción (DatabaseModule + AuthModule).
 */

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const BOOTSTRAP_TIMEOUT = 120_000;
const TEST_TIMEOUT = 60_000;
const PASSWORD = 'Contraseña-de-pruebas-1';
const ROLES: readonly UserRole[] = ['admin', 'supervisor', 'cajero', 'bodeguero'];

function connectionString(database: string): string {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv');
  url.pathname = `/${database}`;
  return url.toString();
}

describe('Usuarios /users (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let previousSeedEmail: string | undefined;
  let previousSeedPassword: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  let adminId = '';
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
      imports: [DatabaseModule, AuthModule],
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
      if (role === 'admin') {
        adminId = created.id;
      }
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

  it('responde 401 sin token en GET, POST y PATCH /users', async () => {
    const httpServer = server();

    expect((await request(httpServer).get('/users')).status).toBe(401);
    expect((await request(httpServer).post('/users').send({})).status).toBe(401);
    expect((await request(httpServer).patch(`/users/${randomUUID()}`).send({ activo: false })).status).toBe(
      401,
    );
  }, TEST_TIMEOUT);

  it('responde 403 a cajero, bodeguero y supervisor en /users', async () => {
    const httpServer = server();

    for (const role of ['cajero', 'bodeguero', 'supervisor'] as const) {
      expect((await request(httpServer).get('/users').set('Authorization', bearer(role))).status).toBe(403);
      expect(
        (
          await request(httpServer)
            .post('/users')
            .set('Authorization', bearer(role))
            .send({ email: `no-${role}@tpv.local`, password: PASSWORD, roles: ['cajero'] })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(httpServer)
            .patch(`/users/${adminId}`)
            .set('Authorization', bearer(role))
            .send({ activo: false })
        ).status,
      ).toBe(403);
    }
  }, TEST_TIMEOUT);

  it('lista los usuarios para admin sin devolver passwordHash', async () => {
    const response = await request(server()).get('/users').set('Authorization', bearer('admin'));

    expect(response.status).toBe(200);
    const body = response.body as UserSummary[];
    expect(body.length).toBeGreaterThanOrEqual(4);
    for (const item of body) {
      expect(item).not.toHaveProperty('passwordHash');
      expect(typeof item.id).toBe('string');
      expect(typeof item.email).toBe('string');
      expect(typeof item.activo).toBe('boolean');
      expect(Array.isArray(item.roles)).toBe(true);
      expect(typeof item.createdAt).toBe('string');
    }
  }, TEST_TIMEOUT);

  it('crea un usuario con roles múltiples, normaliza email, hashea password y rechaza duplicado con 409', async () => {
    const httpServer = server();
    const rawEmail = `  Nuevo-${randomUUID().slice(0, 8)}@TPV.Local  `;
    const normalizedEmail = rawEmail.trim().toLowerCase();

    const created = await request(httpServer)
      .post('/users')
      .set('Authorization', bearer('admin'))
      .send({ email: rawEmail, password: PASSWORD, roles: ['supervisor', 'cajero'] });

    expect(created.status).toBe(201);
    const userBody = created.body as UserSummary;
    expect(userBody.email).toBe(normalizedEmail);
    expect(userBody.activo).toBe(true);
    expect(userBody.roles).toEqual(['cajero', 'supervisor']);
    expect(userBody).not.toHaveProperty('passwordHash');

    const [row] = await db.select().from(user).where(eq(user.id, userBody.id));
    expect(row?.passwordHash.startsWith('$scrypt$')).toBe(true);
    expect(row?.passwordHash).not.toContain(PASSWORD);

    const duplicated = await request(httpServer)
      .post('/users')
      .set('Authorization', bearer('admin'))
      .send({ email: normalizedEmail.toUpperCase(), password: PASSWORD, roles: ['cajero'] });
    expect(duplicated.status).toBe(409);
  }, TEST_TIMEOUT);

  it('actualiza roles, contraseña y estado con efecto inmediato en autenticación', async () => {
    const httpServer = server();
    const email = `operador-${randomUUID().slice(0, 8)}@tpv.local`;
    const newPassword = 'Nueva-contraseña-segura-2';

    const created = await request(httpServer)
      .post('/users')
      .set('Authorization', bearer('admin'))
      .send({ email, password: PASSWORD, roles: ['cajero'] });
    expect(created.status).toBe(201);
    const userId = (created.body as UserSummary).id;

    const firstLogin = await request(httpServer).post('/auth/login').send({ email, password: PASSWORD });
    expect(firstLogin.status).toBe(200);
    const token = (firstLogin.body as { accessToken: string }).accessToken;

    const updatedRoles = await request(httpServer)
      .patch(`/users/${userId}`)
      .set('Authorization', bearer('admin'))
      .send({ roles: ['bodeguero', 'supervisor'] });
    expect(updatedRoles.status).toBe(200);
    expect((updatedRoles.body as UserSummary).roles).toEqual(['bodeguero', 'supervisor']);

    const meAfterRoles = await request(httpServer).get('/auth/me').set('Authorization', `Bearer ${token}`);
    expect(meAfterRoles.status).toBe(200);
    const meBody = meAfterRoles.body as { roles: UserRole[]; permissions: Permission[] };
    expect(meBody.roles).toEqual(['bodeguero', 'supervisor']);
    expect(meBody.permissions).toEqual(
      sortPermissions([
        ...DEFAULT_ROLE_PERMISSIONS.bodeguero,
        ...DEFAULT_ROLE_PERMISSIONS.supervisor,
      ]),
    );

    const resetPassword = await request(httpServer)
      .patch(`/users/${userId}`)
      .set('Authorization', bearer('admin'))
      .send({ password: newPassword });
    expect(resetPassword.status).toBe(200);

    expect((await request(httpServer).post('/auth/login').send({ email, password: PASSWORD })).status).toBe(
      401,
    );
    expect(
      (await request(httpServer).post('/auth/login').send({ email, password: newPassword })).status,
    ).toBe(200);

    const deactivated = await request(httpServer)
      .patch(`/users/${userId}`)
      .set('Authorization', bearer('admin'))
      .send({ activo: false });
    expect(deactivated.status).toBe(200);
    expect((deactivated.body as UserSummary).activo).toBe(false);

    expect(
      (await request(httpServer).get('/auth/me').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401);
    expect(
      (await request(httpServer).post('/auth/login').send({ email, password: newPassword })).status,
    ).toBe(401);
  }, TEST_TIMEOUT);

  it('impide que el admin se desactive o se quite su rol admin y devuelve 404/400 en casos inválidos', async () => {
    const httpServer = server();

    expect(
      (
        await request(httpServer)
          .patch(`/users/${adminId}`)
          .set('Authorization', bearer('admin'))
          .send({ activo: false })
      ).status,
    ).toBe(400);

    expect(
      (
        await request(httpServer)
          .patch(`/users/${adminId}`)
          .set('Authorization', bearer('admin'))
          .send({ roles: ['supervisor'] })
      ).status,
    ).toBe(400);

    expect(
      (
        await request(httpServer)
          .patch(`/users/${randomUUID()}`)
          .set('Authorization', bearer('admin'))
          .send({ activo: false })
      ).status,
    ).toBe(404);

    expect(
      (
        await request(httpServer)
          .patch('/users/no-es-uuid')
          .set('Authorization', bearer('admin'))
          .send({ activo: false })
      ).status,
    ).toBe(400);
  }, TEST_TIMEOUT);
});
