#!/usr/bin/env node
/**
 * CLI de administración multi-tenant para pos-api.
 *
 * Comandos:
 *   master-migrate
 *   list
 *   create --slug <slug> --name <nombre> --email <adminEmail> --password <pass> [--currency NIO] [--symbol C$] [--tz America/Managua]
 *   register --slug <slug> --name <nombre> --db <dbName>
 *   migrate-all
 */
import { fileURLToPath } from 'node:url';
import { PasswordHasher } from '@nestjs/authentication';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const { Pool } = pg;

const MASTER_MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle-master', import.meta.url));
const TENANT_MIGRATIONS_FOLDER = fileURLToPath(new URL('../drizzle', import.meta.url));
const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;
const DB_NAME_REGEX = /^[a-z][a-z0-9_]{1,62}$/;
const RESERVED_SLUGS = new Set([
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

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = 'true';
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return { command, flags };
}

function getMasterUrl() {
  return process.env.MASTER_DATABASE_URL?.trim() || 'postgresql://pos:pos@localhost:5432/pos_master';
}

function buildDbUrl(dbName) {
  const base = process.env.TENANT_DB_BASE_URL?.trim() || getMasterUrl();
  const url = new URL(base);
  url.pathname = `/${dbName}`;
  return url.toString();
}

function validateSlug(slug) {
  const normalized = (slug ?? '').trim().toLowerCase();
  if (!SLUG_REGEX.test(normalized) || RESERVED_SLUGS.has(normalized)) {
    throw new Error(`Slug inválido o reservado: "${slug}"`);
  }
  return normalized;
}

async function ensureMasterDatabaseExists() {
  const masterUrl = new URL(getMasterUrl());
  const masterDbName = masterUrl.pathname.replace(/^\//, '');
  if (!DB_NAME_REGEX.test(masterDbName)) {
    throw new Error(`Nombre de BD maestra inválido: "${masterDbName}"`);
  }

  const adminPool = new Pool({ connectionString: buildDbUrl('postgres'), max: 1 });
  try {
    const check = await adminPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      masterDbName,
    ]);
    if (check.rows.length === 0) {
      await adminPool.query(`CREATE DATABASE "${masterDbName}"`);
      console.log(`Base de datos maestra "${masterDbName}" creada.`);
    }
  } finally {
    await adminPool.end();
  }
}

async function runMasterMigrate() {
  await ensureMasterDatabaseExists();
  const pool = new Pool({ connectionString: getMasterUrl(), max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MASTER_MIGRATIONS_FOLDER });
    console.log('Migraciones de pos_master aplicadas correctamente.');
  } finally {
    await pool.end();
  }
}

async function listTenants() {
  const pool = new Pool({ connectionString: getMasterUrl(), max: 1 });
  try {
    const res = await pool.query(
      'SELECT slug, name, db_name, status, created_at FROM tenant ORDER BY slug ASC',
    );
    console.table(res.rows);
  } finally {
    await pool.end();
  }
}

async function syncTenantUsersToMaster(masterPool, tenantId, dbName) {
  const tenantPool = new Pool({ connectionString: buildDbUrl(dbName), max: 1 });
  try {
    const usersRes = await tenantPool.query(
      'SELECT LOWER(TRIM(email)) AS email FROM "user" WHERE activo = true',
    );
    await masterPool.query('DELETE FROM tenant_user_lookup WHERE tenant_id = $1', [tenantId]);
    for (const row of usersRes.rows) {
      await masterPool.query(
        `INSERT INTO tenant_user_lookup (email, tenant_id)
         VALUES ($1, $2)
         ON CONFLICT (email, tenant_id) DO NOTHING`,
        [row.email, tenantId],
      );
    }
    return usersRes.rows.length;
  } finally {
    await tenantPool.end();
  }
}

async function registerExistingTenant(flags) {
  const slug = validateSlug(flags.slug);
  const name = (flags.name ?? '').trim();
  const dbName = (flags.db ?? '').trim();
  if (!name) throw new Error('Falta --name');
  if (!DB_NAME_REGEX.test(dbName)) throw new Error(`Nombre de BD inválido: "${dbName}"`);

  const pool = new Pool({ connectionString: getMasterUrl(), max: 1 });
  try {
    const res = await pool.query(
      `INSERT INTO tenant (slug, name, db_name, status)
       VALUES ($1, $2, $3, 'active')
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()
       RETURNING id, slug, name, db_name, status`,
      [slug, name, dbName],
    );
    const synced = await syncTenantUsersToMaster(pool, res.rows[0].id, dbName);
    console.log(`Empresa registrada en pos_master (${synced} usuario(s) sincronizado(s)):`, res.rows[0]);
  } finally {
    await pool.end();
  }
}

