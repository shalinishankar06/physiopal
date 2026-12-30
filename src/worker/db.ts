import type { AppUser, PhysioProfile } from '../shared/types';
import type { UserRow } from './env';

export function nowIso(): string {
  return new Date().toISOString();
}

export async function first<T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...params).first<T>()) ?? null;
}

export async function all<T>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  const result = await db.prepare(sql).bind(...params).all<T>();
  return result.results ?? [];
}

export async function run(db: D1Database, sql: string, ...params: unknown[]): Promise<D1Result> {
  return db.prepare(sql).bind(...params).run();
}

export function changes(result: D1Result): number {
  return Number(result.meta?.changes ?? 0);
}

export function mapUser(row: UserRow): AppUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export interface PhysioProfileRow {
  user_id: string;
  clinic_name: string;
  specialty: string;
  bio: string;
  license_number: string;
  verification_status: 'pending' | 'verified' | 'rejected';
  verified_at: string | null;
  verified_by: string | null;
  created_at: string;
  updated_at: string;
}

export function mapPhysioProfile(row: PhysioProfileRow): PhysioProfile {
  return {
    userId: row.user_id,
    clinicName: row.clinic_name,
    specialty: row.specialty,
    bio: row.bio,
    licenseNumber: row.license_number,
    verificationStatus: row.verification_status,
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getPhysioProfile(db: D1Database, userId: string): Promise<PhysioProfile | null> {
  const row = await first<PhysioProfileRow>(db, 'SELECT * FROM physiotherapist_profiles WHERE user_id = ?', userId);
  return row ? mapPhysioProfile(row) : null;
}

export function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function randomId(): string {
  return crypto.randomUUID();
}
