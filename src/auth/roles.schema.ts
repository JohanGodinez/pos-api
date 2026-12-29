import { z } from 'zod';
import { permissionValues } from './permissions.js';
import { userRoleSchema } from './users.schema.js';

export const roleParamSchema = userRoleSchema;

export const permissionSchema = z.enum(permissionValues, {
  error: 'Permiso no válido',
});

export const updateRolePermissionsSchema = z.object({
  permissions: z
    .array(permissionSchema, { error: 'La lista de permisos no es válida' })
    .refine((permissions) => new Set(permissions).size === permissions.length, {
      message: 'Los permisos no pueden estar duplicados',
    }),
});
export type UpdateRolePermissionsBody = z.infer<typeof updateRolePermissionsSchema>;
