import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import {
  CashPolicy,
  CatalogPolicy,
  InventoryPolicy,
  SalesPolicy,
  UserPolicy,
} from './access.policy.js';
import { AdminSeedService } from './admin-seed.service.js';
import { resolveAccessTokenKey } from './auth.config.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthProvider } from './jwt-auth.provider.js';
import {
  DrizzleRolePermissionsRepository,
  ROLE_PERMISSIONS_REPOSITORY,
} from './role-permissions.repository.js';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';
import { UsersController } from './users.controller.js';
import { DrizzleUserRepository, USER_REPOSITORY } from './users.repository.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [
    AuthenticationModule.forRoot({
      accessToken: { key: resolveAccessTokenKey(), ttl: '15m' },
      refreshToken: false,
      // Sin guard global: cada controlador declara
      // `@UseGuards(AuthenticationGuard, AuthorizationGuard)`.
      globalGuard: false,
    }),
    // Sin guard global: cada controlador protegido declara los dos guards en
    // ese orden (autenticación antes que autorización).
    AuthorizationModule.forRoot({
      globalGuard: false,
      policies: [CatalogPolicy, SalesPolicy, InventoryPolicy, CashPolicy, UserPolicy],
    }),
  ],
  controllers: [AuthController, UsersController, RolesController],
  providers: [
    { provide: ROLE_PERMISSIONS_REPOSITORY, useClass: DrizzleRolePermissionsRepository },
    { provide: USER_REPOSITORY, useClass: DrizzleUserRepository },
    AuthService,
    UsersService,
    RolesService,
    JwtAuthProvider,
    AdminSeedService,
  ],
})
export class AuthModule {}
