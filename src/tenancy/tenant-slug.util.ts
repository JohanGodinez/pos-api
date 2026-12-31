export const TENANT_SLUG_HEADER = 'x-tenant-slug';

export const TENANT_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

export const RESERVED_TENANT_SLUGS = new Set([
  'www',
  'api',
  'admin',
  'platform',
  'master',
  'app',
  'auth',
  'login',
  'static',
  'assets',
  'localhost',
  'postgres',
  'template0',
  'template1',
]);

export function normalizeTenantSlug(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  return normalized === '' ? null : normalized;
}

export function isValidTenantSlug(slug: string): boolean {
  return TENANT_SLUG_REGEX.test(slug) && !RESERVED_TENANT_SLUGS.has(slug);
}

/**
 * Construye el nombre físico de la base de datos PostgreSQL para un slug validado.
 * Reemplaza guiones por guiones bajos para mantener identificadores limpios.
 */
export function buildTenantDatabaseName(slug: string): string {
  if (!isValidTenantSlug(slug)) {
    throw new Error(`Slug de empresa inválido: "${slug}"`);
  }
  return `pos_tenant_${slug.replaceAll('-', '_')}`;
}

/** Valida que un nombre físico de BD existente sea seguro para consultas administrativas. */
export function isSafeDatabaseName(dbName: string): boolean {
  return /^[a-z][a-z0-9_]{1,62}$/.test(dbName);
}

/**
 * Extrae el slug de empresa a partir del header `Host` cuando coincide con `baseDomain`
 * (ej. `abarrotes.mitpv.com` -> `abarrotes`).
 * Si el host es local o no tiene subdominio válido, hace fallback al header `X-Tenant-Slug`.
 */
export function resolveTenantSlugFromRequest(options: {
  hostHeader?: string;
  tenantHeader?: string;
  baseDomain?: string;
}): string | null {
  const baseDomain = options.baseDomain?.trim().toLowerCase().replace(/^\.+|\.+$/g, '') ?? '';

  if (baseDomain !== '' && options.hostHeader) {
    const hostname = options.hostHeader.split(':')[0]?.trim().toLowerCase() ?? '';
    const suffix = `.${baseDomain}`;
    if (hostname.endsWith(suffix)) {
      const subdomain = hostname.slice(0, -suffix.length);
      // Solo aceptamos un nivel de subdominio y excluimos reservados (www, api, etc.).
      if (subdomain !== '' && !subdomain.includes('.') && !RESERVED_TENANT_SLUGS.has(subdomain)) {
        return subdomain;
      }
    }
  }

  return normalizeTenantSlug(options.tenantHeader);
}

/** Indica si el servidor está ejecutándose en modo multi-tenant (BD maestra configurada). */
export function isMultiTenantEnabled(): boolean {
  return Boolean(process.env.MASTER_DATABASE_URL?.trim());
}
