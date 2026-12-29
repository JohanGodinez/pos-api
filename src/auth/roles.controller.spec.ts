import { BadRequestException } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { CatalogPolicy } from './access.policy.js';
import type { AuthUser } from './auth.types.js';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  type Permission,
} from './permissions.js';
import type { RolePermissionsRepository } from './role-permissions.repository.js';
import { RolesController } from './roles.controller.js';
import { roleParamSchema, updateRolePermissionsSchema } from './roles.schema.js';
import { RolesService } from './roles.service.js';

function makeUser(roles: AuthUser['roles'], permissions: Permission[]): AuthUser {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'usuario@tpv.local',
    roles,
    permissions,
  };
}

function createRepositoryMock() {
  return {
    findAll: vi.fn<RolePermissionsRepository['findAll']>(async () => ({
      admin: [...DEFAULT_ROLE_PERMISSIONS.admin],
      supervisor: [...DEFAULT_ROLE_PERMISSIONS.supervisor],
      cajero: [...DEFAULT_ROLE_PERMISSIONS.cajero],
      bodeguero: [...DEFAULT_ROLE_PERMISSIONS.bodeguero],
    })),
    findByRoles: vi.fn<RolePermissionsRepository['findByRoles']>(async () => []),
    replaceForRole: vi.fn<RolePermissionsRepository['replaceForRole']>(
      async (_role, permissions) => [...permissions],
    ),
    ensureDefaults: vi.fn<RolePermissionsRepository['ensureDefaults']>(async () => {}),
  } satisfies RolePermissionsRepository;
}

describe('RolesService', () => {
  it('siembra permisos por defecto en onApplicationBootstrap', async () => {
    const repository = createRepositoryMock();
    const service = new RolesService(repository);

    await service.onApplicationBootstrap();

    expect(repository.ensureDefaults).toHaveBeenCalledTimes(1);
  });

  it('devuelve el catálogo en español y la matriz actual de permisos por rol', async () => {
    const repository = createRepositoryMock();
    const service = new RolesService(repository);

    const result = await service.getPermissions();

    expect(result.catalog).toEqual(PERMISSION_CATALOG);
    expect(result.roles.admin).toEqual(DEFAULT_ROLE_PERMISSIONS.admin);
    expect(result.roles.cajero).toEqual(DEFAULT_ROLE_PERMISSIONS.cajero);
  });

  it('reemplaza los permisos de un rol distinto de admin incluyendo lista vacía', async () => {
    const repository = createRepositoryMock();
    const service = new RolesService(repository);

    const result = await service.updatePermissions('cajero', []);

    expect(repository.replaceForRole).toHaveBeenCalledWith('cajero', []);
    expect(result).toEqual({ role: 'cajero', permissions: [] });
  });

  it('impide quitar users:read o users:update al rol admin', async () => {
    const repository = createRepositoryMock();
    const service = new RolesService(repository);

    await expect(service.updatePermissions('admin', ['users:read'])).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.updatePermissions('admin', ['users:update'])).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.replaceForRole).not.toHaveBeenCalled();

    const valid = await service.updatePermissions('admin', ['users:read', 'users:update']);
    expect(valid).toEqual({ role: 'admin', permissions: ['users:read', 'users:update'] });
  });
});

describe('RolesController', () => {
  it('delega lectura y actualización de permisos por rol al servicio', async () => {
    const serviceMock = {
      getPermissions: vi.fn(async () => ({
        catalog: PERMISSION_CATALOG,
        roles: {
          admin: [...DEFAULT_ROLE_PERMISSIONS.admin],
          supervisor: [...DEFAULT_ROLE_PERMISSIONS.supervisor],
          cajero: [...DEFAULT_ROLE_PERMISSIONS.cajero],
          bodeguero: [...DEFAULT_ROLE_PERMISSIONS.bodeguero],
        },
      })),
      updatePermissions: vi.fn(async (role, permissions) => ({ role, permissions })),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [RolesController],
      providers: [{ provide: RolesService, useValue: serviceMock }],
    })
      .overrideGuard(AuthenticationGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthorizationGuard)
      .useValue({ canActivate: () => true })
      .compile();

    const controller = module.get(RolesController);
    const listed = await controller.getPermissions();
    expect(serviceMock.getPermissions).toHaveBeenCalledTimes(1);
    expect(listed.catalog).toHaveLength(15);

    const updated = await controller.updatePermissions('bodeguero', {
      permissions: ['catalog:read', 'inventory:read'],
    });
    expect(serviceMock.updatePermissions).toHaveBeenCalledWith('bodeguero', [
      'catalog:read',
      'inventory:read',
    ]);
    expect(updated).toEqual({
      role: 'bodeguero',
      permissions: ['catalog:read', 'inventory:read'],
    });
  });
});

describe('Esquemas de permisos por rol', () => {
  it('valida rol de parámetro y lista de permisos sin duplicados', () => {
    expect(roleParamSchema.parse('cajero')).toBe('cajero');
    expect(roleParamSchema.safeParse('otro').success).toBe(false);

    expect(updateRolePermissionsSchema.safeParse({ permissions: [] }).success).toBe(true);
    expect(
      updateRolePermissionsSchema.safeParse({ permissions: ['sales:create', 'cash:read'] })
        .success,
    ).toBe(true);
    expect(
      updateRolePermissionsSchema.safeParse({ permissions: ['sales:create', 'sales:create'] })
        .success,
    ).toBe(false);
    expect(
      updateRolePermissionsSchema.safeParse({ permissions: ['catalog:destroy'] }).success,
    ).toBe(false);
  });
});

describe('CatalogPolicy', () => {
  const policy = new CatalogPolicy();

  it('permite lectura con catalog:read o sales:create y deniega sin sesión o sin esos permisos', () => {
    expect(policy.read(null)).toBe(false);
    expect(policy.read(makeUser(['cajero'], ['cash:read']))).toBe(false);
    expect(policy.read(makeUser(['bodeguero'], ['catalog:read']))).toBe(true);
    expect(policy.read(makeUser(['cajero'], ['sales:create']))).toBe(true);
  });

  it('separa estrictamente catalog:create, catalog:update y catalog:delete', () => {
    const creator = makeUser(['supervisor'], ['catalog:create']);
    expect(policy.create(creator)).toBe(true);
    expect(policy.update(creator)).toBe(false);
    expect(policy.delete(creator)).toBe(false);

    const updater = makeUser(['supervisor'], ['catalog:update']);
    expect(policy.create(updater)).toBe(false);
    expect(policy.update(updater)).toBe(true);
    expect(policy.delete(updater)).toBe(false);

    const deleter = makeUser(['supervisor'], ['catalog:delete']);
    expect(policy.create(deleter)).toBe(false);
    expect(policy.update(deleter)).toBe(false);
    expect(policy.delete(deleter)).toBe(true);
  });
});
