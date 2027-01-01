import { Pool, types, type PoolClient, type QueryResult } from 'pg';

// COUNT(*) and SUM(...) come back as bigint strings from Postgres. The app
// expects plain numbers, so parse them once here.
types.setTypeParser(20, (value) => Number(value));

function toParam(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  return value;
}

/**
 * Converts the SQLite-flavoured SQL used by the app into Postgres SQL:
 * `?` placeholders become `$1..$n`, `INSERT OR IGNORE` becomes
 * `INSERT ... ON CONFLICT DO NOTHING`, and PRAGMA statements are skipped.
 */
function toPgSql(sql: string): { text: string; skip: boolean } {
  const trimmed = sql.trim();
  if (/^PRAGMA\b/i.test(trimmed) || trimmed.length === 0) return { text: '', skip: true };

  let text = trimmed;
  let ignore = false;
  text = text.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, () => {
    ignore = true;
    return 'INSERT INTO';
  });
  if (ignore && !/\bON\s+CONFLICT\b/i.test(text)) {
    text = `${text.replace(/;\s*$/, '')} ON CONFLICT DO NOTHING`;
  }

  let index = 0;
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "'") {
        if (text[i + 1] === "'") {
          out += text[i + 1];
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '?') {
      index += 1;
      out += `$${index}`;
      continue;
    }
    out += ch;
  }
  return { text: out, skip: false };
}

export interface PostgresD1 extends D1Database {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
  close(): Promise<void>;
}

class PgStatement implements D1PreparedStatement {
  constructor(
    private readonly db: PostgresD1,
    private readonly rawSql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new PgStatement(this.db, this.rawSql, values);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const result = await this.exec();
    const row = result.rows[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return (colName ? row[colName] : row) as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const result = await this.exec();
    return { results: result.rows as T[], success: true, meta: { changes: 0 } };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const result = await this.exec();
    return { results: [], success: true, meta: { changes: result.rowCount ?? 0 } };
  }

  /** Runs this statement on a specific client so a batch can share one transaction. */
  async exec(client?: PoolClient): Promise<QueryResult> {
    const { text, skip } = toPgSql(this.rawSql);
    if (skip) return { rows: [], rowCount: 0, command: '', oid: 0, fields: [] };
    const params = this.params.map(toParam);
    if (client) return client.query(text, params);
    return this.db.query(text, params);
  }
}

export function createPostgresD1(connectionString: string): PostgresD1 {
  let parsed: URL | null = null;
  try {
    parsed = new URL(connectionString);
  } catch {
    parsed = null;
  }
  const local = parsed ? ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) : false;

  const pool = new Pool({
    connectionString,
    // Supabase requires TLS. Traffic stays encrypted; the CA chain is not pinned.
    ssl: local ? false : { rejectUnauthorized: false },
    max: 8,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });
  pool.on('error', (error) => {
    console.error('[physiopal-server] Postgres idle client error:', error.message);
  });

  const db: PostgresD1 = {
    prepare(query: string): D1PreparedStatement {
      return new PgStatement(db, query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const results: D1Result<T>[] = [];
        for (const statement of statements) {
          if (statement instanceof PgStatement) {
            const result = await statement.exec(client);
            results.push({ results: result.rows as T[], success: true, meta: { changes: result.rowCount ?? 0 } });
          } else {
            const result = await statement.run<T>();
            results.push(result);
          }
        }
        await client.query('COMMIT');
        return results;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // The connection may already be closed after a failed statement.
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async exec(query: string): Promise<unknown> {
      await pool.query(query);
      return { count: 1, duration: 0 };
    },
    async query(text: string, params: unknown[] = []): Promise<QueryResult> {
      return pool.query(text, params);
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };

  return db;
}
