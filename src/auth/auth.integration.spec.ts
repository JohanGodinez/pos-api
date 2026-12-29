import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { DRIZZLE, DatabaseModule, type DrizzleDatabase } from '../database/database.module.js';
import { user } from '../database/schema.js';
import { AuthModule } from './auth.module.js';
import type { AuthUser } from './auth.types.js';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions.js';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/**
 * Pruebas de integración del login contra un PostgreSQL real: se crea una base
 * temporal, se aplican las migraciones de `drizzle/` y se levanta el módulo de
 * autenticación con la misma pila que producción (DatabaseModule + AuthModule).
 */

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const BOOTSTRAP_TIMEOUT = 120_000;
const TEST_TIMEOUT = 60_000;
const PASSWORD = 'Contraseña-de-pruebas-1';

/** URL de conexión a la base indicada, reutilizando credenciales y host del entorno. */
function connectionString(database: string): string {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv');
  url.pathname = `/${database}`;
  return url.toString();
}

describe('Autenticación (integración con PostgreSQL)', () => {
  let databaseName = '';
  let previousDatabaseUrl: string | undefined;
  let previousSeedEmail: string | undefined;
  let previousSeedPassword: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  let db: DrizzleDatabase;
  let fixture: AuthUser;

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

    // Sin seed: el usuario de la prueba se crea aquí y es el único de la base.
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

    // El hash lo produce el `PasswordHasher` real del módulo (scrypt).
    const hasher = app.get(PasswordHasher);
    const repository = app.get<UserRepository>(USER_REPOSITORY);
    fixture = await repository.create({
      email: `caja-${randomUUID().slice(0, 8)}@tpv.local`,
      passwordHash: await hasher.hash(PASSWORD),
      role: 'admin',
    });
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

  async function login(): Promise<string> {
    const response = await request(server()).post('/auth/login').send({ email: fixture.email, password: PASSWORD });
    expect(response.status).toBe(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  it('inicia sesión con credenciales válidas y devuelve un access token', async () => {
    const response = await request(server()).post('/auth/login').send({ email: fixture.email, password: PASSWORD });

    expect(response.status).toBe(200);
    const body = response.body as { accessToken?: unknown };
    expect(typeof body.accessToken).toBe('string');
    expect(String(body.accessToken).length).toBeGreaterThan(0);
  }, TEST_TIMEOUT);

  it('GET /auth/me con el token del login devuelve el usuario con sus roles y permisos', async () => {
    const accessToken = await login();

    const response = await request(server()).get('/auth/me').set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: fixture.id,
      email: fixture.email,
      roles: ['admin'],
      permissions: DEFAULT_ROLE_PERMISSIONS.admin,
    });
  }, TEST_TIMEOUT);

  it('GET /auth/me sin token responde 401', async () => {
    const response = await request(server()).get('/auth/me');

    expect(response.status).toBe(401);
  }, TEST_TIMEOUT);

  it('guarda la contraseña como hash scrypt, nunca en claro', async () => {
    const [row] = await db.select().from(user).where(eq(user.email, fixture.email));

    expect(row).toBeDefined();
    expect(row.passwordHash).not.toBe(PASSWORD);
    expect(row.passwordHash).not.toContain(PASSWORD);
    expect(row.passwordHash.startsWith('$scrypt$')).toBe(true);
  }, TEST_TIMEOUT);
});
