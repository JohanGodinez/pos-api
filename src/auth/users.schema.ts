import { z } from 'zod';
import { userRoleValues } from '../database/schema.js';

export const userRoleSchema = z.enum(userRoleValues, {
  error: 'Rol no válido',
});

export const userRolesSchema = z
  .array(userRoleSchema)
  .min(1, 'Debe asignar al menos un rol')
  .refine((roles) => new Set(roles).size === roles.length, {
    message: 'Los roles no pueden estar duplicados',
  });

// El máximo es el límite de `PasswordHasher` (4 KiB); no se recorta para
// respetar espacios intencionales en la contraseña.
const passwordSchema = z
  .string()
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(4096, 'La contraseña no puede superar los 4096 caracteres');

export const createUserSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'El correo es obligatorio')
    .email('El correo no es válido')
    .transform((value) => value.toLowerCase()),
  password: passwordSchema,
  roles: userRolesSchema,
});
export type CreateUserBody = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    roles: userRolesSchema.optional(),
    activo: z.boolean().optional(),
    password: passwordSchema.optional(),
  })
  .refine((data) => data.roles !== undefined || data.activo !== undefined || data.password !== undefined, {
    message: 'Debe indicar al menos un campo para actualizar',
  });
export type UpdateUserBody = z.infer<typeof updateUserSchema>;
