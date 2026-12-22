import { useEffect, useState } from 'react';
import { ChevronRight, CircleCheck, ClipboardCheck, TriangleAlert } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { formatTime } from '../../lib/time.js';
import { deviceLabel, newSubmissionId, readLocal, writeLocal } from '../../lib/device.js';
import { cleanBadge, isValidBadge } from '../../lib/badge.js';
import {
  damageLocations, medications, oxygenAlert, NUMBERS, SWITCH_REASONS, YES_NO, asked, hasMeter, needsMore, outOfRange, readingWarning, rigForm, rigIssue, rigPayload, unitAllowed, unitGroups, vehicleGroups,
} from '../../lib/rigcheck.js';
import { Loading, Modal, Notice } from '../../components/ui.jsx';
import './rig.css';
import { crewBadgeReady } from '../../lib/crewBadge.js';

const DRAFT = 'restock.rig.draft';

function ExpiredMeds({ a, set }) {
  const rows = a.expired?.length ? a.expired : [{}];
  const update = (i, patch) => set({ ...a, expired: rows.map((row, j) => j === i ? { ...row, ...patch } : row) });
  return <div className="stack-sm">
    {rows.map((row, i) => <div className="stack-sm" key={i}>
      <label className="field">Expired medication
        <select id={'med-' + i} value={row.name || ''} onChange={e => update(i, { name: e.target.value })}>
          <option value="">Select medication</option>
          {[...medications, 'Other'].map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      {row.name === 'Other' && <label className="field">Medication name
        <input maxLength={80} value={row.other || ''} onChange={e => update(i, { other: e.target.value })} />
      </label>}
      <label className="field">Expiration month and year
        <input type="month" id={'expiry-' + i} placeholder="YYYY-MM" value={row.expiry || ''} onChange={e => update(i, { expiry: e.target.value })}/>
      </label>
      {rows.length > 1 && <button type="button" className="link-btn" onClick={() => set({ ...a, expired: rows.filter((_, j) => i !== j) })}>Remove medication</button>}
    </div>)}
    {rows.length < 20 && <button type="button" className="btn btn-sm" onClick={() => set({ ...a, expired: [...rows, {}] })}>Add another medication</button>}
  </div>;
}

function YesNo({ k, a, set, children }) {
  const q = YES_NO[k];
  const more = needsMore(k, a);
  return (
    <div className={'rig-q' + (more ? ' rig-flag' : '')} id={'q-' + k}>
      <div className="rig-q-row">
        <span className="rig-q-label">{q.label}</span>
        <span className="segmented" role="group" aria-label={q.label}>
          {[true, false].map((val) => (
            <button key={String(val)} type="button" className={'seg' + (a[k] === val ? ' on' : '')} aria-pressed={a[k] === val}
              onClick={() => set({ ...a, [k]: val })}>{val ? 'Yes' : 'No'}</button>
          ))}
        </span>
      </div>
      {children}
      {more && k === 'damage' && <label className="field">Damage location
        <select id="damage_location" value={a.damage_location || ''} onChange={e => set({ ...a, damage_location: e.target.value })}>
          <option value="">Select location</option>
          {damageLocations.map(place => <option key={place}>{place}</option>)}
        </select>
      </label>}
      {more && k === 'meds' && <ExpiredMeds a={a} set={set} />}
      {more && k !== 'meds' && (
        <label className="field">
          <span>{q.ask || 'What is wrong or missing?'}</span>
          <textarea id={'missing-' + k} rows={2} maxLength={500} value={a.missing?.[k] || ''}
            onChange={(e) => set({ ...a, missing: { ...a.missing, [k]: e.target.value } })} />
        </label>
      )}
    </div>
  );
}

function Num({ k, a, set }) {
  const n = NUMBERS[k];
  const alert = oxygenAlert(k, a[k]);
  const bad = outOfRange(k, a[k]);
  return (
    <label className={'field' + (bad ? ' rig-bad' : '')}>
      <span>{n.label}{n.unit ? ' (' + n.unit + ')' : ''}{!n.unit && <span className="muted small">{n.min + '-' + n.max}</span>}</span>
      <input id={k} inputMode="numeric" value={a[k] ?? ''} aria-invalid={bad}
        onChange={(e) => set({ ...a, [k]: e.target.value.replace(/[^\d.]/g, '') })} />
      {alert && <small role="status" className={alert === 'Replace' ? 'rig-err' : 'rig-low'}>
        {alert === 'Replace' ? 'Replace tank. Saving flags this for a supervisor.' : 'Low pressure. Saving flags this for review.'}
      </small>}
      {bad && <small className="rig-err">{n.flag ? `Outside ${n.min}-${n.max}. You can still save; a supervisor will see it.` : `Must be ${n.min} to ${n.max}.`}</small>}
    </label>
  );
}

export default function RigCheck() {
  const { profile } = useAuth();
  const data = useAsync(() => rpc('rig_check_form'), 'rig-form');
  const [badge, setBadge] = useState(() => {
    const saved = readLocal('restock.badge', '');
    return isValidBadge(saved) ? saved : '';
  });
  const [badgeDraft, setBadgeDraft] = useState('');
  const [editingBadge, setEditingBadge] = useState(false);
  const draft = readLocal(DRAFT, null);
  const [vehicleId, setVehicleId] = useState(draft?.vehicleId || '');
  const [unit, setUnit] = useState(draft?.unit || '');
  const [a, setA] = useState(draft?.answers || {});
  const [subId, setSubId] = useState(() => draft?.subId || newSubmissionId());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [conflicts, setConflicts] = useState(null);
  const [reason, setReason] = useState(null);
  const [why, setWhy] = useState('');
  const [other, setOther] = useState('');
  const [done, setDone] = useState(null);

  useEffect(() => {
    if (!done) writeLocal(DRAFT, { vehicleId, unit, answers: a, subId });
  }, [vehicleId, unit, a, subId, done]);

  const effectiveBadge = badge || (isValidBadge(profile?.badge) ? profile.badge : '');

  if (!effectiveBadge || editingBadge) {
    const save = (e) => {
      e.preventDefault();
      if (!isValidBadge(badgeDraft)) return;
      setBadge(badgeDraft);
      writeLocal('restock.badge', badgeDraft);
      setEditingBadge(false);
      setBadgeDraft('');
    };
    return (
      <form className="stack narrow card badge-cover" onSubmit={save}>
        <div className="cover-head">
          <span className="cover-icon" aria-hidden><ClipboardCheck size={24} /></span>
          <h1>Rig check</h1>
          <p>Check your vehicle and unit at the start of every shift. No sign-in needed.</p>
        </div>
        <div className="cover-body">
          <label className="field">
            <span>Badge number <span className="muted small">(5 digits)</span></span>
            <input className="input-xl" inputMode="numeric" autoComplete="off" maxLength={5} autoFocus
              value={badgeDraft} onChange={(e) => setBadgeDraft(cleanBadge(e.target.value))} />
          </label>
          <button className="btn btn-primary btn-xl" disabled={!isValidBadge(badgeDraft)}>
            Continue <ChevronRight size={20} aria-hidden />
          </button>
          {effectiveBadge && <button type="button" className="btn" onClick={() => setEditingBadge(false)}>Keep {effectiveBadge}</button>}
        </div>
      </form>
    );
  }

  if (!data.data && data.loading) return <Loading label="Loading vehicles…" />;
  if (!data.data) return <Notice kind="error" title="Could not load">{data.error}</Notice>;
  const { vehicles, units, lists } = data.data;
  const vehicle = vehicles.find((v) => v.id === vehicleId) || null;
  const suv = vehicle && rigForm(vehicle) === 'suv';
  // A unit kept from an earlier pick that this vehicle does not offer counts as not picked.
  const unitOk = !vehicle || unitAllowed(vehicle, unit, units, lists);

  const reset = () => {
    setVehicleId(''); setUnit(''); setA({}); setSubId(newSubmissionId());
    setReason(null); setWhy(''); setOther(''); setConflicts(null); setError(null);
  };

  if (done) {
    return (
      <div className="stack narrow">
        <div className="card stack">
          <h1 className="rig-done"><CircleCheck size={26} aria-hidden /> Rig check saved</h1>
          <p>{done.vehicle} · {done.unit} · badge {effectiveBadge}</p>
          {done.duplicate ? <p>This check was already saved. Review the original submission for flags.</p> : <>
            <p className="muted">{done.reading ? 'Mileage and engine hours were sent to VPM.' : 'Readings were kept on the check; a supervisor will look at them.'}</p>
            {done.problems.some(p => p.startsWith('Replace oxygen:')) &&
              <Notice kind="warn">Supervisor notified in Rig checks. Replace tanks marked “Replace oxygen” below.</Notice>}
            {done.problems.length > 0
              ? <><p><b>Sent to supervisors:</b></p><ul className="rig-problems">{done.problems.map((p) => <li key={p}>{p}</li>)}</ul></>
              : <p>Everything was good. Nothing for supervisors.</p>}
          </>}
          <button type="button" className="btn btn-primary" onClick={() => { setDone(null); reset(); }}>Done</button>
        </div>
      </div>
    );
  }

  const pickVehicle = (id) => {
    const v = vehicles.find((x) => x.id === id);
    setVehicleId(id);
    setUnit(v?.unit && unitAllowed(v, v.unit, units, lists) ? v.unit : unitAllowed(v, unit, units, lists) ? unit : '');
  };

  async function send(r = reason) {
    setBusy(true); setError(null);
    try {
      const switchWhy = r === 'switch' ? (why === 'Other' ? 'Other: ' + other.trim() : why) : null;
      await crewBadgeReady(effectiveBadge);
      const res = await rpc('submit_rig_check', {
        p_badge: effectiveBadge, p_vehicle_id: vehicle.id, p_unit: unit, p_answers: rigPayload(vehicle, a),
        p_reason: r, p_switch_reason: switchWhy, p_client_submission_id: subId, p_device_label: deviceLabel(),
      });
      writeLocal(DRAFT, null);
      setConflicts(null);
      setDone({ duplicate: res.duplicate, vehicle: vehicle.label, unit, problems: res.problems || [], reading: res.reading !== false });
      window.scrollTo(0, 0);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const issue = rigIssue(vehicle, unitOk ? unit : '', a);
    if (issue) {
      setError(issue.message);
      const el = document.getElementById(issue.field) || document.getElementById('q-' + issue.field);
      el?.scrollIntoView({ block: 'center' });
      el?.focus?.();
      return;
    }
    setBusy(true); setError(null);
    let found;
    try {
      await crewBadgeReady(effectiveBadge);
      found = await rpc('rig_check_conflicts', { p_badge: effectiveBadge, p_vehicle_id: vehicle.id, p_unit: unit });
    } catch (err) {
      setBusy(false);
      return setError(err.message);
    }
    setBusy(false);
    if (found.length) { setConflicts(found); setReason(null); return; }
    send(null);
  }

  const conflictLine = (c) => c.same === 'badge'
    ? `You already did a rig check this shift on ${c.vehicle} (${c.unit}) at ${formatTime(c.at)}.`
    : `${c.same === 'unit' ? c.unit : c.vehicle} was already checked at ${formatTime(c.at)} (${c.vehicle}, ${c.unit}, badge ${c.badge}).`;
  const canSaveAgain = reason === 'early' || (reason === 'switch' && why && (why !== 'Other' || other.trim()));

  return (
    <form className="stack narrow rig" onSubmit={submit} noValidate>
      <div className="who-bar">
        <span className="who-station">{vehicle ? vehicle.label + (unit ? ' · ' + unit : '') : 'Rig check'}</span>
        <span className="who-me">
          <span>Badge <strong className="who-badge">{effectiveBadge}</strong></span>
          <button type="button" className="link-btn" onClick={() => setEditingBadge(true)}>Not you?</button>
        </span>
      </div>

      <section className="card stack">
        <h2>Vehicle and unit</h2>
        <label className="field">
          <span>Vehicle</span>
          <select id="vehicle" value={vehicleId} onChange={(e) => pickVehicle(e.target.value)}>
            <option value="">Pick your vehicle</option>
            {vehicleGroups(vehicles).map((g) => (
              <optgroup key={g.tab} label={g.tab}>{g.list.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Unit number {vehicle?.unit && unit === vehicle.unit && <span className="muted small">(from VPM, change if different)</span>}</span>
          <select id="unit" value={unitOk ? unit : ''} onChange={(e) => setUnit(e.target.value)}>
            <option value="">Pick your unit</option>
            {unitGroups(vehicle, units, lists).map((g) => g.label
              ? <optgroup key={g.label} label={g.label}>{g.list.map((u) => <option key={u}>{u}</option>)}</optgroup>
              : g.list.map((u) => <option key={u}>{u}</option>))}
          </select>
        </label>
        {vehicle && unit && unitOk && vehicle.unit !== unit && <p className="muted small">Saving makes {unit} the current unit of {vehicle.label} in VPM.</p>}
      </section>

      {vehicle && <>
        <section className="card stack">
          <h2>Readings</h2>
          <div className="rig-pair">
            <label className="field"><span>Mileage</span>
              <input id="miles" inputMode="numeric" value={a.miles ?? ''} onChange={(e) => setA({ ...a, miles: e.target.value.replace(/[^\d.]/g, ''), reading_confirmed: false })} />
            </label>
            {hasMeter(vehicle) && <label className="field"><span>Engine hours</span>
              <input id="hours" inputMode="decimal" value={a.hours ?? ''} onChange={(e) => setA({ ...a, hours: e.target.value.replace(/[^\d.]/g, ''), reading_confirmed: false })} />
            </label>}
          </div>
          {readingWarning(vehicle, a) && (
            <div className="notice notice-warn stack-sm" role="alert">
              <strong>Check the gauges</strong>
              <span>{readingWarning(vehicle, a)} Look at the odometer and hour meter again.</span>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
                <input id="reading_confirmed" type="checkbox" checked={!!a.reading_confirmed}
                  onChange={(e) => setA({ ...a, reading_confirmed: e.target.checked })} />
                <span>I checked, the numbers are right</span>
              </label>
            </div>
          )}
        </section>

        <section className="card stack">
          <h2>Vehicle</h2>
          <YesNo k="ewd" a={a} set={setA} />
          <YesNo k="fuel" a={a} set={setA} />
          {asked('def', vehicle) && <YesNo k="def" a={a} set={setA} />}
          <YesNo k="damage" a={a} set={setA} />
          {!suv && <YesNo k="radios" a={a} set={setA}>
            <label className="field"><span>Which radios?</span>
              <input id="radio_ids" maxLength={100} value={a.radio_ids || ''} onChange={(e) => setA({ ...a, radio_ids: e.target.value })} />
            </label>
          </YesNo>}
        </section>

        {suv ? <>
          <section className="card stack">
            <h2>Equipment</h2>
            <YesNo k="equipment" a={a} set={setA}>
              <ul className="rig-list">{(lists.suv || []).map((x) => <li key={x}>{x}</li>)}</ul>
            </YesNo>
          </section>
          <section className="card stack">
            <h2>Oxygen</h2>
            <div className="rig-pair"><Num k="o2_jump" a={a} set={setA} /></div>
          </section>
        </> : <>
        <section className="card stack">
          <h2>Equipment</h2>
          <YesNo k="unitized" a={a} set={setA}>
            <ul className="rig-list">{(lists.unitized || []).map((x) => <li key={x}>{x}</li>)}</ul>
          </YesNo>
          <YesNo k="aed_pads" a={a} set={setA} />
          <YesNo k="suction" a={a} set={setA} />
          <YesNo k="lifting" a={a} set={setA}>
            <ul className="rig-list">{(lists.lifting || []).map((x) => <li key={x}>{x}</li>)}</ul>
          </YesNo>
          <YesNo k="spares" a={a} set={setA} />
        </section>

        <section className="card stack">
          <h2>Glucometer and oxygen</h2>
          <div className="rig-pair"><Num k="glucose1" a={a} set={setA} /><Num k="glucose2" a={a} set={setA} /></div>
          <div className="rig-three"><Num k="o2_main" a={a} set={setA} /><Num k="o2_jump" a={a} set={setA} /><Num k="o2_stretcher" a={a} set={setA} /></div>
        </section>
        </>}

        <section className="card stack">
          <h2>Supplies</h2>
          <YesNo k="meds" a={a} set={setA} />
          {!suv && <YesNo k="cabinet" a={a} set={setA} />}
          <label className="field"><span>Any other concerns? <span className="muted small">(optional)</span></span>
            <textarea rows={2} maxLength={1000} value={a.concerns || ''} onChange={(e) => setA({ ...a, concerns: e.target.value })} />
          </label>
        </section>
      </>}

      <div className="sticky-actions">
        {error && !conflicts && <Notice kind="error">{error}</Notice>}
        <button className="btn btn-primary btn-xl" disabled={busy}>{busy ? 'Saving…' : 'Save rig check'}</button>
      </div>

      <Modal open={!!conflicts} onClose={() => !busy && setConflicts(null)} title="Already checked this shift"
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={() => { setConflicts(null); window.scrollTo(0, 0); }}>Change vehicle / unit</button>
          <button type="button" className="btn btn-primary" disabled={busy || !canSaveAgain} onClick={() => send(reason)}>{busy ? 'Saving…' : 'Save'}</button>
        </>}>
        {conflicts?.map((c) => <p key={c.at + c.vehicle} className="rig-conflict"><TriangleAlert size={16} aria-hidden /> {conflictLine(c)}</p>)}
        <p><b>Are you in the right vehicle and unit?</b></p>
        <div className="stack rig-reasons">
          <label className="check"><input type="radio" name="rig-reason" checked={reason === 'switch'} onChange={() => setReason('switch')} />Switching vehicle or unit</label>
          {reason === 'switch' && <div className="stack rig-indent">
            {SWITCH_REASONS.map((r) => <label key={r} className="check"><input type="radio" name="rig-why" checked={why === r} onChange={() => setWhy(r)} />{r}</label>)}
            {why === 'Other' && <input aria-label="Other reason" maxLength={150} value={other} onChange={(e) => setOther(e.target.value)} />}
          </div>}
          <label className="check"><input type="radio" name="rig-reason" checked={reason === 'early'} onChange={() => setReason('early')} />Came in early / partial shift</label>
        </div>
        {error && conflicts && <Notice kind="error">{error}</Notice>}
      </Modal>
    </form>
  );
}
