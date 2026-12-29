import { Inject, Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import type { AuthUser } from './auth.types.js';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/**
 * Autenticación por `Authorization: Bearer <jwt>`: verifica lo que firma la
 * opción `accessToken` del módulo y carga el usuario actual en cada petición,
 * de modo que una baja o un cambio de roles surte efecto al instante.
 */
@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<AuthUser> {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  protected validate({ sub }: JwtClaims): Promise<AuthUser | null> {
    return sub ? this.users.findActiveById(sub) : Promise.resolve(null);
  }
}
