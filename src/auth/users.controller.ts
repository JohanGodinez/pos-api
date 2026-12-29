import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { uuidSchema } from '../catalog/catalog.schema.js';
import { UserPolicy } from './access.policy.js';
import type { AuthUser, UserSummary } from './auth.types.js';
import {
  createUserSchema,
  updateUserSchema,
  type CreateUserBody,
  type UpdateUserBody,
} from './users.schema.js';
import { UsersService } from './users.service.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Can(UserPolicy, 'read')
  @Get()
  list(): Promise<UserSummary[]> {
    return this.users.list();
  }

  @Can(UserPolicy, 'create')
  @Post()
  create(@Body({ schema: createUserSchema }) body: CreateUserBody): Promise<UserSummary> {
    return this.users.create(body);
  }

  @Can(UserPolicy, 'update')
  @Patch(':id')
  update(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUserBody,
    @CurrentUser() actor: AuthUser,
  ): Promise<UserSummary> {
    return this.users.update(id, body, actor);
  }
}
