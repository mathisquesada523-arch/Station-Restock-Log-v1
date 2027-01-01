import PrintReport from '../../components/PrintReport.jsx';
import { Fragment, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search, Upload } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import { useAuth, ROLE_LABELS } from '../../auth/context.js';
import { badgeFormatOk, badgeFormatRequired, EMAIL_ROLES, parseRosterCsv, ROSTER_TEMPLATE, toImportRows } from '../../lib/roster.js';
import { Badge, Loading, Modal, Notice, PageHeader, SortTh } from '../../components/ui.jsx';
import { askConfirm } from '../../lib/ask.js';

// Test rows can hold a placeholder email (never mailed).
const isPlaceholder = (email) => /@restock\.invalid$/i.test(email || '');
const signInState = (p) => (!p.username ? 'No username' : p.login?.locked ? 'Locked 15 min' : p.login?.reset_requested_at ? 'Asked for reset'
  : p.login?.password_set ? 'Yes' : 'Not yet');
const SIGN_IN_KIND = { Yes: 'ok', 'Locked 15 min': 'warn', 'Asked for reset': 'warn' };
const PAGE_SIZE = 20;
const PEOPLE_SORT = {
  badge: (p) => p.badge,
  name: (p) => p.display_name,
  position: (p) => p.position || ROLE_LABELS[p.role],
  email: (p) => p.email,
  home: (p) => p.home?.name,
  signin: signInState,
};

async function loadPeople() {
  const [rows, logins] = await Promise.all([
    query((sb) => sb.from('app_users')
      .select('id, badge, username, display_name, role, position, email, active, home_location_id, home:locations!app_users_home_location_id_fkey(name)')
      .order('active', { ascending: false }).order('badge')),
    rpc('people_login_state'),
  ]);
  const byId = new Map(logins.map((l) => [l.user_id, l]));
  return rows.map((p) => ({ ...p, login: byId.get(p.id) }));
}

