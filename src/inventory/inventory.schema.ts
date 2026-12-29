import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { booleanQuerySchema, moneySchema, uuidSchema } from '../catalog/catalog.schema.js';

/** Cantidad positiva para columnas numeric(12, 3): hasta 9 enteros y 3 decimales. */
const POSITIVE_QUANTITY_PATTERN = /^\d{1,9}(\.\d{1,3})?$/;
/** Cantidad con signo para ajustes en columnas numeric(12, 3). */
const SIGNED_QUANTITY_PATTERN = /^-?\d{1,9}(\.\d{1,3})?$/;

export const stockMovementTypeSchema = z.enum(['in', 'out', 'adjustment']);

export const listWarehousesQuerySchema = z.object({
  active: booleanQuerySchema.optional(),
});
export type ListWarehousesQuery = z.infer<typeof listWarehousesQuerySchema>;

export const createWarehouseSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'El código es obligatorio')
    .max(32, 'El código no puede superar 32 caracteres'),
  name: z
    .string()
    .trim()
    .min(1, 'El nombre es obligatorio')
    .max(120, 'El nombre no puede superar 120 caracteres'),
  active: z.boolean().optional(),
});
export type CreateWarehouse = z.infer<typeof createWarehouseSchema>;

export const updateWarehouseSchema = z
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
      .max(120, 'El nombre no puede superar 120 caracteres')
      .optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => data.code !== undefined || data.name !== undefined || data.active !== undefined, {
    message: 'Debes indicar al menos un campo para actualizar',
  });
export type UpdateWarehouse = z.infer<typeof updateWarehouseSchema>;

export const listBalancesQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
  variantId: uuidSchema.optional(),
});
export type ListBalancesQuery = z.infer<typeof listBalancesQuerySchema>;

export const listAlertsQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
});
export type ListAlertsQuery = z.infer<typeof listAlertsQuerySchema>;

export const listValuationQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
});
export type ListValuationQuery = z.infer<typeof listValuationQuerySchema>;

export const setMinStockSchema = z.object({
  variantId: uuidSchema,
  warehouseId: uuidSchema,
  minStock: z
    .string()
    .trim()
    .regex(
      POSITIVE_QUANTITY_PATTERN,
      'El stock mínimo debe ser un decimal mayor o igual a cero con hasta 9 enteros y 3 decimales',
    ),
});
export type SetMinStock = z.infer<typeof setMinStockSchema>;

export const listMovementsQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
  variantId: uuidSchema.optional(),
  limit: z.coerce
    .number()
    .int('El límite debe ser un número entero')
    .min(1, 'El límite debe ser al menos 1')
    .max(200, 'El límite no puede superar 200')
    .default(50),
});
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;

// Cantidades e importes llegan como cadenas y se guardan en NUMERIC: nunca pasan por `number`.
export const createAdjustmentSchema = z
  .object({
    variantId: uuidSchema,
    warehouseId: uuidSchema,
    type: stockMovementTypeSchema,
    quantity: z.string().trim().min(1, 'La cantidad es obligatoria'),
    unitCost: moneySchema.optional(),
    reason: z.string().trim().min(1, 'El motivo es obligatorio').max(500),
    referenceType: z.string().trim().min(1, 'El tipo de referencia no puede estar vacío').max(60).optional(),
    referenceId: uuidSchema.optional(),
    lotNumber: z
      .string()
      .trim()
      .min(1, 'El número de lote no puede estar vacío')
      .max(80, 'El número de lote no puede superar 80 caracteres')
      .optional(),
    expiresAt: z
      .string()
      .trim()
      .refine((value) => !Number.isNaN(Date.parse(value)), 'La fecha de vencimiento no es válida')
      .optional(),
    serialNumbers: z
      .array(
        z
          .string()
          .trim()
          .min(1, 'El número de serie no puede estar vacío')
          .max(120, 'El número de serie no puede superar 120 caracteres'),
      )
      .max(500)
      .optional(),
  })
  .superRefine((data, ctx) => {
    const isAdjustment = data.type === 'adjustment';
    const pattern = isAdjustment ? SIGNED_QUANTITY_PATTERN : POSITIVE_QUANTITY_PATTERN;
    if (!pattern.test(data.quantity)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message: isAdjustment
          ? 'La cantidad de un ajuste debe ser un decimal con signo de hasta 9 enteros y 3 decimales'
          : 'La cantidad debe ser un decimal positivo con hasta 9 enteros y 3 decimales',
      });
      return;
    }

    const quantity = new Decimal(data.quantity);
    if (isAdjustment && quantity.isZero()) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message: 'La cantidad del ajuste debe ser distinta de cero',
      });
    } else if (!isAdjustment && quantity.lte(0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message: 'La cantidad debe ser mayor que cero',
      });
    }
  });
export type CreateAdjustment = z.infer<typeof createAdjustmentSchema>;