async function syncAllTenantUsers() {
  const masterPool = new Pool({ connectionString: getMasterUrl(), max: 1 });
  try {
    const res = await masterPool.query(
      `SELECT id, slug, db_name FROM tenant WHERE status = 'active' ORDER BY slug ASC`,
    );
    for (const row of res.rows) {
      const count = await syncTenantUsersToMaster(masterPool, row.id, row.db_name);
      console.log(`[OK] ${row.slug} (${row.db_name}): ${count} usuario(s) activo(s) sincronizado(s)`);
    }
  } finally {
    await masterPool.end();
  }
}

async function createTenant(flags) {
  const slug = validateSlug(flags.slug);
  const name = (flags.name ?? '').trim();
  const email = (flags.email ?? '').trim().toLowerCase();
  const password = flags.password ?? '';
  const currencyCode = (flags.currency ?? 'USD').trim().toUpperCase();
  const currencySymbol = (flags.symbol ?? '$').trim();
  const timeZone = (flags.tz ?? 'America/Managua').trim();

  if (!name) throw new Error('Falta --name');
  if (!email) throw new Error('Falta --email');
  if (password.length < 8) throw new Error('Falta --password (mínimo 8 caracteres)');

  const dbName = `pos_tenant_${slug.replaceAll('-', '_')}`;
  const masterPool = new Pool({ connectionString: getMasterUrl(), max: 1 });
  const adminPool = new Pool({ connectionString: buildDbUrl('postgres'), max: 1 });
  let dbCreated = false;
  let tenantId = null;

  try {
    const inserted = await masterPool.query(
      `INSERT INTO tenant (slug, name, db_name, status)
       VALUES ($1, $2, $3, 'provisioning')
       RETURNING id`,
      [slug, name, dbName],
    );
    tenantId = inserted.rows[0].id;

    await adminPool.query(`CREATE DATABASE "${dbName}"`);
    dbCreated = true;

    const tenantPool = new Pool({ connectionString: buildDbUrl(dbName), max: 2 });
    try {
      await migrate(drizzle(tenantPool), { migrationsFolder: TENANT_MIGRATIONS_FOLDER });

      await tenantPool.query(
        `INSERT INTO business_settings (id, business_name, currency_code, currency_symbol, time_zone, receipt_footer)
         VALUES ('default', $1, $2, $3, $4, '¡Gracias por su compra!')
         ON CONFLICT (id) DO NOTHING`,
        [name, currencyCode, currencySymbol, timeZone],
      );

      const hasher = new PasswordHasher();
      const passwordHash = await hasher.hash(password);
      const userRes = await tenantPool.query(
        `INSERT INTO "user" (email, password_hash, activo) VALUES ($1, $2, true) RETURNING id`,
        [email, passwordHash],
      );
      await tenantPool.query(`INSERT INTO user_role (user_id, role) VALUES ($1, 'admin')`, [
        userRes.rows[0].id,
      ]);
    } finally {
      await tenantPool.end();
    }

    await masterPool.query(`UPDATE tenant SET status = 'active', updated_at = NOW() WHERE id = $1`, [
      tenantId,
    ]);
    await masterPool.query(
      `INSERT INTO tenant_user_lookup (email, tenant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [email, tenantId],
    );
    console.log(`Empresa "${slug}" creada y activada en BD "${dbName}" (admin: ${email}).`);
  } catch (err) {
    if (dbCreated) {
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
    }
    if (tenantId) {
      await masterPool.query('DELETE FROM tenant WHERE id = $1', [tenantId]).catch(() => {});
    }
    throw err;
  } finally {
    await adminPool.end();
    await masterPool.end();
  }
}

async function migrateAllTenants() {
  const masterPool = new Pool({ connectionString: getMasterUrl(), max: 1 });
  try {
    const res = await masterPool.query(
      `SELECT slug, db_name FROM tenant WHERE status = 'active' ORDER BY slug ASC`,
    );
    for (const row of res.rows) {
      const pool = new Pool({ connectionString: buildDbUrl(row.db_name), max: 1 });
      try {
        await migrate(drizzle(pool), { migrationsFolder: TENANT_MIGRATIONS_FOLDER });
        console.log(`[OK] ${row.slug} (${row.db_name})`);
      } finally {
        await pool.end();
      }
    }
    console.log(`Migraciones aplicadas a ${res.rows.length} empresa(s).`);
  } finally {
    await masterPool.end();
  }
}

const { command, flags } = parseArgs(process.argv.slice(2));

try {
  switch (command) {
    case 'master-migrate':
      await runMasterMigrate();
      break;
    case 'list':
      await listTenants();
      break;
    case 'register':
      await registerExistingTenant(flags);
      break;
    case 'create':
      await createTenant(flags);
      break;
    case 'migrate-all':
      await migrateAllTenants();
      break;
    case 'sync-users':
      await syncAllTenantUsers();
      break;
    default:
      console.error(
        'Uso: node --env-file=.env ./scripts/tenant-cli.mjs <master-migrate|list|create|register|migrate-all|sync-users>',
      );
      process.exit(1);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
