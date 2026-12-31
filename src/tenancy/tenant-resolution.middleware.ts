import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  type NestMiddleware,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { TenantConnectionManager } from './tenant-connection.manager.js';
import { runWithTenantContext } from './tenant-context.js';
import {
  isMultiTenantEnabled,
  resolveTenantSlugFromRequest,
  TENANT_SLUG_HEADER,
} from './tenant-slug.util.js';

/**
 * Resuelve la empresa (tenant) de cada petición HTTP por subdominio
 * (`empresa.midominio.com`) con fallback a header `X-Tenant-Slug`, abre el
 * contexto en `AsyncLocalStorage` y enlaza el pool Drizzle correspondiente.
 *
 * Si `MASTER_DATABASE_URL` no está definida, no intercepta (modo single-tenant).
 */
@Injectable()
export class TenantResolutionMiddleware implements NestMiddleware {
  constructor(private readonly manager: TenantConnectionManager) {}

  async use(req: Request, _res: Response, next: NextFunction): Promise<void> {
    if (!isMultiTenantEnabled()) {
      next();
      return;
    }

    const requestPath = (req.originalUrl || req.url || '/').split('?')[0];
    if (
      requestPath === '/' ||
      requestPath === '/platform' ||
      requestPath.startsWith('/platform/')
    ) {
      next();
      return;
    }

    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    const rawTenantHeader = req.headers[TENANT_SLUG_HEADER];
    const tenantHeader = Array.isArray(rawTenantHeader) ? rawTenantHeader[0] : rawTenantHeader;

    const slug = resolveTenantSlugFromRequest({
      hostHeader,
      tenantHeader,
      baseDomain: process.env.BASE_DOMAIN,
    });

    if (!slug) {
      // En POST /auth/login permitimos auto-descubrimiento de empresa por correo.
      if (req.method === 'POST' && requestPath === '/auth/login') {
        next();
        return;
      }
      throw new BadRequestException(
        'Falta identificar la empresa (subdominio o cabecera X-Tenant-Slug).',
      );
    }

    const tenantRow = await this.manager.findTenantBySlug(slug);
    if (!tenantRow) {
      throw new NotFoundException(`La empresa "${slug}" no existe.`);
    }

    if (tenantRow.status === 'suspended') {
      throw new ForbiddenException(`La empresa "${slug}" se encuentra suspendida.`);
    }

    if (tenantRow.status !== 'active') {
      throw new ServiceUnavailableException(
        `La empresa "${slug}" está en proceso de aprovisionamiento. Intenta en unos segundos.`,
      );
    }

    const db = this.manager.getTenantDb(tenantRow.dbName);
    runWithTenantContext({ tenant: tenantRow, db }, () => next());
  }
}
