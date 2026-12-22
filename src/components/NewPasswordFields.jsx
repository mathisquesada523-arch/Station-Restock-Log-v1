import { Check, Circle } from 'lucide-react';
import { PASSWORD_RULES } from '../lib/password.js';

// New password + type it again, with the rules ticking off as you type.
export default function NewPasswordFields({ pw, confirm, onPw, onConfirm, show }) {
  const type = show ? 'text' : 'password';
  return (
    <>
      <label className="field">
        <span>New password</span>
        <input type={type} autoComplete="new-password" autoCapitalize="none" required autoFocus maxLength={72}
          value={pw} onChange={(e) => onPw(e.target.value)} aria-describedby="password-rules" />
      </label>
      <ul className="pw-rules" id="password-rules">
        {PASSWORD_RULES.map((r) => {
          const ok = r.test(pw);
          const Icon = ok ? Check : Circle;
          return <li key={r.key} className={ok ? 'ok' : ''}><Icon size={15} aria-hidden />{r.label}{ok && <span className="sr-only"> (done)</span>}</li>;
        })}
      </ul>
      <label className="field">
        <span>Type it again</span>
        <input type={type} autoComplete="new-password" autoCapitalize="none" required maxLength={72}
          value={confirm} onChange={(e) => onConfirm(e.target.value)} />
      </label>
    </>
  );
}
