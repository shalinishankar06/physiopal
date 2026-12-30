import { useState } from 'react';
import { Check, Clock, FileText, ShieldCheck, Stethoscope, UserRound, Users, X } from 'lucide-react';
import type { AdminUserRow, AuditLogRow, VerificationStatus } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { useAuth, SignOutButton } from '../auth';
import { ErrorBanner, Field, Logo, Modal, PageLoader, SuccessBanner } from '../components/ui';
import { formatDateShort, useApi } from '../physio/shared';
import { formatDateTime } from '../lib/format';

interface AdminOverview {
  stats: {
    users: number;
    patients: number;
    physiotherapists: number;
    pendingVerification: number;
    verifiedPhysiotherapists: number;
    activeCareLinks: number;
  };
  physiotherapists: {
    id: string; name: string; email: string | null; createdAt: string; lastSeenAt: string | null;
    verificationStatus: VerificationStatus; clinicName: string; licenseNumber: string; specialty: string;
    bio: string; verifiedAt: string | null; activePatients: number;
  }[];
  users: AdminUserRow[];
  audits: AuditLogRow[];
}

const statusTag: Record<VerificationStatus, string> = {
  pending: 'tag tag-lavender',
  verified: 'tag tag-mint',
  rejected: 'tag tag-peach',
};

