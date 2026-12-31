import { Inject, Injectable, Logger, Optional, type OnApplicationShutdown } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { Pool } from 'pg';
import {
  createDrizzle,
  MASTER_DRIZZLE,
  type DrizzleDatabase,
  type MasterDrizzleDatabase,
} from '../database/database.module.js';
import { tenant, tenantUserLookup, type TenantRow } from '../database/master-schema.js';

interface CachedPoolEntry {
  pool: Pool;
  db: DrizzleDatabase;
  lastUsedAt: number;
}

interface CachedTenantMeta {
  row: TenantRow | null;
  expiresAt: number;
}

const TENANT_CACHE_TTL_MS = 30_000;

/**
 * Administra los pools de conexión PostgreSQL por empresa (caché LRU) y una
 * caché corta de metadatos de `pos_master.tenant` para evitar consultas
 * repetidas en cada petición HTTP.
 */
@Injectable()
export class TenantConnectionManager implements OnApplicationShutdown {
  private readonly logger = new Logger(TenantConnectionManager.name);
  private readonly pools = new Map<string, CachedPoolEntry>();
  private readonly tenantCache = new Map<string, CachedTenantMeta>();
  private readonly maxPools: number;
  private readonly maxConnectionsPerPool: number;

  constructor(
    @Optional() @Inject(MASTER_DRIZZLE) private readonly masterDb?: MasterDrizzleDatabase,
  ) {
    this.maxPools = Math.max(2, Number(process.env.TENANT_MAX_POOLS ?? 50) || 50);
    this.maxConnectionsPerPool = Math.max(1, Number(process.env.TENANT_POOL_MAX ?? 5) || 5);
  }

  /** Construye la URL de conexión para una BD específica reutilizando el host/credenciales base. */
  buildConnectionString(dbName: string): string {
    const base =
      process.env.TENANT_DB_BASE_URL?.trim() ||
      process.env.MASTER_DATABASE_URL?.trim() ||
      process.env.DATABASE_URL?.trim();

    if (!base) {
      throw new Error('Falta TENANT_DB_BASE_URL o MASTER_DATABASE_URL para conectar con la BD de la empresa.');
    }

    const url = new URL(base);
    url.pathname = `/${dbName}`;
    return url.toString();
  }

  /** Busca un tenant por slug en `pos_master` (con caché de 30s). */
  async findTenantBySlug(slug: string): Promise<TenantRow | null> {
    if (!this.masterDb) {
      return null;
    }

    const now = Date.now();
    const cached = this.tenantCache.get(slug);
    if (cached && cached.expiresAt > now) {
      return cached.row;
    }

    const [row] = await this.masterDb.select().from(tenant).where(eq(tenant.slug, slug));
    const found = row ?? null;
    this.tenantCache.set(slug, { row: found, expiresAt: now + TENANT_CACHE_TTL_MS });
    return found;
  }

  /** Invalida la caché de metadatos de un tenant (al crear, activar o suspender). */
  invalidateTenantCache(slug: string): void {
    this.tenantCache.delete(slug);
  }

  /** Registra un correo activo en el índice de descubrimiento de `pos_master`. */
  async registerUserEmail(email: string, tenantId: string): Promise<void> {
    if (!this.masterDb) return;
    const normalized = email.trim().toLowerCase();
    if (!normalized) return;
    await this.masterDb
      .insert(tenantUserLookup)
      .values({ email: normalized, tenantId })
      .onConflictDoNothing();
  }

  /** Elimina un correo del índice de descubrimiento al desactivar un usuario. */
  async unregisterUserEmail(email: string, tenantId: string): Promise<void> {
    if (!this.masterDb) return;
    const normalized = email.trim().toLowerCase();
    if (!normalized) return;
    await this.masterDb
      .delete(tenantUserLookup)
      .where(
        and(eq(tenantUserLookup.email, normalized), eq(tenantUserLookup.tenantId, tenantId)),
      );
  }

  /** Busca todas las empresas activas asociadas a un correo electrónico. */
  async findActiveTenantsByEmail(email: string): Promise<TenantRow[]> {
    if (!this.masterDb) return [];
    const normalized = email.trim().toLowerCase();
    if (!normalized) return [];

    const rows = await this.masterDb
      .select({ tenant })
      .from(tenantUserLookup)
      .innerJoin(tenant, eq(tenantUserLookup.tenantId, tenant.id))
      .where(and(eq(tenantUserLookup.email, normalized), eq(tenant.status, 'active')))
      .orderBy(asc(tenant.name));

    return rows.map((row) => row.tenant);
  }

  /** Obtiene (o crea) la instancia Drizzle asociada a la BD de una empresa. */
  getTenantDb(dbName: string): DrizzleDatabase {
    const existing = this.pools.get(dbName);
    if (existing) {
      existing.lastUsedAt = Date.now();
      return existing.db;
    }

    this.evictIfNeeded();

    const pool = new Pool({
      connectionString: this.buildConnectionString(dbName),
      max: this.maxConnectionsPerPool,
      idleTimeoutMillis: 30_000,
    });
    const db = createDrizzle(pool);
    this.pools.set(dbName, { pool, db, lastUsedAt: Date.now() });
    return db;
  }

  /** Cierra y elimina el pool activo de una empresa (p. ej. al suspenderla). */
  async closeTenantPool(dbName: string): Promise<void> {
    const entry = this.pools.get(dbName);
    if (!entry) return;
    this.pools.delete(dbName);
    await entry.pool.end().catch((err: unknown) => {
      this.logger.warn(`Error cerrando pool de ${dbName}: ${String(err)}`);
    });
  }

  private evictIfNeeded(): void {
    if (this.pools.size < this.maxPools) return;

    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [key, entry] of this.pools) {
      if (entry.lastUsedAt < oldestTime) {
        oldestTime = entry.lastUsedAt;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      const evicted = this.pools.get(oldestKey);
      this.pools.delete(oldestKey);
      if (evicted) {
        void evicted.pool.end().catch((err: unknown) => {
          this.logger.warn(`Error cerrando pool evictado ${oldestKey}: ${String(err)}`);
        });
      }
    }
  }

  async onApplicationShutdown(): Promise<void> {
    const entries = [...this.pools.values()];
    this.pools.clear();
    this.tenantCache.clear();
    await Promise.allSettled(entries.map((entry) => entry.pool.end()));
  }
}