export const stockTransferStatusSchema = z.enum(['in_transit', 'received', 'cancelled']);

export const listTransfersQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
  status: stockTransferStatusSchema.optional(),
  limit: z.coerce
    .number()
    .int('El límite debe ser un número entero')
    .min(1, 'El límite debe ser al menos 1')
    .max(200, 'El límite no puede superar 200')
    .default(50),
});
export type ListTransfersQuery = z.infer<typeof listTransfersQuerySchema>;

const transferLineSchema = z
  .object({
    variantId: uuidSchema,
    quantity: z
      .string()
      .trim()
      .regex(POSITIVE_QUANTITY_PATTERN, 'La cantidad debe ser un decimal positivo con hasta 9 enteros y 3 decimales'),
  })
  .superRefine((line, ctx) => {
    if (new Decimal(line.quantity).lte(0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message: 'La cantidad debe ser mayor que cero',
      });
    }
  });

export const createTransferSchema = z
  .object({
    fromWarehouseId: uuidSchema,
    toWarehouseId: uuidSchema,
    notes: z.string().trim().max(500, 'Las notas no pueden superar 500 caracteres').optional(),
    lines: z.array(transferLineSchema).min(1, 'Debes incluir al menos una variante en la transferencia').max(100),
  })
  .superRefine((data, ctx) => {
    if (data.fromWarehouseId === data.toWarehouseId) {
      ctx.addIssue({
        code: 'custom',
        path: ['toWarehouseId'],
        message: 'El almacén destino debe ser distinto al almacén origen',
      });
    }

    const seen = new Set<string>();
    data.lines.forEach((line, index) => {
      if (seen.has(line.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'variantId'],
          message: 'No puedes repetir la misma variante en la transferencia',
        });
      }
      seen.add(line.variantId);
    });
  });
export type CreateTransfer = z.infer<typeof createTransferSchema>;

export const cancelTransferSchema = z.object({
  reason: z.string().trim().min(1, 'El motivo de cancelación es obligatorio').max(500),
});
export type CancelTransfer = z.infer<typeof cancelTransferSchema>;

export const stockCountTypeSchema = z.enum(['full', 'cycle']);
export const stockCountStatusSchema = z.enum(['open', 'closed', 'cancelled']);

export const listCountsQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
  status: stockCountStatusSchema.optional(),
  type: stockCountTypeSchema.optional(),
  limit: z.coerce
    .number()
    .int('El límite debe ser un número entero')
    .min(1, 'El límite debe ser al menos 1')
    .max(200, 'El límite no puede superar 200')
    .default(50),
});
export type ListCountsQuery = z.infer<typeof listCountsQuerySchema>;

export const createCountSchema = z.object({
  warehouseId: uuidSchema,
  type: stockCountTypeSchema,
  notes: z.string().trim().max(500, 'Las notas no pueden superar 500 caracteres').optional(),
  variantIds: z.array(uuidSchema).max(500).optional(),
});
export type CreateCount = z.infer<typeof createCountSchema>;

const countLineUpsertSchema = z.object({
  variantId: uuidSchema,
  countedQuantity: z
    .string()
    .trim()
    .regex(
      POSITIVE_QUANTITY_PATTERN,
      'La cantidad contada debe ser un decimal mayor o igual a cero con hasta 9 enteros y 3 decimales',
    ),
});

export const upsertCountLinesSchema = z
  .object({
    lines: z.array(countLineUpsertSchema).min(1, 'Debes enviar al menos una línea de conteo').max(500),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.lines.forEach((line, index) => {
      if (seen.has(line.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', index, 'variantId'],
          message: 'No puedes repetir la misma variante en el mismo envío',
        });
      }
      seen.add(line.variantId);
    });
  });
export type UpsertCountLines = z.infer<typeof upsertCountLinesSchema>;

export const cancelCountSchema = z.object({
  reason: z.string().trim().min(1, 'El motivo de cancelación es obligatorio').max(500),
});
export type CancelCount = z.infer<typeof cancelCountSchema>;

export const stockSerialStatusSchema = z.enum(['available', 'sold', 'adjusted_out']);

export const listLotsQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
  variantId: uuidSchema.optional(),
  onlyAvailable: booleanQuerySchema.optional(),
  expiringWithinDays: z.coerce
    .number()
    .int('Los días deben ser un entero')
    .min(0, 'Los días deben ser mayor o igual a 0')
    .max(3650, 'Los días no pueden superar 3650')
    .optional(),
});
export type ListLotsQuery = z.infer<typeof listLotsQuerySchema>;

export const listSerialsQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
  variantId: uuidSchema.optional(),
  status: stockSerialStatusSchema.optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce
    .number()
    .int('El límite debe ser un número entero')
    .min(1, 'El límite debe ser al menos 1')
    .max(200, 'El límite no puede superar 200')
    .default(50),
});
export type ListSerialsQuery = z.infer<typeof listSerialsQuerySchema>;
