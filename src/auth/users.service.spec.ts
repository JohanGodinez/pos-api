import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { AuthUser, UserSummary } from './auth.types.js';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions.js';
import type { UserCredentials, UserRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

const adminActor: AuthUser = {
  id: ADMIN_ID,
  email: 'admin@tpv.local',
  roles: ['admin'],
  permissions: [...DEFAULT_ROLE_PERMISSIONS.admin],
};

const userFixture: UserSummary = {
  id: OTHER_ID,
  email: 'cajero@tpv.local',
  activo: true,
  roles: ['cajero', 'supervisor'],
  createdAt: '2026-01-01T00:00:00.000Z',
};

function createRepositoryMock() {
  return {
    findCredentialsByEmail: vi.fn<UserRepository['findCredentialsByEmail']>(
      async (): Promise<UserCredentials | null> => null,
    ),
    findActiveById: vi.fn<UserRepository['findActiveById']>(async (): Promise<AuthUser | null> => null),
    create: vi.fn<UserRepository['create']>(async (): Promise<AuthUser> => adminActor),
    findAll: vi.fn<UserRepository['findAll']>(async (): Promise<UserSummary[]> => [userFixture]),
    createWithRoles: vi.fn<UserRepository['createWithRoles']>(
      async (): Promise<UserSummary> => userFixture,
    ),
    update: vi.fn<UserRepository['update']>(async (): Promise<UserSummary | null> => userFixture),
  } satisfies UserRepository;
}

describe('UsersService', () => {
  // scrypt con logN bajo para que las pruebas unitarias corran rápido.
  const hasher = new PasswordHasher({ logN: 10 });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lista los usuarios sin exponer passwordHash', async () => {
    const repository = createRepositoryMock();
    const service = new UsersService(repository, hasher);

    const result = await service.list();

    expect(repository.findAll).toHaveBeenCalledTimes(1);
    expect(result).toEqual([userFixture]);
    expect(result[0]).not.toHaveProperty('passwordHash');
  });

  it('crea un usuario con múltiples roles y guarda la contraseña hasheada', async () => {
    const repository = createRepositoryMock();
    const service = new UsersService(repository, hasher);
    const plainPassword = 'Clave-segura-123';

    const result = await service.create({
      email: 'nuevo@tpv.local',
      password: plainPassword,
      roles: ['cajero', 'supervisor'],
    });

    expect(repository.createWithRoles).toHaveBeenCalledTimes(1);
    const call = repository.createWithRoles.mock.calls[0]?.[0];
    expect(call?.email).toBe('nuevo@tpv.local');
    expect(call?.roles).toEqual(['cajero', 'supervisor']);
    expect(call?.passwordHash).not.toBe(plainPassword);
    expect(await hasher.verify(plainPassword, call?.passwordHash)).toBe(true);
    expect(result).not.toHaveProperty('passwordHash');
  });

  it('traduce la violación de unicidad 23505 (envuelta en cause) a 409 ConflictException', async () => {
    const repository = createRepositoryMock();
    const pgError = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
    });
    repository.createWithRoles.mockRejectedValueOnce(
      new Error('Failed query', { cause: pgError }),
    );
    const service = new UsersService(repository, hasher);

    const error = await service
      .create({ email: 'duplicado@tpv.local', password: 'Clave-segura-123', roles: ['cajero'] })
      .then(
        () => null,
        (rejection: unknown) => rejection,
      );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getStatus()).toBe(409);
    expect((error as ConflictException).message).toContain('duplicado@tpv.local');
  });

  it('propaga errores distintos de 23505 al crear', async () => {
    const repository = createRepositoryMock();
    const boom = new Error('conexión caída');
    repository.createWithRoles.mockRejectedValueOnce(boom);
    const service = new UsersService(repository, hasher);

    await expect(
      service.create({ email: 'nuevo@tpv.local', password: 'Clave-segura-123', roles: ['cajero'] }),
    ).rejects.toBe(boom);
  });

  it('actualiza roles y estado sin hashear contraseña cuando no se envía password', async () => {
    const repository = createRepositoryMock();
    const hashSpy = vi.spyOn(hasher, 'hash');
    const service = new UsersService(repository, hasher);

    const result = await service.update(
      OTHER_ID,
      { roles: ['bodeguero'], activo: false },
      adminActor,
    );

    expect(hashSpy).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith(OTHER_ID, {
      roles: ['bodeguero'],
      activo: false,
    });
    expect(result).toEqual(userFixture);
  });

  it('actualiza y hashea la contraseña cuando se solicita restablecimiento', async () => {
    const repository = createRepositoryMock();
    const service = new UsersService(repository, hasher);
    const nextPassword = 'Nueva-clave-456';

    await service.update(OTHER_ID, { password: nextPassword }, adminActor);

    expect(repository.update).toHaveBeenCalledTimes(1);
    const [id, changes] = repository.update.mock.calls[0] ?? [];
    expect(id).toBe(OTHER_ID);
    expect(changes?.passwordHash).not.toBe(nextPassword);
    expect(await hasher.verify(nextPassword, changes?.passwordHash)).toBe(true);
  });

  it('impide que el administrador autenticado se desactive a sí mismo', async () => {
    const repository = createRepositoryMock();
    const hashSpy = vi.spyOn(hasher, 'hash');
    const service = new UsersService(repository, hasher);

    await expect(service.update(ADMIN_ID, { activo: false }, adminActor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(hashSpy).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('impide que el administrador autenticado se quite el rol admin', async () => {
    const repository = createRepositoryMock();
    const service = new UsersService(repository, hasher);

    await expect(
      service.update(ADMIN_ID, { roles: ['supervisor', 'cajero'] }, adminActor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('permite que el administrador actualice sus roles si conserva admin', async () => {
    const repository = createRepositoryMock();
    const service = new UsersService(repository, hasher);

    await service.update(
      ADMIN_ID,
      { roles: ['admin', 'supervisor'], activo: true },
      adminActor,
    );

    expect(repository.update).toHaveBeenCalledWith(ADMIN_ID, {
      roles: ['admin', 'supervisor'],
      activo: true,
    });
  });

  it('lanza 404 NotFoundException si el usuario a actualizar no existe', async () => {
    const repository = createRepositoryMock();
    repository.update.mockResolvedValueOnce(null);
    const service = new UsersService(repository, hasher);

    await expect(service.update(OTHER_ID, { activo: false }, adminActor)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
