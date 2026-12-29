import { z } from 'zod';

const optionalNullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const updateBusinessSettingsSchema = z
  .object({
    businessName: z.string().trim().min(1, 'El nombre del negocio es obligatorio').max(120).optional(),
    taxId: optionalNullableText(60),
    phone: optionalNullableText(40),
    address: optionalNullableText(240),
    currencyCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'El código de moneda debe tener 3 letras ISO (ej. USD, NIO, MXN)')
      .optional(),
    currencySymbol: z.string().trim().min(1).max(6).optional(),
    timeZone: z.string().trim().min(1).max(80).optional(),
    receiptFooter: z.string().trim().min(1).max(240).optional(),
  })
  .strict();

export type UpdateBusinessSettings = z.infer<typeof updateBusinessSettingsSchema>;
