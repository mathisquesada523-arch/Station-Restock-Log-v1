import PrintReport from '../../components/PrintReport.jsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../auth/context.js';
import { useAsync } from '../../lib/hooks.js';
import { rpc } from '../../lib/supabase.js';
import { formatDateTime, formatTime } from '../../lib/time.js';
import { fleetTime } from '../../lib/vpm.js';
import { NUMBERS, YES_NO, oxygenAlert, outOfRange } from '../../lib/rigcheck.js';
import { Badge, Loading, Modal, Notice, PageHeader } from '../../components/ui.jsx';
import './rig.css';
import { unitName } from '../../lib/unitNames.js';

// The shift holding "now", in fleet time: day 7am-7pm, night 7pm-7am (the night belongs to its start date).
function currentShift() {
  const t = fleetTime();
  const hour = Number(t.slice(11, 13));
  const day = new Date(t.slice(0, 10) + 'T12:00Z');
  if (hour < 7) day.setUTCDate(day.getUTCDate() - 1);
  return { day: day.toISOString().slice(0, 10), night: hour < 7 || hour >= 19 };
}

const REASON = { switch: 'Switched vehicle / unit', early: 'Came in early / partial shift' };

const answerGroups = [
  ['Vehicle', ['miles','hours','fuel','def','ewd','damage']],
  ['Oxygen', ['o2_main','o2_jump','o2_stretcher','spares']],
  ['Equipment', ['radios','radio_ids','unitized','equipment','aed_pads','suction','lifting']],
  ['Supplies and controls', ['glucose1','glucose2','meds','cabinet']],
  ['Crew notes', ['concerns']],
];
const labels = { miles: 'Mileage', hours: 'Engine hours', radio_ids: 'Radio IDs', concerns: 'Concerns' };

function answerSections(a) {
  return answerGroups.map(([title, keys]) => {
    const present = keys.filter(k => k in a);
    if (!present.length) return null;
    return <section key={title}>
      <h3>{title}{title === 'Vehicle' && a.form === 'suv' ? ' · SUV / QRV' : ''}</h3>
      <dl>{present.map(k => {
        const q = YES_NO[k], num = NUMBERS[k];
        const pressure = oxygenAlert(k, a[k]);
        const flagged = q ? a[k] !== q.good : num && outOfRange(k, a[k]);
        const notes = [k === 'damage' && a.damage_location, a.missing?.[k]].filter(Boolean);
        return <div key={k}>
          <dt>{q?.label || num?.label || labels[k]}</dt>
          <dd className={flagged || pressure === 'Replace' ? 'rig-err' : pressure ? 'rig-low' : ''}>
            {q ? (a[k] ? 'Yes' : 'No') : a[k]}{num?.unit && ' ' + num.unit}{pressure && ' · ' + pressure}
            {notes.length > 0 && <small>{notes.join(' · ')}</small>}
          </dd>
        </div>;
      })}</dl>
    </section>;
  }).filter(Boolean);
}

function Reassign({ check, data, close, saved }) {
  const suv = check.answers.form === 'suv';
  const vehicles = data.vehicles.filter(v => v.suv === suv);
  const units = suv ? [...new Set([...(data.lists.sup_units || []), ...(data.lists.fto_units || [])])] : data.kits || [];
  const [vehicle, setVehicle] = useState(check.vehicle_id);
  const [unit, setUnit] = useState(check.unit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const changed = vehicles.some(v => v.id === vehicle) && units.includes(unit)
    && (vehicle !== check.vehicle_id || unit !== check.unit);
  async function save() {
    setBusy(true); setError(null);
    try {
      await rpc('rig_check_reassign', { p_id: check.id, p_vehicle_id: vehicle, p_unit: unit });
      saved();
    } catch (e) { setError(e.message); setBusy(false); }
  }
  return (
    <Modal open onClose={() => !busy && close()} title={'Reassign ' + check.vehicle + ' · ' + unitName(check.unit)}
      actions={<><button type="button" className="btn" disabled={busy} onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <p className="muted">Fixes a wrong pick. The unit becomes current on the chosen vehicle in VPM (and comes off any other);
        readings and reported damage move with the check. Only vehicles with the same checklist are shown.</p>
      <label className="field"><span>Vehicle</span>
        <select value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
          {!vehicles.some(v => v.id === vehicle) && <option value={vehicle} disabled>Pick a vehicle</option>}
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.label}{v.unit ? ' · now ' + unitName(v.unit) : ''}</option>)}
        </select></label>
      <label className="field"><span>Unit</span>
        <select value={unit} onChange={(e) => setUnit(e.target.value)}>{!units.includes(unit) && <option value={unit} disabled>Pick a unit</option>}{units.map((u) => <option key={u} value={u}>{unitName(u)}</option>)}</select></label>
      {error && <Notice kind="error">{error}</Notice>}
    </Modal>
  );
}

