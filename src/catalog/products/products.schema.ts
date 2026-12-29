import { z } from 'zod';
import { moneySchema, searchQuerySchema, taxRateSchema, uuidSchema } from '../catalog.schema.js';

const skuSchema = z
  .string()
  .trim()
  .min(1, 'El SKU es obligatorio')
  .max(60)
  .regex(/^[A-Za-z0-9_.-]+$/, 'El SKU solo admite letras, números, puntos, guiones y guiones bajos');

const nameSchema = z.string().trim().min(1, 'El nombre es obligatorio').max(160);
const descriptionSchema = z.string().trim().max(2000);
const unitSchema = z.string().trim().min(1, 'La unidad es obligatoria').max(20);
const attributesSchema = z
  .record(z.string(), z.string())
  .refine(
    (value) => Object.keys(value).every((key) => key.trim().length > 0),
    'Las claves de los atributos no pueden estar vacías',
  );

export const productStatusSchema = z.enum(['active', 'draft', 'archived']);

export const createProductSchema = z.object({
  sku: skuSchema,
  name: nameSchema,
  description: descriptionSchema.nullable().optional(),
  categoryId: uuidSchema.nullable().optional(),
  brandId: uuidSchema.nullable().optional(),
  status: productStatusSchema.default('draft'),
  basePrice: moneySchema.default('0.00'),
  cost: moneySchema.default('0.00'),
  taxRate: taxRateSchema.default('0.00'),
  unit: unitSchema.default('UND'),
  trackLots: z.boolean().default(false),
  trackSerials: z.boolean().default(false),
});
export type CreateProduct = z.infer<typeof createProductSchema>;

/** PATCH parcial: sin valores por defecto, solo se actualiza lo que llega. */
export const updateProductSchema = z
  .object({
    sku: skuSchema,
    name: nameSchema,
    description: descriptionSchema.nullable(),
    categoryId: uuidSchema.nullable(),
    brandId: uuidSchema.nullable(),
    status: productStatusSchema,
    basePrice: moneySchema,
    cost: moneySchema,
    taxRate: taxRateSchema,
    unit: unitSchema,
    trackLots: z.boolean(),
    trackSerials: z.boolean(),
  })
  .partial();
export type UpdateProduct = z.infer<typeof updateProductSchema>;

export const listProductsQuerySchema = z.object({
  search: searchQuerySchema,
  categoryId: uuidSchema.optional(),
  brandId: uuidSchema.optional(),
  status: productStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

export const createVariantSchema = z.object({
  sku: skuSchema,
  name: nameSchema,
  attributes: attributesSchema.default({}),
  price: moneySchema.default('0.00'),
  cost: moneySchema.default('0.00'),
  active: z.boolean().default(true),
});
export type CreateVariant = z.infer<typeof createVariantSchema>;

export const updateVariantSchema = z
  .object({
    sku: skuSchema,
    name: nameSchema,
    attributes: attributesSchema,
    price: moneySchema,
    cost: moneySchema,
    active: z.boolean(),
  })
  .partial();
export type UpdateVariant = z.infer<typeof updateVariantSchema>;

export const createBarcodeSchema = z.object({
  code: z.string().trim().min(1, 'El código de barras es obligatorio').max(64),
  variantId: uuidSchema.nullable().optional(),
  isPrimary: z.boolean().default(false),
});
export type CreateBarcode = z.infer<typeof createBarcodeSchema>;
