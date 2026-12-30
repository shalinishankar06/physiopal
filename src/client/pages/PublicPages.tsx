import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowRight, HeartPulse, ListChecks, PlayCircle, ShieldCheck, Sparkles, UserRound } from 'lucide-react';
import { useAuth, roleHome } from '../auth';
import { api, errorMessage } from '../lib/api';
import { browserTimezone } from '../lib/format';
import { ErrorBanner, Logo, Spinner } from '../components/ui';
import { PipCharacter } from '../components/Pip';
import type { AppUser, Role } from '../../shared/types';

export function LandingPage() {
  const { me, loading } = useAuth();
  const role = me?.user?.role;
  const signedInHref = role ? roleHome(role) : '/onboarding';

  return (
    <div className="landing">
      <header className="landing-nav">
        <Logo />
        <nav className="landing-links" aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#companion">Meet Pip</a>
          <a href="#roles">For patients &amp; physios</a>
        </nav>
        <div className="landing-actions">
          {loading ? <Spinner label="" /> : me?.user ? (
            <Link className="btn btn-primary btn-sm" to={signedInHref}>Open {role === 'physiotherapist' ? 'workspace' : role === 'admin' ? 'admin' : 'PhysioPal'} <ArrowRight size={16} /></Link>
          ) : (
            <>
              <Link className="btn btn-ghost btn-sm landing-signin" to="/login">Sign in</Link>
              <Link className="btn btn-primary btn-sm" to="/register">Get started</Link>
            </>
          )}
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow"><Sparkles size={14} /> Your little companion for every step</span>
            <h1>Rehabilitation feels lighter with <em>Pip</em> beside you.</h1>
            <p className="hero-lead">
              PhysioPal helps you keep up with the exercises your physiotherapist assigned — one calm, guided routine at a time.
            </p>
            <div className="hero-cta">
              {me?.user ? (
                <Link to={signedInHref} className="btn btn-primary btn-lg">Open your workspace <ArrowRight size={18} /></Link>
              ) : (
                <Link to="/register" className="btn btn-primary btn-lg">Start your journey <ArrowRight size={18} /></Link>
              )}
              <a href="#how" className="btn btn-ghost btn-lg">See how it works</a>
            </div>
            <div className="hero-notes">
              <span><ShieldCheck size={15} /> Private by design</span>
              <span><HeartPulse size={15} /> Built around your physiotherapist’s plan</span>
            </div>
          </div>

          <div className="hero-visual" aria-label="Pip preview">
            <div className="hero-blob hero-blob-a" />
            <div className="hero-blob hero-blob-b" />
            <div className="pip-stage">
              <div className="pip-stage-glow" />
              <PipCharacter size={240} accessory="sprout" expression="wave" className="pip-hero-float" />
              <div className="float-note note-top"><span className="dot dot-mint" /><div><strong>Today’s routine</strong><small>3 of 4 exercises complete</small></div></div>
              <div className="float-note note-bottom"><PipCharacter size={32} accessory="none" expression="happy" /><p>“One step at a time. I’m right here!”</p></div>
              <div className="float-note note-side"><span>+15 XP</span><small>Routine finished</small></div>
            </div>
          </div>
        </section>

        <section className="landing-section" id="how">
          <div className="section-head">
            <span className="eyebrow">A calmer way to keep going</span>
            <h2>Less forgetting. More gentle momentum.</h2>
            <p>Everything your physiotherapist prescribed, arranged so it is easy to follow and pleasant to return to.</p>
          </div>
          <div className="step-grid">
            <article className="step-card">
              <span className="step-no">01</span>
              <div className="step-icon tone-lavender"><UserRound size={20} /></div>
              <h3>Your physiotherapist sets the plan</h3>
              <p>Exercises, sets, repetitions, holds and rest times come directly from your physiotherapist. PhysioPal never changes them.</p>
            </article>
            <article className="step-card">
              <span className="step-no">02</span>
              <div className="step-icon tone-mint"><PlayCircle size={20} /></div>
              <h3>Follow a guided routine</h3>
              <p>See the demonstration video, read the instructions and confirm each rep or hold at your own pace.</p>
            </article>
            <article className="step-card">
              <span className="step-no">03</span>
              <div className="step-icon tone-peach"><ListChecks size={20} /></div>
              <h3>See your consistency grow</h3>
              <p>Simple reports show the days you showed up and the routines you finished — no medical claims, no pressure.</p>
            </article>
          </div>
        </section>

        <section className="landing-section companion-section" id="companion">
          <div className="companion-copy">
            <span className="eyebrow">Meet Pip</span>
            <h2>A tiny companion who is simply glad you came.</h2>
            <p>Pip floats quietly beside every page. Click Pip for a small boost, a gentle reminder of today’s progress, or just a friendly face.</p>
            <ul className="check-list">
              <li>Never guilt-trips you for missing a day.</li>
              <li>Never tells you to push through pain.</li>
              <li>Never changes your physiotherapist’s instructions.</li>
              <li>Earns tiny accessories as you show up for yourself.</li>
            </ul>
          </div>
          <div className="companion-lineup">
            <div className="lineup-card"><PipCharacter size={128} accessory="sprout" expression="happy" /><span>Little Sprout</span></div>
            <div className="lineup-card lineup-main"><PipCharacter size={160} accessory="scarf" expression="wave" /><span>Mint Scarf</span></div>
            <div className="lineup-card"><PipCharacter size={128} accessory="star-cap" expression="cheer" /><span>Star Cap</span></div>
          </div>
        </section>

        <section className="landing-section" id="roles">
          <div className="role-split">
            <article className="role-card role-patient">
              <span className="eyebrow">For patients</span>
              <h3>Your routine, in one peaceful place.</h3>
              <p>Today’s exercises, your assigned playlists, a distraction-free workout guide and a simple record of what you have done.</p>
              <Link to="/register" className="text-link">I’m a patient <ArrowRight size={15} /></Link>
            </article>
            <article className="role-card role-physio">
              <span className="eyebrow">For physiotherapists</span>
              <h3>Your own private clinic workspace.</h3>
              <p>Invite patients, build your exercise library with private demonstration videos, create playlists and assign exact prescriptions.</p>
              <Link to="/register" className="text-link">I’m a physiotherapist <ArrowRight size={15} /></Link>
            </article>
          </div>
          <p className="verification-note"><ShieldCheck size={15} /> Physiotherapist accounts are reviewed by a platform administrator before they can prescribe to patients.</p>
        </section>

        <section className="landing-cta">
          <div>
            <h2>Ready when you are.</h2>
            <p>Join PhysioPal and take the next small step with Pip beside you.</p>
          </div>
          {me?.user ? (
            <Link to={signedInHref} className="btn btn-primary btn-lg">Open your workspace</Link>
          ) : (
            <Link to="/register" className="btn btn-primary btn-lg">Get started <ArrowRight size={18} /></Link>
          )}
        </section>
      </main>

      <footer className="landing-footer">
        <Logo />
        <p>PhysioPal supports your physiotherapist’s plan. It does not give medical advice.</p>
        <span>© {new Date().getFullYear()} PhysioPal</span>
      </footer>
    </div>
  );
}

