import { nowIso, randomId, all, run, first } from '../db';
import type { Role } from '../../shared/types';

export interface NotifyInput {
  userId: string;
  type: string;
  title: string;
  body: string;
  link?: string | null;
  dedupeKey?: string | null;
}

/**
 * Creates an in-app notification. When dedupeKey is supplied, the unique index
 * on (user_id, dedupe_key) makes repeated calls harmless.
 */
export async function notify(db: D1Database, input: NotifyInput): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, link, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      randomId(),
      input.userId,
      input.type,
      input.title.slice(0, 120),
      input.body.slice(0, 400),
      input.link ?? null,
      input.dedupeKey ?? null,
      nowIso(),
    )
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

export async function unreadCount(db: D1Database, userId: string): Promise<number> {
  const row = await first<{ count: number }>(
    db,
    'SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL',
    userId,
  );
  return Number(row?.count ?? 0);
}

export async function listNotifications(db: D1Database, userId: string, limit: number) {
  const rows = await all<{
    id: string;
    type: string;
    title: string;
    body: string;
    link: string | null;
    read_at: string | null;
    created_at: string;
  }>(
    db,
    'SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    userId,
    limit,
  );
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body,
    link: r.link,
    readAt: r.read_at,
    createdAt: r.created_at,
  }));
}

export interface AuditInput {
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function audit(db: D1Database, input: AuditInput): Promise<void> {
  await run(
    db,
    'INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    randomId(),
    input.actorUserId,
    input.action,
    input.entityType,
    input.entityId ?? null,
    JSON.stringify(input.metadata ?? {}),
    nowIso(),
  );
}

export async function listAuditLogs(db: D1Database, limit = 100) {
  const rows = await all<{
    id: string;
    actor_user_id: string | null;
    actor_name: string | null;
    actor_role: Role | null;
    action: string;
    entity_type: string;
    entity_id: string | null;
    metadata: string;
    created_at: string;
  }>(
    db,
    `SELECT a.id, a.actor_user_id, u.name AS actor_name, u.role AS actor_role, a.action, a.entity_type, a.entity_id, a.metadata, a.created_at
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
     ORDER BY a.created_at DESC LIMIT ?`,
    limit,
  );
  return rows.map((r) => {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(r.metadata);
    } catch {
      metadata = {};
    }
    return {
      id: r.id,
      actorUserId: r.actor_user_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      metadata,
      createdAt: r.created_at,
    };
  });
}
