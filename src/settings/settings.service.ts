import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { writeAuditLog, type AuditActor } from '../database/audit.js';
import { DRIZZLE, type DrizzleDatabase } from '../database/database.module.js';
import { businessSettings, type BusinessSettingsRow } from '../database/schema.js';
import type { UpdateBusinessSettings } from './settings.schema.js';
import type { BusinessSettingsDto } from './settings.types.js';

const DEFAULT_SETTINGS_ID = 'default';

const DEFAULT_VALUES = {
  id: DEFAULT_SETTINGS_ID,
  businessName: 'Mi Negocio',
  taxId: null,
  phone: null,
  address: null,
  currencyCode: 'USD',
  currencySymbol: '$',
  timeZone: 'America/Managua',
  receiptFooter: '¡Gracias por su compra!',
};

function toDto(row: BusinessSettingsRow): BusinessSettingsDto {
  return {
    businessName: row.businessName,
    taxId: row.taxId,
    phone: row.phone,
    address: row.address,
    currencyCode: row.currencyCode,
    currencySymbol: row.currencySymbol,
    timeZone: row.timeZone,
    receiptFooter: row.receiptFooter,
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class SettingsService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async getBusinessSettings(): Promise<BusinessSettingsDto> {
    const [existing] = await this.db
      .select()
      .from(businessSettings)
      .where(eq(businessSettings.id, DEFAULT_SETTINGS_ID));

    if (existing) {
      return toDto(existing);
    }

    const [created] = await this.db
      .insert(businessSettings)
      .values(DEFAULT_VALUES)
      .onConflictDoNothing()
      .returning();

    if (created) {
      return toDto(created);
    }

    const [reloaded] = await this.db
      .select()
      .from(businessSettings)
      .where(eq(businessSettings.id, DEFAULT_SETTINGS_ID));

    return toDto(reloaded);
  }

  async updateBusinessSettings(
    input: UpdateBusinessSettings,
    actor?: AuditActor,
  ): Promise<BusinessSettingsDto> {
    const current = await this.getBusinessSettings();
    const now = new Date();

    const nextValues = {
      businessName: input.businessName ?? current.businessName,
      taxId: input.taxId !== undefined ? input.taxId : current.taxId,
      phone: input.phone !== undefined ? input.phone : current.phone,
      address: input.address !== undefined ? input.address : current.address,
      currencyCode: input.currencyCode ?? current.currencyCode,
      currencySymbol: input.currencySymbol ?? current.currencySymbol,
      timeZone: input.timeZone ?? current.timeZone,
      receiptFooter: input.receiptFooter ?? current.receiptFooter,
      updatedAt: now,
    };

    const [updated] = await this.db
      .update(businessSettings)
      .set(nextValues)
      .where(eq(businessSettings.id, DEFAULT_SETTINGS_ID))
      .returning();

    await writeAuditLog(this.db, {
      actor,
      action: 'business_settings.update',
      entityType: 'business_settings',
      summary: `Actualizó la configuración del negocio (${updated.businessName}, ${updated.currencyCode})`,
      metadata: {
        businessName: updated.businessName,
        currencyCode: updated.currencyCode,
        currencySymbol: updated.currencySymbol,
      },
    });

    return toDto(updated);
  }
}
