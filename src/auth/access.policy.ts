import { Policy } from '@nestjs/authorization';
import type { AuthUser } from './auth.types.js';
import type { Permission } from './permissions.js';

/** `true` si hay sesión y el usuario posee el permiso indicado. */
function hasPermission(user: AuthUser | null, required: Permission): boolean {
  if (user === null) return false;
  return user.permissions.includes(required);
}

/** `true` si hay sesión y el usuario posee alguno de los permisos indicados. */
function hasAnyPermission(user: AuthUser | null, allowed: readonly Permission[]): boolean {
  if (user === null) return false;
  return user.permissions.some((permission) => allowed.includes(permission));
}

/**
 * Catálogo: lectura para `catalog:read` o `sales:create` (caja consulta productos);
 * escritura separada en `create`, `update` y `delete`.
 * Los permisos llegan en cada petición desde la base de datos, nunca desde el token.
 */
@Policy()
export class CatalogPolicy {
  read(user: AuthUser | null): boolean {
    return hasAnyPermission(user, ['catalog:read', 'sales:create']);
  }

  create(user: AuthUser | null): boolean {
    return hasPermission(user, 'catalog:create');
  }

  update(user: AuthUser | null): boolean {
    return hasPermission(user, 'catalog:update');
  }

  delete(user: AuthUser | null): boolean {
    return hasPermission(user, 'catalog:delete');
  }
}

/**
 * Ventas: lectura estricta con `sales:read`, política de descuentos con
 * `sales:create` o `sales:read`, creación con `sales:create` y anulación con `sales:void`.
 */
@Policy()
export class SalesPolicy {
  read(user: AuthUser | null): boolean {
    return hasPermission(user, 'sales:read');
  }

  readDiscountPolicy(user: AuthUser | null): boolean {
    return hasAnyPermission(user, ['sales:create', 'sales:read']);
  }

  create(user: AuthUser | null): boolean {
    return hasPermission(user, 'sales:create');
  }

  void(user: AuthUser | null): boolean {
    return hasPermission(user, 'sales:void');
  }
}

/**
 * Inventario: almacenes y saldos aceptan `inventory:read`, `sales:create` o `cash:read`
 * (necesario para operar `/caja`); kardex exige `inventory:read` y ajustes `inventory:create`.
 */
@Policy()
export class InventoryPolicy {
  readWarehousesAndBalances(user: AuthUser | null): boolean {
    return hasAnyPermission(user, ['inventory:read', 'sales:create', 'cash:read']);
  }

  readMovements(user: AuthUser | null): boolean {
    return hasPermission(user, 'inventory:read');
  }

  create(user: AuthUser | null): boolean {
    return hasPermission(user, 'inventory:create');
  }
}

/** Caja: lectura con `cash:read`, apertura/movimientos con `cash:create` y cierre con `cash:update`. */
@Policy()
export class CashPolicy {
  read(user: AuthUser | null): boolean {
    return hasPermission(user, 'cash:read');
  }

  create(user: AuthUser | null): boolean {
    return hasPermission(user, 'cash:create');
  }

  update(user: AuthUser | null): boolean {
    return hasPermission(user, 'cash:update');
  }
}

/** Usuarios y permisos de roles: separados en `users:read`, `users:create` y `users:update`. */
@Policy()
export class UserPolicy {
  read(user: AuthUser | null): boolean {
    return hasPermission(user, 'users:read');
  }

  create(user: AuthUser | null): boolean {
    return hasPermission(user, 'users:create');
  }

  update(user: AuthUser | null): boolean {
    return hasPermission(user, 'users:update');
  }
}
