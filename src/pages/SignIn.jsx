import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { Notice, PageHeader } from '../components/ui.jsx';
import { cleanBadge, cleanPin, isValidBadge, newPinProblem } from '../lib/badge.js';
import { readLocal, writeLocal } from '../lib/device.js';

export default function SignIn() {
  const { status, profile, signIn, signInWithBadge } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Testing phase: badge + PIN is the main sign-in; email stays available underneath.
  const [mode, setMode] = useState('badge');
  const [badge, setBadge] = useState(() => cleanBadge(readLocal('restock.badge', '')));
  const [pin, setPin] = useState('');
  // First sign-in with the shared PIN: the person creates their own 4-digit PIN.
  const [creatingPin, setCreatingPin] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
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
        if (creatingPin) {
          const problem = newPinProblem(newPin, confirmPin);
          if (problem) throw new Error(problem);
        }
        const result = await signInWithBadge(badge, pin, creatingPin ? newPin : null);
        if (result?.needNewPin) {
          setCreatingPin(true);
          setBusy(false);
          return;
        }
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
    setCreatingPin(false);
  };

  const restartBadge = () => {
    setCreatingPin(false);
    setPin('');
    setNewPin('');
    setConfirmPin('');
    setError(null);
  };

  return (
    <div className="narrow stack-lg">
      <PageHeader eyebrow="Supervisors and admins" title="Sign in" sub="Crew can log supplies without signing in." />
      {status === 'not_rostered' && (
        <Notice kind="error" title="This sign-in is not on the roster">Ask an admin to add you.</Notice>
      )}
      <form className="stack" onSubmit={submit}>
        {mode === 'badge' && creatingPin ? (
          <>
            <Notice kind="info" title="Create your own PIN">
              First sign-in for badge {badge}. Choose a 4-digit PIN that only you know. From now on, sign in with it instead of the shared PIN.
            </Notice>
            <label className="field">
              <span>New 4-digit PIN</span>
              <input type="password" inputMode="numeric" autoComplete="new-password" required maxLength={4} value={newPin}
                onChange={(e) => setNewPin(cleanPin(e.target.value))} autoFocus />
            </label>
            <label className="field">
              <span>Type it again</span>
              <input type="password" inputMode="numeric" autoComplete="new-password" required maxLength={4} value={confirmPin}
                onChange={(e) => setConfirmPin(cleanPin(e.target.value))} />
            </label>
          </>
        ) : mode === 'badge' ? (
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
        <button className="btn btn-primary btn-xl" disabled={busy}>
          {busy ? 'Signing in…' : creatingPin ? 'Save PIN and sign in' : 'Sign in'}
        </button>
        {creatingPin && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={restartBadge}>Start over</button>
        )}
        <p className="muted small">
          {mode === 'badge'
            ? 'Testing version: first time, use the shared PIN; you will then create your own 4-digit PIN. Forgot it? Ask an admin to reset it. '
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
