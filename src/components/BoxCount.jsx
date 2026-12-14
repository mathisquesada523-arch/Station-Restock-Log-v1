import { useState } from 'react';
import { Modal } from './ui.jsx';
import { countBoxes } from '../lib/countBoxes.js';

export default function BoxCount({ name, packNote, purpose = 'count', onApply, onClose }) {
  const [draft, setDraft] = useState({ boxes: '', unitsPerBox: '', loose: '0' });
  const { total, error } = countBoxes(draft);

  return (
    <Modal open title={name + (purpose === 'target' ? ' stock target' : ' box count')} onClose={onClose}
      actions={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={total === undefined}
          onClick={() => onApply(total)}>Use total</button>
      </>}>
      <div className="stack-sm">
        <p className="muted small">Use the same unit you normally count for this item. Check the package before entering units per box.</p>
        {packNote && <p className="muted small">Pack note: {packNote}</p>}
        {Object.entries({ boxes: 'Sealed boxes', unitsPerBox: 'Counting units per box', loose: 'Loose counting units' }).map(([key, label]) => (
          <label key={key} className="field">
            <span>{label}</span>
            <input type="text" inputMode="numeric" value={draft[key]}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
          </label>
        ))}
        <p aria-live="polite">{total === undefined ? error : `Total: ${total.toLocaleString()}`}</p>
      </div>
    </Modal>
  );
}
