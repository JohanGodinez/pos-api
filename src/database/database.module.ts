import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export const PG_POOL = Symbol('PG_POOL');
export const DRIZZLE = Symbol('DRIZZLE');

export function createDrizzle(pool: Pool) {
  return drizzle(pool, { schema });
}

export type DrizzleDatabase = ReturnType<typeof createDrizzle>;

/** Transacción de Drizzle: la reciben los servicios que escriben dentro de una operación atómica. */
export type DrizzleTransaction = Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0];

@Injectable()
class PoolLifecycle implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: () => {
        const connectionString = process.env.DATABASE_URL;
        if (!connectionString) {
          throw new Error('Falta la variable de entorno DATABASE_URL');
        }
        return new Pool({ connectionString });
      },
    },
    {
      provide: DRIZZLE,
      useFactory: (pool: Pool) => createDrizzle(pool),
      inject: [PG_POOL],
    },
    PoolLifecycle,
  ],
  exports: [DRIZZLE],
})
export class DatabaseModule {}
