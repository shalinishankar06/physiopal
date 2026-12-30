import { Hono } from 'hono';
import type { AppEnv, AuthUser } from './env';
import { HttpError, jsonError } from './http';
import { registerAuthRoutes } from './routes/auth';
import { registerPatientRoutes } from './routes/patient';
import { registerPhysioRoutes } from './routes/physio';
import { registerAdminRoutes } from './routes/admin';
import { registerVideoRoutes } from './routes/videos';
import { registerReminderRoutes } from './routes/reminders';

export type UserResolver = (request: Request) => Promise<AuthUser | null>;

function requestOrigin(request: Request): string | null {
  try {
    const url = new URL(request.url);
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
    const host = forwardedHost || request.headers.get('host')?.trim().toLowerCase() || url.host;
    const proto = forwardedProto || url.protocol.replace(':', '');
    return `${proto}://${host}`;
  } catch {
    return null;
  }
}

function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return null;
  }
}

/** Blocks browser cross-site writes while allowing same-origin fetches and local tools. */
export function isSameOriginRequest(request: Request, configuredOrigin?: string): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const actualOrigin = normalizeOrigin(origin);
  if (!actualOrigin) return false;
  const allowed = new Set<string>();
  const fromRequest = requestOrigin(request);
  if (fromRequest) allowed.add(fromRequest);
  if (configuredOrigin) {
    const normalized = normalizeOrigin(configuredOrigin);
    if (normalized) allowed.add(normalized);
  }
  return allowed.has(actualOrigin);
}

export function createApi(resolveUser: UserResolver) {
  const app = new Hono<AppEnv>();

  // Security headers and no-store caching for all API responses.
  app.use('/api/*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'private, no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
      if (!isSameOriginRequest(c.req.raw, c.env.APP_ORIGIN)) {
        return jsonError(c, 403, 'Cross-origin request blocked', 'CSRF_BLOCKED');
      }
    }
    await next();
  });

  // Resolve the signed-in identity once per request. Only the server's auth
  // adapter sets this value; roles and ownership always come from the database.
  app.use('/api/*', async (c, next) => {
    const user = await resolveUser(c.req.raw);
    c.set('authUser', user);
    await next();
  });

  registerAuthRoutes(app);
  registerPatientRoutes(app);
  registerPhysioRoutes(app);
  registerAdminRoutes(app);
  registerVideoRoutes(app);
  registerReminderRoutes(app);

  app.all('/api/*', (c) => jsonError(c, 404, 'API route not found', 'NOT_FOUND'));

  app.onError((error, c) => {
    if (error instanceof HttpError) {
      return jsonError(c, error.status, error.message, error.code, error.details);
    }
    const message = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error';
    // Safe diagnostic without cookies, tokens or request bodies.
    console.error(`[physiopal-api] ${c.req.method} ${new URL(c.req.url).pathname}: ${message}`);
    return jsonError(c, 500, 'Something went wrong. Please try again.', 'INTERNAL_ERROR');
  });

  return app;
}
