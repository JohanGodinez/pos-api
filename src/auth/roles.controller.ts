import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import type { UserRole } from '../database/schema.js';
import { UserPolicy } from './access.policy.js';
import {
  roleParamSchema,
  updateRolePermissionsSchema,
  type UpdateRolePermissionsBody,
} from './roles.schema.js';
import {
  RolesService,
  type RolePermissionsResponse,
  type UpdateRolePermissionsResponse,
} from './roles.service.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Can(UserPolicy, 'read')
  @Get('permissions')
  getPermissions(): Promise<RolePermissionsResponse> {
    return this.roles.getPermissions();
  }

  @Can(UserPolicy, 'update')
  @Put(':role/permissions')
  updatePermissions(
    @Param('role', { schema: roleParamSchema }) role: UserRole,
    @Body({ schema: updateRolePermissionsSchema }) body: UpdateRolePermissionsBody,
  ): Promise<UpdateRolePermissionsResponse> {
    return this.roles.updatePermissions(role, body.permissions);
  }
}
