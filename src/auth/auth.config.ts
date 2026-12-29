import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';

/** Longitud mínima del secreto HMAC (HS256) que exige `@nestjs/authentication`. */
const MIN_SECRET_BYTES = 32;

const logger = new Logger('AuthConfig');

/**
 * Clave con la que se firman los access tokens.
 *
 * - `JWT_SECRET` de 32 bytes o más: se usa tal cual.
 * - Sin `JWT_SECRET` fuera de producción: clave aleatoria temporal (los tokens
 *   dejan de valer al reiniciar) y un aviso en el log, sin imprimir la clave.
 * - Sin `JWT_SECRET` en producción: el arranque falla con un mensaje claro.
 */
export function resolveAccessTokenKey(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.JWT_SECRET;
  if (secret) {
    if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
      throw new Error(`JWT_SECRET es demasiado corto: HS256 necesita un secreto de al menos ${MIN_SECRET_BYTES} bytes.`);
    }
    return secret;
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'Falta la variable de entorno JWT_SECRET: en producción es obligatoria para firmar los access tokens.',
    );
  }

  logger.warn(
    'JWT_SECRET no está definido: se usa una clave aleatoria temporal y los tokens emitidos dejarán de valer al reiniciar el proceso.',
  );
  return randomBytes(32).toString('base64url');
}
