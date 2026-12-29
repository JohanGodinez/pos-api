/**
 * Drizzle envuelve el error del driver: hay que recorrer la cadena de `cause`
 * para llegar al código de PostgreSQL.
 */
function findPgCode(error: unknown): string | undefined {
  for (
    let current = error as { code?: unknown; cause?: unknown } | undefined;
    current;
    current = current.cause as typeof current
  ) {
    if (typeof current.code === 'string') return current.code;
  }
  return undefined;
}

/** Violación de índice único (PostgreSQL 23505). */
export function isUniqueViolation(error: unknown): boolean {
  return findPgCode(error) === '23505';
}

/** Violación de clave foránea (PostgreSQL 23503). */
export function isForeignKeyViolation(error: unknown): boolean {
  return findPgCode(error) === '23503';
}
