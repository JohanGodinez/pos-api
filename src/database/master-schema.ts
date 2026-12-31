import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export type TenantStatus = 'provisioning' | 'active' | 'suspended';

/**
 * Catálogo maestro de empresas (tenants) en `pos_master`.
 * Cada empresa apunta a su propia base de datos PostgreSQL aislada (`db_name`).
 */
export const tenant = pgTable(
  'tenant',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    dbName: text('db_name').notNull(),
    status: text('status').$type<TenantStatus>().notNull().default('provisioning'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('tenant_slug_unique').on(t.slug),
    uniqueIndex('tenant_db_name_unique').on(t.dbName),
    check('tenant_status_valid', sql`status IN ('provisioning', 'active', 'suspended')`),
  ],
);

/**
 * Índice ligero de correos por empresa para permitir login solo con correo y
 * contraseña (auto-detección de empresa sin pedir código de empresa al usuario).
 */
export const tenantUserLookup = pgTable(
  'tenant_user_lookup',
  {
    email: text('email').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.email, t.tenantId] }),
    index('tenant_user_lookup_email_idx').on(t.email),
  ],
);

export type TenantRow = typeof tenant.$inferSelect;
export type NewTenantRow = typeof tenant.$inferInsert;
export type TenantUserLookupRow = typeof tenantUserLookup.$inferSelect;