function Lists({ lists, close, saved }) {
  const [text, setText] = useState({ unitized: (lists.unitized || []).join('\n'), lifting: (lists.lifting || []).join('\n'), suv: (lists.suv || []).join('\n'),
    sup_units: (lists.sup_units || []).join('\n'), fto_units: (lists.fto_units || []).join('\n') });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function save() {
    setBusy(true); setError(null);
    try {
      for (const list of ['unitized', 'lifting', 'suv', 'sup_units', 'fto_units']) {
        const items = text[list].split('\n').map((x) => x.trim()).filter(Boolean);
        if (items.join('\n') !== (lists[list] || []).join('\n')) await rpc('rig_set_list', { p_list: list, p_items: items });
      }
      saved();
    } catch (e) { setError(e.message); setBusy(false); }
  }
  return (
    <Modal open onClose={() => !busy && close()} title="Rig check lists"
      actions={<><button type="button" className="btn" disabled={busy} onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save lists'}</button></>}>
      <p className="muted">One item per line. Crews see these lists on the rig check.</p>
      <label className="field"><span>Unitized items</span>
        <textarea rows={8} value={text.unitized} onChange={(e) => setText({ ...text, unitized: e.target.value })} /></label>
      <label className="field"><span>Lifting and moving devices</span>
        <textarea rows={6} value={text.lifting} onChange={(e) => setText({ ...text, lifting: e.target.value })} /></label>
      <label className="field"><span>SUV / QRV equipment</span>
        <textarea rows={6} value={text.suv} onChange={(e) => setText({ ...text, suv: e.target.value })} /></label>
      <div className="rig-pair">
        <label className="field"><span>Supervisor units (SUVs)</span>
          <textarea rows={6} value={text.sup_units} onChange={(e) => setText({ ...text, sup_units: e.target.value })} /></label>
        <label className="field"><span>FTO units (SUVs)</span>
          <textarea rows={6} value={text.fto_units} onChange={(e) => setText({ ...text, fto_units: e.target.value })} /></label>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </Modal>
  );
}

export default function RigChecks() {
  const { profile } = useAuth();
  const [shift, setShift] = useState(currentShift);
  const [only, setOnly] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(null);
  const data = useAsync(async () => ({ shift, result: await rpc('rig_checks_list', { p_day: shift.day, p_night: shift.night }) }), 'rig-' + shift.day + shift.night);
  const admin = profile?.role === 'admin';
  if (!['admin', 'supervisor'].includes(profile?.role)) return <p>Not available for your role.</p>;

  const d = data.data?.shift.day === shift.day && data.data.shift.night === shift.night ? data.data.result : null;
  const checks = d?.checks || [];
  const flagged = checks.filter((c) => c.problems.length);
  const shown = (only ? checks.filter((c) => c.problems.length && !c.reviewed_at) : checks)
    .slice().sort((x, y) => (y.problems.length > 0) - (x.problems.length > 0));
  const reload = data.reload;
  const shiftName = shift.day + (shift.night ? ' · Night 7p–7a' : ' · Day 7a–7p');
  const reviewed = c => c.reviewed_at ? 'Reviewed by ' + c.reviewed_by + ' · ' + formatDateTime(c.reviewed_at) : 'Not reviewed';
  const sheet = c => ({
    roomy: true, heading: c.vehicle + ' · ' + unitName(c.unit),
    note: [shiftName, formatDateTime(c.at), c.name + ' (' + c.badge + ')', reviewed(c)].join(' · '),
    sections: [
      <div key="summary">
        {c.reason && <p>{REASON[c.reason]} {c.switch_reason}</p>}
        <strong>{c.problems.length ? c.problems.map(unitName).join(' · ') : 'All good'}</strong>
      </div>,
      ...answerSections(c.answers).map(section => <div key={section.key} className="rig-answers">{section}</div>),
      ...c.changes.map(x => <p key={x.at}>{unitName(x.from)} → {unitName(x.to)} · {x.by} · {formatDateTime(x.at)}</p>),
    ],
  });

  async function review(c, on) {
    setError(null);
    try {
      await rpc('rig_check_review', { p_id: c.id, p_reviewed: on });
      setNotice(on ? c.vehicle + ' marked reviewed' : c.vehicle + ' back to not reviewed');
      reload();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="stack rig-page">
      <PageHeader title="Rig checks" eyebrow={<Link to="/vpm">VPM</Link>}>
        <PrintReport title="Rig checks" disabled={!shown.length || !!data.error} reports={() => [
          { roomy: true, name: only ? 'Unreviewed problems' : 'Shift summary', note: shiftName,
            rows: shown,
            content: shown.map(c => <article className="rig-print-entry" key={c.id}>
              <header>
                <strong>Vehicle {c.vehicle}</strong>
                <strong>Unit {unitName(c.unit)}</strong>
                <time dateTime={c.at}>{formatTime(c.at)}</time>
                <span>{c.name} · {c.badge}</span>
              </header>
              {c.problems.length ? <ul>{c.problems.map((problem, i) =>
                <li key={i}>{unitName(problem)}</li>)}</ul> : <p>All good</p>}
              <footer>{reviewed(c)}</footer>
            </article>) },
          { name: 'Full checklists', sheets: shown.map(sheet) },
        ]} />
        <button className="btn" title="Refresh" aria-label="Refresh" onClick={reload}><RefreshCw size={17} /></button>
        {admin && <button className="btn" disabled={!d} onClick={() => setDialog({ kind: 'lists' })}>Edit lists</button>}
      </PageHeader>
      <div className="rig-filter">
        <label className="field"><span>Date</span>
          <input type="date" value={shift.day} onChange={(e) => e.target.value && setShift({ ...shift, day: e.target.value })} /></label>
        <span className="segmented" role="group" aria-label="Shift">
          <button type="button" className={'seg' + (!shift.night ? ' on' : '')} onClick={() => setShift({ ...shift, night: false })}>Day 7a-7p</button>
          <button type="button" className={'seg' + (shift.night ? ' on' : '')} onClick={() => setShift({ ...shift, night: true })}>Night 7p-7a</button>
        </span>
        <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only problems not reviewed</label>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && <Notice kind="error">{error}</Notice>}
      {!d && data.loading && <Loading label="Loading rig checks…" />}
      {!d && data.error && <Notice kind="error" title="Could not load">{data.error}</Notice>}
      {d && <section className="card">
        <p className="muted small">{checks.length} rig check{checks.length === 1 ? '' : 's'} · {flagged.length} with problems
          · {checks.filter((c) => c.reviewed_at).length} reviewed</p>
        {!shown.length && <p>{checks.length ? 'Nothing left to review.' : 'No rig checks for this shift yet.'}</p>}
        {shown.map((c) => (
          <div key={c.id} className="rig-row">
            <div className="rig-row-head">
              <span><b>{c.vehicle} · {unitName(c.unit)}</b> <span className="muted">{formatTime(c.at)} · {c.name} ({c.badge})</span></span>
              <span className="rig-row-actions">
                {c.problems.length ? <Badge kind="warn">{c.problems.length} problem{c.problems.length > 1 ? 's' : ''}</Badge> : <Badge kind="ok">All good</Badge>}
                {c.reviewed_at && <Badge kind="ok" title={formatDateTime(c.reviewed_at)}>Reviewed by {c.reviewed_by}</Badge>}
              </span>
            </div>
            {c.reason && <p className="small">{REASON[c.reason]}{c.switch_reason ? ': ' + c.switch_reason : ''}</p>}
            {c.problems.length > 0 && <ul className="rig-problems">{c.problems.map((p) => <li key={p}>{unitName(p)}</li>)}</ul>}
            {c.changes.map((x) => <p key={x.at} className="muted small">Reassigned from {unitName(x.from)} to {unitName(x.to)} by {x.by}, {formatDateTime(x.at)}</p>)}
            <details><summary className="small">All answers</summary><div className="rig-answers">{answerSections(c.answers)}</div></details>
            <div className="rig-row-actions">
              <PrintReport title="Rig checks" label="Print check" reports={() => [{ name: 'Full checklist', ...sheet(c) }]} />
              <button type="button" className="btn" onClick={() => review(c, !c.reviewed_at)}>{c.reviewed_at ? 'Undo reviewed' : 'Mark reviewed'}</button>
              <button type="button" className="btn" onClick={() => setDialog({ kind: 'reassign', check: c })}>Reassign unit / vehicle</button>
            </div>
          </div>
        ))}
      </section>}
      {dialog?.kind === 'reassign' && <Reassign check={dialog.check} data={d}
        close={() => setDialog(null)} saved={() => { setDialog(null); setNotice('Reassigned'); reload(); }} />}
      {dialog?.kind === 'lists' && <Lists lists={d.lists} close={() => setDialog(null)}
        saved={() => { setDialog(null); setNotice('Lists saved'); reload(); }} />}
    </div>
  );
}
