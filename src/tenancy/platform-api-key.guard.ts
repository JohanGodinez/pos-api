import { timingSafeEqual } from 'node:crypto';
import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

export const PLATFORM_API_KEY_HEADER = 'x-platform-key';

/**
 * Protege los endpoints de administración de empresas (`/platform/tenants`)
 * comparando la cabecera `X-Platform-Key` en tiempo constante contra
 * `process.env.PLATFORM_API_KEY`.
 */
@Injectable()
export class PlatformApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.PLATFORM_API_KEY?.trim();
    if (!expected) {
      throw new ServiceUnavailableException(
        'La API de plataforma está deshabilitada (falta configurar PLATFORM_API_KEY).',
      );
    }

    const req = context.switchToHttp().getRequest<Request>();
    const rawHeader = req.headers[PLATFORM_API_KEY_HEADER];
    const provided = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim() ?? '';

    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
      throw new UnauthorizedException('Clave de plataforma inválida.');
    }

    return true;
  }
}
