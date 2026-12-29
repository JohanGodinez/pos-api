import { z } from 'zod';

/** Id de ruta o de cuerpo: UUID v4/v7 o cualquier UUID válido. */
export const uuidSchema = z.string().uuid('El id debe ser un UUID válido');

/** Importe decimal para columnas numeric(12, 2): hasta 10 enteros y 2 decimales. */
export const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'El importe debe ser un decimal con hasta 10 enteros y 2 decimales');

/** Porcentaje para columnas numeric(5, 2): hasta 3 enteros y 2 decimales. */
export const taxRateSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'El impuesto debe ser un decimal con hasta 3 enteros y 2 decimales');

/** Booleano de query string: "true"/"1"/"yes" y "false"/"0"/"no". */
export const booleanQuerySchema = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0', 'yes', 'no'])])
  .transform((value) => (typeof value === 'boolean' ? value : ['true', '1', 'yes'].includes(value)));

/** Texto de búsqueda opcional; una cadena vacía equivale a no filtrar. */
export const searchQuerySchema = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined || value === '' ? undefined : value));
