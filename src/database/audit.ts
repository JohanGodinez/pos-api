import type { DrizzleDatabase } from './database.module.js';
import { auditLog } from './schema.js';

export interface AuditActor {
  id: string;
  email: string;
}

export interface AuditEntry {
  actor?: AuditActor | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

/**
 * Registra una acción sensible en `audit_log`.
 * Seguro frente a mocks unitarios de `db` que no implementan `insert`.
 */
export async function writeAuditLog(db: DrizzleDatabase, entry: AuditEntry): Promise<void> {
  if (typeof db.insert !== 'function') {
    return;
  }
  await db.insert(auditLog).values({
    userId: entry.actor?.id ?? null,
    userEmail: entry.actor?.email ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    summary: entry.summary,
    metadata: entry.metadata ?? {},
  });
}