export default function People() {
  const { profile } = useAuth();
  const people = useAsync(loadPeople, 'people');
  const stations = useAsync(() => rpc('public_locations'), 'people-stations');
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [page, setPage] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const controls = useRef(null);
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

  const roster = people.data;
  const asked = (roster || []).filter((p) => p.active && p.login?.reset_requested_at);
  const rows = useMemo(() => (roster || []).filter((p) =>
    (showInactive || p.active)
    && `${p.badge} ${p.display_name} ${p.username || ''} ${p.email || ''} ${p.position || ''} ${ROLE_LABELS[p.role]}`.toLowerCase().includes(search.trim().toLowerCase())), [roster, search, showInactive]);

  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(0, pages - 1));
  const start = showAll ? 0 : current * PAGE_SIZE;
  const sorted = sortRows(rows, PEOPLE_SORT, sort);
  const visible = showAll ? sorted : sorted.slice(start, start + PAGE_SIZE);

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

  // Forgot password: back to the starting password, and they choose a new one when they sign in.
  const resetLogin = async (p) => {
    if (!(await askConfirm(`Reset the password for ${p.display_name} (${p.username})? Their current password stops working and they are signed out.`, 'Reset password'))) return;
    return act(p, async () => {
      await rpc('admin_reset_login', { p_user_id: p.id });
      setExpanded(null);
      setMessage(`Password reset for ${p.display_name}. They sign in as ${p.username} with the starting password, then choose a new one.`);
      people.reload();
    });
  };

  const setActive = (p, active) => act(p, async () => {
    if (!active && !(await askConfirm(`Deactivate ${p.display_name} (${p.badge})? They will lose access until reactivated.`, 'Deactivate'))) return;
    await rpc('admin_set_user_active', { p_user_id: p.id, p_active: active });
    setExpanded(null);
    setMessage(`${p.display_name} is now ${active ? 'active' : 'deactivated'}.`);
    people.reload();
  });

  const savePerson = (event) => {
    event.preventDefault();
    if (badgeFormatRequired(draft) && !badgeFormatOk(draft.badge)) {
      setError('Enter a five-digit badge beginning with 70.');
      return;
    }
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
      <PageHeader eyebrow="Admin" title="People" sub="The roster. People are deactivated, never deleted.">
        <PrintReport title="People" disabled={!sorted.length} reports={() => [{
          name: showInactive ? 'Roster including deactivated accounts' : 'Active roster',
          note: search.trim() && 'Search · ' + search.trim(),
          columns: ['Badge', 'Name', 'Username', 'Position', 'Email', 'Home', 'Sign-in'],
          rows: sorted.map(p => [p.badge, p.display_name, p.username, p.position || ROLE_LABELS[p.role],
            isPlaceholder(p.email) ? '' : p.email, p.home?.name, p.active ? signInState(p) : 'Inactive']),
        }]} />
      </PageHeader>
      <RosterImport onDone={(r) => { setMessage(r); people.reload(); }} />

      <section className="stack">
        <div className="card-head">
          <h2 className="section-title">Roster ({(roster || []).filter((p) => p.active).length} active)</h2>
          {roster && <button type="button" className="btn btn-primary" onClick={() => { setError(null); setDraft({ display_name: '', badge: '', position: '', role: 'emt', email: '' }); }}>Add person</button>}
        </div>
        {asked.length > 0 && (
          <Notice kind="warn" title="Forgot their password">
            <ul className="plain-list">
              {asked.map((p) => (
                <li key={p.id}>{p.display_name} ({p.badge}){' '}
                  <button type="button" className="link-btn" disabled={Boolean(busyId)} onClick={() => resetLogin(p)}>Reset password</button></li>
              ))}
            </ul>
          </Notice>
        )}
        <div className="search-row roster-search" ref={controls}>
          <Search size={20} aria-hidden className="search-icon" />
          <input type="search" className="search" placeholder="Search people" value={search} onChange={(e) => { changePage(0); setSearch(e.target.value); }} aria-label="Search people" />
        </div>
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => { changePage(0); setShowInactive(e.target.checked); }} /> <span>Show deactivated</span></label>
        {message && <Notice kind="ok">{message}</Notice>}
        {!draft && error && <Notice kind="error">{error}</Notice>}
        {people.error && <Notice kind="error">{people.error}</Notice>}
        {people.loading && !people.data && <Loading />}
        {roster && rows.length > 0 && (
          <nav className="card-head" aria-label="Roster pages">
            <div className="row-wrap">
              <span className="small" aria-live="polite">{start + 1}&ndash;{start + visible.length} of {rows.length}</span>
              {pages > 1 && <button type="button" className="link-btn" onClick={() => { setShowAll(!showAll); changePage(0); }}>
                {showAll ? '20 per page' : 'Show all'}
              </button>}
            </div>
            {!showAll && pages > 1 && <div className="row-wrap">
              <button type="button" className="btn btn-sm" aria-label="Previous page" disabled={!current} onClick={() => changePage(current - 1)}><ChevronLeft size={18} /></button>
              <select className="roster-page" aria-label="Jump to page" value={current} onChange={e => changePage(Number(e.target.value))}>
                {Array.from({ length: pages }, (_, i) => <option value={i} key={i}>Page {i + 1} of {pages}</option>)}
              </select>
              <button type="button" className="btn btn-sm" aria-label="Next page" disabled={current === pages - 1} onClick={() => changePage(current + 1)}><ChevronRight size={18} /></button>
            </div>}
          </nav>
        )}
        {roster && !rows.length && <p role="status" className="muted">No people match. Try another search or show deactivated people.</p>}
        <div className="table-wrap">
          <table className="table people-table">
            <thead><tr>{th('Badge', 'badge')}{th('Name', 'name')}{th('Position', 'position', 'hide-sm')}{th('Email', 'email', 'hide-sm')}{th('Home', 'home', 'hide-sm')}{th('Sign-in', 'signin', 'hide-sm')}<th></th></tr></thead>
            <tbody>
              {visible.map((p) => (
              <Fragment key={p.id}>
                <tr className={p.active ? '' : 'row-inactive'}>
                  <td className="mono">{p.badge}</td>
                  <td>
                    {p.display_name}{!p.active && <> <Badge>inactive</Badge></>}
                    {p.username && <div className="muted small">{p.username}</div>}
                    <div className="muted small show-sm">{p.position || ROLE_LABELS[p.role]}<br />Sign-in: {signInState(p)}</div>
                  </td>
                  <td className="hide-sm">{p.position || ROLE_LABELS[p.role]}</td>
                  <td className="hide-sm small">{p.email && !isPlaceholder(p.email) ? p.email : <span className="muted">—</span>}</td>
                  <td className="hide-sm small">{p.home?.name || <span className="muted">—</span>}</td>
                  <td className="small hide-sm">
                    {SIGN_IN_KIND[signInState(p)] ? <Badge kind={SIGN_IN_KIND[signInState(p)]}>{signInState(p)}</Badge>
                      : <span className="muted">{signInState(p)}</span>}
                  </td>
                  <td className="num">
                    <button type="button" className="btn btn-sm" aria-label={`Actions for ${p.display_name}, ${p.badge}`}
                      aria-expanded={expanded === p.id} onClick={() => setExpanded(expanded === p.id ? null : p.id)}>Actions</button>
                  </td>
                </tr>
                {expanded === p.id && <tr><td colSpan={7}>
                  <div className="row-wrap">
                    <button type="button" className="btn btn-sm" disabled={Boolean(busyId)} onClick={() => { setError(null); setDraft({ ...p, originalBadge: p.badge }); }}>Edit</button>
                    {p.active && p.username && (
                      <button type="button" className="btn btn-sm" disabled={Boolean(busyId)} onClick={() => resetLogin(p)}>Reset password</button>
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
        {pages > 1 && <div className="card-head">
          <button type="button" className="link-btn" onClick={() => controls.current.scrollIntoView()}>Back to search</button>
          {!showAll && current < pages - 1 && <button type="button" className="btn btn-sm" onClick={() => {
            changePage(current + 1);
            controls.current.scrollIntoView();
          }}>Next  {Math.min(PAGE_SIZE, rows.length - start - PAGE_SIZE)} <ChevronRight size={16} /></button>}
        </div>}
      </section>

      <Modal open={Boolean(draft)} onClose={closeEditor} title={draft?.id ? 'Edit person' : 'Add person'}>
        {draft && <form className="stack" onSubmit={savePerson}>
          <label className="field"><span>Name</span><input required maxLength={100} value={draft.display_name}
            onChange={(event) => setDraft({ ...draft, display_name: event.target.value })} /></label>
          <label className="field"><span>Badge number</span><input required inputMode="numeric"
            maxLength={badgeFormatRequired(draft) ? 5 : 20} value={draft.badge}
            pattern={badgeFormatRequired(draft) ? '70[0-9]{3}' : undefined}
            readOnly={Boolean(draft.login?.password_set)} onChange={(event) => setDraft({ ...draft, badge: event.target.value })} /></label>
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
          </label>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="modal-actions">
            <button type="button" className="btn" disabled={Boolean(busyId)} onClick={closeEditor}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={Boolean(busyId)}>Save person</button>
          </div>
        </form>}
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
    if (deactivateMissing && !(await askConfirm(`Import ${fileName} and deactivate everyone missing from it except yourself?`, 'Import'))) return;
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
          <span className="muted small">Columns: badge, name, role, email, home_station. Email is required for supervisors and admins.</span>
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
