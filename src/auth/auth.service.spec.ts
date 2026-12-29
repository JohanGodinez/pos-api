import { UnauthorizedException } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { AuthService } from './auth.service.js';
import type { AuthUser, UserSummary } from './auth.types.js';
import { DEFAULT_ROLE_PERMISSIONS } from './permissions.js';
import type { UserCredentials, UserRepository } from './users.repository.js';

const EMAIL = 'caja@tpv.local';
const PASSWORD = 'Contraseña-de-pruebas-1';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const ACCESS_TOKEN = 'access-token-de-prueba';
/** La misma respuesta para cualquier fallo: no revela qué correos existen. */
const INVALID_CREDENTIALS = 'Credenciales inválidas';

/** Repositorio falso: solo se usa `findCredentialsByEmail` en el login. */
function createRepository(credentials: UserCredentials | null): {
  repository: UserRepository;
  findCredentialsByEmail: ReturnType<typeof vi.fn>;
} {
  const findCredentialsByEmail = vi.fn(async (): Promise<UserCredentials | null> => credentials);
  const summary: UserSummary = {
    id: USER_ID,
    email: EMAIL,
    activo: true,
    roles: ['admin'],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const repository: UserRepository = {
    findCredentialsByEmail,
    findActiveById: vi.fn(async (): Promise<AuthUser | null> => null),
    create: vi.fn(
      async (): Promise<AuthUser> => ({
        id: USER_ID,
        email: EMAIL,
        roles: ['admin'],
        permissions: [...DEFAULT_ROLE_PERMISSIONS.admin],
      }),
    ),
    findAll: vi.fn(async (): Promise<UserSummary[]> => []),
    createWithRoles: vi.fn(async (): Promise<UserSummary> => summary),
    update: vi.fn(async (): Promise<UserSummary | null> => summary),
  };
  return { repository, findCredentialsByEmail };
}

/** `TokenService` falso: el login solo necesita `issue()`. */
function createTokens(): { tokens: TokenService; issue: ReturnType<typeof vi.fn> } {
  const issue = vi.fn(async () => ({ accessToken: ACCESS_TOKEN, expiresIn: 900 }));
  return { tokens: { issue } as unknown as TokenService, issue };
}

function credentials(overrides: Partial<UserCredentials> = {}): UserCredentials {
  return {
    id: USER_ID,
    email: EMAIL,
    passwordHash: '',
    activo: true,
    roles: ['admin'],
    ...overrides,
  };
}

/** El fallo debe ser un 401 con el mensaje genérico, sin emitir token. */
async function expectUnauthorized(
  attempt: Promise<{ accessToken: string }>,
  issue: ReturnType<typeof vi.fn>,
): Promise<void> {
  const error = await attempt.then(
    () => null,
    (rejection: unknown) => rejection,
  );

  expect(error).toBeInstanceOf(UnauthorizedException);
  expect((error as UnauthorizedException).getStatus()).toBe(401);
  expect((error as UnauthorizedException).message).toBe(INVALID_CREDENTIALS);
  expect(issue).not.toHaveBeenCalled();
}

describe('AuthService', () => {
  // scrypt con los parámetros por defecto (logN 17) tarda demasiado para una prueba unitaria.
  const hasher = new PasswordHasher({ logN: 10 });
  let passwordHash = '';

  beforeAll(async () => {
    passwordHash = await hasher.hash(PASSWORD);
  });

  it('inicia sesión con la contraseña correcta y devuelve el access token', async () => {
    const { repository, findCredentialsByEmail } = createRepository(credentials({ passwordHash }));
    const { tokens, issue } = createTokens();
    const service = new AuthService(repository, hasher, tokens);

    const result = await service.login(EMAIL, PASSWORD);

    expect(result).toEqual({ accessToken: ACCESS_TOKEN });
    expect(findCredentialsByEmail).toHaveBeenCalledWith(EMAIL);
    expect(issue).toHaveBeenCalledWith(USER_ID, { method: 'password' });
  });

  it('rechaza una contraseña incorrecta con 401 y sin emitir token', async () => {
    const { repository } = createRepository(credentials({ passwordHash }));
    const { tokens, issue } = createTokens();
    const service = new AuthService(repository, hasher, tokens);

    await expectUnauthorized(service.login(EMAIL, 'otra-contraseña'), issue);
  });

  it('rechaza a un usuario dado de baja con 401 aunque la contraseña sea correcta', async () => {
    const { repository } = createRepository(credentials({ passwordHash, activo: false }));
    const { tokens, issue } = createTokens();
    const service = new AuthService(repository, hasher, tokens);

    await expectUnauthorized(service.login(EMAIL, PASSWORD), issue);
  });

  it('rechaza un correo inexistente con el mismo 401 genérico', async () => {
    const { repository, findCredentialsByEmail } = createRepository(null);
    const { tokens, issue } = createTokens();
    const service = new AuthService(repository, hasher, tokens);

    await expectUnauthorized(service.login('nadie@tpv.local', PASSWORD), issue);
    expect(findCredentialsByEmail).toHaveBeenCalledWith('nadie@tpv.local');
  });
});
