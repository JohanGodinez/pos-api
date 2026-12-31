import { Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import type { TenantRow } from '../database/master-schema.js';
import { TenantConnectionManager } from '../tenancy/tenant-connection.manager.js';
import { getCurrentTenant, runWithTenantContext } from '../tenancy/tenant-context.js';
import { isMultiTenantEnabled } from '../tenancy/tenant-slug.util.js';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/** Misma respuesta para email inexistente, contraseña incorrecta o usuario dado de baja. */
const INVALID_CREDENTIALS = 'Credenciales inválidas';

export interface LoginTenantInfo {
  slug: string;
  name: string;
}

export type LoginResult =
  | { accessToken: string; tenant?: LoginTenantInfo }
  | { requiresTenantSelection: true; tenants: LoginTenantInfo[] };

@Injectable()
export class AuthService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    @Optional() private readonly tenantManager?: TenantConnectionManager,
  ) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const currentTenant = getCurrentTenant();
    if (!currentTenant && isMultiTenantEnabled() && this.tenantManager) {
      return this.loginWithTenantDiscovery(email, password);
    }

    const found = await this.users.findCredentialsByEmail(email);
    // Sin usuario, `verify()` comprueba un hash ficticio: el tiempo de
    // respuesta no revela qué correos existen.
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found || !found.activo) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const issueOptions = currentTenant
      ? { method: 'password', claims: { tenant: currentTenant.slug } }
      : { method: 'password' };
    const { accessToken } = await this.tokens.issue(found.id, issueOptions);

    if (currentTenant) {
      return {
        accessToken,
        tenant: { slug: currentTenant.slug, name: currentTenant.name },
      };
    }
    return { accessToken };
  }

  /**
   * Auto-descubre la empresa del usuario a partir del correo electrónico en
   * `pos_master.tenant_user_lookup` y valida la contraseña contra las BDs
   * candidatas antes de devolver sesión o lista de empresas (sin filtrar
   * pertenencia a empresas ante contraseñas inválidas).
   */
  private async loginWithTenantDiscovery(email: string, password: string): Promise<LoginResult> {
    const candidates = await this.tenantManager!.findActiveTenantsByEmail(email);
    if (candidates.length === 0) {
      await this.passwordHasher.verify(password, undefined);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const matches: Array<{ tenant: TenantRow; userId: string }> = [];

    for (const candidate of candidates) {
      const db = this.tenantManager!.getTenantDb(candidate.dbName);
      const verifiedUserId = await runWithTenantContext({ tenant: candidate, db }, async () => {
        const found = await this.users.findCredentialsByEmail(email);
        const valid = await this.passwordHasher.verify(password, found?.passwordHash);
        if (!valid || !found || !found.activo) {
          return null;
        }
        return found.id;
      });

      if (verifiedUserId) {
        matches.push({ tenant: candidate, userId: verifiedUserId });
      }
    }

    if (matches.length === 0) {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (matches.length > 1) {
      return {
        requiresTenantSelection: true,
        tenants: matches.map((m) => ({ slug: m.tenant.slug, name: m.tenant.name })),
      };
    }

    const [match] = matches;
    const { accessToken } = await this.tokens.issue(match.userId, {
      method: 'password',
      claims: { tenant: match.tenant.slug },
    });

    return {
      accessToken,
      tenant: { slug: match.tenant.slug, name: match.tenant.name },
    };
  }
}
