import { z } from 'zod';
import { searchQuerySchema, booleanQuerySchema, uuidSchema } from '../catalog.schema.js';

const nameSchema = z.string().trim().min(1, 'El nombre es obligatorio').max(120);
const codeSchema = z
  .string()
  .trim()
  .min(1, 'El código es obligatorio')
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, 'El código solo admite letras, números, guiones y guiones bajos');

export const createCategorySchema = z.object({
  name: nameSchema,
  code: codeSchema,
  parentId: uuidSchema.nullable().optional(),
  active: z.boolean().default(true),
});
export type CreateCategory = z.infer<typeof createCategorySchema>;

/** PATCH parcial: sin valores por defecto, solo se actualiza lo que llega. */
export const updateCategorySchema = z
  .object({
    name: nameSchema,
    code: codeSchema,
    parentId: uuidSchema.nullable(),
    active: z.boolean(),
  })
  .partial();
export type UpdateCategory = z.infer<typeof updateCategorySchema>;

export const listCategoriesQuerySchema = z.object({
  search: searchQuerySchema,
  active: booleanQuerySchema.optional(),
});
export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;
