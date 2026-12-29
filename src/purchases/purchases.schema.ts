import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { booleanQuerySchema, moneySchema, taxRateSchema, uuidSchema } from '../catalog/catalog.schema.js';

const POSITIVE_QUANTITY_PATTERN = /^\d{1,9}(\.\d{1,3})?$/;

const positiveQuantitySchema = z
  .string()
  .trim()
  .regex(POSITIVE_QUANTITY_PATTERN, 'La cantidad debe ser un decimal positivo con hasta 9 enteros y 3 decimales')
  .refine((value) => new Decimal(value).gt(0), 'La cantidad debe ser mayor que cero');

const optionalNullableText = (max: number, label: string) =>
  z
    .union([z.string().trim().max(max, `${label} no puede superar ${max} caracteres`), z.null()])
    .optional()
    .transform((value) => (value === '' ? null : value));

const optionalNullableEmail = z
  .union([
    z
      .string()
      .trim()
      .max(160, 'El correo no puede superar 160 caracteres')
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'El correo electrónico no es válido'),
    z.null(),
  ])
  .optional()
  .transform((value) => (value === '' ? null : value));

export const listSuppliersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  active: booleanQuerySchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;

export const createSupplierSchema = z.object({
  code: z.string().trim().min(1, 'El código del proveedor es obligatorio').max(32),
  name: z.string().trim().min(1, 'El nombre del proveedor es obligatorio').max(160),
  taxId: optionalNullableText(40, 'El documento fiscal'),
  email: optionalNullableEmail,
  phone: optionalNullableText(40, 'El teléfono'),
  address: optionalNullableText(300, 'La dirección'),
  notes: optionalNullableText(500, 'Las notas'),
  active: z.boolean().optional(),
});
export type CreateSupplier = z.infer<typeof createSupplierSchema>;

export const updateSupplierSchema = z
  .object({
    code: z.string().trim().min(1, 'El código no puede estar vacío').max(32).optional(),
    name: z.string().trim().min(1, 'El nombre no puede estar vacío').max(160).optional(),
    taxId: optionalNullableText(40, 'El documento fiscal'),
    email: optionalNullableEmail,
    phone: optionalNullableText(40, 'El teléfono'),
    address: optionalNullableText(300, 'La dirección'),
    notes: optionalNullableText(500, 'Las notas'),
    active: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.code !== undefined ||
      data.name !== undefined ||
      data.taxId !== undefined ||
      data.email !== undefined ||
      data.phone !== undefined ||
      data.address !== undefined ||
      data.notes !== undefined ||
      data.active !== undefined,
    { message: 'Debes indicar al menos un campo para actualizar' },
  );
export type UpdateSupplier = z.infer<typeof updateSupplierSchema>;

export const purchaseOrderStatusSchema = z.enum(['ordered', 'partial', 'received', 'cancelled']);

export const listPurchaseOrdersQuerySchema = z.object({
  supplierId: uuidSchema.optional(),
  warehouseId: uuidSchema.optional(),
  status: purchaseOrderStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListPurchaseOrdersQuery = z.infer<typeof listPurchaseOrdersQuerySchema>;

const createPurchaseOrderLineSchema = z.object({
  variantId: uuidSchema,
  quantity: positiveQuantitySchema,
  unitCost: moneySchema,
  taxRate: taxRateSchema.default('0.00'),
});

export const createPurchaseOrderSchema = z
  .object({
    supplierId: uuidSchema,
    warehouseId: uuidSchema,
    notes: z.string().trim().max(500).optional(),
    lines: z.array(createPurchaseOrderLineSchema).min(1, 'La orden necesita al menos una línea').max(200),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.lines.forEach((line, index) => {
      if (seen.has(line.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'variantId'],
          message: 'No puedes repetir la misma variante en la orden de compra',
        });
      }
      seen.add(line.variantId);
    });
  });
export type CreatePurchaseOrder = z.infer<typeof createPurchaseOrderSchema>;

const receivePurchaseOrderLineSchema = z.object({
  variantId: uuidSchema,
  quantity: positiveQuantitySchema,
  unitCost: moneySchema.optional(),
  lotNumber: z.string().trim().min(1).max(80).optional(),
  expiresAt: z
    .string()
    .trim()
    .refine((value) => !Number.isNaN(Date.parse(value)), 'La fecha de vencimiento no es válida')
    .optional(),
  serialNumbers: z.array(z.string().trim().min(1).max(120)).max(500).optional(),
});

export const receivePurchaseOrderSchema = z
  .object({
    lines: z.array(receivePurchaseOrderLineSchema).min(1, 'Debes indicar al menos una línea a recibir').max(200),
    notes: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.lines.forEach((line, index) => {
      if (seen.has(line.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'variantId'],
          message: 'No puedes repetir la misma variante en la recepción',
        });
      }
      seen.add(line.variantId);
    });
  });
export type ReceivePurchaseOrder = z.infer<typeof receivePurchaseOrderSchema>;

export const cancelPurchaseOrderSchema = z.object({
  reason: z.string().trim().min(1, 'El motivo de cancelación es obligatorio').max(500),
});
export type CancelPurchaseOrder = z.infer<typeof cancelPurchaseOrderSchema>;
