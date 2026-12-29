import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { moneySchema, taxRateSchema, uuidSchema } from '../catalog/catalog.schema.js';

/** Cantidad para columnas numeric(12, 3): hasta 9 enteros y 3 decimales, siempre mayor que cero. */
const quantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'La cantidad debe ser un decimal con hasta 9 enteros y 3 decimales')
  .refine((value) => new Decimal(value).gt(0), 'La cantidad debe ser mayor que cero');

export const paymentMethodSchema = z.enum(['cash', 'card', 'transfer', 'credit']);
export const saleStatusSchema = z.enum(['completed', 'pending_review', 'voided']);

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function isValidIsoDateOrDateTime(value: string): boolean {
  if (ISO_DATE_PATTERN.test(value)) return isValidIsoDate(value);
  if (!ISO_DATETIME_PATTERN.test(value)) return false;
  if (!isValidIsoDate(value.slice(0, 10))) return false;
  return !Number.isNaN(Date.parse(value));
}

export function parseSalesBoundaryDate(value: string, boundary: 'from' | 'to'): Date {
  if (ISO_DATE_PATTERN.test(value)) {
    return new Date(boundary === 'from' ? `${value}T00:00:00.000Z` : `${value}T23:59:59.999Z`);
  }
  return new Date(value);
}

const dateQuerySchema = z
  .string()
  .trim()
  .refine(isValidIsoDateOrDateTime, 'La fecha debe tener formato ISO válido (YYYY-MM-DD o fecha y hora ISO)');

export const listSalesQuerySchema = z
  .object({
    status: saleStatusSchema.optional(),
    warehouseId: uuidSchema.optional(),
    cashSessionId: uuidSchema.optional(),
    customerId: uuidSchema.optional(),
    from: dateQuerySchema.optional(),
    to: dateQuerySchema.optional(),
    limit: z.coerce
      .number()
      .int('El límite debe ser un número entero')
      .min(1, 'El límite debe ser al menos 1')
      .max(200, 'El límite no puede superar 200')
      .default(50),
  })
  .refine(
    (query) => {
      if (!query.from || !query.to) return true;
      return (
        parseSalesBoundaryDate(query.from, 'from').getTime() <= parseSalesBoundaryDate(query.to, 'to').getTime()
      );
    },
    {
      message: 'La fecha inicial no puede ser posterior a la fecha final',
      path: ['from'],
    },
  );
export type ListSalesQuery = z.infer<typeof listSalesQuerySchema>;

export const voidSaleSchema = z.object({
  reason: z.string().trim().min(1, 'El motivo de anulación es obligatorio').max(500),
});
export type VoidSale = z.infer<typeof voidSaleSchema>;

const createSaleReturnLineSchema = z.object({
  saleLineId: uuidSchema,
  quantity: quantitySchema,
});

export const createSaleReturnSchema = z
  .object({
    refundMethod: paymentMethodSchema,
    reason: z.string().trim().min(1, 'El motivo de la devolución es obligatorio').max(500),
    lines: z.array(createSaleReturnLineSchema).min(1, 'Debes indicar al menos una línea a devolver').max(200),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.lines.forEach((line, index) => {
      if (seen.has(line.saleLineId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'saleLineId'],
          message: 'No puedes repetir la misma línea en una devolución',
        });
      }
      seen.add(line.saleLineId);
    });
  });
export type CreateSaleReturn = z.infer<typeof createSaleReturnSchema>;

// Los importes llegan como cadenas y se guardan en NUMERIC: nunca pasan por `number`.
export const createSaleLineSchema = z.object({
  variantId: uuidSchema,
  quantity: quantitySchema,
  unitPrice: moneySchema,
  discountAmount: moneySchema.default('0.00'),
  taxRate: taxRateSchema.default('0.00'),
});
export type CreateSaleLine = z.infer<typeof createSaleLineSchema>;

export const createSalePaymentSchema = z.object({
  method: paymentMethodSchema,
  amount: moneySchema,
  /** Efectivo entregado, solo para calcular el cambio. */
  tendered: moneySchema.optional(),
  reference: z.string().trim().max(120).optional(),
});
export type CreateSalePayment = z.infer<typeof createSalePaymentSchema>;

export const createSaleSchema = z
  .object({
    /** UUID generado en la caja: identifica la venta entre reintentos. */
    clientUuid: uuidSchema,
    cashSessionId: uuidSchema,
    customerId: uuidSchema.optional(),
    lines: z.array(createSaleLineSchema).min(1, 'La venta necesita al menos una línea'),
    payments: z.array(createSalePaymentSchema).min(1, 'La venta necesita al menos un pago'),
    /** Descuento global a nivel de ticket (cadena decimal >= 0). */
    discountAmount: moneySchema.default('0.00'),
    notes: z.string().trim().max(500).optional(),
    /** `true` cuando la venta se registró sin conexión y se sincroniza después. */
    offlineSynced: z.boolean().default(false),
  })
  .refine((sale) => new Set(sale.lines.map((line) => line.variantId)).size === sale.lines.length, {
    message: 'La misma variante no puede aparecer en dos líneas de la venta',
    path: ['lines'],
  });
export type CreateSale = z.infer<typeof createSaleSchema>;
