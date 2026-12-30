import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Check, Loader2, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import type { NotificationItem } from '../../shared/types';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <Loader2 size={20} className="spin" />
      <span>{label}</span>
    </div>
  );
}

export function PageLoader() {
  return (
    <div className="page-loader">
      <div className="pl-pip"><Loader2 className="spin" size={18} /></div>
      <p>Getting things cozy…</p>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string | null; onRetry?: () => void }) {
  if (!message) return null;
  return (
    <div className="banner banner-error" role="alert">
      <span>{message}</span>
      {onRetry && <button className="btn btn-ghost btn-sm" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function SuccessBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return <div className="banner banner-success" role="status"><Check size={16} /> {message}</div>;
}

export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-orb" aria-hidden="true"><span /></div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

export function ProgressBar({ value, tone = 'lavender', label }: { value: number; tone?: 'lavender' | 'mint' | 'peach'; label?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className={`progress progress-${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Ring({ value, size = 96, stroke = 8, tone = 'lavender', children }: { value: number; size?: number; stroke?: number; tone?: 'lavender' | 'mint' | 'peach'; children?: ReactNode }) {
  const pct = Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const colors = { lavender: '#8c7ac9', mint: '#5d9a82', peach: '#d98f64' };
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(39,37,43,0.08)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={colors[tone]} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (pct / 100) * c} transform={`rotate(-90 ${size / 2} ${size / 2})`} className="ring-value" />
      </svg>
      <div className="ring-center">{children ?? <strong>{Math.round(pct)}%</strong>}</div>
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide = false }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('modal-open');
    };
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, busy = false, onConfirm, onCancel }: {
  title: string; message: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel} footer={
      <>
        <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>{busy ? 'Saving…' : confirmLabel}</button>
      </>
    }>
      <p className="modal-text">{message}</p>
    </Modal>
  );
}

export function IconButton({ label, children, ...props }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className="icon-btn" aria-label={label} title={label} {...props}>{children}</button>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  async function load() {
    try {
      const data = await api<{ notifications: NotificationItem[]; unread: number }>('/notifications?limit=20');
      setItems(data.notifications);
      setUnread(data.unread);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  async function markAll() {
    await api('/notifications/read-all', { method: 'POST' });
    setUnread(0);
    setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
  }
  async function markOne(item: NotificationItem) {
    if (!item.readAt) {
      try {
        const res = await api<{ unread: number }>(`/notifications/${item.id}/read`, { method: 'POST' });
        setUnread(res.unread);
        setItems((prev) => prev.map((n) => n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n));
      } catch { /* ignore */ }
    }
  }

  return (
    <div className="notif" ref={ref}>
      <button type="button" className="icon-btn notif-bell" aria-label="Notifications" onClick={() => { setOpen((v) => !v); if (!open) void load(); }}>
        <Bell size={19} />
        {unread > 0 && <span className="notif-dot">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel">
          <div className="notif-head">
            <strong>Little notes</strong>
            {unread > 0 && <button className="link-btn" onClick={() => void markAll()}>Mark all read</button>}
          </div>
          {error && <p className="field-error">{error}</p>}
          {items.length === 0 && <p className="notif-empty">No notes yet. We’ll keep this space calm.</p>}
          <div className="notif-list">
            {items.map((n) => (
              <Link key={n.id} to={n.link ?? '#'} className={`notif-item ${n.readAt ? '' : 'is-unread'}`} onClick={() => { void markOne(n); setOpen(false); }}>
                <span className="notif-title">{n.title}</span>
                <span className="notif-body">{n.body}</span>
                <span className="notif-time">{formatDateTime(n.createdAt)}</span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function Logo({ compact = false, to = '/' }: { compact?: boolean; to?: string }) {
  return (
    <Link to={to} className="logo" aria-label="PhysioPal home">
      <span className="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="26" height="26"><path d="M16 4c6.5 0 11 4.8 11 11.5C27 22 22.2 28 16 28S5 22 5 15.5C5 8.8 9.5 4 16 4Z" fill="#cbbef0" /><ellipse cx="16" cy="19" rx="6.6" ry="6.2" fill="#fbf3e6" /><circle cx="12.4" cy="14.5" r="1.6" fill="#27252b" /><circle cx="19.6" cy="14.5" r="1.6" fill="#27252b" /><path d="M13.5 18.6c1.5 1.7 3.5 1.7 5 0" stroke="#27252b" strokeWidth="1.5" fill="none" strokeLinecap="round" /><path d="M16 4c0-2 1.4-3 2.8-3.2-.2 2-1.3 3-2.8 3.2Z" fill="#5d9a82" /></svg>
      </span>
      {!compact && <span className="logo-word">Physio<span>Pal</span></span>}
    </Link>
  );
}
