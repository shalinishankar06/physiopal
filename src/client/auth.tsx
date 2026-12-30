import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MeResponse, Role } from '../shared/types';
import { api } from './lib/api';

interface AuthContextValue {
  me: MeResponse | null;
  loading: boolean;
  unauthenticated: boolean;
  refresh: () => Promise<MeResponse | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AUTH_CHANGED = 'physiopal:auth';

export async function fetchMe(): Promise<MeResponse | null> {
  const response = await fetch('/api/me', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Could not load your account.');
  return (await response.json()) as MeResponse;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchMe();
      setMe(next);
      setUnauthenticated(!next);
      return next;
    } catch {
      setUnauthenticated(true);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onAuth = () => { void refresh(); };
    window.addEventListener(AUTH_CHANGED, onAuth);
    return () => window.removeEventListener(AUTH_CHANGED, onAuth);
  }, [refresh]);

  const value = useMemo(() => ({ me, loading, unauthenticated, refresh }), [me, loading, unauthenticated, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function roleHome(role: Role): string {
  if (role === 'physiotherapist') return '/physio';
  if (role === 'admin') return '/admin';
  return '/app';
}

export function SignOutButton({ className = 'btn btn-ghost' }: { className?: string }) {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      // Clear the local session state even if the server is unreachable.
    }
    await refresh();
    setBusy(false);
    navigate('/', { replace: true });
  }

  return (
    <button type="button" className={className} disabled={busy} onClick={() => void signOut()}>
      {busy ? 'Logging out…' : 'Log out'}
    </button>
  );
}
