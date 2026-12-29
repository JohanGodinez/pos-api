import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { moneySchema, uuidSchema } from '../catalog/catalog.schema.js';

/** Importe monetario estrictamente mayor que cero para columnas numeric(12, 2). */
const positiveMoneySchema = moneySchema.refine(
  (value) => new Decimal(value).gt(0),
  'El importe debe ser mayor que cero',
);

export const cashSessionStatusSchema = z.enum(['open', 'closed']);
export const cashMovementTypeSchema = z.enum(['in', 'out']);

// Los importes llegan como cadenas y se guardan en NUMERIC: nunca pasan por `number`.
export const openCashSessionSchema = z.object({
  warehouseId: uuidSchema,
  openingAmount: moneySchema.default('0.00'),
  notes: z.string().trim().max(500).optional(),
});
export type OpenCashSession = z.infer<typeof openCashSessionSchema>;

export const currentCashSessionQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
});
export type CurrentCashSessionQuery = z.infer<typeof currentCashSessionQuerySchema>;

export const listCashSessionsQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
  status: cashSessionStatusSchema.optional(),
  limit: z.coerce
    .number()
    .int('El límite debe ser un número entero')
    .min(1, 'El límite debe ser al menos 1')
    .max(200, 'El límite no puede superar 200')
    .default(50),
});
export type ListCashSessionsQuery = z.infer<typeof listCashSessionsQuerySchema>;

export const createCashMovementSchema = z.object({
  type: cashMovementTypeSchema,
  amount: positiveMoneySchema,
  reason: z.string().trim().min(1, 'El motivo es obligatorio').max(500),
});
export type CreateCashMovement = z.infer<typeof createCashMovementSchema>;

export const closeCashSessionSchema = z.object({
  closingAmount: moneySchema,
  notes: z.string().trim().max(500).optional(),
});
export type CloseCashSession = z.infer<typeof closeCashSessionSchema>;
