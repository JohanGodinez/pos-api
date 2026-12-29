import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'El correo es obligatorio').email('El correo no es válido'),
  // El máximo es el que acepta `PasswordHasher` (4 KiB); no se valida la
  // fortaleza aquí para no rechazar contraseñas puestas con reglas anteriores.
  password: z.string().min(1, 'La contraseña es obligatoria').max(4096),
});
export type LoginBody = z.infer<typeof loginSchema>;
