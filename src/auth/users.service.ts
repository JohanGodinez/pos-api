import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { isUniqueViolation } from '../database/pg-errors.js';
import type { AuthUser, UserSummary } from './auth.types.js';
import type { CreateUserBody, UpdateUserBody } from './users.schema.js';
import { USER_REPOSITORY, type UpdateUserData, type UserRepository } from './users.repository.js';

@Injectable()
export class UsersService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  list(): Promise<UserSummary[]> {
    return this.users.findAll();
  }

  async create(input: CreateUserBody): Promise<UserSummary> {
    const passwordHash = await this.passwordHasher.hash(input.password);
    try {
      return await this.users.createWithRoles({
        email: input.email,
        passwordHash,
        roles: input.roles,
      });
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
    return updated;
  }
}
