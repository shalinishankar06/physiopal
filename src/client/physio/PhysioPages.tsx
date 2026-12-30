import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, BarChart3, Check, ClipboardList, Clock, Copy, Dumbbell, ListMusic,
  Mail, Plus, ShieldCheck, Sparkles, Stethoscope, Timer, Trash2, UserPlus, Users,
} from 'lucide-react';
import type {
  InvitationInfo, PhysioHomeResponse, PhysioPatientDetail, PhysioPatientSummary,
  PhysioReportsResponse, PhysioProfile,
} from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { formatDuration } from '../lib/format';
import { useAuth, SignOutButton } from '../auth';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, Modal, PageLoader, ProgressBar, SuccessBanner } from '../components/ui';
import { VerifiedBadge } from './PhysioLayout';
import { formatDateShort, formatRelative, useApi } from './shared';

/* -------------------------------------------------------------------------- */
/* Home                                                                       */
/* -------------------------------------------------------------------------- */

export function PhysioHomePage() {
  const { me } = useAuth();
  const home = useApi<PhysioHomeResponse>('/physio/home');
  const firstName = (me?.user?.name || 'Doctor').replace(/^Dr\.?\s*/i, '').split(' ')[0];

  if (home.error && !home.data) return <div className="page"><ErrorBanner message={home.error} onRetry={() => void home.load()} /></div>;
  if (!home.data) return <PageLoader />;
  const d = home.data;

  return (
    <div className="page physio-page">
      <div className="page-heading with-actions">
        <div>
          <span className="eyebrow"><Stethoscope size={14} /> {d.physioProfile.clinicName || 'Your practice'}</span>
          <h1>Welcome back, {firstName}.</h1>
          <p className="page-sub">A calm overview of your patients and routines.</p>
        </div>
        <VerifiedBadge />
      </div>

      <div className="report-tiles">
        <Link to="/physio/patients" className="stat-tile card stat-link">
          <div className="stat-icon tone-lavender"><Users size={19} /></div>
          <span>Active patients</span><strong>{d.stats.activePatients}</strong>
          <small>{d.stats.pendingInvitations} pending invitation{d.stats.pendingInvitations === 1 ? '' : 's'}</small>
        </Link>
        <Link to="/physio/prescriptions" className="stat-tile card stat-link">
          <div className="stat-icon tone-mint"><ClipboardList size={19} /></div>
          <span>Active prescriptions</span><strong>{d.stats.activePrescriptions}</strong>
          <small>{d.stats.recentCompletions} session{d.stats.recentCompletions === 1 ? '' : 's'} finished this week</small>
        </Link>
        <Link to="/physio/exercises" className="stat-tile card stat-link">
          <div className="stat-icon tone-peach"><Dumbbell size={19} /></div>
          <span>Library exercises</span><strong>{d.stats.exercises}</strong>
          <small>Archived items are hidden from new routines</small>
        </Link>
        <Link to="/physio/playlists" className="stat-tile card stat-link">
          <div className="stat-icon tone-lavender"><ListMusic size={19} /></div>
          <span>Playlists</span><strong>{d.stats.playlists}</strong>
          <small>Reusable routine templates</small>
        </Link>
      </div>

      <div className="report-grid">
        <section className="card report-card">
          <div className="card-head">
            <div><h3>Waiting for a first session</h3><p>Recently assigned routines with no finished workout yet</p></div>
            <Link to="/physio/prescriptions" className="text-link small">All prescriptions <ArrowRight size={13} /></Link>
          </div>
          {d.pendingAssignments.length === 0 ? (
            <EmptyState title="Nothing waiting" text="Every recent assignment has at least one finished session, or you have not assigned a routine yet." action={<Link to="/physio/prescriptions" className="btn btn-soft btn-sm"><Plus size={15} /> New prescription</Link>} />
          ) : (
            <div className="simple-list">
              {d.pendingAssignments.map((p) => (
                <Link key={p.prescriptionId} to={`/physio/prescriptions/${p.prescriptionId}`} className="simple-row">
                  <span className="row-avatar">{(p.patientName || 'P').slice(0, 1)}</span>
                  <span className="simple-row-main">
                    <strong>{p.title}</strong>
                    <small>{p.patientName} · {p.exerciseCount} exercise{p.exerciseCount === 1 ? '' : 's'} · assigned {formatDateShort(p.assignedAt)}</small>
                  </span>
                  <ArrowRight size={16} />
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="card report-card">
          <div className="card-head">
            <div><h3>Recent patients</h3><p>Sorted by latest finished session</p></div>
            <Link to="/physio/patients" className="text-link small">All patients <ArrowRight size={13} /></Link>
          </div>
          {d.recentPatients.length === 0 ? (
            <EmptyState title="No patients yet" text="Invite your first patient from My Patients. They enter the code on their Home page to connect." action={<Link to="/physio/patients" className="btn btn-soft btn-sm"><UserPlus size={15} /> Invite a patient</Link>} />
          ) : (
            <div className="simple-list">
              {d.recentPatients.map((p) => (
                <Link key={p.id} to={`/physio/patients/${p.id}`} className="simple-row">
                  <span className="row-avatar tone-mint">{(p.name || 'P').slice(0, 1)}</span>
                  <span className="simple-row-main">
                    <strong>{p.name}</strong>
                    <small>Last session: {formatRelative(p.lastActiveAt)} · this week {p.currentWeekRate}% complete</small>
                  </span>
                  <ArrowRight size={16} />
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="card quick-actions-card">
        <div className="card-head"><div><h3>Quick actions</h3><p>Common next steps</p></div></div>
        <div className="quick-actions">
          <Link to="/physio/patients" className="quick-action"><UserPlus size={19} /><span><strong>Invite a patient</strong><small>Create a private invitation code</small></span></Link>
          <Link to="/physio/exercises" className="quick-action"><Dumbbell size={19} /><span><strong>Add an exercise</strong><small>Instructions and a demo video</small></span></Link>
          <Link to="/physio/playlists/new" className="quick-action"><ListMusic size={19} /><span><strong>Build a playlist</strong><small>Order exercises into a routine</small></span></Link>
          <Link to="/physio/prescriptions/new" className="quick-action"><ClipboardList size={19} /><span><strong>New prescription</strong><small>Assign exact values to a patient</small></span></Link>
        </div>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Patients                                                                   */
/* -------------------------------------------------------------------------- */

interface PatientsResponse {
  patients: PhysioPatientSummary[];
  invitations: InvitationInfo[];
}

export function PhysioPatientsPage() {
  const patients = useApi<PatientsResponse>('/physio/patients');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [newInvite, setNewInvite] = useState<InvitationInfo | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  async function createInvite(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setSuccess(null); setNewInvite(null);
    try {
      const res = await api<{ invitation: InvitationInfo }>('/physio/invitations', { method: 'POST', body: { email: email.trim() } });
      setNewInvite(res.invitation);
      setEmail('');
      setSuccess(`Invitation created for ${res.invitation.email}.`);
      await patients.load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteInvite(id: string) {
    setError(null); setSuccess(null);
    try {
      await api(`/physio/invitations/${id}`, { method: 'DELETE' });
      if (newInvite?.id === id) setNewInvite(null);
      await patients.load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRemoving(null);
    }
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1800);
    } catch { /* clipboard may be blocked */ }
  }

  if (patients.error && !patients.data) return <div className="page"><ErrorBanner message={patients.error} onRetry={() => void patients.load()} /></div>;
  if (!patients.data) return <PageLoader />;
  const d = patients.data;

  return (
    <div className="page physio-page">
      <div className="page-heading">
        <span className="eyebrow"><Users size={14} /> Care team</span>
        <h1>My Patients</h1>
        <p className="page-sub">Invite a patient by email. Share the one-time code with them, and they enter it on their Home page to connect.</p>
      </div>

      <ErrorBanner message={error} />
      <SuccessBanner message={success} />

      <section className="card invite-card">
        <div className="invite-copy">
          <span className="eyebrow"><Mail size={14} /> New invitation</span>
          <h2>Invite a patient</h2>
          <p>The invitation is valid for 7 days. It links one patient to you; the code is shown only once.</p>
        </div>
        <form className="invite-form" onSubmit={createInvite}>
          <label className="field">
            <span className="field-label">Patient email</span>
            <div className="input-row">
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="patient@example.com" required maxLength={254} />
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'}</button>
            </div>
          </label>
        </form>
      </section>

      {newInvite?.code && (
        <section className="card code-reveal">
          <div className="card-head">
            <div>
              <span className="eyebrow"><Sparkles size={14} /> New invitation code</span>
              <h3>Share this code with {newInvite.email}</h3>
              <p>They paste it in “Connect your physiotherapist” on their PhysioPal Home page. It expires {formatDateShort(newInvite.expiresAt)}.</p>
            </div>
            <button className="btn btn-soft btn-sm" onClick={() => void copy(newInvite.code!, 'new')}>
              {copied === 'new' ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy code</>}
            </button>
          </div>
          <code className="invite-code">{newInvite.code}</code>
        </section>
      )}

      <div className="report-grid">
        <section className="card report-card">
          <div className="card-head">
            <div><h3>Connected patients</h3><p>{d.patients.length} active care link{d.patients.length === 1 ? '' : 's'}</p></div>
          </div>
          {d.patients.length === 0 ? (
            <EmptyState title="No connected patients yet" text="Create an invitation above. Once your patient enters the code, they appear here." />
          ) : (
            <div className="patient-cards">
              {d.patients.map((p) => (
                <Link key={p.id} to={`/physio/patients/${p.id}`} className="patient-card">
                  <div className="row-avatar">{(p.name || 'P').slice(0, 1)}</div>
                  <div className="patient-card-main">
                    <div className="patient-card-top">
                      <h4>{p.name}</h4>
                      <span className="tag tag-lavender">{p.activePrescriptions} active routine{p.activePrescriptions === 1 ? '' : 's'}</span>
                    </div>
                    {p.email && <small className="muted">{p.email}</small>}
                    <div className="mini-stats">
                      <span><strong>{p.currentWeek.finishedSessions}</strong> this week</span>
                      <span><strong>{p.currentMonth.finishedSessions}</strong> this month</span>
                      <span><strong>{p.totals.completionRate}%</strong> completion</span>
                      <span>Last session: <strong>{formatRelative(p.lastActiveAt)}</strong></span>
                    </div>
                    <ProgressBar value={p.currentWeek.completionRate} tone="mint" label={`${p.name} this week completion`} />
                  </div>
                  <ArrowRight size={17} />
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="card report-card">
          <div className="card-head">
            <div><h3>Invitations</h3><p>Recent invitations and their status</p></div>
          </div>
          {d.invitations.length === 0 ? (
            <EmptyState title="No invitations yet" text="Invite a patient by email above to see invitations listed here." />
          ) : (
            <div className="invite-list">
              {d.invitations.map((inv) => {
                const expired = new Date(inv.expiresAt).getTime() < Date.now();
                const status = inv.acceptedAt ? 'accepted' : expired ? 'expired' : 'pending';
                return (
                  <div key={inv.id} className="invite-row">
                    <div className="invite-row-main">
                      <strong>{inv.email}</strong>
                      <small>
                        {status === 'accepted'
                          ? `Accepted ${formatDateShort(inv.acceptedAt)}`
                          : status === 'expired'
                            ? `Expired ${formatDateShort(inv.expiresAt)}`
                            : `Expires ${formatDateShort(inv.expiresAt)}`}
                        {inv.acceptedAt ? ' · ' : ' · created ' + formatDateShort(inv.createdAt)}
                      </small>
                    </div>
                    <span className={`tag ${status === 'accepted' ? 'tag-mint' : status === 'pending' ? 'tag-lavender' : 'tag-peach'}`}>{status}</span>
                    {status === 'accepted' && inv.link && (
                      <Link to={inv.link} className="btn btn-ghost btn-sm">Open patient</Link>
                    )}
                    {status === 'pending' && inv.id && (
                      <button className="icon-btn" aria-label={`Cancel invitation for ${inv.email}`} title="Cancel invitation" onClick={() => setRemoving(inv.id)}><Trash2 size={15} /></button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          
        </section>
      </div>

      {removing && (
        <ConfirmDialog
          title="Cancel this invitation?"
          message="The code will stop working immediately. You can create a new invitation any time."
          confirmLabel="Cancel invitation"
          cancelLabel="Keep it"
          danger
          onConfirm={() => { const id = removing; setRemoving(null); void deleteInvite(id); }}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Patient detail                                                             */
/* -------------------------------------------------------------------------- */

export function PhysioPatientDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const detail = useApi<PhysioPatientDetail>(id ? `/physio/patients/${id}` : null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [busy, setBusy] = useState(false);

  async function revoke() {
    if (!id) return;
    setBusy(true); setError(null);
    try {
      await api(`/physio/patients/${id}/revoke`, { method: 'POST' });
      navigate('/physio/patients', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    } finally {
      setConfirmRevoke(false);
    }
  }

  if (detail.error && !detail.data) return <div className="page"><ErrorBanner message={detail.error} onRetry={() => void detail.load()} /><Link to="/physio/patients" className="text-link">Back to patients</Link></div>;
  if (!detail.data) return <PageLoader />;
  const d = detail.data;
  const r = d.report;

  return (
    <div className="page physio-page">
      <Link to="/physio/patients" className="back-link"><ArrowLeft size={16} /> All patients</Link>
      <ErrorBanner message={error} />

      <section className="card patient-hero">
        <div className="patient-hero-main">
          <div className="row-avatar big">{(d.patient.name || 'P').slice(0, 1)}</div>
          <div>
            <span className="eyebrow">Patient since {formatDateShort(d.patient.linkedAt)}</span>
            <h1>{d.patient.name}</h1>
            <p className="page-sub">
              {d.patient.email ?? 'No email on file'}
              {d.patient.dateOfBirth ? ` · Born ${formatDateShort(d.patient.dateOfBirth + 'T12:00:00Z')}` : ''}
              {d.patient.joinedAt ? ` · Joined PhysioPal ${formatDateShort(d.patient.joinedAt)}` : ''}
            </p>
          </div>
        </div>
        <div className="patient-hero-actions">
          <Link to={`/physio/prescriptions/new?patientId=${d.patient.id}`} className="btn btn-primary"><Plus size={16} /> New prescription</Link>
          <button className="btn btn-ghost" onClick={() => setConfirmRevoke(true)}>End care link</button>
        </div>
      </section>

      <div className="report-tiles">
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><Check size={19} /></div><span>Finished sessions</span><strong>{d.stats.totals.finishedSessions}</strong><small>{d.stats.totals.completedSessions} full · {d.stats.totals.partialSessions} partial</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-mint"><BarChart3 size={19} /></div><span>Completion rate</span><strong>{d.stats.totals.completionRate}%</strong><small>{d.stats.totals.completedExercises} of {d.stats.totals.assignedExercises} exercises in finished sessions</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-peach"><Timer size={19} /></div><span>Time with exercises</span><strong>{formatDuration(d.stats.totals.durationSeconds)}</strong><small>All finished sessions</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><ClipboardList size={19} /></div><span>Active routines</span><strong>{d.stats.activePrescriptions}</strong><small>{d.stats.activeExercises} prescribed exercises</small></div>
      </div>

      <section className="card report-card">
        <div className="card-head">
          <div><h3>Prescriptions</h3><p>Snapshots assigned to this patient</p></div>
          <Link to={`/physio/prescriptions/new?patientId=${d.patient.id}`} className="text-link small"><Plus size={14} /> Assign a routine</Link>
        </div>
        {d.prescriptions.length === 0 ? (
          <EmptyState title="No routines assigned" text="Create a prescription to give this patient exercises with exact sets, reps and rest times." action={<Link to={`/physio/prescriptions/new?patientId=${d.patient.id}`} className="btn btn-primary btn-sm"><Plus size={15} /> New prescription</Link>} />
        ) : (
          <div className="simple-list">
            {d.prescriptions.map((rx) => (
              <Link key={rx.id} to={`/physio/prescriptions/${rx.id}`} className="simple-row">
                <span className="simple-row-main">
                  <strong>{rx.title} {rx.status === 'archived' && <span className="tag tag-peach">Archived</span>}</strong>
                  <small>{rx.exerciseCount} exercise{rx.exerciseCount === 1 ? '' : 's'} · assigned {formatDateShort(rx.assignedAt)} · {rx.completedSessions} completed · last {formatRelative(rx.lastCompletedAt)}</small>
                </span>
                <ArrowRight size={16} />
              </Link>
            ))}
          </div>
        )}
      </section>

      <div className="report-grid">
        <section className="card report-card">
          <div className="card-head">
            <div><h3>Weekly consistency</h3><p>Finished sessions per week, last 8 weeks</p></div>
            <span className="tag tag-mint">This week: {r.currentWeek.finishedSessions}</span>
          </div>
          <WeeklyBars weekly={r.weekly} />
          <div className="chart-foot">
            <span>Completion this week: <strong>{r.currentWeek.completionRate}%</strong></span>
            <span>This month: <strong>{r.currentMonth.completionRate}%</strong></span>
            <span>Active days: <strong>{r.totals.activeDays}</strong></span>
          </div>
        </section>

        <section className="card report-card">
          <div className="card-head">
            <div><h3>Recent sessions</h3><p>Participation record — not a medical assessment</p></div>
          </div>
          {r.history.length === 0 ? (
            <EmptyState title="No finished sessions yet" text="When this patient finishes a workout, it appears here with duration and completed exercises." />
          ) : (
            <div className="simple-list">
              {r.history.slice(0, 6).map((h) => (
                <div key={h.id} className="simple-row static-row">
                  <span className="simple-row-main">
                    <strong>{h.title}</strong>
                    <small>{formatDateShort(h.completedAt)} · {formatDuration(h.durationSeconds)} · {h.completedExercises}/{h.totalExercises} exercises</small>
                  </span>
                  <span className={`tag ${h.status === 'completed' ? 'tag-mint' : 'tag-peach'}`}>{h.status === 'completed' ? 'Completed' : 'Partial'}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {confirmRevoke && (
        <ConfirmDialog
          title="End the care link?"
          message={`${d.patient.name} will lose access to your active routines, and you will lose access to their records. This cannot be undone from your workspace.`}
          confirmLabel="End care link"
          danger
          busy={busy}
          onConfirm={() => void revoke()}
          onCancel={() => setConfirmRevoke(false)}
        />
      )}
    </div>
  );
}

function WeeklyBars({ weekly }: { weekly: PhysioPatientDetail['report']['weekly'] }) {
  const max = Math.max(1, ...weekly.map((w) => w.finishedSessions));
  return (
    <div className="bar-chart" role="img" aria-label="Finished sessions by week">
      {weekly.map((w, i) => (
        <div key={w.weekStart} className={`bar-col ${i === weekly.length - 1 ? 'is-current' : ''}`}>
          <div className="bar-value">{w.finishedSessions > 0 ? w.finishedSessions : ''}</div>
          <div className="bar-track"><div className="bar-fill" style={{ height: `${Math.max(4, (w.finishedSessions / max) * 100)}%` }} /></div>
          <span className="bar-label">{w.label}</span>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Reports                                                                    */
/* -------------------------------------------------------------------------- */

export function PhysioReportsPage() {
  const report = useApi<PhysioReportsResponse>('/physio/reports');
  const [sortKey, setSortKey] = useState<'recent' | 'name' | 'week' | 'month'>('recent');

  const rows = useMemo(() => {
    if (!report.data) return [];
    const list = [...report.data.patients];
    if (sortKey === 'name') list.sort((a, b) => a.patient.name.localeCompare(b.patient.name));
    if (sortKey === 'week') list.sort((a, b) => b.currentWeek.finishedSessions - a.currentWeek.finishedSessions);
    if (sortKey === 'month') list.sort((a, b) => b.currentMonth.finishedSessions - a.currentMonth.finishedSessions);
    return list;
  }, [report.data, sortKey]);

  if (report.error && !report.data) return <div className="page"><ErrorBanner message={report.error} onRetry={() => void report.load()} /></div>;
  if (!report.data) return <PageLoader />;
  const d = report.data;

  return (
    <div className="page physio-page">
      <div className="page-heading">
        <span className="eyebrow"><BarChart3 size={14} /> Participation overview</span>
        <h1>Reports</h1>
        <p className="page-sub">Consistency and participation across your patients. These numbers describe exercise activity, not medical outcomes.</p>
      </div>

      <div className="report-tiles">
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><Users size={19} /></div><span>Active patients</span><strong>{d.totals.activePatients}</strong><small>With an active care link</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-mint"><Check size={19} /></div><span>Finished sessions</span><strong>{d.totals.finishedSessions}</strong><small>{d.totals.completedSessions} full routines</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-peach"><BarChart3 size={19} /></div><span>Overall completion</span><strong>{d.totals.completionRate}%</strong><small>Exercises completed in finished sessions</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><Timer size={19} /></div><span>Time with exercises</span><strong>{formatDuration(d.totals.durationSeconds)}</strong><small>Across all your patients</small></div>
      </div>

      <section className="card report-card">
        <div className="card-head">
          <div><h3>Patient participation</h3><p>Generated {formatDateShort(d.generatedAt)} · {rows.length} patient{rows.length === 1 ? '' : 's'}</p></div>
          <label className="inline-select">
            <span className="field-label">Sort by</span>
            <select className="input input-sm" value={sortKey} onChange={(e) => setSortKey(e.target.value as typeof sortKey)}>
              <option value="recent">Most recent activity</option>
              <option value="name">Name</option>
              <option value="week">Sessions this week</option>
              <option value="month">Sessions this month</option>
            </select>
          </label>
        </div>
        {rows.length === 0 ? (
          <EmptyState title="No patient data yet" text="Connect a patient and assign a routine to see participation reports." action={<Link to="/physio/patients" className="btn btn-soft btn-sm">Go to patients</Link>} />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Last session</th>
                  <th>This week</th>
                  <th>This month</th>
                  <th>All time</th>
                  <th>Completion</th>
                  <th>Routines</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.patient.id}>
                    <td>
                      <strong>{row.patient.name}</strong>
                      {row.patient.email && <small className="muted block">{row.patient.email}</small>}
                    </td>
                    <td>{formatRelative(row.lastActiveAt)}</td>
                    <td>{row.currentWeek.finishedSessions} session{row.currentWeek.finishedSessions === 1 ? '' : 's'}<small className="muted block">{row.currentWeek.completionRate}%</small></td>
                    <td>{row.currentMonth.finishedSessions} session{row.currentMonth.finishedSessions === 1 ? '' : 's'}<small className="muted block">{row.currentMonth.completedSessions} full</small></td>
                    <td>{row.totals.finishedSessions} session{row.totals.finishedSessions === 1 ? '' : 's'}<small className="muted block">{formatDuration(row.totals.durationSeconds)}</small></td>
                    <td className="cell-progress"><ProgressBar value={row.totals.completionRate} tone="mint" label={`${row.patient.name} completion`} /><small>{row.totals.completionRate}%</small></td>
                    <td>{row.activePrescriptions}</td>
                    <td><Link to={`/physio/patients/${row.patient.id}`} className="btn btn-ghost btn-sm">Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Profile                                                                    */
/* -------------------------------------------------------------------------- */

export function PhysioProfilePage() {
  const { me, refresh } = useAuth();
  const profile = me?.physioProfile;
  const [name, setName] = useState(me?.user?.name ?? '');
  const [clinicName, setClinicName] = useState(profile?.clinicName ?? '');
  const [specialty, setSpecialty] = useState(profile?.specialty ?? '');
  const [licenseNumber, setLicenseNumber] = useState(profile?.licenseNumber ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setClinicName(profile.clinicName);
      setSpecialty(profile.specialty);
      setLicenseNumber(profile.licenseNumber);
      setBio(profile.bio);
    }
    if (me?.user) setName(me.user.name);
  }, [profile, me?.user]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setSuccess(null);
    try {
      await api('/profile', { method: 'PATCH', body: { name: name.trim(), clinicName, specialty, licenseNumber, bio } });
      await refresh();
      setSuccess('Profile saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const status = profile?.verificationStatus ?? 'pending';

  return (
    <div className="page physio-page">
      <div className="page-heading">
        <span className="eyebrow">Your workspace</span>
        <h1>Profile &amp; settings</h1>
        <p className="page-sub">Your professional details and account status.</p>
      </div>
      <ErrorBanner message={error} />
      <SuccessBanner message={success} />

      <div className="report-grid">
        <section className="card profile-card">
          <div className="card-head">
            <div><h3>Professional details</h3><p>Shown to connected patients and reviewed by administrators.</p></div>
            <span className={`tag ${status === 'verified' ? 'tag-mint' : status === 'rejected' ? 'tag-peach' : 'tag-lavender'}`}>
              {status === 'verified' ? <><ShieldCheck size={13} /> Verified</> : status === 'pending' ? 'Pending review' : 'Needs attention'}
            </span>
          </div>
          <form className="form-stack" onSubmit={save}>
            <div className="form-grid">
              <Field label="Your name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></Field>
              <Field label="Clinic or practice name"><input className="input" value={clinicName} onChange={(e) => setClinicName(e.target.value)} maxLength={100} /></Field>
              <Field label="Specialty"><input className="input" value={specialty} onChange={(e) => setSpecialty(e.target.value)} maxLength={100} /></Field>
              <Field label="License or registration number"><input className="input" value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} maxLength={80} required /></Field>
            </div>
            <Field label="Short bio"><textarea className="input textarea" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={600} /></Field>
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
          </form>
        </section>

        <section className="card profile-card">
          <div className="card-head"><div><h3>Account</h3><p>Manage your clinic details and see your account status.</p></div></div>
          <div className="account-row"><span>Email</span><strong>{me?.user?.email ?? 'Not provided'}</strong></div>
          <div className="account-row"><span>Role</span><strong>Physiotherapist</strong></div>
          <div className="account-row"><span>Member since</span><strong>{formatDateShort(me?.user?.createdAt)}</strong></div>
          <div className="account-row"><span>Verified</span><strong>{profile?.verifiedAt ? formatDateShort(profile.verifiedAt) : 'Not yet'}</strong></div>
          <div className="account-actions"><SignOutButton className="btn btn-ghost" /></div>
          <p className="field-hint">Your password is stored only as a one-way hash. Contact the platform administrator if you need help with your account.</p>
        </section>
      </div>
    </div>
  );
}

export function PhysioProfileSummary({ profile }: { profile: PhysioProfile }) {
  return <span className="muted small">{profile.clinicName || profile.specialty || 'Physiotherapist'}</span>;
}

export function PatientLinkList({ patients }: { patients: PhysioPatientSummary[] }) {
  return (
    <div className="simple-list">
      {patients.map((p) => (
        <Link key={p.id} to={`/physio/patients/${p.id}`} className="simple-row">
          <span className="simple-row-main"><strong>{p.name}</strong><small>{formatRelative(p.lastActiveAt)}</small></span>
          <ArrowRight size={16} />
        </Link>
      ))}
    </div>
  );
}

export function CareClock() {
  return <Clock size={16} />;
}
