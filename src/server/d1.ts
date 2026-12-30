import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

function toParam(value: unknown): SQLInputValue {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value as SQLInputValue;
}

class SqliteStatement implements D1PreparedStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new SqliteStatement(this.db, this.sql, values);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params.map(toParam)) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (colName ? row[colName] : row) as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const results = this.db.prepare(this.sql).all(...this.params.map(toParam)) as T[];
    return { results, success: true, meta: { changes: 0 } };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const result = this.db.prepare(this.sql).run(...this.params.map(toParam));
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(result.changes),
        last_row_id: Number(result.lastInsertRowid),
      },
    };
  }
}

export interface SqliteD1 extends D1Database {
  raw: DatabaseSync;
  close(): void;
}

/**
 * A small D1-compatible adapter over Node's built-in SQLite database. It keeps
 * the existing SQL and authorization queries unchanged while running on Render.
 */
export function createSqliteD1(filename: string): SqliteD1 {
  mkdirSync(path.dirname(filename), { recursive: true });
  const raw = new DatabaseSync(filename);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  const db: SqliteD1 = {
    raw,
    prepare(query: string): D1PreparedStatement {
      return new SqliteStatement(raw, query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const results: D1Result<T>[] = [];
        for (const statement of statements) {
          results.push((await statement.run<T>()) as D1Result<T>);
        }
        raw.exec('COMMIT');
        return results;
      } catch (error) {
        try {
          raw.exec('ROLLBACK');
        } catch {
          // The transaction may already be closed after a failed statement.
        }
        throw error;
      }
    },
    async exec(query: string): Promise<unknown> {
      raw.exec(query);
      return { count: 1, duration: 0 };
    },
    close(): void {
      raw.close();
    },
  };

  return db;
}
