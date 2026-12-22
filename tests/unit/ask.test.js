import { expect, test } from 'vitest';
import { askConfirm, askText, bindAsk, splitQuestion } from '../../src/lib/ask.js';

test('the question is the heading, the rest explains', () => {
  expect(splitQuestion('Delete "fv"? Turn it off instead.')).toEqual({ title: 'Delete "fv"?', detail: 'Turn it off instead.' });
  expect(splitQuestion('Ready.')).toEqual({ title: 'Ready.', detail: '' });
});
test('answers come back; with nothing on screen to ask, it counts as cancelled', async () => {
  expect(await askConfirm('Delete?', 'Delete')).toBe(false);
  expect(await askText('Why?', '')).toBe(null);
  const off = bindAsk((a) => a.resolve(a.value === undefined ? true : a.value + '!'));
  expect(await askConfirm('Delete?', 'Delete')).toBe(true);
  expect(await askText('Why?', 'Test')).toBe('Test!');
  off();
  expect(await askConfirm('Delete?', 'Delete')).toBe(false);
});
