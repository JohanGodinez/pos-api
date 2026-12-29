import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { booleanQuerySchema, moneySchema, uuidSchema } from '../catalog/catalog.schema.js';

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

export const listCustomersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  active: booleanQuerySchema.optional(),
  limit: z.coerce
    .number()
    .int('El límite debe ser un número entero')
    .min(1, 'El límite debe ser al menos 1')
    .max(200, 'El límite no puede superar 200')
    .default(50),
});
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;

export const listCustomerSalesQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('El límite debe ser un número entero')
    .min(1, 'El límite debe ser al menos 1')
    .max(200, 'El límite no puede superar 200')
    .default(50),
});
export type ListCustomerSalesQuery = z.infer<typeof listCustomerSalesQuerySchema>;

export const createCustomerSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'El código del cliente es obligatorio')
    .max(32, 'El código no puede superar 32 caracteres'),
  name: z
    .string()
    .trim()
    .min(1, 'El nombre del cliente es obligatorio')
    .max(160, 'El nombre no puede superar 160 caracteres'),
  taxId: optionalNullableText(40, 'El documento fiscal'),
  email: optionalNullableEmail,
  phone: optionalNullableText(40, 'El teléfono'),
  address: optionalNullableText(300, 'La dirección'),
  priceListId: z.union([uuidSchema, z.null()]).optional(),
  creditLimit: moneySchema.optional(),
  notes: optionalNullableText(500, 'Las notas'),
  active: z.boolean().optional(),
});
export type CreateCustomer = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, 'El código no puede estar vacío')
      .max(32, 'El código no puede superar 32 caracteres')
      .optional(),
    name: z
      .string()
      .trim()
      .min(1, 'El nombre no puede estar vacío')
      .max(160, 'El nombre no puede superar 160 caracteres')
      .optional(),
    taxId: optionalNullableText(40, 'El documento fiscal'),
    email: optionalNullableEmail,
    phone: optionalNullableText(40, 'El teléfono'),
    address: optionalNullableText(300, 'La dirección'),
    priceListId: z.union([uuidSchema, z.null()]).optional(),
    creditLimit: moneySchema.optional(),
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
      data.priceListId !== undefined ||
      data.creditLimit !== undefined ||
      data.notes !== undefined ||
      data.active !== undefined,
    { message: 'Debes indicar al menos un campo para actualizar' },
  );
export type UpdateCustomer = z.infer<typeof updateCustomerSchema>;

export const registerCustomerPaymentSchema = z.object({
  amount: moneySchema.refine((value) => new Decimal(value).gt(0), 'El importe del abono debe ser mayor que cero'),
  method: z.enum(['cash', 'card', 'transfer']),
  cashSessionId: uuidSchema.optional(),
  reference: z.string().trim().max(120, 'La referencia no puede superar 120 caracteres').optional(),
  notes: z.string().trim().max(500, 'Las notas no pueden superar 500 caracteres').optional(),
});
export type RegisterCustomerPayment = z.infer<typeof registerCustomerPaymentSchema>;
