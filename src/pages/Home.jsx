import { Link } from 'react-router-dom';
import { ChevronRight, ClipboardList, LogIn } from 'lucide-react';
import { useAuth } from '../auth/context.js';
import { PageHeader } from '../components/ui.jsx';
import { NAV } from '../lib/nav.js';

const BLURB = {
  '/stock': 'On-hand stock at your home station',
  '/stations': 'Stock, walkthroughs and restocks by station',
  '/needs': 'Freehold load lists and station drop-offs',
  '/review': 'Supply usage, restocks and deliveries',
  '/admin/people': 'Roster import, sign-ins and access',
  '/admin/supplies': 'Add, rename and move items and categories',
  '/admin/par': 'PAR for every item at each station',
};

export default function Home() {
  const { status, can } = useAuth();
  const signedIn = status === 'signed_in';
  const links = signedIn ? NAV.filter((n) => n.to !== '/log' && n.show(can)) : [];

  return (
    <div className="home stack-lg">
      <PageHeader title="Supply operations" />
      <Link to="/log" className="hero-action">
        <ClipboardList size={24} aria-hidden />
        <span>
          <strong>Log supplies used</strong>
          <span className="muted">Record supplies taken from a station.</span>
        </span>
        <ChevronRight size={28} aria-hidden />
      </Link>

      {signedIn ? (
        <section className="stack">
          <h2 className="section-title">Staff workspace</h2>
          <div className="card-list">
            {links.map((n) => (
              <Link key={n.to} to={n.to} className="row-link">
                <span>
                  <strong>{n.label}</strong>
                  <span className="muted small">{BLURB[n.to]}</span>
                </span>
                <ChevronRight size={22} aria-hidden />
              </Link>
            ))}
          </div>
        </section>
      ) : (
        <Link to="/signin" className="row-link">
          <span>
            <strong>Staff sign in</strong>
            <span className="muted small">FTOs, supervisors, admins and directors</span>
          </span>
          <LogIn size={22} aria-hidden />
        </Link>
      )}
    </div>
  );
}
