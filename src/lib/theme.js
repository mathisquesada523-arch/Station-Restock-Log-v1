// Dark mode: follows the device by default; a manual choice is remembered per device.
import { readLocal, writeLocal } from './device.js';

const KEY = 'restock.theme';
export const THEMES = ['system', 'light', 'dark'];

export function loadTheme() {
  const t = readLocal(KEY, 'system');
  return THEMES.includes(t) ? t : 'system';
}

export function applyTheme(choice) {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  writeLocal(KEY, choice === 'system' ? null : choice);
}

export function nextTheme(choice) {
  return THEMES[(THEMES.indexOf(choice) + 1) % THEMES.length];
}
