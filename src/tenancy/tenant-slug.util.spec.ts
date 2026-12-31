import {
  buildTenantDatabaseName,
  isValidTenantSlug,
  resolveTenantSlugFromRequest,
} from './tenant-slug.util.js';

describe('tenant-slug.util', () => {
  it('valida slugs permitidos y rechaza reservados o inválidos', () => {
    expect(isValidTenantSlug('abarrotes')).toBe(true);
    expect(isValidTenantSlug('tienda-norte-01')).toBe(true);
    expect(isValidTenantSlug('ab')).toBe(false);
    expect(isValidTenantSlug('-invalido')).toBe(false);
    expect(isValidTenantSlug('con_guion_bajo')).toBe(false);
    expect(isValidTenantSlug('www')).toBe(false);
    expect(isValidTenantSlug('api')).toBe(false);
    expect(isValidTenantSlug('platform')).toBe(false);
  });

  it('construye nombres seguros de BD física', () => {
    expect(buildTenantDatabaseName('tienda-norte-01')).toBe('pos_tenant_tienda_norte_01');
    expect(() => buildTenantDatabaseName('api')).toThrow();
  });

  it('extrae el slug desde subdominio cuando coincide con BASE_DOMAIN', () => {
    expect(
      resolveTenantSlugFromRequest({
        hostHeader: 'abarrotes.mitpv.com',
        baseDomain: 'mitpv.com',
      }),
    ).toBe('abarrotes');

    expect(
      resolveTenantSlugFromRequest({
        hostHeader: 'tienda-2.mitpv.com:3001',
        tenantHeader: 'ignorado',
        baseDomain: 'mitpv.com',
      }),
    ).toBe('tienda-2');
  });

  it('hace fallback a X-Tenant-Slug en localhost o cuando el subdominio es reservado', () => {
    expect(
      resolveTenantSlugFromRequest({
        hostHeader: 'localhost:3001',
        tenantHeader: 'Abarrotes ',
        baseDomain: 'mitpv.com',
      }),
    ).toBe('abarrotes');

    expect(
      resolveTenantSlugFromRequest({
        hostHeader: 'api.mitpv.com',
        tenantHeader: 'ferreteria',
        baseDomain: 'mitpv.com',
      }),
    ).toBe('ferreteria');

    expect(
      resolveTenantSlugFromRequest({
        hostHeader: 'localhost:3001',
      }),
    ).toBeNull();
  });
});
