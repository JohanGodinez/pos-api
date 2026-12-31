import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { PlatformApiKeyGuard } from './platform-api-key.guard.js';
import {
  createTenantSchema,
  tenantSlugSchema,
  updateTenantStatusSchema,
  type CreateTenantInput,
  type UpdateTenantStatusInput,
} from './tenancy.schema.js';
import { TenantsService, type MigrateAllResult, type TenantDto } from './tenants.service.js';

@UseGuards(PlatformApiKeyGuard)
@Controller('platform/tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  listTenants(): Promise<TenantDto[]> {
    return this.tenants.listTenants();
  }

  @Post()
  createTenant(@Body({ schema: createTenantSchema }) body: CreateTenantInput): Promise<TenantDto> {
    return this.tenants.createTenant(body);
  }

  @Patch(':slug/status')
  updateStatus(
    @Param('slug', { schema: tenantSlugSchema }) slug: string,
    @Body({ schema: updateTenantStatusSchema }) body: UpdateTenantStatusInput,
  ): Promise<TenantDto> {
    return this.tenants.updateTenantStatus(slug, body);
  }

  @Post('migrate-all')
  @HttpCode(200)
  migrateAll(): Promise<MigrateAllResult> {
    return this.tenants.migrateAllActiveTenants();
  }
}
