import type { AppUser, PhysioProfile } from '../shared/types';

export interface AuthUser {
  sub: string;
  email?: string;
  name?: string;
  email_verified?: boolean;
}

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  APP_ORIGIN?: string;
  /** Optional comma-separated administrator emails. */
  ADMIN_EMAILS?: string;
  /** True when the data directory is on a persistent disk. */
  storagePersistent?: boolean;
}

export interface AppVariables {
  authUser: AuthUser | null;
  user: AppUser;
  physioProfile: PhysioProfile | null;
}

export type AppEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

export interface UserRow {
  id: string;
  auth_sub: string;
  email: string | null;
  email_verified: number;
  name: string;
  role: 'patient' | 'physiotherapist' | 'admin';
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
}
