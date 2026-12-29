import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth.types.js';
import { UserPolicy } from '../auth/access.policy.js';
import {
  updateBusinessSettingsSchema,
  type UpdateBusinessSettings,
} from './settings.schema.js';
import { SettingsService } from './settings.service.js';
import type { BusinessSettingsDto } from './settings.types.js';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** Público para mostrar nombre comercial, moneda y formato desde `/login`. */
  @Get('business')
  getBusinessSettings(): Promise<BusinessSettingsDto> {
    return this.settings.getBusinessSettings();
  }

  @UseGuards(AuthenticationGuard, AuthorizationGuard)
  @Can(UserPolicy, 'update')
  @Patch('business')
  updateBusinessSettings(
    @Body({ schema: updateBusinessSettingsSchema }) body: UpdateBusinessSettings,
    @CurrentUser() user?: AuthUser,
  ): Promise<BusinessSettingsDto> {
    return user
      ? this.settings.updateBusinessSettings(body, user)
      : this.settings.updateBusinessSettings(body);
  }
}
