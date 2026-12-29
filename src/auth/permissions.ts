import type { UserRole } from '../database/schema.js';

export const permissionValues = [
  'catalog:read',
  'catalog:create',
  'catalog:update',
  'catalog:delete',
  'inventory:read',
  'inventory:create',
  'sales:read',
  'sales:create',
  'sales:void',
  'cash:read',
  'cash:create',
  'cash:update',
  'users:read',
  'users:create',
  'users:update',
] as const;

export type Permission = (typeof permissionValues)[number];

export interface PermissionCatalogItem {
  key: Permission;
  module: 'catalog' | 'inventory' | 'sales' | 'cash' | 'users';
  action: 'read' | 'create' | 'update' | 'delete' | 'void';
  label: string;
}

/** Catálogo oficial de permisos granulares con etiquetas en español para administración. */
export const PERMISSION_CATALOG: readonly PermissionCatalogItem[] = [
  { key: 'catalog:read', module: 'catalog', action: 'read', label: 'Ver catálogo' },
  { key: 'catalog:create', module: 'catalog', action: 'create', label: 'Crear en catálogo' },
  { key: 'catalog:update', module: 'catalog', action: 'update', label: 'Editar catálogo' },
  { key: 'catalog:delete', module: 'catalog', action: 'delete', label: 'Eliminar en catálogo' },
  { key: 'inventory:read', module: 'inventory', action: 'read', label: 'Ver inventario y kardex' },
  {
    key: 'inventory:create',
    module: 'inventory',
    action: 'create',
    label: 'Registrar ajustes de inventario',
  },
  { key: 'sales:read', module: 'sales', action: 'read', label: 'Ver ventas' },
  { key: 'sales:create', module: 'sales', action: 'create', label: 'Registrar ventas' },
  { key: 'sales:void', module: 'sales', action: 'void', label: 'Anular ventas' },
  { key: 'cash:read', module: 'cash', action: 'read', label: 'Ver caja y turnos' },
  {
    key: 'cash:create',
    module: 'cash',
    action: 'create',
    label: 'Abrir caja y registrar movimientos',
  },
  {
    key: 'cash:update',
    module: 'cash',
    action: 'update',
    label: 'Cerrar caja y realizar arqueo',
  },
  { key: 'users:read', module: 'users', action: 'read', label: 'Ver usuarios y permisos' },
  { key: 'users:create', module: 'users', action: 'create', label: 'Crear usuarios' },
  { key: 'users:update', module: 'users', action: 'update', label: 'Editar usuarios y permisos' },
];

/** Matriz inicial por defecto alineada con la migración SQL de `role_permission`. */
export const DEFAULT_ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
  admin: [...permissionValues],
  supervisor: [
    'catalog:read',
    'catalog:create',
    'catalog:update',
    'catalog:delete',
    'inventory:read',
    'inventory:create',
    'sales:read',
    'sales:create',
    'sales:void',
    'cash:read',
    'cash:create',
    'cash:update',
  ],
  cajero: ['sales:create', 'cash:read', 'cash:create', 'cash:update'],
  bodeguero: ['catalog:read', 'inventory:read', 'inventory:create'],
};

/** Permisos que `admin` nunca puede perder para evitar bloquear la administración. */
export const REQUIRED_ADMIN_PERMISSIONS: readonly Permission[] = ['users:read', 'users:update'];

const PERMISSION_SET = new Set<string>(permissionValues);
const PERMISSION_ORDER = new Map<Permission, number>(
  permissionValues.map((permission, index) => [permission, index]),
);

export function isPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}

/** Elimina duplicados y ordena según `permissionValues`. */
export function sortPermissions(permissions: Iterable<Permission>): Permission[] {
  const unique = new Set(permissions);
  return [...unique].sort(
    (a, b) => (PERMISSION_ORDER.get(a) ?? 0) - (PERMISSION_ORDER.get(b) ?? 0),
  );
}

export function buildRolePermissionsMap(
  rows: readonly { role: UserRole; permission: string }[],
): Record<UserRole, Permission[]> {
  const map: Record<UserRole, Set<Permission>> = {
    admin: new Set(),
    supervisor: new Set(),
    cajero: new Set(),
    bodeguero: new Set(),
  };

  for (const row of rows) {
    if (isPermission(row.permission)) {
      map[row.role].add(row.permission);
    }
  }

  return {
    admin: sortPermissions(map.admin),
    supervisor: sortPermissions(map.supervisor),
    cajero: sortPermissions(map.cajero),
    bodeguero: sortPermissions(map.bodeguero),
  };
}
