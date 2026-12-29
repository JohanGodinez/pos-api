/** Se queda solo con las claves presentes: un PATCH no pisa campos ausentes. */
export function definedOnly<T extends object>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as Partial<T>;
}

/** Patrón para ILIKE con los comodines del usuario escapados. */
export function toLikePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}
