import { useState } from 'react';
import { Modal } from './ui.jsx';
import { countBoxes } from '../lib/countBoxes.js';

export default function BoxCount({ name, packNote, purpose = 'count', onApply, onClose }) {
  const [draft, setDraft] = useState({ boxes: '', unitsPerBox: '', itemsPerUnit: '1', loose: '0' });
  const { total, error } = countBoxes(draft);
  const incomplete = Object.values(draft).some((value) => value === '');

  return (
    <Modal open title={name + (purpose === 'target' ? ' stock target' : ' box count')} onClose={onClose}
      actions={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={total === undefined}
          onClick={() => onApply(total)}>Use total</button>
      </>}>
      <div className="stack-sm">
        <p className="muted small">Boxes × units per box × items per unit, plus any loose items. If the box holds individual items, leave items per unit at 1.</p>
        {packNote && <p className="muted small">Pack note: {packNote}</p>}
        {Object.entries({ boxes: 'Sealed boxes', unitsPerBox: 'Units per box', itemsPerUnit: 'Items per unit', loose: 'Loose individual items' }).map(([key, label]) => (
          <label key={key} className="field">
            <span>{label}</span>
            <input type="text" inputMode="numeric" value={draft[key]}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
          </label>
        ))}
        <p aria-live="polite">{incomplete ? '' : total === undefined ? error : `Total individual items: ${total.toLocaleString()}`}</p>
      </div>
    </Modal>
  );
}
