import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { Notice, PageHeader } from '../components/ui.jsx';
import { cleanBadge, isValidBadge } from '../lib/badge.js';
import { readLocal, writeLocal } from '../lib/device.js';

export default function SignIn() {
  const { status, profile, signIn, signInWithBadge } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Testing phase: badge + PIN is the main sign-in; email stays available underneath.
  const [mode, setMode] = useState('badge');
  const [badge, setBadge] = useState(() => cleanBadge(readLocal('restock.badge', '')));
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const from = location.state?.from || '/';

  useEffect(() => {
    if (status === 'signed_in') {
      navigate(profile?.must_change_password ? '/change-password' : from, { replace: true });
    }
  }, [status, profile, from, navigate]);

  if (status === 'signed_in') return <Navigate to={from} replace />;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'badge') {
        if (!isValidBadge(badge)) throw new Error('Enter your 5-digit badge number (70001 to 70999).');
        await signInWithBadge(badge, pin);
        writeLocal('restock.badge', badge);
      } else {
        await signIn(email, password);
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const switchMode = (next) => {
    setMode(next);
    setError(null);
  };

  return (
    <div className="narrow stack-lg">
      <PageHeader title="Staff sign in" sub="EMTs don't need to sign in to log supplies." />
      {status === 'not_rostered' && (
        <Notice kind="error" title="This sign-in is not on the roster">Ask an admin to add you.</Notice>
      )}
      <form className="stack" onSubmit={submit}>
        {mode === 'badge' ? (
          <>
            <label className="field">
              <span>Badge number</span>
              <input inputMode="numeric" autoComplete="username" required placeholder="70001" value={badge}
                onChange={(e) => setBadge(cleanBadge(e.target.value))} />
            </label>
            <label className="field">
              <span>PIN</span>
              <input type="password" inputMode="numeric" autoComplete="current-password" required value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\s/g, ''))} />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span>Agency email</span>
              <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="field">
              <span>Password</span>
              <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        <button className="btn btn-primary btn-xl" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted small">
          {mode === 'badge'
            ? 'Testing version: sign in with your badge and the shared PIN. '
            : 'Forgot your password? Ask an admin for a new temporary one. '}
          You stay signed in until you close this tab.
        </p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => switchMode(mode === 'badge' ? 'email' : 'badge')}>
          {mode === 'badge' ? 'Sign in with email instead' : 'Sign in with badge and PIN'}
        </button>
      </form>
    </div>
  );
}
