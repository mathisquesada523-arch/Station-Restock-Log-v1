import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { Notice, PageHeader } from '../components/ui.jsx';

export default function SignIn() {
  const { status, profile, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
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
      await signIn(email, password);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="narrow stack-lg">
      <PageHeader title="Staff sign in" sub="EMTs don't need to sign in to log supplies." />
      {status === 'not_rostered' && (
        <Notice kind="error" title="This sign-in is not on the roster">Ask an admin to add your email.</Notice>
      )}
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>Agency email</span>
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <button className="btn btn-primary btn-xl" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted small">
          Forgot your password? Ask an admin for a new temporary one. You stay signed in until you close this tab.
        </p>
      </form>
    </div>
  );
}
