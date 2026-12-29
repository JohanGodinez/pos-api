import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard } from '@nestjs/authorization';
import { Test, type TestingModule } from '@nestjs/testing';
import { UserPolicy } from './access.policy.js';
import type { AuthUser, UserSummary } from './auth.types.js';
import { DEFAULT_ROLE_PERMISSIONS, type Permission } from './permissions.js';
import { UsersController } from './users.controller.js';
import { createUserSchema, updateUserSchema } from './users.schema.js';
import { UsersService } from './users.service.js';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

const adminUser: AuthUser = {
  id: ADMIN_ID,
  email: 'admin@tpv.local',
  roles: ['admin'],
  permissions: [...DEFAULT_ROLE_PERMISSIONS.admin],
};

const userFixture: UserSummary = {
  id: USER_ID,
  email: 'cajero@tpv.local',
  activo: true,
  roles: ['cajero'],
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makeUser(roles: AuthUser['roles'], permissions: Permission[]): AuthUser {
  return {
    id: USER_ID,
    email: 'usuario@tpv.local',
    roles,
    permissions,
  };
}

function createServiceMock() {
  return {
    list: vi.fn(async () => [userFixture]),
    create: vi.fn(async () => userFixture),
    update: vi.fn(async () => ({ ...userFixture, activo: false })),
  };
}

async function createController(
  serviceMock: ReturnType<typeof createServiceMock>,
): Promise<UsersController> {
  const module: TestingModule = await Test.createTestingModule({
    controllers: [UsersController],
    providers: [{ provide: UsersService, useValue: serviceMock }],
  })
    .overrideGuard(AuthenticationGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(AuthorizationGuard)
    .useValue({ canActivate: () => true })
    .compile();
  return module.get(UsersController);
}

describe('UsersController', () => {
  it('delega el listado al servicio y no devuelve passwordHash', async () => {
    const service = createServiceMock();
    const controller = await createController(service);

    const result = await controller.list();

    expect(service.list).toHaveBeenCalledTimes(1);
    expect(result).toEqual([userFixture]);
    expect(result[0]).not.toHaveProperty('passwordHash');
  });

  it('delega la creación al servicio', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const body = { email: 'nuevo@tpv.local', password: 'Clave-segura-1', roles: ['cajero' as const] };

    const result = await controller.create(body);

    expect(service.create).toHaveBeenCalledWith(body);
    expect(result).toEqual(userFixture);
  });

  it('delega la actualización al servicio pasando el usuario autenticado', async () => {
    const service = createServiceMock();
    const controller = await createController(service);
    const body = { activo: false };

    const result = await controller.update(USER_ID, body, adminUser);

    expect(service.update).toHaveBeenCalledWith(USER_ID, body, adminUser);
    expect(result.activo).toBe(false);
  });

  it('propaga ConflictException, BadRequestException y NotFoundException del servicio', async () => {
    const service = createServiceMock();
    service.create.mockRejectedValueOnce(new ConflictException('Ya existe un usuario'));
    service.update.mockRejectedValueOnce(new BadRequestException('No puedes desactivarte'));
    service.update.mockRejectedValueOnce(new NotFoundException('El usuario no existe'));
    const controller = await createController(service);

    await expect(
      controller.create({ email: 'a@tpv.local', password: 'Clave-segura-1', roles: ['cajero'] }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(controller.update(ADMIN_ID, { activo: false }, adminUser)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.update(USER_ID, { activo: false }, adminUser)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('UserPolicy', () => {
  const policy = new UserPolicy();

  it('deniega lectura, creación y actualización sin sesión o sin el permiso exacto', () => {
    expect(policy.read(null)).toBe(false);
    expect(policy.create(null)).toBe(false);
    expect(policy.update(null)).toBe(false);

    const noUserPerms = makeUser(['supervisor'], [...DEFAULT_ROLE_PERMISSIONS.supervisor]);
    expect(policy.read(noUserPerms)).toBe(false);
    expect(policy.create(noUserPerms)).toBe(false);
    expect(policy.update(noUserPerms)).toBe(false);
  });

  it('evalúa users:read, users:create y users:update por separado', () => {
    const reader = makeUser(['cajero'], ['users:read']);
    expect(policy.read(reader)).toBe(true);
    expect(policy.create(reader)).toBe(false);
    expect(policy.update(reader)).toBe(false);

    const creator = makeUser(['cajero'], ['users:create']);
    expect(policy.read(creator)).toBe(false);
    expect(policy.create(creator)).toBe(true);
    expect(policy.update(creator)).toBe(false);

    const updater = makeUser(['cajero'], ['users:update']);
    expect(policy.read(updater)).toBe(false);
    expect(policy.create(updater)).toBe(false);
    expect(policy.update(updater)).toBe(true);
  });
});

describe('Esquemas de validación de usuarios', () => {
  it('normaliza el email y valida contraseña y roles al crear usuario', () => {
    expect(
      createUserSchema.parse({
        email: '  Nuevo.Usuario@TPV.Local  ',
        password: 'Clave-segura-1',
        roles: ['cajero', 'bodeguero'],
      }),
    ).toEqual({
      email: 'nuevo.usuario@tpv.local',
      password: 'Clave-segura-1',
      roles: ['cajero', 'bodeguero'],
    });

    expect(
      createUserSchema.safeParse({
        email: '  user@tpv.local  ',
        password: ' 123456 ',
        roles: ['cajero'],
      }).success,
    ).toBe(true);

    expect(
      createUserSchema.safeParse({ email: 'invalido', password: 'Clave-segura-1', roles: ['cajero'] })
        .success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({ email: '   ', password: 'Clave-segura-1', roles: ['cajero'] })
        .success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({ email: 'a@tpv.local', password: 'corta', roles: ['cajero'] })
        .success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({
        email: 'a@tpv.local',
        password: 'a'.repeat(4097),
        roles: ['cajero'],
      }).success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({ email: 'a@tpv.local', password: 'Clave-segura-1', roles: [] })
        .success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({
        email: 'a@tpv.local',
        password: 'Clave-segura-1',
        roles: ['cajero', 'cajero'],
      }).success,
    ).toBe(false);
    expect(
      createUserSchema.safeParse({
        email: 'a@tpv.local',
        password: 'Clave-segura-1',
        roles: ['gerente'],
      }).success,
    ).toBe(false);
  });

  it('valida actualizaciones parciales y rechaza cuerpos vacíos o inválidos', () => {
    expect(updateUserSchema.safeParse({}).success).toBe(false);
    expect(updateUserSchema.safeParse({ activo: false }).success).toBe(true);
    expect(updateUserSchema.safeParse({ roles: ['supervisor', 'cajero'] }).success).toBe(true);
    expect(updateUserSchema.safeParse({ password: 'Clave-nueva-1' }).success).toBe(true);
    expect(
      updateUserSchema.safeParse({ activo: true, roles: ['admin'], password: 'Clave-nueva-1' })
        .success,
    ).toBe(true);

    expect(updateUserSchema.safeParse({ roles: [] }).success).toBe(false);
    expect(updateUserSchema.safeParse({ roles: ['admin', 'admin'] }).success).toBe(false);
    expect(updateUserSchema.safeParse({ roles: ['otro'] }).success).toBe(false);
    expect(updateUserSchema.safeParse({ password: '1234567' }).success).toBe(false);
    expect(updateUserSchema.safeParse({ activo: 'false' }).success).toBe(false);
  });
});
