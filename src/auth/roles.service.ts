import { BadRequestException, Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { UserRole } from '../database/schema.js';
import { isMultiTenantEnabled } from '../tenancy/tenant-slug.util.js';
import {
  PERMISSION_CATALOG,
  REQUIRED_ADMIN_PERMISSIONS,
  type Permission,
  type PermissionCatalogItem,
} from './permissions.js';
import {
  ROLE_PERMISSIONS_REPOSITORY,
  type RolePermissionsRepository,
} from './role-permissions.repository.js';

export interface RolePermissionsResponse {
  catalog: readonly PermissionCatalogItem[];
  roles: Record<UserRole, Permission[]>;
}

export interface UpdateRolePermissionsResponse {
  role: UserRole;
  permissions: Permission[];
}

@Injectable()
export class RolesService implements OnApplicationBootstrap {
  constructor(
    @Inject(ROLE_PERMISSIONS_REPOSITORY)
    private readonly rolePermissions: RolePermissionsRepository,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (isMultiTenantEnabled()) return;
    await this.rolePermissions.ensureDefaults();
  }

  async getPermissions(): Promise<RolePermissionsResponse> {
    const roles = await this.rolePermissions.findAll();
    return {
      catalog: PERMISSION_CATALOG,
      roles,
    };
  }

  async updatePermissions(
    role: UserRole,
    permissions: readonly Permission[],
  ): Promise<UpdateRolePermissionsResponse> {
    if (role === 'admin') {
      const missing = REQUIRED_ADMIN_PERMISSIONS.filter(
        (required) => !permissions.includes(required),
      );
      if (missing.length > 0) {
        throw new BadRequestException(
          `El rol administrador debe conservar los permisos: ${missing.join(', ')}`,
        );
      }
    }

    const updated = await this.rolePermissions.replaceForRole(role, permissions);
    return { role, permissions: updated };
  }
}