export function OnboardingPage() {
  const { me, loading, refresh } = useAuth();
  const navigate = useNavigate();
  const [role, setRole] = useState<Extract<Role, 'patient' | 'physiotherapist'>>('patient');
  const [name, setName] = useState('');
  const [clinicName, setClinicName] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [bio, setBio] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="center-screen"><Spinner label="Checking your account…" /></div>;
  if (!me) {
    return (
      <div className="center-screen">
        <div className="auth-card card">
          <Logo to="/" />
          <h1>Sign in to PhysioPal</h1>
          <p>Use your email and password to open your account, or create a new one.</p>
          <Link className="btn btn-primary btn-lg" to="/login">Sign in</Link>
          <Link className="btn btn-soft btn-lg" to="/register">Create an account</Link>
          <Link to="/" className="text-link">Back to home</Link>
        </div>
      </div>
    );
  }
  if (me.user) return <Navigate to={roleHome(me.user.role)} replace />;

  const first = me.isFirstUser;
  const effectiveRole: Role = first ? 'admin' : role;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api('/onboarding', {
        method: 'POST',
        body: {
          role: effectiveRole,
          name: name.trim() || undefined,
          clinicName: effectiveRole === 'physiotherapist' ? clinicName : undefined,
          specialty: effectiveRole === 'physiotherapist' ? specialty : undefined,
          licenseNumber: effectiveRole === 'physiotherapist' ? licenseNumber : undefined,
          bio: effectiveRole === 'physiotherapist' ? bio : undefined,
          timezone: browserTimezone(),
        },
      });
      const next = await refresh();
      const nextRole = next?.user?.role ?? effectiveRole;
      navigate(roleHome(nextRole), { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="onboarding">
      <div className="onboarding-top"><Logo to="/" /></div>
      <div className="onboarding-card card">
        <div className="onboarding-head">
          <PipCharacter size={76} accessory="sprout" expression="wave" />
          <div>
            <span className="eyebrow">Welcome to PhysioPal</span>
            <h1>{first ? 'Let’s set up the platform administrator' : 'How will you use PhysioPal?'}</h1>
            <p>{me.identity?.email ? `Signed in as ${me.identity.name ?? 'you'} (${me.identity.email})` : 'Tell us a little about yourself.'}</p>
          </div>
        </div>

        {first && (
          <div className="banner banner-info">
            This is the first account on this platform, so it becomes the administrator. You can verify physiotherapists and review audit logs from the admin workspace.
          </div>
        )}
        {!first && me.canBeAdmin && (
          <p className="field-hint">This account is on the administrator allowlist. After setup you can open the admin workspace from your profile.</p>
        )}

        <form onSubmit={submit} className="form-stack">
          {!first && (
            <div className="role-choice" role="radiogroup" aria-label="Choose your role">
              <button type="button" role="radio" aria-checked={role === 'patient'} className={`role-option ${role === 'patient' ? 'is-selected' : ''}`} onClick={() => setRole('patient')}>
                <div className="role-option-icon tone-lavender"><HeartPulse size={20} /></div>
                <strong>I’m a patient</strong>
                <span>Follow routines from my physiotherapist.</span>
              </button>
              <button type="button" role="radio" aria-checked={role === 'physiotherapist'} className={`role-option ${role === 'physiotherapist' ? 'is-selected' : ''}`} onClick={() => setRole('physiotherapist')}>
                <div className="role-option-icon tone-mint"><UserRound size={20} /></div>
                <strong>I’m a physiotherapist</strong>
                <span>Manage patients, exercises and prescriptions.</span>
              </button>
            </div>
          )}

          <label className="field">
            <span className="field-label">Your name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={me.identity?.name ?? 'How should we greet you?'} maxLength={80} />
          </label>

          {effectiveRole === 'physiotherapist' && (
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Clinic or practice name</span>
                <input className="input" value={clinicName} onChange={(e) => setClinicName(e.target.value)} maxLength={100} placeholder="e.g. Willow Physiotherapy" />
              </label>
              <label className="field">
                <span className="field-label">Specialty</span>
                <input className="input" value={specialty} onChange={(e) => setSpecialty(e.target.value)} maxLength={100} placeholder="e.g. Musculoskeletal physiotherapy" />
              </label>
              <label className="field">
                <span className="field-label">License or registration number</span>
                <input className="input" value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} maxLength={80} placeholder="Needed for administrator verification" />
              </label>
              <label className="field">
                <span className="field-label">Short bio <span className="optional">optional</span></span>
                <input className="input" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={600} placeholder="A sentence about your practice" />
              </label>
            </div>
          )}
          {effectiveRole === 'physiotherapist' && (
            <p className="field-hint">After setup, an administrator must verify your account before you can invite patients or prescribe routines.</p>
          )}
          {effectiveRole === 'admin' && (
            <p className="field-hint">The first account is the platform administrator. Later accounts choose Patient or Physiotherapist.</p>
          )}

          <ErrorBanner message={error} />
          <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Setting things up…' : 'Continue'}</button>
        </form>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { me, loading, refresh } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="center-screen"><Spinner label="Checking your account…" /></div>;
  if (me?.user) return <Navigate to={roleHome(me.user.role)} replace />;
  if (me?.needsOnboarding) return <Navigate to="/onboarding" replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api('/auth/login', { method: 'POST', body: { email: email.trim(), password } });
      const next = await refresh();
      if (next?.user) navigate(roleHome(next.user.role), { replace: true });
      else navigate('/onboarding', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <div className="auth-card card">
        <Logo to="/" />
        <span className="eyebrow">Welcome back</span>
        <h1>Sign in to PhysioPal</h1>
        <p>Use the email address and password for your account.</p>
        <form onSubmit={submit} className="form-stack">
          <label className="field">
            <span className="field-label">Email address</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required maxLength={254} placeholder="you@example.com" />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required maxLength={200} placeholder="Your password" />
          </label>
          <ErrorBanner message={error} />
          <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <p className="field-hint">New to PhysioPal? <Link to="/register" className="text-link">Create an account</Link></p>
        <Link to="/" className="text-link">Back to home</Link>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const { me, loading, refresh } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <div className="center-screen"><Spinner label="Checking your account…" /></div>;
  if (me?.user) return <Navigate to={roleHome(me.user.role)} replace />;
  if (me?.needsOnboarding) return <Navigate to="/onboarding" replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 8) { setError('Use a password with at least 8 characters.'); return; }
    if (password !== confirmPassword) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      await api('/auth/register', { method: 'POST', body: { name: name.trim(), email: email.trim(), password } });
      await refresh();
      navigate('/onboarding', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <div className="auth-card card">
        <Logo to="/" />
        <span className="eyebrow">Join PhysioPal</span>
        <h1>Create your account</h1>
        <p>Use any email address, including Gmail. You will choose Patient or Physiotherapist on the next step.</p>
        <form onSubmit={submit} className="form-stack">
          <label className="field">
            <span className="field-label">Your name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} placeholder="How should we greet you?" />
          </label>
          <label className="field">
            <span className="field-label">Email address</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required maxLength={254} placeholder="you@example.com" />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required minLength={8} maxLength={200} placeholder="At least 8 characters" />
          </label>
          <label className="field">
            <span className="field-label">Confirm password</span>
            <input className="input" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" required minLength={8} maxLength={200} placeholder="Type your password again" />
          </label>
          <ErrorBanner message={error} />
          <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Creating your account…' : 'Create account'}</button>
        </form>
        <p className="field-hint">Already have an account? <Link to="/login" className="text-link">Sign in</Link></p>
        <Link to="/" className="text-link">Back to home</Link>
      </div>
    </div>
  );
}
