import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { useAuthStatus } from './auth/useAuth';
import { AppLayout } from './layout/AppLayout';
import { LoginPage } from './pages/LoginPage';
import { SetupPage } from './pages/SetupPage';
import {
  BankrollPage,
  DashboardPage,
  HandanalysePage,
  MehrPage,
  SessionsPage,
  StatistikenPage,
  ZielePage,
} from './pages/sections';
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
      { path: 'bankroll', element: <BankrollPage /> },
      { path: 'statistiken', element: <StatistikenPage /> },
      { path: 'handanalyse', element: <HandanalysePage /> },
      { path: 'ziele', element: <ZielePage /> },
      { path: 'einstellungen', element: <EinstellungenPage /> },
      { path: 'einstellungen/konto', element: <KontoPage /> },
      { path: 'mehr', element: <MehrPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
