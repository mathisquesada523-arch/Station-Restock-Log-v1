// How the spare units are shown everywhere in the app (owner, Dec 22, 2026). The database, saved
// history and what the app sends keep the plain number (the key here); only the screen text changes.
const SHOWN = {
  MS124: 'West Spare / MS129',
  MS313: 'Central Spare / MS313',
  MS422: 'Bayshore Spare / MS422',
};

const CODES = new RegExp(`(?:\\w+ Spare / )?\\b(${Object.keys(SHOWN).join('|')})\\b`, 'gi');

// "MS313" -> "Central Spare / MS313". Works inside a sentence too; other units and text stay as they are.
export const unitName = (text) => (typeof text === 'string' ? text.replace(CODES, (_, code) => SHOWN[code.toUpperCase()]) : text);

// What was typed in a unit box, back to the number that is saved ("West Spare / MS129" or "MS129" -> "MS124").
export function unitCode(text) {
  const typed = String(text ?? '').trim().toUpperCase();
  const hit = Object.entries(SHOWN).find(([, name]) => [name.toUpperCase(), name.split(' / ')[1]].includes(typed));
  return hit ? hit[0] : text;
}

// The "Spare" tag, only where the name does not say it already.
export const spareTag = (kit) => !!kit.is_spare && !/spare/i.test(unitName(kit.label));
