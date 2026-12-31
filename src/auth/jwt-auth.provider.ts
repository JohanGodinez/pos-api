import { Inject, Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import { getCurrentTenant } from '../tenancy/tenant-context.js';
import type { AuthUser } from './auth.types.js';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/**
 * Autenticación por `Authorization: Bearer <jwt>`: verifica lo que firma la
 * opción `accessToken` del módulo, comprueba que el token corresponda a la
 * empresa activa (en modo multi-tenant) y carga el usuario actual en cada
 * petición, de modo que una baja o un cambio de roles surte efecto al instante.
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

  protected validate(claims: JwtClaims): Promise<AuthUser | null> {
    const { sub } = claims;
    if (!sub) {
      return Promise.resolve(null);
    }

    const currentTenant = getCurrentTenant();
    if (currentTenant && claims.tenant !== currentTenant.slug) {
      return Promise.resolve(null);
    }

    return this.users.findActiveById(sub);
  }
}
