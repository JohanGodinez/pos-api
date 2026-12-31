import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../app.module.js';

const MASTER_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle-master', import.meta.url));
const BOOTSTRAP_TIMEOUT = 120_000;
const TEST_TIMEOUT = 60_000;

function connectionString(database: string): string {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv');
  url.pathname = `/${database}`;
  return url.toString();
}

describe('Multi-tenant por base de datos (integración con PostgreSQL)', () => {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 8);
  const masterDbName = `pos_master_test_${suffix}`;
  const slugA = `t-a-${suffix}`;
  const slugB = `t-b-${suffix}`;
  const platformKey = `test-platform-key-${suffix}`;

  let previousMasterUrl: string | undefined;
  let previousBaseUrl: string | undefined;
  let previousPlatformKey: string | undefined;
  let previousBaseDomain: string | undefined;
  let adminPool: Pool | undefined;
  let app: INestApplication | undefined;
  const createdTenantDbs: string[] = [];

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: connectionString('postgres') });
    await adminPool.query(`CREATE DATABASE "${masterDbName}"`);

    const masterMigrationPool = new Pool({ connectionString: connectionString(masterDbName) });
    try {
      await migrate(drizzle(masterMigrationPool), { migrationsFolder: MASTER_MIGRATIONS_FOLDER });
    } finally {
      await masterMigrationPool.end();
    }

    previousMasterUrl = process.env.MASTER_DATABASE_URL;
    previousBaseUrl = process.env.TENANT_DB_BASE_URL;
    previousPlatformKey = process.env.PLATFORM_API_KEY;
    previousBaseDomain = process.env.BASE_DOMAIN;

    process.env.MASTER_DATABASE_URL = connectionString(masterDbName);
    process.env.TENANT_DB_BASE_URL = connectionString('postgres');
    process.env.PLATFORM_API_KEY = platformKey;
    process.env.BASE_DOMAIN = 'mitpv.test';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
  }, BOOTSTRAP_TIMEOUT);

  afterAll(async () => {
    if (app) {
      await app.close();
    }

    if (previousMasterUrl === undefined) delete process.env.MASTER_DATABASE_URL;
    else process.env.MASTER_DATABASE_URL = previousMasterUrl;

    if (previousBaseUrl === undefined) delete process.env.TENANT_DB_BASE_URL;
    else process.env.TENANT_DB_BASE_URL = previousBaseUrl;

    if (previousPlatformKey === undefined) delete process.env.PLATFORM_API_KEY;
    else process.env.PLATFORM_API_KEY = previousPlatformKey;

    if (previousBaseDomain === undefined) delete process.env.BASE_DOMAIN;
    else process.env.BASE_DOMAIN = previousBaseDomain;

    if (adminPool) {
      for (const dbName of createdTenantDbs) {
        await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      }
      await adminPool.query(`DROP DATABASE IF EXISTS "${masterDbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end();
    }
  }, BOOTSTRAP_TIMEOUT);

  it(
    'aprovisiona dos empresas, aísla datos y JWT entre ellas, resuelve subdominio y permite suspender',
    async () => {
      const server = app!.getHttpServer();

      // 1. Plataforma exige X-Platform-Key
      await request(server).get('/platform/tenants').expect(401);

      // 2. Aprovisionar empresa A y empresa B
      const resA = await request(server)
        .post('/platform/tenants')
        .set('X-Platform-Key', platformKey)
        .send({
          slug: slugA,
          name: 'Abarrotes Alfa',
          adminEmail: 'admin@alfa.test',
          adminPassword: 'PasswordAlfa123!',
          currencyCode: 'NIO',
          currencySymbol: 'C$',
        })
        .expect(201);
      createdTenantDbs.push(resA.body.dbName);
      expect(resA.body.status).toBe('active');

      const resB = await request(server)
        .post('/platform/tenants')
        .set('X-Platform-Key', platformKey)
        .send({
          slug: slugB,
          name: 'Ferretería Beta',
          adminEmail: 'admin@beta.test',
          adminPassword: 'PasswordBeta123!',
          currencyCode: 'USD',
          currencySymbol: '$',
        })
        .expect(201);
      createdTenantDbs.push(resB.body.dbName);
      expect(resB.body.status).toBe('active');

      // 3. Sin tenant en una ruta operativa -> 400
      await request(server).get('/settings/business').expect(400);

      // 4. Auto-descubrimiento en login solo con correo y contraseña (sin header ni subdominio)
      const autoLoginA = await request(server)
        .post('/auth/login')
        .send({ email: 'admin@alfa.test', password: 'PasswordAlfa123!' })
        .expect(200);
      expect(autoLoginA.body.tenant).toEqual({ slug: slugA, name: 'Abarrotes Alfa' });
      const tokenA = autoLoginA.body.accessToken as string;

      // 4b. Login en Empresa B por subdominio Host
      const loginB = await request(server)
        .post('/auth/login')
        .set('Host', `${slugB}.mitpv.test`)
        .send({ email: 'admin@beta.test', password: 'PasswordBeta123!' })
        .expect(200);
      expect(loginB.body.tenant).toEqual({ slug: slugB, name: 'Ferretería Beta' });
      const tokenB = loginB.body.accessToken as string;

      // 4c. Usuario compartido en ambas empresas -> devuelve selector de empresas al autenticar sin tenant
      await request(server)
        .post('/users')
        .set('X-Tenant-Slug', slugA)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ email: 'shared@multi.test', password: 'SharedPassword123!', roles: ['cajero'] })
        .expect(201);
      await request(server)
        .post('/users')
        .set('X-Tenant-Slug', slugB)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ email: 'shared@multi.test', password: 'SharedPassword123!', roles: ['cajero'] })
        .expect(201);

      const multiChoice = await request(server)
        .post('/auth/login')
        .send({ email: 'shared@multi.test', password: 'SharedPassword123!' })
        .expect(200);
      expect(multiChoice.body.requiresTenantSelection).toBe(true);
      expect(multiChoice.body.tenants).toEqual([
        { slug: slugA, name: 'Abarrotes Alfa' },
        { slug: slugB, name: 'Ferretería Beta' },
      ]);

      // 5. Verificar aislamiento de settings
      const settingsA = await request(server)
        .get('/settings/business')
        .set('X-Tenant-Slug', slugA)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(settingsA.body.businessName).toBe('Abarrotes Alfa');
      expect(settingsA.body.currencyCode).toBe('NIO');

      const settingsB = await request(server)
        .get('/settings/business')
        .set('Host', `${slugB}.mitpv.test`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(settingsB.body.businessName).toBe('Ferretería Beta');
      expect(settingsB.body.currencyCode).toBe('USD');

      // 6. Token de Empresa A NO puede usarse contra Empresa B (401)
      await request(server)
        .get('/auth/me')
        .set('X-Tenant-Slug', slugB)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(401);

      // 7. Crear almacén en A y verificar que B no lo ve
      await request(server)
        .post('/inventory/warehouses')
        .set('X-Tenant-Slug', slugA)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ code: 'BOD-ALFA', name: 'Bodega Alfa', active: true })
        .expect(201);

      const whB = await request(server)
        .get('/inventory/warehouses')
        .set('X-Tenant-Slug', slugB)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);
      expect(whB.body).toEqual([]);

      // 8. Suspender empresa B -> 403
      await request(server)
        .patch(`/platform/tenants/${slugB}/status`)
        .set('X-Platform-Key', platformKey)
        .send({ status: 'suspended' })
        .expect(200);

      await request(server)
        .get('/auth/me')
        .set('X-Tenant-Slug', slugB)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(403);
    },
    TEST_TIMEOUT,
  );
});
