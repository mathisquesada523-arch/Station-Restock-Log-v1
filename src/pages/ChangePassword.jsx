import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { friendlyError, rpc, supabase } from '../lib/supabase.js';
import { Notice, PageHeader } from '../components/ui.jsx';
import { MIN_PASSWORD, passwordProblem } from '../lib/password.js';


export default function ChangePassword() {
  const { profile, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const forced = Boolean(profile?.must_change_password);

  const submit = async (e) => {
    e.preventDefault();
    const problem = passwordProblem(pw, confirm);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const { error: upErr } = await supabase.auth.updateUser({ password: pw });
      if (upErr) throw new Error(friendlyError(upErr));
      await rpc('clear_password_flag');
      await refreshProfile();
      navigate(location.state?.from && location.state.from !== '/change-password' ? location.state.from : '/', { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="narrow stack-lg">
      <PageHeader
        title={forced ? 'Set your own password' : 'Change password'}
        sub={forced ? 'You signed in with a temporary password. Pick your own before continuing.' : null}
      />
      <form className="stack" onSubmit={submit}>
        <label className="field">
          <span>New password (at least {MIN_PASSWORD} characters)</span>
          <input type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        <label className="field">
          <span>Type it again</span>
          <input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {error && <Notice kind="error">{error}</Notice>}
        <button className="btn btn-primary btn-xl" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
    </div>
  );
}
