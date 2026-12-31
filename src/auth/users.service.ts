import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { isUniqueViolation } from '../database/pg-errors.js';
import { TenantConnectionManager } from '../tenancy/tenant-connection.manager.js';
import { getCurrentTenant } from '../tenancy/tenant-context.js';
import type { AuthUser, UserSummary } from './auth.types.js';
import type { CreateUserBody, UpdateUserBody } from './users.schema.js';
import { USER_REPOSITORY, type UpdateUserData, type UserRepository } from './users.repository.js';

@Injectable()
export class UsersService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    @Optional() private readonly tenantManager?: TenantConnectionManager,
  ) {}

  list(): Promise<UserSummary[]> {
    return this.users.findAll();
  }

  async create(input: CreateUserBody): Promise<UserSummary> {
    const passwordHash = await this.passwordHasher.hash(input.password);
    try {
      const created = await this.users.createWithRoles({
        email: input.email,
        passwordHash,
        roles: input.roles,
      });
      const currentTenant = getCurrentTenant();
      if (currentTenant && this.tenantManager) {
        await this.tenantManager.registerUserEmail(created.email, currentTenant.id);
      }
      return created;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un usuario con el correo "${input.email}"`);
      }
      throw error;
    }
  }

  async update(id: string, input: UpdateUserBody, actor: AuthUser): Promise<UserSummary> {
    if (id === actor.id) {
      if (input.activo === false) {
        throw new BadRequestException('No puedes desactivar tu propia cuenta');
      }
      if (input.roles !== undefined && !input.roles.includes('admin')) {
        throw new BadRequestException('No puedes quitarte tu propio rol de administrador');
      }
    }

    const changes: UpdateUserData = {};
    if (input.activo !== undefined) changes.activo = input.activo;
    if (input.roles !== undefined) changes.roles = input.roles;
    if (input.password !== undefined) {
      changes.passwordHash = await this.passwordHasher.hash(input.password);
    }

    const updated = await this.users.update(id, changes);
    if (!updated) {
      throw new NotFoundException('El usuario no existe');
    }

    const currentTenant = getCurrentTenant();
    if (currentTenant && this.tenantManager && input.activo !== undefined) {
      if (updated.activo) {
        await this.tenantManager.registerUserEmail(updated.email, currentTenant.id);
      } else {
        await this.tenantManager.unregisterUserEmail(updated.email, currentTenant.id);
      }
    }

    return updated;
  }
}
