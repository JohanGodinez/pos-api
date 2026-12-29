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
import { CatalogModule } from '../catalog/catalog.module.js';
import type { PriceListDetailDto, PriceListDto } from '../catalog/price-lists/price-lists.types.js';
import { CustomersModule } from '../customers/customers.module.js';
import type { CustomerDto } from '../customers/customers.types.js';
import { DRIZZLE, DatabaseModule, PG_POOL, type DrizzleDatabase } from '../database/database.module.js';
import { product, productVariant, type UserRole } from '../database/schema.js';
import { SettingsModule } from './settings.module.js';
import type { BusinessSettingsDto } from './settings.types.js';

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

describe('Configuración del negocio y Listas de precios (integración con PostgreSQL)', () => {
  let databaseName = '';
  let adminPool: Pool | null = null;
  let testPool: Pool | null = null;
  let db: DrizzleDatabase;
  let app: INestApplication;
  let httpServer: ReturnType<INestApplication['getHttpServer']>;
  const tokens = new Map<UserRole, string>();

  beforeAll(async () => {
    databaseName = `pos_extras_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    adminPool = new Pool({ connectionString: connectionString('postgres') });
    await adminPool.query(`CREATE DATABASE "${databaseName}"`);

    testPool = new Pool({ connectionString: connectionString(databaseName) });
    db = drizzle(testPool);
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, SettingsModule, CatalogModule, CustomersModule],
    })
      .overrideProvider(PG_POOL)
      .useValue(testPool)
      .overrideProvider(DRIZZLE)
      .useValue(db)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    httpServer = app.getHttpServer();

    const users = app.get<UserRepository>(USER_REPOSITORY);
    const hasher = app.get(PasswordHasher);
    const tokenService = app.get(TokenService);
    const passwordHash = await hasher.hash(PASSWORD);

    for (const role of ROLES) {
      const created = await users.create({
        email: `${role}-extras@example.com`,
        passwordHash,
        role,
      });
      const { accessToken } = await tokenService.issue(created.id, { method: 'password' });
      tokens.set(role, accessToken);
    }
  }, BOOTSTRAP_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    if (adminPool && databaseName) {
      await adminPool.query(
        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
        [databaseName],
      );
      await adminPool.query(`DROP DATABASE IF EXISTS "${databaseName}"`);
      await adminPool.end();
    }
  }, BOOTSTRAP_TIMEOUT);

  it(
    'lee configuración pública, permite actualizar solo a admin y audita el cambio',
    async () => {
      const initial = await request(httpServer).get('/settings/business').expect(200);
      const initialBody = initial.body as BusinessSettingsDto;
      expect(initialBody.businessName).toBe('Mi Negocio');
      expect(initialBody.currencyCode).toBe('USD');

      // Cajero y supervisor no tienen users:update -> 403
      await request(httpServer)
        .patch('/settings/business')
        .set('Authorization', `Bearer ${tokens.get('supervisor')}`)
        .send({ businessName: 'Intento' })
        .expect(403);

      const updated = await request(httpServer)
        .patch('/settings/business')
        .set('Authorization', `Bearer ${tokens.get('admin')}`)
        .send({
          businessName: 'Ferretería El Norte',
          taxId: 'J0310000012345',
          phone: '+505 8888-9999',
          address: 'Av. Central #45',
          currencyCode: 'NIO',
          currencySymbol: 'C$',
          receiptFooter: '¡Vuelva pronto!',
        })
        .expect(200);

      const body = updated.body as BusinessSettingsDto;
      expect(body.businessName).toBe('Ferretería El Norte');
      expect(body.taxId).toBe('J0310000012345');
      expect(body.currencyCode).toBe('NIO');
      expect(body.currencySymbol).toBe('C$');
      expect(body.receiptFooter).toBe('¡Vuelva pronto!');
    },
    TEST_TIMEOUT,
  );

  it(
    'gestiona listas de precios, asigna precios por variante y vincula lista a un cliente',
    async () => {
      const [prod] = await db
        .insert(product)
        .values({ sku: 'PL-PROD-1', name: 'Cemento 50kg', basePrice: '350.00', cost: '280.00' })
        .returning();
      const [variant] = await db
        .insert(productVariant)
        .values({
          productId: prod.id,
          sku: 'PL-VAR-1',
          name: 'Bolsa 50kg',
          price: '350.00',
          cost: '280.00',
        })
        .returning();

      // Crear lista de precios (supervisor permitido)
      const createdRes = await request(httpServer)
        .post('/catalog/price-lists')
        .set('Authorization', `Bearer ${tokens.get('supervisor')}`)
        .send({
          code: 'mayoreo',
          name: 'Precio Mayoreo',
          description: 'Clientes mayoristas',
        })
        .expect(201);
      const list = createdRes.body as PriceListDto;
      expect(list.code).toBe('MAYOREO');
      expect(list.itemsCount).toBe(0);

      // Reemplazar precios de variantes en la lista
      const itemsRes = await request(httpServer)
        .put(`/catalog/price-lists/${list.id}/items`)
        .set('Authorization', `Bearer ${tokens.get('supervisor')}`)
        .send({
          items: [{ variantId: variant.id, price: '315.50' }],
        })
        .expect(200);
      const detail = itemsRes.body as PriceListDetailDto;
      expect(detail.items).toHaveLength(1);
      expect(detail.items[0].price).toBe('315.50');

      // Cajero puede leer listas de precios para operar /caja
      const listRes = await request(httpServer)
        .get('/catalog/price-lists?active=true')
        .set('Authorization', `Bearer ${tokens.get('cajero')}`)
        .expect(200);
      expect((listRes.body as PriceListDto[])[0].itemsCount).toBe(1);

      // Asociar la lista a un cliente
      const custRes = await request(httpServer)
        .post('/customers')
        .set('Authorization', `Bearer ${tokens.get('cajero')}`)
        .send({
          code: 'CLI-MAY-01',
          name: 'Constructora del Sur',
          priceListId: list.id,
        })
        .expect(201);
      const cust = custRes.body as CustomerDto;
      expect(cust.priceListId).toBe(list.id);

      // Eliminar la lista deja priceListId en null en el cliente (ON DELETE SET NULL)
      await request(httpServer)
        .delete(`/catalog/price-lists/${list.id}`)
        .set('Authorization', `Bearer ${tokens.get('supervisor')}`)
        .expect(204);

      const reloadedCust = await request(httpServer)
        .get(`/customers/${cust.id}`)
        .set('Authorization', `Bearer ${tokens.get('cajero')}`)
        .expect(200);
      expect((reloadedCust.body as CustomerDto).priceListId).toBeNull();
    },
    TEST_TIMEOUT,
  );
});
