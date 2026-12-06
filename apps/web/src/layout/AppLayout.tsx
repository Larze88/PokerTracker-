import { NavLink, Outlet, useLocation } from 'react-router';
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api/client';
import { useAuthStatus, useRefreshAuth } from '../auth/useAuth';
import { MAIN_NAV, MOBILE_NAV, MORE_NAV } from './nav';

export function useLogout() {
  const refresh = useRefreshAuth();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    logout: async () => {
      setBusy(true);
      try {
        await api('/auth/logout', { method: 'POST' });
      } finally {
        setBusy(false);
        await refresh();
      }
    },
  };
}

export function AppLayout() {
  const { data } = useAuthStatus();
  const { logout, busy } = useLogout();
  const location = useLocation();
  const moreActive = MORE_NAV.some((i) => location.pathname.startsWith(i.to));

  return (
    <div className="app">
      <aside className="sidebar" aria-label="Hauptnavigation">
        <div className="brand">
          <img src="/favicon.svg" alt="" />
          Poker-Tracker
        </div>
        <nav>
          {MAIN_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} className="nav-link">
              <Icon size={18} aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <span>{data?.user?.username}</span>
          <button className="btn ghost" onClick={logout} disabled={busy} title="Abmelden">
            <LogOut size={16} aria-hidden />
            Abmelden
          </button>
        </div>
      </aside>

      <header className="topbar">
        <div className="brand">
          <img src="/favicon.svg" alt="" />
          Poker-Tracker
        </div>
      </header>

      <main className="main">
        <div className="content">
          <Outlet />
        </div>
      </main>

      <nav className="bottom-nav" aria-label="Hauptnavigation mobil">
        {MOBILE_NAV.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => (isActive || (to === '/mehr' && moreActive) ? 'active' : '')}
          >
            <Icon size={21} aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
