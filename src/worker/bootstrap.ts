import { SCHEMA_STATEMENTS } from './schema-sql';

// Each Worker isolate creates the schema once. Every statement is idempotent,
// so concurrent isolates or repeated cold starts are safe.
const ready = new WeakMap<object, Promise<void>>();

export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db);
  if (!pending) {
    pending = db
      .batch(SCHEMA_STATEMENTS.map((statement) => db.prepare(statement)))
      .then(() => undefined)
      .catch((error) => {
        ready.delete(db);
        throw error;
      });
    ready.set(db, pending);
  }
  return pending;
}
