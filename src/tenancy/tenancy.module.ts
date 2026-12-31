import { Global, Module } from '@nestjs/common';
import { PlatformApiKeyGuard } from './platform-api-key.guard.js';
import { TenantConnectionManager } from './tenant-connection.manager.js';
import { TenantResolutionMiddleware } from './tenant-resolution.middleware.js';
import { TenantsController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';

@Global()
@Module({
  controllers: [TenantsController],
  providers: [
    TenantConnectionManager,
    TenantResolutionMiddleware,
    PlatformApiKeyGuard,
    TenantsService,
  ],
  exports: [TenantConnectionManager, TenantResolutionMiddleware, TenantsService],
})
export class TenancyModule {}
