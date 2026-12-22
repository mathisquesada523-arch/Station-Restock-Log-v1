import { lazy, Suspense, useEffect, useRef, useState } from 'react';
const DemoReset = import.meta.env.MODE === 'demo' ? lazy(() => import('./DemoReset.jsx')) : null;
import { Link, NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { Activity, Ambulance, Boxes, ClipboardCheck, Gauge, Truck, Building2, ClipboardList, House, ListChecks, LogOut, Megaphone, Monitor, Moon, Package, Sun, Users, CalendarCheck } from 'lucide-react';
import FridayCount from './FridayCount.jsx';
import AskHost from './AskHost.jsx';
import FeedbackButton from './FeedbackButton.jsx';
import { useAuth } from '../auth/context.js';
import { applyTheme, loadTheme, nextTheme } from '../lib/theme.js';
import { configured } from '../lib/supabase.js';
import { Notice } from './ui.jsx';
import { navGroups } from '../lib/nav.js';
import { showing, useAnnouncements } from '../lib/announcements.js';


// Set by `npm run dev:test` (.env.testcopy.local): the app is on the local test database.
const TEST_COPY = import.meta.env.VITE_TEST_COPY === '1';

const ROLE_LABEL = { emt: 'EMT', fto: 'FTO', supervisor: 'Supervisor', admin: 'Admin' };
const initials = (name = '') => name.replace(/\(.*?\)/g, '').split(/[\s.]+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const jobTitle = (p) => p.position || ROLE_LABEL[p.role] || p.role;

const NAV_ICON = { '/rig': Ambulance, '/log': ClipboardList, '/eom': CalendarCheck, '/stock': House, '/report': ClipboardCheck, '/stations': Building2, '/needs': ListChecks, '/review': Activity, '/oxygen': Gauge, '/vpm': Truck, '/admin/people': Users, '/admin/supplies': Boxes };

const THEME_ICON = { system: Monitor, light: Sun, dark: Moon };
const THEME_LABEL = { system: 'Theme: device', light: 'Theme: light', dark: 'Theme: dark' };

export default function AppShell() {
  const { status, profile, can, signOut } = useAuth();
  const [theme, setTheme] = useState(loadTheme);
  const ThemeIcon = THEME_ICON[theme];
  const signedIn = status === 'signed_in';
  // The crew station step shows its own EOM link, so it hides the EOM tab.
  const [hideEomTab, setHideEomTab] = useState(false);
  const { crew, fto, staff, admin } = navGroups(can, signedIn, profile?.role);
  const announcements = useAnnouncements(signedIn && !profile?.must_change_password ? profile?.badge : null);
  // Crews can reopen the page while it is on; supervisors and admins always can (that is where they edit it).
  const announcementLink = showing(announcements.page) || announcements.page?.can_edit;
  const tabClass = (base) => ({ isActive }) => (isActive ? `${base} on` : base);
  const { pathname, search } = useLocation();
  const navType = useNavigationType();
  const navigate = useNavigate();
  // The next person starts on their own first page, not on the page this one left.
  const leave = async () => {
    await signOut();
    navigate('/', { replace: true });
  };
  // A newly opened page starts at the top (on a phone the page you came from was usually scrolled
  // down, so the new heading was off screen). Back / forward keep the browser's place.
  useEffect(() => {
    if (navType === 'PUSH') window.scrollTo(0, 0);
  }, [pathname, search, navType]);
  const tabsRef = useRef(null);
  // On a phone the tab row scrolls sideways: keep the current page's tab in view.
  useEffect(() => {
    tabsRef.current?.querySelector('.tab.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [pathname]);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>
      {TEST_COPY && (
        <div className="testcopy-banner" role="note">{import.meta.env.MODE === 'demo' ? 'ADMIN DEMO · Practice only' : 'TEST COPY: nothing here changes the live app'}
          {DemoReset && signedIn && !profile?.must_change_password && (
            <Suspense fallback={null}><DemoReset key={profile?.badge} admin={profile?.role === 'admin'} /></Suspense>
          )}
        </div>
      )}
      <header className="topbar">
        <div className="topbar-inner">
          <div className={signedIn ? 'topbar-who signed-in' : 'topbar-who'}>
            <Link to="/" className="brand" aria-label="Stay at Par home">
              <span className="brand-mark" aria-hidden><Package size={19} strokeWidth={2.1} /></span>
              <span className="brand-text">
                <span className="brand-name">Stay at Par</span>
              </span>
            </Link>
            {signedIn && profile && (
              <span className="user-chip" title={`${profile.display_name} · ${jobTitle(profile)} · ${profile.badge}`}>
                <span className="avatar" aria-hidden>{initials(profile.display_name)}</span>
                <span className="user-meta">
                  <span className="user-name">{profile.display_name}</span>
                  <span className="user-role">{jobTitle(profile)} · {profile.badge}</span>
                </span>
              </span>
            )}
          </div>
          <div className="topbar-actions">
            {signedIn && announcementLink && (
              <NavLink to="/announcements" className="icon-btn" title="Announcements" aria-label="Announcements"><Megaphone size={19} aria-hidden /></NavLink>
            )}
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
              <ThemeIcon size={19} aria-hidden />
            </button>
            {signedIn || status === 'not_rostered' ? (
              <button type="button" className="icon-btn" onClick={leave} title="Sign out" aria-label="Sign out">
                <LogOut size={19} aria-hidden />
                <span className="icon-btn-label">Sign out</span>
              </button>
            ) : null}
          </div>
        </div>
        {signedIn && <nav className="tabs" aria-label="Main">
          <div className="tabs-inner" ref={tabsRef}>
            <div className={fto.length ? 'tabs-crew many' : 'tabs-crew'}>
              {crew.filter((n) => !(hideEomTab && n.to === '/eom')).map((n) => (
                <NavLink key={n.to} to={n.to} className={tabClass('tab tab-crew')}>
                  <NavIcon to={n.to} />
                  {n.short
                    ? <><span className="tab-full">{n.label}</span><span className="tab-short">{n.short}</span></>
                    : <span>{n.label}</span>}
                </NavLink>
              ))}
            </div>
            {signedIn && fto.length > 0 && <div className="tabs-staff tabs-fto" role="group" aria-label="My station navigation">
              {fto.map((n) => (
                <NavLink key={n.to} to={n.to} className={tabClass('tab tab-staff')}><NavIcon to={n.to} />
                  <span className="tab-full">{n.label}</span><span className="tab-short">{n.short}</span>
                </NavLink>
              ))}
            </div>}
            {signedIn && staff.length > 0 && <div className="tabs-staff" role="group" aria-label="Supervisor navigation">
              {staff.map((n) => (
                <NavLink key={n.to} to={n.to} className={tabClass('tab tab-staff')}><NavIcon to={n.to} />{n.label}{n.to === '/vpm' && <FridayCount />}</NavLink>
              ))}
            </div>}
            {signedIn && admin.length > 0 && <div className="tabs-staff tabs-admin" role="group" aria-label="Admin navigation">
              {admin.map((n) => (
                <NavLink key={n.to} to={n.to} className={tabClass('tab tab-staff')}><NavIcon to={n.to} />{n.label}</NavLink>
              ))}
            </div>}
          </div>
        </nav>}
      </header>

      <main id="main" className="main">
        {!configured && (
          <Notice kind="warn" title="Not connected">
            Supply records are unavailable until this app is connected to its database.
          </Notice>
        )}
        <Outlet context={{ setHideEomTab, announcements }} />
      </main>
      <AskHost />
    </div>
  );
}

function NavIcon({ to }) {
  const Icon = NAV_ICON[to];
  return Icon ? <Icon size={17} aria-hidden strokeWidth={2} /> : null;
}
