import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { Server } from 'node:http';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApi } from '../worker/app';
import { ensureSchema } from '../worker/bootstrap';
import type { Env } from '../worker/env';
import { resolveAuthUser } from './auth';
import { createSqliteD1 } from './d1';
import { createDiskFiles } from './files';
import { createPostgresD1 } from './postgres';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

function contentType(file: string): string {
  return MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

function createStaticHandler(clientDir: string) {
  const root = path.resolve(clientDir);
  const indexFile = path.join(root, 'index.html');

  return async function serveClient(request: Request): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: SECURITY_HEADERS });
    }
    const url = new URL(request.url);
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response('Bad request', { status: 400, headers: SECURITY_HEADERS });
    }
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const target = path.resolve(root, relative);
    if (target === root || target.startsWith(root + path.sep)) {
      try {
        const info = await stat(target);
        if (info.isFile()) {
          const isHashedAsset = pathname.startsWith('/assets/');
          const headers = new Headers(SECURITY_HEADERS);
          headers.set('Content-Type', contentType(target));
          headers.set('Content-Length', String(info.size));
          headers.set('Cache-Control', isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache');
          const body = request.method === 'HEAD' ? null : (createReadStream(target) as unknown as BodyInit);
          return new Response(body, { status: 200, headers });
        }
      } catch {
        // Fall through to the single-page app shell.
      }
    }
    // Missing asset files should not return HTML.
    if (pathname.startsWith('/assets/')) {
      return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
    }
    try {
      const html = await readFile(indexFile);
      const headers = new Headers(SECURITY_HEADERS);
      headers.set('Content-Type', 'text/html; charset=utf-8');
      headers.set('Content-Length', String(html.byteLength));
      headers.set('Cache-Control', 'no-cache');
      return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
    } catch {
      return new Response('Client build is missing. Run npm run build first.', { status: 500, headers: SECURITY_HEADERS });
    }
  };
}

/**
 * A Render persistent disk is a separate filesystem, so its device id differs
 * from the root filesystem. If they match, the data directory is on the
 * ephemeral filesystem and will be lost on every deploy or restart.
 */
function isOnPersistentDisk(dir: string): boolean {
  if (process.platform !== 'linux') return true;
  try {
    return statSync(dir).dev !== statSync('/').dev;
  } catch {
    return false;
  }
}

async function ensureSchemaWithRetry(db: D1Database): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await ensureSchema(db);
      return;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[physiopal-server] Database setup attempt ${attempt} failed: ${message}`);
      if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  throw lastError;
}

async function main() {
  const isHosted = Boolean(process.env.RENDER) || process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT ?? 3000);
  // Hosted platforms must listen on all interfaces so the platform can reach the app.
  const hostname = process.env.HOST?.trim() || (isHosted ? '0.0.0.0' : '127.0.0.1');
  // Render provides the persistent disk at /var/data. Use it when mounted.
  const renderDisk = '/var/data';
  const defaultDataDir = existsSync(renderDisk) && isHosted ? renderDisk : path.join(process.cwd(), 'data');
  const dataDir = path.resolve(process.env.DATA_DIR?.trim() || defaultDataDir);
  const clientDir = path.resolve(process.env.CLIENT_DIR ?? path.join(process.cwd(), 'dist', 'client'));

  const databaseUrl = process.env.DATABASE_URL?.trim();
  let sqlite: ReturnType<typeof createSqliteD1> | null = null;
  let postgres: ReturnType<typeof createPostgresD1> | null = null;
  let DB: D1Database;
  if (databaseUrl) {
    postgres = createPostgresD1(databaseUrl);
    DB = postgres;
  } else {
    sqlite = createSqliteD1(process.env.DATABASE_PATH ?? path.join(dataDir, 'physiopal.sqlite'));
    DB = sqlite;
  }
  const FILES = createDiskFiles(path.join(dataDir, 'uploads'));
  const diskPersistent = isOnPersistentDisk(dataDir);
  const storagePersistent = Boolean(postgres) || diskPersistent;
  await ensureSchemaWithRetry(DB);

  const env: Env = {
    DB,
    FILES,
    APP_ORIGIN: process.env.APP_ORIGIN?.trim() || undefined,
    ADMIN_EMAILS: process.env.ADMIN_EMAILS?.trim() || undefined,
    storagePersistent,
  };

  const api = createApi((request) => resolveAuthUser(request, DB));
  const serveClient = createStaticHandler(clientDir);

  const fetchHandler = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      // Pass the storage bindings into Hono so its error handler and validation
      // middleware run for every API request.
      return api.fetch(request, env);
    }
    try {
      return await serveClient(request);
    } catch (error) {
      console.error(`[physiopal-server] ${request.method} ${pathname}:`, error);
      return new Response('Something went wrong.', { status: 500, headers: SECURITY_HEADERS });
    }
  };

  const server = serve({ fetch: fetchHandler, port, hostname }, (info) => {
    console.log(`PhysioPal is listening on http://${hostname}:${info.port}`);
    if (postgres) {
      console.log('Database: Supabase Postgres (DATABASE_URL). Accounts and work are kept across deploys.');
    } else {
      console.log(`Database: local SQLite at ${dataDir}. Set DATABASE_URL to use Supabase Postgres.`);
    }
    console.log(`Video storage directory: ${dataDir}`);
    if (diskPersistent) {
      console.log('Video storage: persistent disk. Uploaded videos are kept across deploys.');
    } else {
      console.warn(
        'Video storage: WARNING - uploaded videos are NOT on a persistent disk and will be lost on every deploy or restart. ' +
          'Attach a Render disk mounted at /var/data and set DATA_DIR=/var/data, or apply render.yaml.',
      );
    }
  }) as unknown as Server;

  // Large demonstration videos can take a while to upload on slow connections.
  server.requestTimeout = 30 * 60 * 1000;
  server.headersTimeout = 66 * 1000;
  server.keepAliveTimeout = 65 * 1000;

  const shutdown = () => {
    server.close(() => {
      const done = () => process.exit(0);
      if (postgres) {
        postgres.close().then(done).catch(done);
      } else {
        try {
          sqlite?.close();
        } catch {
          // Ignore close errors during shutdown.
        }
        done();
      }
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('[physiopal-server] Failed to start:', error);
  process.exit(1);
});
