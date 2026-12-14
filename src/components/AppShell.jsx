import { useState } from 'react';
import { Link, NavLink, Outlet, useMatch } from 'react-router-dom';
import { ClipboardList, LogIn, LogOut, Monitor, Moon, Package, Sun } from 'lucide-react';
import FeedbackButton from './FeedbackButton.jsx';
import { useAuth } from '../auth/context.js';
import { applyTheme, loadTheme, nextTheme } from '../lib/theme.js';
import { configured } from '../lib/supabase.js';
import { Notice } from './ui.jsx';
import { navGroups } from '../lib/nav.js';


const THEME_ICON = { system: Monitor, light: Sun, dark: Moon };
const THEME_LABEL = { system: 'Theme: device', light: 'Theme: light', dark: 'Theme: dark' };

export default function AppShell() {
  const { status, profile, can, signOut } = useAuth();
  const [theme, setTheme] = useState(loadTheme);
  const ThemeIcon = THEME_ICON[theme];
  const signedIn = status === 'signed_in';
  const onCover = Boolean(useMatch('/')) && !signedIn;
  const onSignIn = Boolean(useMatch('/signin'));
  const { crew, staff } = navGroups(can, signedIn);
  const tabClass = (base) => ({ isActive }) => (isActive ? `${base} on` : base);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand" aria-label="Restock home">
            <span className="brand-mark" aria-hidden><Package size={20} strokeWidth={1.75} /></span>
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
            {signedIn || status === 'not_rostered' ? (
              <button type="button" className="icon-btn" onClick={signOut} title="Sign out" aria-label="Sign out">
                <LogOut size={22} aria-hidden />
                <span className="icon-btn-label">Sign out</span>
              </button>
            ) : status === 'signed_out' && (
              <NavLink to="/signin" className="icon-btn topbar-signin">
                <LogIn size={18} aria-hidden />
                Sign in
              </NavLink>
            )}
          </div>
        </div>
      </header>

      {!onCover && !onSignIn && <nav className="tabs" aria-label="Main">
        <div className="tabs-inner">
          <div className="tabs-crew">
            {crew.map((n) => (
              <NavLink key={n.to} to={n.to} className={tabClass(n.to === '/log' ? 'tab tab-log' : 'tab')}>
                {n.to === '/log' && <ClipboardList size={20} aria-hidden />}
                {n.label}
              </NavLink>
            ))}
          </div>
          {signedIn && staff.length > 0 && <div className="tabs-staff" role="group" aria-label="Staff navigation">
            {staff.map((n) => (
              <NavLink key={n.to} to={n.to} className={tabClass('tab tab-staff')}>{n.label}</NavLink>
            ))}
            <span className="tabs-who" title={profile?.display_name}>{profile?.display_name}</span>
          </div>}
        </div>
      </nav>}

      <main id="main" className="main">
        {!configured && (
          <Notice kind="warn" title="Not connected">
            Supply records are unavailable until this app is connected to its database.
          </Notice>
        )}
        <Outlet />
      </main>
    </div>
  );
}
