import { z } from 'zod';
import { booleanQuerySchema, moneySchema, uuidSchema } from '../catalog.schema.js';

const optionalNullableDescription = z
  .union([z.string().trim().max(240, 'La descripción no puede superar 240 caracteres'), z.null()])
  .optional()
  .transform((v) => (v === '' ? null : v));

export const listPriceListsQuerySchema = z.object({
  active: booleanQuerySchema.optional(),
});
export type ListPriceListsQuery = z.infer<typeof listPriceListsQuerySchema>;

export const createPriceListSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'El código de la lista es obligatorio')
    .max(32, 'El código no puede superar 32 caracteres'),
  name: z
    .string()
    .trim()
    .min(1, 'El nombre de la lista es obligatorio')
    .max(120, 'El nombre no puede superar 120 caracteres'),
  description: optionalNullableDescription,
  active: z.boolean().optional(),
});
export type CreatePriceList = z.infer<typeof createPriceListSchema>;

export const updatePriceListSchema = z
  .object({
    code: z.string().trim().min(1).max(32).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    description: optionalNullableDescription,
    active: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.code !== undefined ||
      d.name !== undefined ||
      d.description !== undefined ||
      d.active !== undefined,
    { message: 'Debes indicar al menos un campo para actualizar' },
  );
export type UpdatePriceList = z.infer<typeof updatePriceListSchema>;

export const replacePriceListItemsSchema = z.object({
  items: z.array(
    z.object({
      variantId: uuidSchema,
      price: moneySchema,
    }),
  ),
});
export type ReplacePriceListItems = z.infer<typeof replacePriceListItemsSchema>;
