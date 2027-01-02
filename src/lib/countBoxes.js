export const MAX_COUNT = 100000;

function whole(value, { min = 0 } = {}) {
  return /^\d+$/.test(String(value ?? '')) && Number.isSafeInteger(Number(value)) && Number(value) >= min;
}

// Freehold box maths. Items counted one by one still use boxes × units per box × items per unit
// + loose pieces. Items counted in a box, roll, or other pack unit stay in that unit:
// cases × units per case + loose units. Nothing is multiplied down to single pieces.
export function countBoxes({ boxes, unitsPerBox, itemsPerUnit = '1', loose = '0', unit = 'each' }) {
  const pack = unit && String(unit).trim().toLowerCase() !== 'each';
  const looseText = loose === '' || loose == null ? '0' : loose;
  if (pack) {
    if (!whole(boxes) || !whole(unitsPerBox, { min: 1 }) || !whole(looseText)) {
      return { error: 'Enter whole numbers. Units per case must be at least 1.' };
    }
    const total = Number(boxes) * Number(unitsPerBox) + Number(looseText);
    if (total > MAX_COUNT) return { error: 'A count cannot exceed 100,000.' };
    return { total };
  }

  const itemsText = itemsPerUnit === '' || itemsPerUnit == null ? '1' : itemsPerUnit;
  if (!whole(boxes) || !whole(unitsPerBox, { min: 1 }) || !whole(itemsText, { min: 1 }) || !whole(looseText)) {
    return { error: 'Enter whole numbers. Pieces per box and pieces per unit must be at least 1.' };
  }

  const total = Number(boxes) * Number(unitsPerBox) * Number(itemsText) + Number(looseText);
  if (total > MAX_COUNT) return { error: 'A count cannot exceed 100,000.' };
  return { total };
}
