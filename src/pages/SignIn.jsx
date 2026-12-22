import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Package } from 'lucide-react';
import { useAuth } from '../auth/context.js';
import { Notice } from '../components/ui.jsx';
import NewPasswordFields from '../components/NewPasswordFields.jsx';
import { rpc } from '../lib/supabase.js';
import { cleanUsername, passwordProblem } from '../lib/password.js';

const SUB = {
  login: 'Sign in to continue.',
  create: 'First time signing in. Choose your own password to continue.',
  forgot: 'Enter your username or badge number and an admin will reset your password.',
};

// The start page for everyone who is not signed in. Steps: login, create (first sign-in:
// choose your own password), forgot (asks the admins for a reset).
export default function SignIn() {
  const { status, profile, signIn } = useAuth();
  const from = useLocation().state?.from || '/';
  const [step, setStep] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [asked, setAsked] = useState(false);

  if (status === 'signed_in') {
    // Home shows the announcement page first when it is on, then goes on to `from`.
    return <Navigate replace to={profile?.must_change_password ? '/change-password' : '/'} state={profile?.must_change_password ? { from } : { next: from }} />;
  }

  const go = (next) => {
    setStep(next);
    setError(null);
    setAsked(false);
    setShow(false);
    setPassword('');
    setNewPw('');
    setConfirm('');
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (step === 'create') {
      const problem = passwordProblem(newPw, confirm);
      if (problem) return setError(problem);
    }
    setBusy(true);
    try {
      if (step === 'forgot') {
        await rpc('request_password_reset', { p_username: username });
        setAsked(true);
      } else {
        const result = await signIn(username, password, step === 'create' ? newPw : null);
        if (!result.needNewPassword) return; // stays busy until the profile loads
        setShow(false);
        setStep('create');
      }
      setBusy(false);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="stack narrow card badge-cover" onSubmit={submit}>
      <div className="cover-head">
        <span className="cover-icon" aria-hidden><Package size={24} /></span>
        <h1>Stay at Par</h1>
        {import.meta.env.MODE === 'demo' && <strong>Admin demo · Use your demo password</strong>}
        <p>{SUB[step]}</p>
      </div>
      <div className="cover-body">
        {status === 'not_rostered' && (
          <Notice kind="error" title="This account is not on the active roster">Ask an admin.</Notice>
        )}
        {asked ? (
          <Notice kind="ok" title="Request sent">
            If that person is on the roster, the admins can now see your request. Once they reset it, sign in with the starting password you were given.
          </Notice>
        ) : step === 'create' ? (
          <>
            {/* Lets password managers save the new password under the right name. */}
            <input type="text" autoComplete="username" value={username} readOnly hidden />
            <NewPasswordFields pw={newPw} confirm={confirm} onPw={setNewPw} onConfirm={setConfirm} show={show} />
          </>
        ) : (
          <label className="field">
            <span>Username or badge number</span>
            <input key={step} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus
              value={username} onChange={(e) => setUsername(cleanUsername(e.target.value))} />
          </label>
        )}
        {step === 'login' && (
          <label className="field">
            <span>Password</span>
            <input type={show ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="none" required
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        )}
        {step !== 'forgot' && (
          <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> <span>Show password</span></label>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        {!asked && (
          <button className="btn btn-primary btn-xl" disabled={busy}>
            {step === 'forgot' ? (busy ? 'Sending…' : 'Ask for a reset')
              : step === 'create' ? (busy ? 'Saving…' : 'Save password and sign in')
                : busy ? 'Signing in…' : 'Sign in'}
          </button>
        )}
        {step === 'login'
          ? <button type="button" className="link-btn login-link" disabled={busy} onClick={() => go('forgot')}>Forgot password?</button>
          : <button type="button" className="link-btn login-link" disabled={busy} onClick={() => go('login')}>Back to sign in</button>}
      </div>
    </form>
  );
}
