import { Inject, Injectable } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import { rolePermission, userRoleValues, type UserRole } from '../database/schema.js';
import {
  DEFAULT_ROLE_PERMISSIONS,
  REQUIRED_ADMIN_PERMISSIONS,
  buildRolePermissionsMap,
  isPermission,
  sortPermissions,
  type Permission,
} from './permissions.js';

/** Token de inyección del repositorio de permisos por rol (se sustituye en pruebas). */
export const ROLE_PERMISSIONS_REPOSITORY = Symbol('ROLE_PERMISSIONS_REPOSITORY');

export interface RolePermissionsRepository {
  /** Mapa completo de permisos configurados para los cuatro roles. */
  findAll(): Promise<Record<UserRole, Permission[]>>;
  /** Unión deduplicada y ordenada de permisos efectivos para los roles dados. */
  findByRoles(roles: readonly UserRole[]): Promise<Permission[]>;
  /** Reemplaza atómicamente los permisos de un rol en una transacción. */
  replaceForRole(role: UserRole, permissions: readonly Permission[]): Promise<Permission[]>;
  /** Siembra la matriz inicial si la tabla está vacía y garantiza permisos mínimos de admin. */
  ensureDefaults(): Promise<void>;
}

function defaultRows(): { role: UserRole; permission: Permission }[] {
  const rows: { role: UserRole; permission: Permission }[] = [];
  for (const role of userRoleValues) {
    for (const permission of DEFAULT_ROLE_PERMISSIONS[role]) {
      rows.push({ role, permission });
    }
  }
  return rows;
}

@Injectable()
export class DrizzleRolePermissionsRepository implements RolePermissionsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async findAll(): Promise<Record<UserRole, Permission[]>> {
    const rows = await this.db
      .select({ role: rolePermission.role, permission: rolePermission.permission })
      .from(rolePermission);
    return buildRolePermissionsMap(rows);
  }

  async findByRoles(roles: readonly UserRole[]): Promise<Permission[]> {
    if (roles.length === 0) return [];
    const rows = await this.db
      .select({ permission: rolePermission.permission })
      .from(rolePermission)
      .where(inArray(rolePermission.role, [...roles]));
    const valid: Permission[] = [];
    for (const row of rows) {
      if (isPermission(row.permission)) valid.push(row.permission);
    }
    return sortPermissions(valid);
  }

  async replaceForRole(role: UserRole, permissions: readonly Permission[]): Promise<Permission[]> {
    const normalized = sortPermissions(permissions);
    return this.db.transaction(async (tx) => {
      // Serializa reemplazos concurrentes del mismo rol para evitar duplicados o estados mixtos.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`role_permission:${role}`}))`);
      await tx.delete(rolePermission).where(eq(rolePermission.role, role));
      if (normalized.length > 0) {
        await tx
          .insert(rolePermission)
          .values(normalized.map((permission) => ({ role, permission })));
      }
      return normalized;
    });
  }

  async ensureDefaults(): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('role_permission:seed'))`);
      const existing = await tx
        .select({ role: rolePermission.role, permission: rolePermission.permission })
        .from(rolePermission);

      if (existing.length === 0) {
        await tx.insert(rolePermission).values(defaultRows()).onConflictDoNothing();
        return;
      }

      const adminPerms = new Set(
        existing.filter((row) => row.role === 'admin').map((row) => row.permission),
      );
      const missingAdmin = REQUIRED_ADMIN_PERMISSIONS.filter(
        (permission) => !adminPerms.has(permission),
      );
      if (missingAdmin.length > 0) {
        await tx
          .insert(rolePermission)
          .values(missingAdmin.map((permission) => ({ role: 'admin' as const, permission })))
          .onConflictDoNothing();
      }
    });
  }
}
