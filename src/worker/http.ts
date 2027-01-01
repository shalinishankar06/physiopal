import type { Context } from 'hono';
import { z } from 'zod';

export class HttpError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message: string, details?: unknown): HttpError {
  return new HttpError(400, message, 'BAD_REQUEST', details);
}

export function unauthorized(message = 'Sign in required'): HttpError {
  return new HttpError(401, message, 'UNAUTHORIZED');
}

export function forbidden(message = 'You do not have access to this resource'): HttpError {
  return new HttpError(403, message, 'FORBIDDEN');
}

export function notFound(message = 'Not found'): HttpError {
  return new HttpError(404, message, 'NOT_FOUND');
}

export function conflict(message: string, code?: string): HttpError {
  return new HttpError(409, message, code ?? 'CONFLICT');
}

export function jsonError(c: Context, status: number, message: string, code?: string, details?: unknown): Response {
  return c.json({ error: message, code, details }, status as 400);
}

export async function parseBody<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest('Request body must be valid JSON');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const path = firstIssue?.path?.join('.') || 'body';
    throw badRequest(firstIssue ? `${path}: ${firstIssue.message}` : 'Invalid request body', result.error.issues);
  }
  return result.data;
}

export function parseQuery<T extends z.ZodTypeAny>(c: Context, schema: T): z.infer<T> {
  const result = schema.safeParse(c.req.query());
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw badRequest(firstIssue?.message ?? 'Invalid query parameters');
  }
  return result.data;
}

/** Empty strings become null for optional numeric fields; null is allowed. */
export function isUniqueViolation(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code) : '';
  if (code === '23505') return true;
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|D1_ERROR: UNIQUE|duplicate key value violates unique constraint/i.test(message);
}
