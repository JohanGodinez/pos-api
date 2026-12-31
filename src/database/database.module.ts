import { Global, Inject, Injectable, Module, Optional, type OnApplicationShutdown } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getCurrentTenantDb } from '../tenancy/tenant-context.js';
import * as masterSchema from './master-schema.js';
import * as schema from './schema.js';

export const PG_POOL = Symbol('PG_POOL');
export const DRIZZLE = Symbol('DRIZZLE');
export const MASTER_PG_POOL = Symbol('MASTER_PG_POOL');
export const MASTER_DRIZZLE = Symbol('MASTER_DRIZZLE');

export function createDrizzle(pool: Pool) {
  return drizzle(pool, { schema });
}

export function createMasterDrizzle(pool: Pool) {
  return drizzle(pool, { schema: masterSchema });
}

export type DrizzleDatabase = ReturnType<typeof createDrizzle>;
export type MasterDrizzleDatabase = ReturnType<typeof createMasterDrizzle>;

/** Transacción de Drizzle: la reciben los servicios que escriben dentro de una operación atómica. */
export type DrizzleTransaction = Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0];

const IGNORED_PROXY_PROPS = new Set<string | symbol>([
  'then',
  'catch',
  'finally',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'toJSON',
  'onModuleInit',
  'onApplicationBootstrap',
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown',
]);

function createTenantAwareDrizzleProxy(defaultDb?: DrizzleDatabase): DrizzleDatabase {
  const resolveTarget = (): DrizzleDatabase => {
    const tenantDb = getCurrentTenantDb();
    if (tenantDb) {
      return tenantDb;
    }
    if (defaultDb) {
      return defaultDb;
    }
    throw new Error('No hay contexto de empresa activo para ejecutar la consulta.');
  };

  return new Proxy({} as DrizzleDatabase, {
    get(_target, prop, _receiver) {
      if (typeof prop === 'symbol' || IGNORED_PROXY_PROPS.has(prop)) {
        return undefined;
      }
      const db = resolveTarget();
      const value = Reflect.get(db, prop, db);
      return typeof value === 'function' ? value.bind(db) : value;
    },
    has(_target, prop) {
      return prop in resolveTarget();
    },
    ownKeys() {
      return Reflect.ownKeys(resolveTarget());
    },
    getOwnPropertyDescriptor(_target, prop) {
      return Reflect.getOwnPropertyDescriptor(resolveTarget(), prop);
    },
  });
}

@Injectable()
class PoolLifecycle implements OnApplicationShutdown {
  constructor(
    @Optional() @Inject(PG_POOL) private readonly pool?: Pool,
    @Optional() @Inject(MASTER_PG_POOL) private readonly masterPool?: Pool,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.pool?.end(), this.masterPool?.end()]);
  }
}

@Global()
@Module({
  providers: [
    {
      provide: MASTER_PG_POOL,
      useFactory: () => {
        const masterUrl = process.env.MASTER_DATABASE_URL?.trim();
        if (!masterUrl) {
          return undefined;
        }
        return new Pool({ connectionString: masterUrl, max: 10 });
      },
    },
    {
      provide: MASTER_DRIZZLE,
      useFactory: (masterPool?: Pool) => (masterPool ? createMasterDrizzle(masterPool) : undefined),
      inject: [{ token: MASTER_PG_POOL, optional: true }],
    },
    {
      provide: PG_POOL,
      useFactory: () => {
        const connectionString = process.env.DATABASE_URL?.trim();
        if (!connectionString) {
          if (process.env.MASTER_DATABASE_URL?.trim()) {
            return undefined;
          }
          throw new Error('Falta la variable de entorno DATABASE_URL o MASTER_DATABASE_URL');
        }
        return new Pool({ connectionString });
      },
    },
    {
      provide: DRIZZLE,
      useFactory: (pool?: Pool) => {
        const defaultDb = pool ? createDrizzle(pool) : undefined;
        return createTenantAwareDrizzleProxy(defaultDb);
      },
      inject: [{ token: PG_POOL, optional: true }],
    },
    PoolLifecycle,
  ],
  exports: [DRIZZLE, MASTER_DRIZZLE],
})
export class DatabaseModule {}
