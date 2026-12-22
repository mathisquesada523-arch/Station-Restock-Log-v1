import { Navigate, useLocation, useOutletContext } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { Loading } from '../components/ui.jsx';
import { nextStop, showing } from '../lib/announcements.js';
import SignIn from './SignIn.jsx';

// First stop after signing in: the announcement page while it is on, otherwise straight to work.
export default function Home() {
  const { status, profile, can } = useAuth();
  const { announcements } = useOutletContext();
  const next = useLocation().state?.next;
  if (status === 'loading') return <Loading />;
  if (status !== 'signed_in') return <SignIn />;
  if (profile?.must_change_password) return <Navigate replace to="/change-password" />;
  if (!announcements.ready) return <Loading />;
  if (showing(announcements.page)) return <Navigate replace to="/announcements" state={{ next }} />;
  return <Navigate replace to={nextStop(next, can)} />;
}
