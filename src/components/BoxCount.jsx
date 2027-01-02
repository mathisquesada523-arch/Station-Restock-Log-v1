import { useState } from 'react';
import { Modal } from './ui.jsx';
import { countBoxes } from '../lib/countBoxes.js';
import { countedAsEach, unitPlural, unitWord } from '../lib/units.js';

// Turns sealed packs into a number in the supply's counted unit.
// each: boxes × units per box × items per unit + loose pieces.
// box/roll/pack…: cases × units per case + loose units. Never multiplies down to pieces.
export default function BoxCount({ name, packNote, unit = 'each', purpose = 'count', max = 100000, onApply, onClose }) {
  const pack = !countedAsEach(unit);
  const unitName = unitPlural(unit);
  const UnitName = unitName.replace(/^./, (c) => c.toUpperCase());
  const [draft, setDraft] = useState(pack
    ? { boxes: '', unitsPerBox: '', loose: '0' }
    : { boxes: '', unitsPerBox: '', itemsPerUnit: '1', loose: '0' });
  const { total, error } = countBoxes({ ...draft, unit });
  const incomplete = pack
    ? draft.boxes === '' || draft.unitsPerBox === ''
    : draft.boxes === '' || draft.unitsPerBox === '' || draft.itemsPerUnit === '';
  const overLimit = total > max;
  const fields = pack
    ? { boxes: 'Cases', unitsPerBox: `${UnitName} per case`, loose: `Loose ${unitName}` }
    : { boxes: 'Boxes', unitsPerBox: 'Units per box', itemsPerUnit: 'Items per unit', loose: 'Loose items' };

  return (
    <Modal open title={name + (purpose === 'target' ? ' stock target' : ' box count')} onClose={onClose}
      actions={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={total === undefined || overLimit}
          onClick={() => onApply(total)}>Use total</button>
      </>}>
      <div className="stack-sm">
        <p className="muted small">{pack
          ? `${name} is counted in ${unitName}. Example: 3 cases of 12 ${unitName} = 36 ${unitName}.`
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
          : `Result: ${total.toLocaleString()}${unitWord(unit, total) ? ` ${unitWord(unit, total)}` : ''}`}</p>
      </div>
    </Modal>
  );
}
