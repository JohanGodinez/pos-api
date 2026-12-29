import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './drizzle',
  // Si DATABASE_URL no está en el entorno se usa la base local de docker-compose.
  // Ese fallback es solo para el PostgreSQL local de docker-compose.yml (drizzle-kit);
  // la aplicación en ejecución exige DATABASE_URL y falla al arrancar si falta.
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_tpv',
  },
  strict: true,
  verbose: true,
});
