import { unitName } from '../lib/unitNames.js';

// A unit in a small box under its region heading: the number, with "Spare" under it for a spare
// ("West Spare / MS129" is too long there). Screen readers still get the full name.
export default function UnitTag({ unit }) {
  const name = unitName(unit);
  const [, number] = name.split(/ Spare \/ /);
  if (!number) return <strong className="unit-tag">{name}</strong>;
  return (
    <strong className="unit-tag">
      <span className="sr-only">{name}</span>
      <span aria-hidden>{number}<small>Spare</small></span>
    </strong>
  );
}
