import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { friendlyError, rpc, supabase } from '../lib/supabase.js';
import { Notice, PageHeader } from '../components/ui.jsx';
import { passwordProblem } from '../lib/password.js';
import NewPasswordFields from '../components/NewPasswordFields.jsx';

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
      const from = location.state?.from;
      navigate('/', { replace: true, state: { next: from === '/change-password' ? null : from } });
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
        <NewPasswordFields pw={pw} confirm={confirm} onPw={setPw} onConfirm={setConfirm} />
        {error && <Notice kind="error">{error}</Notice>}
        <button className="btn btn-primary btn-xl" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
    </div>
  );
}
