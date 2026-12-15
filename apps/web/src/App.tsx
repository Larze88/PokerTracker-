import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { useAuthStatus } from './auth/useAuth';
import { AppLayout } from './layout/AppLayout';
import { LoginPage } from './pages/LoginPage';
import { SetupPage } from './pages/SetupPage';
import { HandanalysePage, MehrPage } from './pages/sections';
import { BankrollPage } from './pages/BankrollPage';
import { DashboardPage } from './pages/DashboardPage';
import { GoalsPage } from './pages/GoalsPage';
import { PlatformsPage } from './pages/PlatformsPage';
import { SessionDetailPage, SessionsPage } from './pages/SessionsPage';
import { StatsPage } from './pages/StatsPage';
import { ImportPage } from './pages/ImportPage';
import { AgentPage } from './pages/AgentPage';
import { BackupPage } from './pages/BackupPage';
import { EinstellungenPage, KontoPage } from './pages/SettingsPages';

function AuthGate() {
  const { data, isLoading, isError, error, refetch } = useAuthStatus();
  if (isLoading) return <div className="center-screen">Lädt …</div>;
  if (isError || !data) {
    return (
      <div className="center-screen">
        <div style={{ textAlign: 'center' }}>
          <p>{error instanceof Error ? error.message : 'Server nicht erreichbar.'}</p>
          <button className="btn" onClick={() => void refetch()}>
            Erneut versuchen
          </button>
        </div>
      </div>
    );
  }
  if (data.setupRequired) return <SetupPage mode={data.setupMode ?? 'initial'} />;
  if (!data.authenticated) return <LoginPage />;
  return <AppLayout />;
}

const router = createBrowserRouter([
  {
    element: <AuthGate />,
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'sessions', element: <SessionsPage /> },
      { path: 'sessions/:id', element: <SessionDetailPage /> },
      { path: 'bankroll', element: <BankrollPage /> },
      { path: 'statistiken', element: <StatsPage /> },
      { path: 'handanalyse', element: <HandanalysePage /> },
      { path: 'ziele', element: <GoalsPage /> },
      { path: 'einstellungen', element: <EinstellungenPage /> },
      { path: 'einstellungen/konto', element: <KontoPage /> },
      { path: 'einstellungen/plattformen', element: <PlatformsPage /> },
      { path: 'einstellungen/import', element: <ImportPage /> },
      { path: 'einstellungen/agent', element: <AgentPage /> },
      { path: 'einstellungen/backup', element: <BackupPage /> },
      { path: 'mehr', element: <MehrPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
