import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('Falta la variable de entorno DATABASE_URL');
}

const pool = new Pool({ connectionString });
try {
  await migrate(drizzle(pool), { migrationsFolder: './drizzle' });
  console.log('Migraciones de Drizzle aplicadas correctamente.');
} finally {
  await pool.end();
}
