import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { isUniqueViolation } from '../database/pg-errors.js';
import { isMultiTenantEnabled } from '../tenancy/tenant-slug.util.js';
import { USER_REPOSITORY, type UserRepository } from './users.repository.js';

/**
 * Crea un usuario admin al arrancar solo en modo single-tenant y si
 * `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD` están definidos; sin ellas no
 * crea nada. En modo multi-tenant el admin inicial se crea al aprovisionar
 * cada empresa.
 */
@Injectable()
export class AdminSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminSeedService.name);

  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (isMultiTenantEnabled()) return;

    const email = process.env.SEED_ADMIN_EMAIL;
    const password = process.env.SEED_ADMIN_PASSWORD;
    if (!email || !password) return;

    if (await this.users.findCredentialsByEmail(email)) {
      this.logger.log(`El usuario admin ${email} ya existe: no se modifica.`);
      return;
    }

    const passwordHash = await this.passwordHasher.hash(password);
    try {
      await this.users.create({ email, passwordHash, role: 'admin' });
      this.logger.log(`Usuario admin ${email} creado.`);
    } catch (error) {
      // Otra instancia lo creó a la vez: el índice único de email lo resuelve.
      if (!isUniqueViolation(error)) throw error;
      this.logger.log(`El usuario admin ${email} ya existe: no se modifica.`);
    }
  }
}
