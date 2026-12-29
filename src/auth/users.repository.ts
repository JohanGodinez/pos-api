import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import { user, userRole, type UserRole } from '../database/schema.js';
import type { AuthUser, UserSummary } from './auth.types.js';
import {
  ROLE_PERMISSIONS_REPOSITORY,
  type RolePermissionsRepository,
} from './role-permissions.repository.js';

/** Token de inyección del repositorio de usuarios (se sustituye en pruebas). */
export const USER_REPOSITORY = Symbol('USER_REPOSITORY');

/** Credenciales de un usuario: el hash solo sale del repositorio hacia el login. */
export interface UserCredentials {
  id: string;
  email: string;
  passwordHash: string;
  activo: boolean;
  roles: UserRole[];
}

export interface NewUser {
  email: string;
  passwordHash: string;
  role: UserRole;
}

export interface NewUserWithRoles {
  email: string;
  passwordHash: string;
  roles: UserRole[];
}

export interface UpdateUserData {
  roles?: UserRole[];
  activo?: boolean;
  passwordHash?: string;
}

export interface UserRepository {
  findCredentialsByEmail(email: string): Promise<UserCredentials | null>;
  /** Usuario activo con sus roles, o `null` si no existe o está dado de baja. */
  findActiveById(id: string): Promise<AuthUser | null>;
  create(data: NewUser): Promise<AuthUser>;
  /** Lista todos los usuarios con sus roles, sin incluir `passwordHash` ni N+1. */
  findAll(): Promise<UserSummary[]>;
  /** Crea un usuario y asigna sus roles en una sola transacción. */
  createWithRoles(data: NewUserWithRoles): Promise<UserSummary>;
  /** Actualiza estado, contraseña y/o reemplaza roles en una transacción; `null` si no existe. */
  update(id: string, changes: UpdateUserData): Promise<UserSummary | null>;
}

const publicUserColumns = {
  id: user.id,
  email: user.email,
  activo: user.activo,
  createdAt: user.createdAt,
};

function toSummary(
  row: { id: string; email: string; activo: boolean; createdAt: Date },
  roles: UserRole[],
): UserSummary {
  return {
    id: row.id,
    email: row.email,
    activo: row.activo,
    roles,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class DrizzleUserRepository implements UserRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    @Inject(ROLE_PERMISSIONS_REPOSITORY)
    private readonly rolePermissions: RolePermissionsRepository,
  ) {}

  async findCredentialsByEmail(email: string): Promise<UserCredentials | null> {
    const [row] = await this.db.select().from(user).where(eq(user.email, email));
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.passwordHash,
      activo: row.activo,
      roles: await this.rolesOf(row.id),
    };
  }

  async findActiveById(id: string): Promise<AuthUser | null> {
    const [row] = await this.db
      .select()
      .from(user)
      .where(and(eq(user.id, id), eq(user.activo, true)));
    if (!row) return null;
    const roles = await this.rolesOf(row.id);
    const permissions = await this.rolePermissions.findByRoles(roles);
    return { id: row.id, email: row.email, roles, permissions };
  }

  async create(data: NewUser): Promise<AuthUser> {
    const created = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(user)
        .values({ email: data.email, passwordHash: data.passwordHash })
        .returning();
      await tx.insert(userRole).values({ userId: row.id, role: data.role });
      return { id: row.id, email: row.email, roles: [data.role] };
    });
    const permissions = await this.rolePermissions.findByRoles(created.roles);
    return { ...created, permissions };
  }

  async findAll(): Promise<UserSummary[]> {
    const rows = await this.db
      .select(publicUserColumns)
      .from(user)
      .orderBy(asc(user.email), asc(user.id));
    if (rows.length === 0) return [];

    const roleRows = await this.db
      .select({ userId: userRole.userId, role: userRole.role })
      .from(userRole)
      .where(
        inArray(
          userRole.userId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(userRole.userId), asc(userRole.role));

    const rolesByUser = new Map<string, UserRole[]>();
    for (const roleRow of roleRows) {
      const list = rolesByUser.get(roleRow.userId);
      if (list) {
        list.push(roleRow.role);
      } else {
        rolesByUser.set(roleRow.userId, [roleRow.role]);
      }
    }

    return rows.map((row) => {
      const roles = rolesByUser.get(row.id) ?? [];
      roles.sort((a, b) => a.localeCompare(b));
      return toSummary(row, roles);
    });
  }

  async createWithRoles(data: NewUserWithRoles): Promise<UserSummary> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(user)
        .values({ email: data.email, passwordHash: data.passwordHash })
        .returning(publicUserColumns);
      await tx.insert(userRole).values(data.roles.map((role) => ({ userId: row.id, role })));
      return toSummary(row, [...data.roles].sort());
    });
  }

  async update(id: string, changes: UpdateUserData): Promise<UserSummary | null> {
    return this.db.transaction(async (tx) => {
      // Bloquea la fila para evitar carreras entre reemplazos concurrentes de roles.
      const [existing] = await tx
        .select(publicUserColumns)
        .from(user)
        .where(eq(user.id, id))
        .for('update');
      if (!existing) return null;

      let current = existing;
      const updates: { activo?: boolean; passwordHash?: string } = {};
      if (changes.activo !== undefined) updates.activo = changes.activo;
      if (changes.passwordHash !== undefined) updates.passwordHash = changes.passwordHash;

      if (Object.keys(updates).length > 0) {
        const [updated] = await tx
          .update(user)
          .set(updates)
          .where(eq(user.id, id))
          .returning(publicUserColumns);
        current = updated;
      }

      let roles: UserRole[];
      if (changes.roles !== undefined) {
        await tx.delete(userRole).where(eq(userRole.userId, id));
        await tx.insert(userRole).values(changes.roles.map((role) => ({ userId: id, role })));
        roles = [...changes.roles].sort((a, b) => a.localeCompare(b));
      } else {
        const roleRows = await tx
          .select({ role: userRole.role })
          .from(userRole)
          .where(eq(userRole.userId, id));
        roles = roleRows.map((row) => row.role).sort((a, b) => a.localeCompare(b));
      }

      return toSummary(current, roles);
    });
  }

  private async rolesOf(userId: string): Promise<UserRole[]> {
    const rows = await this.db
      .select({ role: userRole.role })
      .from(userRole)
      .where(eq(userRole.userId, userId));
    return rows.map((row) => row.role).sort((a, b) => a.localeCompare(b));
  }
}
