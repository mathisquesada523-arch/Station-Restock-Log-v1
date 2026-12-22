// In-page "are you sure?" and "type a value" boxes, used instead of window.confirm / window.prompt:
// some browsers block those without a word, and the button then seems to do nothing.
// <AskHost /> (in AppShell) draws them, one at a time.
let host = null;

// The host registers itself; returns the clean-up.
export function bindAsk(fn) {
  host = fn;
  return () => { if (host === fn) host = null; };
}

const open = (ask, cancelled) => new Promise((resolve) => {
  if (host) host({ ...ask, resolve, cancelled });
  else resolve(cancelled);
});

// The question (up to the first "?") is the heading, the rest is the explanation.
export function splitQuestion(text) {
  const end = text.indexOf('?') + 1;
  return end ? { title: text.slice(0, end), detail: text.slice(end).trim() } : { title: text, detail: '' };
}

// true = go ahead, false = cancelled. `ok` is the button text.
export const askConfirm = (text, ok) => open({ ...splitQuestion(text), ok }, false);

// The typed text, or null when cancelled.
export const askText = (text, value, { ok = 'Save', label = 'Answer', inputMode } = {}) =>
  open({ ...splitQuestion(text), ok, value, label, inputMode }, null);
