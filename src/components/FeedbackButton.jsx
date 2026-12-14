import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageSquareWarning } from 'lucide-react';
import { Modal, Notice } from './ui.jsx';
import { rpc } from '../lib/supabase.js';
import { deviceInfo, deviceLabel, readLocal } from '../lib/device.js';

// "Report a problem / suggest an improvement" — in the header on every screen.
export default function FeedbackButton() {
  const location = useLocation();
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
    setState({ busy: true, error: null, done: false });
    try {
      await rpc('submit_feedback', {
        p_message: message,
        p_category: category,
        p_page: location.pathname,
        p_device_info: deviceInfo(),
        p_badge: readLocal('restock.badge', null),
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
        <MessageSquareWarning size={22} aria-hidden />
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
            <div className="segmented" role="radiogroup" aria-label="Type">
              {[['problem', 'Problem'], ['idea', 'Idea']].map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={category === v}
                  className={category === v ? 'seg on' : 'seg'} onClick={() => setCategory(v)}>{l}</button>
              ))}
            </div>
            <label className="field">
              <span>What happened, or what would help?</span>
              <textarea rows={5} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} required
                placeholder="No patient information, please." />
            </label>
            <p className="muted small">Sends this page ({location.pathname}) and basic device info with your note.</p>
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
