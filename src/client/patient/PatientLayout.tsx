import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { BarChart3, BookOpen, Home, ListMusic, UserRound } from 'lucide-react';
import { useAuth } from '../auth';
import { Logo, NotificationBell } from '../components/ui';
import { PipDock } from '../components/Pip';

const tabs = [
  { to: '/app', label: 'Home', icon: Home, end: true },
  { to: '/app/exercises', label: 'Exercises', icon: BookOpen, end: false },
  { to: '/app/playlists', label: 'My Playlist', icon: ListMusic, end: false },
  { to: '/app/reports', label: 'Reports', icon: BarChart3, end: false },
  { to: '/app/profile', label: 'Profile', icon: UserRound, end: false },
];

export function PatientLayout() {
  const location = useLocation();
  const { me } = useAuth();
  const inWorkout = location.pathname.startsWith('/app/workout');

  if (inWorkout) {
    return (
      <div className="workout-layout">
        <Outlet />
        <PipDock />
      </div>
    );
  }

  return (
    <div className="app-shell patient-shell">
      <header className="topbar">
        <Logo to="/app" />
        <nav className="topnav" aria-label="Patient pages">
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `topnav-link ${isActive ? 'is-active' : ''}`}>
              {tab.label}
            </NavLink>
          ))}
        </nav>
        <div className="topbar-actions">
          <NotificationBell />
          <span className="avatar" aria-hidden="true">{(me?.user?.name || 'P').slice(0, 1).toUpperCase()}</span>
        </div>
      </header>
      <main className="patient-main"><Outlet /></main>
      <nav className="mobile-nav" aria-label="Patient pages">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `mobile-tab ${isActive ? 'is-active' : ''}`}>
              <Icon size={19} strokeWidth={2} />
              <span>{tab.label === 'My Playlist' ? 'Playlist' : tab.label}</span>
            </NavLink>
          );
        })}
      </nav>
      <PipDock />
    </div>
  );
}
