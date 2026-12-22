import { useId, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageSquareWarning } from 'lucide-react';
import { Modal, Notice } from './ui.jsx';
import { rpc } from '../lib/supabase.js';
import { useAuth } from '../auth/context.js';
import { deviceInfo, deviceLabel } from '../lib/device.js';

const useNetlifyForms = import.meta.env.PROD && import.meta.env.VITE_FEEDBACK_BACKEND === 'netlify';

// "Report a problem / suggest an improvement" — in the header on every screen.
export default function FeedbackButton() {
  const { profile } = useAuth();
  const location = useLocation();
  const feedbackHintId = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState('problem');
  const [message, setMessage] = useState('');
  const [state, setState] = useState({ busy: false, error: null, done: false });

  const close = () => {
    setOpen(false);
    setState({ busy: false, error: null, done: false });
  };

  const send = async (e) => {
    e.preventDefault();
    if (state.busy || message.trim().length < 3) return;
    const honeypot = new FormData(e.currentTarget).get('bot-field') || '';
    setState({ busy: true, error: null, done: false });
    try {
      if (useNetlifyForms) {
        const response = await fetch('/feedback-form.html', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            'form-name': 'restock-feedback',
            'bot-field': honeypot,
            category,
            message: message.trim(),
            page: location.pathname,
          }),
        });
        if (!response.ok) throw new Error('Feedback could not be sent. Try again in a moment.');
      } else await rpc('submit_feedback', {
        p_message: message,
        p_category: category,
        p_page: location.pathname,
        p_device_info: deviceInfo(),
        p_badge: profile?.badge ?? null,
        p_device_label: deviceLabel(),
      });
      setMessage('');
      setState({ busy: false, error: null, done: true });
    } catch (err) {
      setState({ busy: false, error: err.message, done: false });
    }
  };

  return (
    <>
      <button type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label="Report a problem or suggest an improvement" title="Feedback">
        <MessageSquareWarning size={19} aria-hidden />
        <span className="icon-btn-label">Feedback</span>
      </button>
      <Modal open={open} onClose={close} title="Report a problem or suggest an improvement">
        {state.done ? (
          <>
            <Notice kind="ok" title="Thanks, it's sent.">An admin will read it. You can keep working.</Notice>
            <div className="modal-actions">
              <button type="button" className="btn btn-primary" onClick={close}>Done</button>
            </div>
          </>
        ) : (
          <form onSubmit={send} className="stack">
            {useNetlifyForms && <div hidden><label>Leave blank <input name="bot-field" tabIndex={-1} autoComplete="off" /></label></div>}
            <div className="segmented" role="radiogroup" aria-label="Type">
              {[['problem', 'Problem'], ['idea', 'Idea']].map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={category === v}
                  className={category === v ? 'seg on' : 'seg'} onClick={() => setCategory(v)}>{l}</button>
              ))}
            </div>
            <label className="field">
              <span>What happened, or what would help?</span>
              <textarea rows={5} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} required
                aria-describedby={feedbackHintId} />
            </label>
            <p id={feedbackHintId} className="muted small">
              Please include as much detail as you can and tell us whether you were on a phone, tablet, or computer.
            </p>
            <p className="muted small">{useNetlifyForms ? 'Sends this page with your note.' : 'Sends this page and basic device info with your note.'}</p>
            {state.error && <Notice kind="error">{state.error}</Notice>}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={close}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={state.busy || message.trim().length < 3}>
                {state.busy ? 'Sending…' : 'Send'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
