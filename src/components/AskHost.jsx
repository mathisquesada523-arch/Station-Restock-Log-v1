import { useEffect, useRef, useState } from 'react';
import { bindAsk } from '../lib/ask.js';
import { Modal } from './ui.jsx';

export default function AskHost() {
  const [ask, setAsk] = useState(null);
  const [text, setText] = useState('');
  const current = useRef(null);
  useEffect(() => bindAsk((next) => {
    current.current?.resolve(current.current.cancelled); // a second question cancels the first
    current.current = next;
    setText(next.value ?? '');
    setAsk(next);
  }), []);
  const answer = (value) => {
    const done = current.current;
    current.current = null;
    setAsk(null);
    done?.resolve(value);
  };
  const typed = ask?.value !== undefined;
  return (
    <Modal open={Boolean(ask)} onClose={() => answer(ask?.cancelled)} title={ask?.title}>
      {ask && <form className="stack" onSubmit={(e) => { e.preventDefault(); answer(typed ? text : true); }}>
        {ask.detail && <p className="ask-detail">{ask.detail}</p>}
        {typed && <label className="field"><span>{ask.label}</span>
          <input autoFocus value={text} inputMode={ask.inputMode} onChange={(e) => setText(e.target.value)} /></label>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={() => answer(ask.cancelled)}>Cancel</button>
          <button className="btn btn-primary">{ask.ok}</button>
        </div>
      </form>}
    </Modal>
  );
}
