import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { LogIn, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import FeedbackButton from './FeedbackButton.jsx';
import { ROLE_LABELS, useAuth } from '../auth/context.js';
import { applyTheme, loadTheme, nextTheme } from '../lib/theme.js';
import { configured } from '../lib/supabase.js';
import { Notice } from './ui.jsx';
import { NAV } from '../lib/nav.js';


const THEME_ICON = { system: Monitor, light: Sun, dark: Moon };
const THEME_LABEL = { system: 'Theme: device', light: 'Theme: light', dark: 'Theme: dark' };

export default function AppShell() {
  const { status, profile, can, signOut } = useAuth();
  const [theme, setTheme] = useState(loadTheme);
  const ThemeIcon = THEME_ICON[theme];
  const signedIn = status === 'signed_in';
  const links = signedIn ? NAV.filter((n) => n.show(can)) : [];

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <Link to="/" className="brand" aria-label="Restock home">
          <span className="brand-mark" aria-hidden>R</span>
          <span className="brand-name">Restock</span>
        </Link>
        <div className="topbar-actions">
          <FeedbackButton />
          <button
            type="button"
            className="icon-btn"
            aria-label={`${THEME_LABEL[theme]}. Change theme`}
            title={THEME_LABEL[theme]}
            onClick={() => {
              const t = nextTheme(theme);
              applyTheme(t);
              setTheme(t);
            }}
          >
            <ThemeIcon size={22} aria-hidden />
          </button>
          {signedIn ? (
            <button type="button" className="icon-btn" onClick={signOut} title="Sign out" aria-label="Sign out">
              <LogOut size={22} aria-hidden />
              <span className="icon-btn-label">Sign out</span>
            </button>
          ) : (
            <Link to="/signin" className="icon-btn" title="Staff sign in" aria-label="Staff sign in">
              <LogIn size={22} aria-hidden />
              <span className="icon-btn-label">Staff</span>
            </Link>
          )}
        </div>
      </header>

      {signedIn && (
        <nav className="tabs" aria-label="Main">
          {links.map((n) => (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? 'tab on' : 'tab')}>
              {n.label}
            </NavLink>
          ))}
          <span className="tabs-who" title={profile?.display_name}>
            {profile?.display_name} · {ROLE_LABELS[profile?.role] || profile?.role}
          </span>
        </nav>
      )}

      <main id="main" className="main">
        {!configured && (
          <Notice kind="warn" title="Not connected">
            This build has no database settings (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY).
          </Notice>
        )}
        <Outlet />
      </main>
    </div>
  );
}
