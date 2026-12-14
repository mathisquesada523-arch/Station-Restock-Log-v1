import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { Loading, Notice } from './ui.jsx';

// Route guard. `perm` may be a string or a list (any one is enough).
// This only decides what to show; the database enforces access on every read and write.
export default function RequireAccess({ perm, children }) {
  const { status, profile, can, signOut } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <Loading />;
  if (status === 'signed_out') return <Navigate to="/signin" replace state={{ from: location.pathname }} />;
  if (status === 'not_rostered') {
    return (
      <Notice kind="error" title="This sign-in is not on the roster">
        Ask an admin to add your email to the roster, then sign in again.{' '}
        <button type="button" className="link-btn" onClick={signOut}>Sign out</button>
      </Notice>
    );
  }
  if (profile?.must_change_password && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace state={{ from: location.pathname }} />;
  }
  const perms = perm ? (Array.isArray(perm) ? perm : [perm]) : [];
  if (perms.length && !perms.some((p) => can(p))) {
    return (
      <Notice kind="warn" title="Not available for your role">
        This screen is for other roles. <Link to="/">Go to the start screen</Link>.
      </Notice>
    );
  }
  return children;
}
