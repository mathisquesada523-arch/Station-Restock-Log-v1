// Roster CSV parsing. The server (import_roster) is the final judge; this gives the
// admin a preview with plain-English problems before anything is sent.
import Papa from 'papaparse';

export const ROLES = ['emt', 'fto', 'supervisor', 'admin'];
export const EMAIL_ROLES = ['supervisor', 'admin'];
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/i;

const HEADER_ALIASES = {
  badge: 'badge', 'badge number': 'badge', 'badge #': 'badge', id: 'badge', 'employee id': 'badge',
  name: 'name', 'display name': 'name', display_name: 'name', 'full name': 'name',
  role: 'role',
  email: 'email', 'e-mail': 'email', 'email address': 'email',
  home_station: 'home_station', 'home station': 'home_station', home: 'home_station', station: 'home_station',
};

export const ROSTER_TEMPLATE = 'badge,name,role,email,home_station\n70001,Jane Smith,emt,,\n70002,Sam Lee,fto,sam.lee@agency.org,32\n';

export function parseRosterCsv(text) {
  const parsed = Papa.parse(String(text || '').replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? h.trim().toLowerCase(),
  });
  const fields = parsed.meta.fields || [];
  const fileErrors = [];
  for (const need of ['badge', 'name']) {
    if (!fields.includes(need)) fileErrors.push(`The file needs a "${need}" column.`);
  }

  const rows = parsed.data.map((raw, i) => {
    const row = {
      row: i + 1,
      badge: String(raw.badge ?? '').trim(),
      name: String(raw.name ?? '').trim(),
      role: String(raw.role ?? '').trim().toLowerCase() || 'emt',
      email: String(raw.email ?? '').trim().toLowerCase(),
      home_station: String(raw.home_station ?? '').trim(),
    };
    row.problems = rowProblems(row);
    return row;
  });

  const seenBadge = new Map();
  const seenEmail = new Map();
  for (const r of rows) {
    if (r.badge) {
      if (seenBadge.has(r.badge)) r.problems.push(`Badge appears twice (also row ${seenBadge.get(r.badge)})`);
      else seenBadge.set(r.badge, r.row);
    }
    if (r.email) {
      if (seenEmail.has(r.email)) r.problems.push(`Email appears twice (also row ${seenEmail.get(r.email)})`);
      else seenEmail.set(r.email, r.row);
    }
  }

  if (rows.length === 0 && fileErrors.length === 0) fileErrors.push('The file has no rows.');
  return { rows, fileErrors, ok: fileErrors.length === 0 && rows.every((r) => r.problems.length === 0) };
}

function rowProblems(r) {
  const p = [];
  if (!r.badge) p.push('Badge is missing');
  else if (!/^70[0-9]{3}$/.test(r.badge)) p.push('Use a five-digit badge beginning with 70');
  if (!r.name) p.push('Name is missing');
  if (!ROLES.includes(r.role)) p.push('Role must be emt, fto, supervisor or admin');
  if (EMAIL_ROLES.includes(r.role) && !r.email) p.push('Email is required for this role');
  if (r.email && !EMAIL_RE.test(r.email)) p.push('Email looks wrong');
  return p;
}

// Shape sent to import_roster.
export function toImportRows(rows) {
  return rows.map(({ badge, name, role, email, home_station }) => ({
    badge, name, role, email: email || null, home_station: home_station || null,
  }));
}

export const badgeFormatOk = (badge) => /^70[0-9]{3}$/.test(String(badge ?? '').trim());

// New people, and anyone whose badge is being changed, still need the 70xxx format.
// An existing person keeping an older badge can save other fields such as home station.
export function badgeFormatRequired(draft) {
  if (!draft?.id) return true;
  return String(draft.badge ?? '').trim() !== String(draft.originalBadge ?? draft.badge ?? '').trim();
}
