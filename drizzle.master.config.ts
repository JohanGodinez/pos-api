import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/master-schema.ts',
  out: './drizzle-master',
  dbCredentials: {
    url: process.env.MASTER_DATABASE_URL ?? 'postgresql://pos:pos@localhost:5432/pos_master',
  },
  strict: true,
  verbose: true,
});
