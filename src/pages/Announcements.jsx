import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { ArrowRight, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../auth/context.js';
import { Badge, CategoryList, EmptyState, Loading, Modal, Notice, PageHeader } from '../components/ui.jsx';
import UnitTag from '../components/UnitTag.jsx';
import AnnouncementUnits from './AnnouncementUnits.jsx';
import { columnRows, nextStop, showing, unitPlan, unitRows, unitsByRegion } from '../lib/announcements.js';
import { rpc } from '../lib/supabase.js';
import { formatDateTime } from '../lib/time.js';
import { askConfirm } from '../lib/ask.js';

function OnOff({ label, hint, value, disabled, onChange }) {
  return (
    <div className="ann-switch">
      <div><strong>{label}</strong><p className="muted small">{hint}</p></div>
      <div className="segmented" role="group" aria-label={label}>
        {[true, false].map((v) => (
          <button key={String(v)} type="button" className={`seg${value === v ? ' on' : ''}`} aria-pressed={value === v}
            disabled={disabled} onClick={() => value !== v && onChange(v)}>{v ? 'On' : 'Off'}</button>
        ))}
      </div>
    </div>
  );
}

// Shown right after sign-in while it is on. Supervisors and admins edit it in place.
export default function Announcements() {
  const { can } = useAuth();
  const { announcements } = useOutletContext();
  const { page, error: loadError, ready, reload } = announcements;
  const navigate = useNavigate();
  const next = useLocation().state?.next;
  const [editing, setEditing] = useState(false);
  const [unitDraft, setUnitDraft] = useState({}); // unit -> vehicle id picked, not saved yet
  const [draft, setDraft] = useState(null); // { id, title, body, active }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Opened later in a shift: show what is on now, not what was on at sign-in.
  useEffect(() => { reload(); }, [reload]);

  if (!ready) return <Loading />;

  const run = async (fn, args) => {
    setBusy(true);
    setError(null);
    try {
      await rpc(fn, args);
      reload();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = async (e) => {
    e.preventDefault();
    if (await run('save_announcement', { p_id: draft.id, p_title: draft.title, p_body: draft.body, p_active: draft.active })) setDraft(null);
  };
  const unsaved = editing && unitPlan(unitRows(page), unitDraft).changes.length > 0;
  const saveUnits = async (changes) => {
    // Refused because a rig check moved one meanwhile: show what is current, keep the picks.
    if (await run('set_unit_vehicles', { p_changes: changes })) setUnitDraft({});
    else reload();
  };
  const toggleEditing = async () => {
    if (unsaved && !(await askConfirm('Leave without saving? Your unit changes are not saved yet.', 'Leave without saving'))) return;
    setError(null);
    setUnitDraft({});
    setEditing(!editing);
  };
  const remove = async (a) => {
    if ((await askConfirm(`Delete "${a.title}"? To hide it for now, turn it off instead.`, 'Delete'))) run('delete_announcement', { p_id: a.id });
  };

  const editor = !!page?.can_edit;
  const all = page?.announcements || [];
  const list = editing ? all : page?.on ? all.filter((a) => a.active) : [];
  const units = page?.units || [];
  const showUnits = !editing && !!page?.show_units && page.on && units.length > 0;

  return (
    <div className="stack-lg ann-page">
      <PageHeader title="Announcements">
        {editor && <button type="button" className="btn" onClick={toggleEditing}>
          {editing ? 'Done editing' : <><Pencil size={16} aria-hidden /> Edit page</>}</button>}
        {!editing && <button type="button" className="btn btn-primary" onClick={() => navigate(nextStop(next, can))}>
          Continue <ArrowRight size={18} aria-hidden /></button>}
      </PageHeader>
      {loadError && <Notice kind="error">{loadError}</Notice>}
      {error && !draft && !unsaved && <Notice kind="error">{error}</Notice>}

      {editing && (
        <section className="card stack">
          <OnOff label="Announcement page" hint="On: everyone sees this page right after signing in." value={page.on} disabled={busy}
            onChange={(v) => run('set_announcement_page', { p_on: v, p_show_units: page.show_units })} />
          <OnOff label="Units and vehicles" hint="Shows crews which vehicle each unit is on. Change it below; rig checks and VPM change it too." value={page.show_units} disabled={busy}
            onChange={(v) => run('set_announcement_page', { p_on: page.on, p_show_units: v })} />
          {page.on && !showing(page) && <p className="muted small">Nothing is turned on to show yet, so people still go straight to their usual page.</p>}
          <div><button type="button" className="btn btn-primary" onClick={() => { setError(null); setDraft({ id: null, title: '', body: '', active: true }); }}>
            <Plus size={18} aria-hidden /> Add announcement</button></div>
        </section>
      )}

      {list.map((a) => (
        <article key={a.id} className={`card stack-sm${a.active ? '' : ' ann-off'}`}>
          <h2 className="ann-title">{a.title}</h2>
          {a.body && <p className="ann-body">{a.body}</p>}
          <p className="muted small">{[a.by, formatDateTime(a.updated_at)].filter(Boolean).join(' · ')}</p>
          {editing && <div className="row-wrap">
            <Badge kind={a.active ? 'ok' : 'neutral'}>{a.active ? 'On' : 'Off'}</Badge>
            <button type="button" className="btn btn-sm" disabled={busy}
              onClick={() => run('save_announcement', { p_id: a.id, p_title: a.title, p_body: a.body, p_active: !a.active })}>Turn {a.active ? 'off' : 'on'}</button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy}
              onClick={() => { setError(null); setDraft({ id: a.id, title: a.title, body: a.body, active: a.active }); }}><Pencil size={16} aria-hidden /> Edit</button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => remove(a)}><Trash2 size={16} aria-hidden /> Delete</button>
          </div>}
        </article>
      ))}

      {editing && page.all_units && <AnnouncementUnits page={page} draft={unitDraft} setDraft={setUnitDraft} busy={busy} error={draft ? null : error} save={saveUnits} />}

      {showUnits && (
        <section className="stack-sm">
          <h2 className="ann-title">Units and vehicles</h2>
          <CategoryList>
            {unitsByRegion(units).map(([region, rows]) => (
              <details key={region} name="ann-regions">
                <summary>
                  <span>{region}</span>
                  <span className="small muted">{rows.length} {rows.length === 1 ? 'unit' : 'units'}</span>
                  <ChevronRight size={18} aria-hidden />
                </summary>
                <ul className="plain-list ann-units" style={columnRows(rows.length)}>
                  {rows.map((u) => (
                    <li key={`${u.unit} ${u.vehicle}`}>
                      <UnitTag unit={u.unit} /><span>{u.vehicle}</span>
                      {u.status && u.status !== 'In service' && <span className="muted small">{u.status}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </CategoryList>
        </section>
      )}

      {page && !editing && !showing(page) && (
        <EmptyState title="No announcements right now">
          {!editor ? null : page.on ? 'The page is on, but nothing is turned on to show. Press Edit page.' : 'The page is off. Press Edit page to write one and turn it on.'}
        </EmptyState>
      )}

      <Modal open={Boolean(draft)} onClose={() => { if (!busy) setDraft(null); }} title={draft?.id ? 'Edit announcement' : 'Add announcement'}>
        {draft && <form className="stack" onSubmit={save}>
          <label className="field"><span>Title</span>
            <input value={draft.title} maxLength={80} required autoFocus onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
          <label className="field"><span>Message (optional)</span>
            <textarea rows={5} value={draft.body} maxLength={2000} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> <span>Turned on</span></label>
          {draft.active && !page?.on && <p className="muted small">The announcement page is off, so nobody sees this until you turn the page on.</p>}
          {error && <Notice kind="error">{error}</Notice>}
          <div className="modal-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !draft.title.trim()}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </form>}
      </Modal>
    </div>
  );
}
