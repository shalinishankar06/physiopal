import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import type { Role } from '../shared/types';
import { AuthProvider, useAuth, roleHome } from './auth';
import { PageLoader } from './components/ui';
import { LandingPage, LoginPage, OnboardingPage, RegisterPage } from './pages/PublicPages';
import { PatientLayout } from './patient/PatientLayout';
import {
  PatientExercisesPage, PatientHomePage, PatientPlaylistDetailPage, PatientPlaylistsPage,
  PatientProfilePage, PatientReportsPage,
} from './patient/PatientPages';
import { WorkoutPage } from './patient/WorkoutPage';
import { PhysioLayout } from './physio/PhysioLayout';
import {
  PhysioHomePage, PhysioPatientDetailPage, PhysioPatientsPage, PhysioProfilePage, PhysioReportsPage,
} from './physio/PhysioPages';
import {
  PhysioExercisesPage, PhysioPlaylistsPage, PhysioPlaylistEditorPage, PhysioPrescriptionDetailPage,
  PhysioPrescriptionEditorPage, PhysioPrescriptionsPage,
} from './physio/PhysioStudioPages';
import { AdminPage } from './admin/AdminPage';

function Guard({ role, children }: { role: Role; children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (!me || me.needsOnboarding || !me.user) {
    return <Navigate to={me ? '/onboarding' : '/login'} replace state={{ from: location.pathname }} />;
  }
  if (me.user.role !== role) return <Navigate to={roleHome(me.user.role)} replace />;
  return <>{children}</>;
}

function NotFoundPage() {
  return (
    <div className="center-screen">
      <div className="auth-card card">
        <h1>This page is not here</h1>
        <p className="page-sub">The link may be old, or the page may have moved.</p>
        <Link to="/" className="btn btn-primary">Back to PhysioPal</Link>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/onboarding" element={<OnboardingPage />} />

        <Route
          path="/app"
          element={
            <Guard role="patient">
              <PatientLayout />
            </Guard>
          }
        >
          <Route index element={<PatientHomePage />} />
          <Route path="exercises" element={<PatientExercisesPage />} />
          <Route path="playlists" element={<PatientPlaylistsPage />} />
          <Route path="playlists/:id" element={<PatientPlaylistDetailPage />} />
          <Route path="workout/:prescriptionId" element={<WorkoutPage />} />
          <Route path="reports" element={<PatientReportsPage />} />
          <Route path="profile" element={<PatientProfilePage />} />
        </Route>

        <Route
          path="/physio"
          element={
            <Guard role="physiotherapist">
              <PhysioLayout />
            </Guard>
          }
        >
          <Route index element={<PhysioHomePage />} />
          <Route path="patients" element={<PhysioPatientsPage />} />
          <Route path="patients/:id" element={<PhysioPatientDetailPage />} />
          <Route path="exercises" element={<PhysioExercisesPage />} />
          <Route path="playlists" element={<PhysioPlaylistsPage />} />
          <Route path="playlists/new" element={<PhysioPlaylistEditorPage />} />
          <Route path="playlists/:id" element={<PhysioPlaylistEditorPage />} />
          <Route path="prescriptions" element={<PhysioPrescriptionsPage />} />
          <Route path="prescriptions/new" element={<PhysioPrescriptionEditorPage />} />
          <Route path="prescriptions/:id" element={<PhysioPrescriptionDetailPage />} />
          <Route path="reports" element={<PhysioReportsPage />} />
          <Route path="profile" element={<PhysioProfilePage />} />
        </Route>

        <Route
          path="/admin"
          element={
            <Guard role="admin">
              <AdminPage />
            </Guard>
          }
        />

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </AuthProvider>
  );
}

export function RoleOutlet() {
  return <Outlet />;
}
