import { Fragment, useMemo, useState } from 'react';
import { Download, KeyRound, Search, Upload } from 'lucide-react';
import { friendlyError, query, rpc, supabase } from '../../lib/supabase.js';
import { useAsync, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import { useAuth, ROLE_LABELS } from '../../auth/context.js';
import { EMAIL_ROLES, parseRosterCsv, ROSTER_TEMPLATE, toImportRows } from '../../lib/roster.js';
import { Badge, Loading, Modal, Notice, PageHeader, SortTh } from '../../components/ui.jsx';

// Badge + PIN sign-ins use a placeholder account email (never mailed); the roster email is contact info.
const isPlaceholder = (email) => /@restock\.invalid$/i.test(email || '');
const signInState = (p) => (!EMAIL_ROLES.includes(p.role) && p.role !== 'fto' ? 'Badge only'
  : p.auth_user_id ? (p.must_change_password ? 'Temp password' : 'Yes') : p.email ? 'Not set up' : 'Needs email');
const PAGE_SIZE = 8;
const PEOPLE_SORT = {
  badge: (p) => p.badge,
  name: (p) => p.display_name,
  position: (p) => p.position || ROLE_LABELS[p.role],
  email: (p) => p.email,
  home: (p) => p.home?.name,
  signin: signInState,
};

async function loadPeople() {
  const load = (extra = '') => query((sb) => sb
      .from('app_users')
      .select(`id, badge, display_name, role, email, active, auth_user_id, must_change_password, home_location_id, home:locations!app_users_home_location_id_fkey(name)${extra}`)
      .order('active', { ascending: false }).order('badge'));
  try {
    return { rows: await load(', position'), editable: true };
  } catch (err) {
    if (!/position.*(does not exist|schema cache)/i.test(err.message)) throw err;
    return { rows: await load(), editable: false };
  }
}

async function callCreateUser(appUserId, action) {
  const { data, error } = await supabase.functions.invoke('admin-create-user', { body: { app_user_id: appUserId, action } });
  if (error) {
    // The function returns { error: "plain English" } with a 4xx; surface that text.
    let msg = error.message;
    try {
      const body = await error.context?.json?.();
      if (body?.error) msg = body.error;
    } catch { /* keep the generic message */ }
    throw new Error(friendlyError({ message: msg }));
  }
  return data;
}

export default function People() {
  const { profile } = useAuth();
  const people = useAsync(loadPeople, 'people');
  const stations = useAsync(() => rpc('public_locations'), 'people-stations');
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [tempPw, setTempPw] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(null);
  const changePage = (next) => {
    setPage(next);
    setExpanded(null);
  };
  const closeEditor = () => {
    if (busyId) return;
    setDraft(null);
    setError(null);
  };
  const { sort, onSort } = useSort();
  const th = (label, key, className) => <SortTh label={label} sortKey={key} sort={sort} onSort={key => { changePage(0); onSort(key); }} className={className} />;

  const roster = people.data?.rows;
  const rows = useMemo(() => (roster || []).filter((p) =>
    (showInactive || p.active)
    && `${p.badge} ${p.display_name} ${p.email || ''} ${p.position || ''} ${ROLE_LABELS[p.role]}`.toLowerCase().includes(search.trim().toLowerCase())), [roster, search, showInactive]);

  const start = Math.min(page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1)) * PAGE_SIZE;
  const visible = sortRows(rows, PEOPLE_SORT, sort).slice(start, start + PAGE_SIZE);

  const act = async (p, fn) => {
    setBusyId(p.id);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const login = (p, action) => act(p, async () => {
    if (action === 'reset' && !window.confirm(`Reset the password for ${p.display_name} (${p.badge})? Their current password will stop working.`)) return;
    const r = await callCreateUser(p.id, action);
    setTempPw({ name: p.display_name, email: p.email, password: r.temp_password });
    people.reload();
  });

  const setActive = (p, active) => act(p, async () => {
    if (!active && !window.confirm(`Deactivate ${p.display_name} (${p.badge})? They will lose access until reactivated.`)) return;
    await rpc('admin_set_user_active', { p_user_id: p.id, p_active: active });
    setExpanded(null);
    setMessage(`${p.display_name} is now ${active ? 'active' : 'deactivated'}.`);
    people.reload();
  });

  // Forgot PIN: the badge goes back to the shared PIN and must create a new 4-digit PIN.
  const resetPin = (p) => {
    if (!window.confirm(`Reset the PIN for ${p.display_name} (${p.badge})? They sign in once with the shared PIN, then create a new 4-digit PIN.`)) return;
    return act(p, async () => {
      await rpc('admin_reset_badge_pin', { p_badge: p.badge });
      setExpanded(null);
      setMessage(`PIN reset for ${p.display_name}. They sign in once with the shared PIN, then create a new 4-digit PIN.`);
    });
  };

  const savePerson = (event) => {
    event.preventDefault();
    return act({ id: 'editor' }, async () => {
      await rpc('admin_save_person_with_home', {
        p_location_id: draft.home_location_id || null,
        p_id: draft.id || null, p_name: draft.display_name, p_badge: draft.badge,
        p_position: draft.position || null, p_role: draft.role, p_email: draft.email || null,
      });
      setDraft(null);
      setExpanded(null);
      setMessage('Roster changes saved.');
      people.reload();
    });
  };

  return (
    <div className="stack-lg">
      <PageHeader eyebrow="Admin" title="People" sub="The roster. People are deactivated, never deleted." />
      <RosterImport onDone={(r) => { setMessage(r); people.reload(); }} />

      <section className="stack">
        <div className="card-head">
          <h2 className="section-title">Roster ({(roster || []).filter((p) => p.active).length} active)</h2>
          {people.data?.editable && <button type="button" className="btn btn-primary" onClick={() => { setError(null); setDraft({ display_name: '', badge: '', position: '', role: 'emt', email: '' }); }}>Add person</button>}
        </div>
        {people.data && !people.data.editable && <Notice kind="info">Roster editing becomes available after the database update.</Notice>}
        <div className="search-row">
          <Search size={20} aria-hidden className="search-icon" />
          <input type="search" className="search" placeholder="Search badge, name, email or position" value={search} onChange={(e) => { changePage(0); setSearch(e.target.value); }} aria-label="Search people" />
        </div>
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => { changePage(0); setShowInactive(e.target.checked); }} /> <span>Show deactivated</span></label>
        {message && <Notice kind="ok">{message}</Notice>}
        {!draft && error && <Notice kind="error">{error}</Notice>}
        {people.error && <Notice kind="error">{people.error}</Notice>}
        {people.loading && !people.data && <Loading />}
        {rows.length > PAGE_SIZE && (
          <nav className="card-head" aria-label="Roster pages">
            <button type="button" className="btn btn-sm" disabled={!start} onClick={() => changePage(start / PAGE_SIZE - 1)}>Previous</button>
            <span className="small" aria-live="polite">{start + 1}&ndash;{start + visible.length} of {rows.length}</span>
            <button type="button" className="btn btn-sm" disabled={start + PAGE_SIZE >= rows.length} onClick={() => changePage(start / PAGE_SIZE + 1)}>Next</button>
          </nav>
        )}
        {roster && !rows.length && <p role="status" className="muted">No people match. Try another search or show deactivated people.</p>}
        <div className="table-wrap">
          <table className="table">
            <thead><tr>{th('Badge', 'badge')}{th('Name', 'name')}{th('Position', 'position', 'hide-sm')}{th('Email', 'email', 'hide-sm')}{th('Home', 'home', 'hide-sm')}{th('Sign-in', 'signin', 'hide-sm')}<th></th></tr></thead>
            <tbody>
              {visible.map((p) => (
              <Fragment key={p.id}>
                <tr className={p.active ? '' : 'row-inactive'}>
                  <td className="mono">{p.badge}</td>
                  <td>
                    {p.display_name}{!p.active && <> <Badge>inactive</Badge></>}
                    <div className="muted small show-sm">{p.position || ROLE_LABELS[p.role]} · Sign-in: {signInState(p)}</div>
                  </td>
                  <td className="hide-sm">{p.position || ROLE_LABELS[p.role]}</td>
                  <td className="hide-sm small">{p.email && !isPlaceholder(p.email) ? p.email : <span className="muted">{p.email ? 'Badge sign-in' : '—'}</span>}</td>
                  <td className="hide-sm small">{p.home?.name || <span className="muted">—</span>}</td>
                  <td className="small hide-sm">
                    {!EMAIL_ROLES.includes(p.role) && p.role !== 'fto' ? <span className="muted">Badge only</span>
                      : p.auth_user_id ? (p.must_change_password ? <Badge kind="warn">Temp password</Badge> : <Badge kind="ok">Yes</Badge>)
                        : p.email ? <span className="muted">Not set up</span> : <span className="muted">Needs email</span>}
                  </td>
                  <td className="num">
                    <button type="button" className="btn btn-sm" aria-label={`Actions for ${p.display_name}, ${p.badge}`}
                      aria-expanded={expanded === p.id} onClick={() => setExpanded(expanded === p.id ? null : p.id)}>Actions</button>
                  </td>
                </tr>
                {expanded === p.id && <tr><td colSpan={7}>
                  <div className="row-wrap">
                    {people.data?.editable && <button type="button" className="btn btn-sm" disabled={Boolean(busyId)} onClick={() => { setError(null); setDraft(p); }}>Edit</button>}
                    {p.active && p.email && p.role !== 'emt' && !p.auth_user_id && (
                      <button type="button" className="btn btn-sm" disabled={Boolean(busyId)} onClick={() => login(p, 'create')}><KeyRound size={16} aria-hidden /> Create sign-in</button>
                    )}
                    {p.active && p.auth_user_id && (
                      <button type="button" className="btn btn-sm" disabled={Boolean(busyId)} onClick={() => login(p, 'reset')}>Reset password</button>
                    )}
                    {p.active && p.auth_user_id && (
                      <button type="button" className="btn btn-sm" disabled={Boolean(busyId)} onClick={() => resetPin(p)}>Reset PIN</button>
                    )}
                    {p.id !== profile?.id && (
                      <button type="button" className="btn btn-sm btn-ghost" disabled={Boolean(busyId)} onClick={() => setActive(p, !p.active)}>
                        {p.active ? 'Deactivate' : 'Reactivate'}
                      </button>
                    )}
                  </div>
                </td></tr>}
              </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Modal open={Boolean(draft)} onClose={closeEditor} title={draft?.id ? 'Edit person' : 'Add person'}>
        {draft && <form className="stack" onSubmit={savePerson}>
          <label className="field"><span>Name</span><input required maxLength={100} value={draft.display_name}
            onChange={(event) => setDraft({ ...draft, display_name: event.target.value })} /></label>
          <label className="field"><span>Badge number</span><input required pattern="70[0-9]{3}" inputMode="numeric" maxLength={5} value={draft.badge}
            readOnly={Boolean(draft.auth_user_id)} onChange={(event) => setDraft({ ...draft, badge: event.target.value })} /></label>
          <label className="field"><span>Position shown on roster</span><input maxLength={80} value={draft.position ?? ''}
            onChange={(event) => setDraft({ ...draft, position: event.target.value })} /></label>
          <label className="field"><span>App access</span><select value={draft.role} disabled={draft.id === profile?.id && Boolean(draft.id)}
            onChange={(event) => setDraft({ ...draft, role: event.target.value })}>
            {Object.entries(ROLE_LABELS).map(([role, label]) => <option value={role} key={role}>{label}</option>)}
          </select></label>
          <label className="field"><span>Home station</span><select value={draft.home_location_id ?? ''}
            onChange={(event) => setDraft({ ...draft, home_location_id: event.target.value || null })}>
            <option value="">None</option>
            {(stations.data || []).map((l) => <option value={l.id} key={l.id}>{l.name}</option>)}
          </select>
            <span className="muted small">FTOs see this station's stock on My station.</span></label>
          <label className="field"><span>Email</span><input type="email" value={draft.email ?? ''} required={EMAIL_ROLES.includes(draft.role)}
            onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
            {draft.auth_user_id && <span className="muted small">Badge + PIN sign-ins keep working when this changes; it is contact info only.
              (Someone who signs in with their email can't change it here: saving will say so.)</span>}</label>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="modal-actions">
            <button type="button" className="btn" disabled={Boolean(busyId)} onClick={closeEditor}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={Boolean(busyId)}>Save person</button>
          </div>
        </form>}
      </Modal>

      <Modal open={Boolean(tempPw)} onClose={() => setTempPw(null)} title="Temporary password"
        actions={<button type="button" className="btn btn-primary" onClick={() => setTempPw(null)}>I've handed it over</button>}>
        {tempPw && (
          <div className="stack">
            <p>Give this to <strong>{tempPw.name}</strong> in person. It is shown only once. They sign in with <strong>{tempPw.email}</strong> and must set their own password.</p>
            <p className="temp-pw mono" aria-label="Temporary password">{tempPw.password}</p>
          </div>
        )}
      </Modal>
    </div>
  );
}

function RosterImport({ onDone }) {
  const [parsed, setParsed] = useState(null);
  const [fileName, setFileName] = useState('');
  const [deactivateMissing, setDeactivateMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState(null);
  const [error, setError] = useState(null);

  const resetImport = () => {
    setParsed(null);
    setFileName('');
    setDeactivateMissing(false);
    setServerErrors(null);
    setError(null);
  };

  const readFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    resetImport();
    if (file.size > 2_000_000) return setError('That file is too big for a roster (2 MB max).');
    setBusy(true);
    try {
      setFileName(file.name);
      setParsed(parseRosterCsv(await file.text()));
    } catch {
      setError('Could not read the file. Choose a CSV and try again.');
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (deactivateMissing && !window.confirm(`Import ${fileName} and deactivate everyone missing from it except yourself?`)) return;
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('import_roster', { p_rows: toImportRows(parsed.rows), p_deactivate_missing: deactivateMissing });
      if (!r.ok) {
        setServerErrors(r.errors);
      } else {
        resetImport();
        onDone(`Roster imported: ${r.inserted} added, ${r.updated} updated${r.deactivated ? `, ${r.deactivated} deactivated` : ''}.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(ROSTER_TEMPLATE)}`;
  const bad = parsed ? parsed.rows.filter((r) => r.problems.length) : [];

  return (
    <section className="card stack">
      <div className="card-head">
        <div>
          <h2>Import roster (CSV)</h2>
          <span className="muted small">Columns: badge, name, role, email, home_station. Email is required for supervisors, admins and directors.</span>
        </div>
        <a className="btn btn-sm" href={template} download="roster-template.csv"><Download size={16} aria-hidden /> Template</a>
      </div>
      <label className="file-drop">
        <Upload size={22} aria-hidden />
        <span>{fileName || 'Choose a .csv file'}</span>
        <input type="file" accept=".csv,text/csv" disabled={busy} onChange={readFile} />
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      {parsed && (
        <div className="stack">
          {parsed.fileErrors.map((m) => <Notice key={m} kind="error">{m}</Notice>)}
          <p><strong>{parsed.rows.length}</strong> {parsed.rows.length === 1 ? 'row' : 'rows'} read. {bad.length ? <span className="text-danger">{bad.length} need fixing.</span> : 'No problems found.'}</p>
          {bad.length > 0 && (
            <ul className="plain-list small">
              {bad.slice(0, 50).map((r) => <li key={r.row}>Row {r.row} ({r.badge || 'no badge'}): {r.problems.join('; ')}</li>)}
            </ul>
          )}
          {serverErrors && (
            <Notice kind="error" title="Nothing was imported. Fix these rows and try again:">
              <ul className="plain-list">{serverErrors.slice(0, 50).map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>
            </Notice>
          )}
          <label className="check">
            <input type="checkbox" disabled={busy} checked={deactivateMissing} onChange={(e) => setDeactivateMissing(e.target.checked)} />
            <span>Deactivate anyone who is not in this file (you stay active)</span>
          </label>
          <div className="row-wrap">
            <button type="button" className="btn btn-primary" disabled={busy || !parsed.ok} onClick={doImport}>{busy ? 'Importing…' : `Import ${parsed.rows.length} ${parsed.rows.length === 1 ? 'row' : 'rows'}`}</button>
            <button type="button" className="btn" disabled={busy} onClick={resetImport}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
