import { useEffect, useState, type FormEvent } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { BarChart3, BookOpen, CalendarCheck, ClipboardList, Home, ListMusic, ShieldCheck, UserRound, Users } from 'lucide-react';
import { useAuth, SignOutButton } from '../auth';
import { api, errorMessage } from '../lib/api';
import { ErrorBanner, Field, Logo, NotificationBell, PageLoader, SuccessBanner } from '../components/ui';
import { PipCharacter } from '../components/Pip';

const tabs = [
  { to: '/physio', label: 'Home', icon: Home, end: true },
  { to: '/physio/patients', label: 'My Patients', icon: Users, end: false },
  { to: '/physio/exercises', label: 'Exercise Library', icon: BookOpen, end: false },
  { to: '/physio/playlists', label: 'Playlists', icon: ListMusic, end: false },
  { to: '/physio/prescriptions', label: 'Prescriptions', icon: ClipboardList, end: false },
  { to: '/physio/reports', label: 'Reports', icon: BarChart3, end: false },
];

function PendingVerification() {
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

  const rejected = profile?.verificationStatus === 'rejected';

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api('/profile', { method: 'PATCH', body: { name: name.trim(), clinicName, specialty, licenseNumber, bio } });
      await refresh();
      setSuccess(rejected ? 'Your details were sent for review again.' : 'Your details were saved.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell physio-shell">
      <header className="topbar">
        <Logo to="/physio" />
        <div className="topbar-actions">
          <NotificationBell />
          <LinkProfileChip />
          <SignOutButton />
        </div>
      </header>
      <main className="physio-main">
        <div className="page pending-page">
          <section className="card pending-card">
            <div className="pending-head">
              <PipCharacter size={96} accessory="scarf" expression={rejected ? 'encourage' : 'idle'} />
              <div>
                <span className="eyebrow"><ShieldCheck size={14} /> {rejected ? 'Needs attention' : 'Verification in review'}</span>
                <h1>{rejected ? 'Your verification needs a small update.' : 'Your workspace is almost ready.'}</h1>
                <p className="page-sub">
                  {rejected
                    ? 'Review your details below and save them to send your application back to a platform administrator.'
                    : 'A platform administrator reviews every physiotherapist before patient care tools open. You can check or correct your details now.'}
                </p>
              </div>
            </div>
            <ErrorBanner message={error} />
            <SuccessBanner message={success} />
            <form className="form-stack" onSubmit={save}>
              <div className="form-grid">
                <Field label="Your name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></Field>
                <Field label="Clinic or practice name"><input className="input" value={clinicName} onChange={(e) => setClinicName(e.target.value)} maxLength={100} /></Field>
                <Field label="Specialty"><input className="input" value={specialty} onChange={(e) => setSpecialty(e.target.value)} maxLength={100} /></Field>
                <Field label="License or registration number" hint="An administrator checks this before verification."><input className="input" value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} maxLength={80} required /></Field>
              </div>
              <Field label="Short bio"><textarea className="input textarea" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={600} /></Field>
              <div className="inline-actions">
                <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : rejected ? 'Resubmit for review' : 'Save details'}</button>
                <span className="muted small">You will get a note in the little notes bell when your status changes.</span>
              </div>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}

function LinkProfileChip() {
  const { me } = useAuth();
  return (
    <NavLink to="/physio/profile" className={({ isActive }) => `avatar ${isActive ? 'is-active' : ''}`} aria-label="Profile and settings" title="Profile and settings">
      {(me?.user?.name || 'P').slice(0, 1).toUpperCase()}
    </NavLink>
  );
}

export function PhysioLayout() {
  const { me, loading, refresh } = useAuth();
  useEffect(() => { void refresh(); }, [refresh]);
  if (loading && !me) return <PageLoader />;
  if (!me?.user || !me.physioProfile) return <PageLoader />;
  if (me.physioProfile.verificationStatus !== 'verified') return <PendingVerification />;

  return (
    <div className="app-shell physio-shell">
      <header className="topbar">
        <Logo to="/physio" />
        <nav className="topnav" aria-label="Physiotherapist pages">
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `topnav-link ${isActive ? 'is-active' : ''}`}>
              {tab.label === 'Exercise Library' ? 'Library' : tab.label === 'My Patients' ? 'Patients' : tab.label === 'Prescriptions' ? 'Prescriptions' : tab.label}
            </NavLink>
          ))}
        </nav>
        <div className="topbar-actions">
          <NotificationBell />
          <LinkProfileChip />
        </div>
      </header>
      <main className="physio-main"><Outlet /></main>
      <nav className="mobile-nav physio-mobile-nav" aria-label="Physiotherapist pages">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `mobile-tab ${isActive ? 'is-active' : ''}`}>
              <Icon size={19} strokeWidth={2} />
              <span>{tab.label === 'Exercise Library' ? 'Library' : tab.label === 'My Patients' ? 'Patients' : tab.label === 'Prescriptions' ? 'Rx' : tab.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}

export function VerifiedBadge() {
  return <span className="tag tag-mint"><ShieldCheck size={13} /> Verified</span>;
}

export function EmptyHint({ icon, title, text }: { icon?: React.ReactNode; title: string; text: string }) {
  return (
    <div className="empty">
      <div className="empty-orb" aria-hidden="true">{icon ?? <CalendarCheck size={18} />}</div>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
