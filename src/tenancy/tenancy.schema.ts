import { z } from 'zod';
import { isValidTenantSlug, normalizeTenantSlug } from './tenant-slug.util.js';

export const tenantSlugSchema = z
  .string()
  .transform((val) => normalizeTenantSlug(val) ?? '')
  .refine((val) => isValidTenantSlug(val), {
    message:
      'El slug debe tener entre 3 y 32 caracteres (minúsculas, números y guiones) y no ser reservado.',
  });

export const createTenantSchema = z.object({
  slug: tenantSlugSchema,
  name: z.string().trim().min(2).max(120),
  adminEmail: z.string().trim().email().max(255),
  adminPassword: z.string().min(8).max(256),
  businessName: z.string().trim().min(1).max(120).optional(),
  currencyCode: z.string().trim().min(3).max(3).toUpperCase().optional(),
  currencySymbol: z.string().trim().min(1).max(8).optional(),
  timeZone: z.string().trim().min(1).max(64).optional(),
});

export type CreateTenantInput = z.infer<typeof createTenantSchema>;

export const updateTenantStatusSchema = z.object({
  status: z.enum(['active', 'suspended']),
});

export type UpdateTenantStatusInput = z.infer<typeof updateTenantStatusSchema>;
