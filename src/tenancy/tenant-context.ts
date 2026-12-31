import { AsyncLocalStorage } from 'node:async_hooks';
import type { DrizzleDatabase } from '../database/database.module.js';
import type { TenantRow } from '../database/master-schema.js';

export interface TenantRequestContext {
  tenant: TenantRow;
  db: DrizzleDatabase;
}

const tenantStorage = new AsyncLocalStorage<TenantRequestContext>();

/** Ejecuta `fn` dentro del contexto de base de datos de una empresa específica. */
export function runWithTenantContext<T>(context: TenantRequestContext, fn: () => T): T {
  return tenantStorage.run(context, fn);
}

/** Devuelve el contexto activo de la petición actual, o `undefined` fuera de contexto multi-tenant. */
export function getTenantContext(): TenantRequestContext | undefined {
  return tenantStorage.getStore();
}

/** Devuelve el registro de la empresa activa en la petición actual, si existe. */
export function getCurrentTenant(): TenantRow | undefined {
  return tenantStorage.getStore()?.tenant;
}

/** Devuelve la instancia Drizzle de la empresa activa en la petición actual, si existe. */
export function getCurrentTenantDb(): DrizzleDatabase | undefined {
  return tenantStorage.getStore()?.db;
}
