import { z } from 'zod';
import { booleanQuerySchema, searchQuerySchema } from '../catalog.schema.js';

const nameSchema = z.string().trim().min(1, 'El nombre es obligatorio').max(120);
const codeSchema = z
  .string()
  .trim()
  .min(1, 'El código es obligatorio')
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, 'El código solo admite letras, números, guiones y guiones bajos');

export const createBrandSchema = z.object({
  name: nameSchema,
  code: codeSchema,
  active: z.boolean().default(true),
});
export type CreateBrand = z.infer<typeof createBrandSchema>;

/** PATCH parcial: sin valores por defecto, solo se actualiza lo que llega. */
export const updateBrandSchema = z
  .object({
    name: nameSchema,
    code: codeSchema,
    active: z.boolean(),
  })
  .partial();
export type UpdateBrand = z.infer<typeof updateBrandSchema>;

export const listBrandsQuerySchema = z.object({
  search: searchQuerySchema,
  active: booleanQuerySchema.optional(),
});
export type ListBrandsQuery = z.infer<typeof listBrandsQuerySchema>;
