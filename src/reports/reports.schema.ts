import { z } from 'zod';
import { uuidSchema } from '../catalog/catalog.schema.js';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

function isValidIsoDateOrDateTime(value: string): boolean {
  if (ISO_DATE_PATTERN.test(value)) {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  }
  if (!ISO_DATETIME_PATTERN.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

export function parseReportBoundaryDate(value: string, boundary: 'from' | 'to'): Date {
  if (ISO_DATE_PATTERN.test(value)) {
    return new Date(boundary === 'from' ? `${value}T00:00:00.000Z` : `${value}T23:59:59.999Z`);
  }
  return new Date(value);
}

const dateQuerySchema = z
  .string()
  .trim()
  .refine(isValidIsoDateOrDateTime, 'La fecha debe tener formato ISO válido (YYYY-MM-DD)');

export const salesSummaryQuerySchema = z.object({
  from: dateQuerySchema.optional(),
  to: dateQuerySchema.optional(),
  warehouseId: uuidSchema.optional(),
});
export type SalesSummaryQuery = z.infer<typeof salesSummaryQuerySchema>;

export const topProductsQuerySchema = z.object({
  from: dateQuerySchema.optional(),
  to: dateQuerySchema.optional(),
  warehouseId: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type TopProductsQuery = z.infer<typeof topProductsQuerySchema>;

export const noRotationQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(3650).default(30),
  warehouseId: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type NoRotationQuery = z.infer<typeof noRotationQuerySchema>;

export const reconciliationQuerySchema = z.object({
  warehouseId: uuidSchema.optional(),
});
export type ReconciliationQuery = z.infer<typeof reconciliationQuerySchema>;

export const auditLogsQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type AuditLogsQuery = z.infer<typeof auditLogsQuerySchema>;
