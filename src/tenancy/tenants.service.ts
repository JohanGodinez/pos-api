import { fileURLToPath } from 'node:url';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { asc, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import {
  createDrizzle,
  MASTER_DRIZZLE,
  type MasterDrizzleDatabase,
} from '../database/database.module.js';
import { tenant, type TenantRow } from '../database/master-schema.js';
import { isUniqueViolation } from '../database/pg-errors.js';
import { businessSettings, user, userRole } from '../database/schema.js';
import type { CreateTenantInput, UpdateTenantStatusInput } from './tenancy.schema.js';
import { TenantConnectionManager } from './tenant-connection.manager.js';
import {
  buildTenantDatabaseName,
  isSafeDatabaseName,
  isValidTenantSlug,
} from './tenant-slug.util.js';

const TENANT_MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface TenantDto {
  id: string;
  slug: string;
  name: string;
  dbName: string;
  status: TenantRow['status'];
  createdAt: string;
  updatedAt: string;
}

export interface MigrateAllResult {
  migrated: string[];
  failed: Array<{ slug: string; dbName: string; error: string }>;
}

function toDto(row: TenantRow): TenantDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    dbName: row.dbName,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class TenantsService {
  private readonly logger = new Logger(TenantsService.name);
  private readonly passwordHasher = new PasswordHasher();

  constructor(
    @Optional() @Inject(MASTER_DRIZZLE) private readonly masterDb: MasterDrizzleDatabase | undefined,
    private readonly connectionManager: TenantConnectionManager,
  ) {}

  private requireMasterDb(): MasterDrizzleDatabase {
    if (!this.masterDb) {
      throw new ServiceUnavailableException(
        'El modo multi-tenant no está activo (falta MASTER_DATABASE_URL).',
      );
    }
    return this.masterDb;
  }

  async listTenants(): Promise<TenantDto[]> {
    const master = this.requireMasterDb();
    const rows = await master.select().from(tenant).orderBy(asc(tenant.slug));
    return rows.map(toDto);
  }

  async createTenant(input: CreateTenantInput): Promise<TenantDto> {
    const master = this.requireMasterDb();
    const dbName = buildTenantDatabaseName(input.slug);

    let inserted: TenantRow;
    try {
      const [row] = await master
        .insert(tenant)
        .values({
          slug: input.slug,
          name: input.name,
          dbName,
          status: 'provisioning',
        })
        .returning();
      inserted = row;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una empresa registrada con el slug "${input.slug}".`);
      }
      throw error;
    }

    let dbCreated = false;
    const adminPool = new Pool({
      connectionString: this.connectionManager.buildConnectionString('postgres'),
      max: 1,
    });

    try {
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
      dbCreated = true;

      const tenantPool = new Pool({
        connectionString: this.connectionManager.buildConnectionString(dbName),
        max: 2,
      });

      try {
        const tenantDb = createDrizzle(tenantPool);
        await migrate(tenantDb, { migrationsFolder: TENANT_MIGRATIONS_FOLDER });

        // Configuración inicial del negocio
        await tenantDb
          .insert(businessSettings)
          .values({
            id: 'default',
            businessName: input.businessName ?? input.name,
            currencyCode: input.currencyCode ?? 'USD',
            currencySymbol: input.currencySymbol ?? '$',
            timeZone: input.timeZone ?? 'America/Managua',
            receiptFooter: '¡Gracias por su compra!',
          })
          .onConflictDoNothing();

        // Usuario administrador inicial de esta empresa
        const passwordHash = await this.passwordHasher.hash(input.adminPassword);
        const [createdUser] = await tenantDb
          .insert(user)
          .values({
            email: input.adminEmail.toLowerCase(),
            passwordHash,
            activo: true,
          })
          .returning();

        await tenantDb.insert(userRole).values({
          userId: createdUser.id,
          role: 'admin',
        });
      } finally {
        await tenantPool.end();
      }

      const [activated] = await master
        .update(tenant)
        .set({ status: 'active', updatedAt: new Date() })
        .where(eq(tenant.id, inserted.id))
        .returning();

      await this.connectionManager.registerUserEmail(input.adminEmail, inserted.id);
      this.connectionManager.invalidateTenantCache(input.slug);
      this.logger.log(`Empresa "${input.slug}" aprovisionada en BD "${dbName}".`);
      return toDto(activated);
    } catch (error) {
      this.logger.error(`Error aprovisionando empresa "${input.slug}": ${String(error)}`);
      if (dbCreated) {
        await adminPool
          .query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
          .catch((dropErr: unknown) => {
            this.logger.warn(`No se pudo limpiar la BD "${dbName}": ${String(dropErr)}`);
          });
      }
      await master
        .delete(tenant)
        .where(eq(tenant.id, inserted.id))
        .catch(() => undefined);
      this.connectionManager.invalidateTenantCache(input.slug);
      throw error;
    } finally {
      await adminPool.end();
    }
  }

  /** Registra una base de datos existente en `pos_master` sin recrearla. */
  async registerExistingTenant(input: {
    slug: string;
    name: string;
    dbName: string;
  }): Promise<TenantDto> {
    const master = this.requireMasterDb();
    if (!isValidTenantSlug(input.slug)) {
      throw new BadRequestException(`Slug de empresa inválido: "${input.slug}".`);
    }
    if (!isSafeDatabaseName(input.dbName)) {
      throw new BadRequestException(`Nombre de base de datos inválido: "${input.dbName}".`);
    }

    try {
      const [row] = await master
        .insert(tenant)
        .values({
          slug: input.slug,
          name: input.name,
          dbName: input.dbName,
          status: 'active',
        })
        .returning();
      this.connectionManager.invalidateTenantCache(input.slug);
      return toDto(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          `El slug "${input.slug}" o la BD "${input.dbName}" ya están registrados.`,
        );
      }
      throw error;
    }
  }

  async updateTenantStatus(slug: string, input: UpdateTenantStatusInput): Promise<TenantDto> {
    const master = this.requireMasterDb();
    const [updated] = await master
      .update(tenant)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(tenant.slug, slug))
      .returning();

    if (!updated) {
      throw new NotFoundException(`La empresa "${slug}" no existe.`);
    }

    this.connectionManager.invalidateTenantCache(slug);
    if (input.status === 'suspended') {
      await this.connectionManager.closeTenantPool(updated.dbName);
    }

    return toDto(updated);
  }

  async migrateAllActiveTenants(): Promise<MigrateAllResult> {
    const master = this.requireMasterDb();
    const activeTenants = await master
      .select()
      .from(tenant)
      .where(eq(tenant.status, 'active'))
      .orderBy(asc(tenant.slug));

    const migrated: string[] = [];
    const failed: MigrateAllResult['failed'] = [];

    for (const row of activeTenants) {
      const pool = new Pool({
        connectionString: this.connectionManager.buildConnectionString(row.dbName),
        max: 1,
      });
      try {
        await migrate(createDrizzle(pool), { migrationsFolder: TENANT_MIGRATIONS_FOLDER });
        migrated.push(row.slug);
      } catch (error) {
        failed.push({
          slug: row.slug,
          dbName: row.dbName,
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        await pool.end();
      }
    }

    return { migrated, failed };
  }
}
