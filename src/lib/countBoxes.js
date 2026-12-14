export const MAX_COUNT = 100000;

export function countBoxes({ boxes, unitsPerBox, loose }) {
  const whole = (value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
  if (!whole(boxes) || !whole(unitsPerBox) || !whole(loose) || Number(unitsPerBox) < 1) {
    return { error: 'Enter whole numbers. Units per box must be at least 1.' };
  }

  const total = Number(boxes) * Number(unitsPerBox) + Number(loose);
  if (total > MAX_COUNT) return { error: 'A count cannot exceed 100,000.' };
  return { total };
}
