// Password rules (owner, Dec 22, 2026). The staff-login function checks the same ones.
export const PASSWORD_RULES = [
  { key: 'length', label: 'At least 6 characters', test: (pw) => pw.length >= 6 },
  { key: 'capital', label: '1 capital letter', test: (pw) => /[A-Z]/.test(pw) },
  { key: 'number', label: '1 number', test: (pw) => /[0-9]/.test(pw) },
  { key: 'symbol', label: '1 symbol (like ! or #)', test: (pw) => /[^A-Za-z0-9\s]/.test(pw) },
];

// Returns an error message, or null when the new password is fine.
export function passwordProblem(pw, confirm) {
  const missing = PASSWORD_RULES.filter((r) => !r.test(pw));
  if (missing.length) return `Your password still needs: ${missing.map((r) => r.label.toLowerCase()).join(', ')}.`;
  if (pw.length > 72) return 'Use 72 characters or fewer.';
  if (pw !== confirm) return 'The two passwords do not match.';
  return null;
}

// Usernames are first initial + last name, all lower case (mquesada).
export const cleanUsername = (raw) => String(raw ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
