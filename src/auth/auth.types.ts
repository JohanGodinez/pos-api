import type { UserRole } from '../database/schema.js';
import type { Permission } from './permissions.js';

/** Usuario autenticado de la petición: nunca lleva el hash de la contraseña. */
export interface AuthUser {
  id: string;
  email: string;
  roles: UserRole[];
  permissions: Permission[];
}

/** Datos públicos de una cuenta de usuario: nunca incluye `passwordHash`. */
export interface UserSummary {
  id: string;
  email: string;
  activo: boolean;
  roles: UserRole[];
  createdAt: string;
}

/**
 * Tipos de la aplicación para `@nestjs/authentication`: `user` es lo que
 * devuelven los proveedores y `@CurrentUser()`, y `refreshTokens: false`
 * declara que `TokenService.issue()` devuelve solo el access token (opción
 * `refreshToken: false`).
 */
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
    refreshTokens: false;
  }
}