function humanAction(action: string): string {
  return action.replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function AdminPage() {
  const { me } = useAuth();
  const overview = useApi<AdminOverview>('/admin/overview');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<AdminOverview['physiotherapists'][number] | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [tab, setTab] = useState<'physios' | 'users' | 'audit'>('physios');

  async function decide(id: string, decision: 'verified' | 'rejected', note = '') {
    setBusyId(id); setError(null); setSuccess(null);
    try {
      await api(`/admin/physiotherapists/${id}/verify`, { method: 'POST', body: { decision, note } });
      setSuccess(decision === 'verified' ? 'Physiotherapist verified. They can now use their clinical workspace.' : 'Physiotherapist rejection recorded. They were notified to update their details.');
      setRejecting(null);
      setRejectNote('');
      await overview.load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  if (overview.error && !overview.data) return <div className="app-shell admin-shell"><AdminHeader /><div className="page"><ErrorBanner message={overview.error} onRetry={() => void overview.load()} /></div></div>;
  if (!overview.data) return <div className="app-shell admin-shell"><AdminHeader /><PageLoader /></div>;
  const d = overview.data;
  const pending = d.physiotherapists.filter((p) => p.verificationStatus === 'pending');

  return (
    <div className="app-shell admin-shell">
      <AdminHeader />
      <main className="physio-main">
        <div className="page admin-page">
          <div className="page-heading">
            <span className="eyebrow"><ShieldCheck size={14} /> Platform administration</span>
            <h1>Admin overview</h1>
            <p className="page-sub">Review physiotherapist applications, see platform accounts and read the recent audit trail. Signed in as {me?.user?.name}.</p>
          </div>

          <ErrorBanner message={error ?? overview.error} />
          <SuccessBanner message={success} />

          <div className="report-tiles">
            <div className="stat-tile card"><div className="stat-icon tone-lavender"><Users size={19} /></div><span>Accounts</span><strong>{d.stats.users}</strong><small>{d.stats.patients} patients · {d.stats.physiotherapists} physiotherapists</small></div>
            <div className="stat-tile card"><div className="stat-icon tone-peach"><Clock size={19} /></div><span>Pending verification</span><strong>{d.stats.pendingVerification}</strong><small>{pending.length} waiting for review now</small></div>
            <div className="stat-tile card"><div className="stat-icon tone-mint"><ShieldCheck size={19} /></div><span>Verified physiotherapists</span><strong>{d.stats.verifiedPhysiotherapists}</strong><small>Allowed to prescribe routines</small></div>
            <div className="stat-tile card"><div className="stat-icon tone-lavender"><UserRound size={19} /></div><span>Active care links</span><strong>{d.stats.activeCareLinks}</strong><small>Connected patient–physio pairs</small></div>
          </div>

          <div className="toolbar">
            <div className="filter-tabs" role="tablist" aria-label="Admin sections">
              {([
                ['physios', `Physiotherapists (${d.physiotherapists.length})`],
                ['users', `All accounts (${d.users.length})`],
                ['audit', `Audit log (${d.audits.length})`],
              ] as const).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={`filter-tab ${tab === id ? 'is-active' : ''}`} onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
          </div>

          {tab === 'physios' && (
            <section className="card report-card">
              <div className="card-head">
                <div><h3>Physiotherapist applications</h3><p>Pending accounts appear first. Verify only after checking the license and clinic details.</p></div>
              </div>
              {d.physiotherapists.length === 0 ? (
                <p className="muted">No physiotherapist accounts yet.</p>
              ) : (
                <div className="verify-list">
                  {d.physiotherapists.map((p) => (
                    <article key={p.id} className="verify-card">
                      <div className="verify-main">
                        <div className="row-avatar tone-mint">{(p.name || 'P').slice(0, 1)}</div>
                        <div>
                          <div className="verify-title">
                            <h4>{p.name}</h4>
                            <span className={statusTag[p.verificationStatus]}>{p.verificationStatus}</span>
                          </div>
                          <p className="muted small">{p.email ?? 'No email'} · applied {formatDateShort(p.createdAt)}{p.verifiedAt ? ` · verified ${formatDateShort(p.verifiedAt)}` : ''}</p>
                          <div className="verify-grid">
                            <div><span>Clinic</span><strong>{p.clinicName || '—'}</strong></div>
                            <div><span>Specialty</span><strong>{p.specialty || '—'}</strong></div>
                            <div><span>License number</span><strong>{p.licenseNumber || 'Not provided'}</strong></div>
                            <div><span>Patients</span><strong>{p.activePatients}</strong></div>
                          </div>
                          {p.bio && <p className="verify-bio">{p.bio}</p>}
                        </div>
                      </div>
                      <div className="verify-actions">
                        {p.verificationStatus === 'verified' ? (
                          <button className="btn btn-ghost btn-sm" disabled={busyId === p.id} onClick={() => void decide(p.id, 'rejected')}><X size={15} /> Revoke verification</button>
                        ) : (
                          <>
                            <button className="btn btn-primary btn-sm" disabled={busyId === p.id} onClick={() => void decide(p.id, 'verified')}><Check size={15} /> {busyId === p.id ? 'Saving…' : 'Verify'}</button>
                            {p.verificationStatus === 'pending' && (
                              <button className="btn btn-ghost btn-sm" disabled={busyId === p.id} onClick={() => { setRejecting(p); setRejectNote(''); }}><X size={15} /> Reject</button>
                            )}
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === 'users' && (
            <section className="card report-card">
              <div className="card-head"><div><h3>All accounts</h3><p>Newest first, up to 100 accounts</p></div></div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th><th>Verification</th><th>Patients</th></tr></thead>
                  <tbody>
                    {d.users.map((u) => (
                      <tr key={u.id}>
                        <td><strong>{u.name}</strong></td>
                        <td>{u.email ?? '—'}</td>
                        <td><span className="tag">{u.role === 'physiotherapist' ? 'Physio' : u.role === 'admin' ? 'Admin' : 'Patient'}</span></td>
                        <td>{formatDateShort(u.createdAt)}</td>
                        <td>{u.verificationStatus ? <span className={statusTag[u.verificationStatus]}>{u.verificationStatus}</span> : '—'}</td>
                        <td>{u.patients ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'audit' && (
            <section className="card report-card">
              <div className="card-head"><div><h3>Audit log</h3><p>Recent security-relevant actions</p></div></div>
              {d.audits.length === 0 ? (
                <p className="muted">No audit events yet.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th></tr></thead>
                    <tbody>
                      {d.audits.map((a) => (
                        <tr key={a.id}>
                          <td>{formatDateTime(a.createdAt)}</td>
                          <td>{a.actorName ?? 'System'}{a.actorRole ? <small className="muted block">{a.actorRole}</small> : null}</td>
                          <td><span className="tag tag-lavender">{humanAction(a.action)}</span></td>
                          <td>{a.entityType}<small className="muted block">{a.entityId ?? '—'}</small></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      </main>

      {rejecting && (
        <Modal
          title={`Reject ${rejecting.name}?`}
          onClose={() => setRejecting(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setRejecting(null)} disabled={busyId === rejecting.id}>Cancel</button>
              <button className="btn btn-danger" disabled={busyId === rejecting.id} onClick={() => void decide(rejecting.id, 'rejected', rejectNote.trim())}>{busyId === rejecting.id ? 'Saving…' : 'Reject verification'}</button>
            </>
          }
        >
          <p className="modal-text">The physiotherapist will see your note and can update their details to reapply. Keep it clear and kind.</p>
          <Field label="Note for the physiotherapist" hint="Optional. For example: “Please add your current registration number.”">
            <textarea className="input textarea" rows={3} value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} maxLength={300} />
          </Field>
        </Modal>
      )}
    </div>
  );
}

function AdminHeader() {
  const { me } = useAuth();
  return (
    <header className="topbar">
      <Logo to="/admin" />
      <span className="topbar-title"><Stethoscope size={16} /> Admin workspace</span>
      <div className="topbar-actions">
        <span className="theme-chip">Administrator</span>
        <span className="avatar" aria-hidden="true" title={me?.user?.name ?? 'Admin'}>{(me?.user?.name || 'A').slice(0, 1).toUpperCase()}</span>
        <SignOutButton className="btn btn-ghost btn-sm" />
      </div>
    </header>
  );
}

export function AdminNote() {
  return <FileText size={16} />;
}
