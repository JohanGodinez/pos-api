import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/** Misma respuesta para email inexistente, contraseña incorrecta o usuario dado de baja. */
const INVALID_CREDENTIALS = 'Credenciales inválidas';

@Injectable()
export class AuthService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  async login(email: string, password: string): Promise<{ accessToken: string }> {
    const found = await this.users.findCredentialsByEmail(email);
    // Sin usuario, `verify()` comprueba un hash ficticio: el tiempo de
    // respuesta no revela qué correos existen.
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found || !found.activo) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const { accessToken } = await this.tokens.issue(found.id, { method: 'password' });
    return { accessToken };
  }
}
