import { useState } from 'react';
import { Modal } from './ui.jsx';
import { countBoxes } from '../lib/countBoxes.js';
import { unitPlural, unitWord } from '../lib/units.js';

// Turns boxes into a number. For an item counted in a unit (rolls, boxes of gloves...), the
// question is only "how many of that unit per box": nobody counts what is inside a roll.
export default function BoxCount({ name, packNote, unit = 'each', purpose = 'count', max = 100000, onApply, onClose }) {
  const inUnits = Boolean(unit) && unit !== 'each';
  const [draft, setDraft] = useState({ boxes: '', unitsPerBox: '', itemsPerUnit: '1' });
  const { total, error } = countBoxes({ ...draft, loose: '0' });
  const incomplete = Object.values(draft).some((value) => value === '');
  const overLimit = total > max;
  const fields = inUnits
    ? { boxes: 'Boxes or cases', unitsPerBox: `${unitPlural(unit).replace(/^./, (c) => c.toUpperCase())} in each box or case` }
    : { boxes: 'Boxes', unitsPerBox: 'Units per box', itemsPerUnit: 'Items per unit' };

  return (
    <Modal open title={name + (purpose === 'target' ? ' stock target' : ' box count')} onClose={onClose}
      actions={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={total === undefined || overLimit}
          onClick={() => onApply(total)}>Use total</button>
      </>}>
      <div className="stack-sm">
        <p className="muted small">{inUnits
          ? `${name} is counted in ${unitPlural(unit)}. Example: 1 case of 10 ${unitPlural(unit)} = 10.`
          : 'If the box holds individual items, leave items per unit at 1.'}</p>
        {packNote && <p className="muted small">Pack note: {packNote}</p>}
        {Object.entries(fields).map(([key, label]) => (
          <label key={key} className="field">
            <span>{label}</span>
            <input type="text" inputMode="numeric" value={draft[key]}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
          </label>
        ))}
        <p aria-live="polite">{incomplete ? '' : total === undefined ? error : overLimit
          ? `With the loose items already entered, enter at most ${max.toLocaleString()}.`
          : inUnits ? `Total: ${total.toLocaleString()} ${unitWord(unit, total)}` : `Total individual items: ${total.toLocaleString()}`}</p>
      </div>
    </Modal>
  );
}
