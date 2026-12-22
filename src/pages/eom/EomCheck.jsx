import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, CircleCheck, ClipboardCheck, Plus, X } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { formatDateTime } from '../../lib/time.js';
import { deviceLabel, newSubmissionId, readLocal, writeLocal } from '../../lib/device.js';
import { cleanBadge, isValidBadge } from '../../lib/badge.js';
import {
  INTERIOR_LIST, KIT_DATES, PIECE, PIECES, SECTIONS, VEHICLE_DATES, currentShiftPiece, datesPayload,
  expiryTone, parseMonthText, toMonthInput, unansweredDates,
} from '../../lib/eom.js';
import { Badge, Loading, Notice } from '../../components/ui.jsx';
import { crewBadgeReady } from '../../lib/crewBadge.js';

const PAIR_KEY = 'restock.eom.pair';
const NONE = 'none';

async function load() {
  // rig_check_form gives each truck's current unit (the last rig check puts it there in VPM).
  // Only a hint: if it fails, the check works as before.
  const [board, locations, items, rig] = await Promise.all([rpc('eom_board', {}), rpc('public_locations'), rpc('public_items'),
    rpc('rig_check_form').catch(() => null)]);
  const rigUnits = Object.fromEntries((rig?.vehicles || []).filter((v) => v.unit).map((v) => [v.id, v.unit]));
  return { board, locations, items, rigUnits };
}

export default function EomCheck() {
  const { profile, can } = useAuth();
  const data = useAsync(load, 'eom-check');
  const [badge, setBadge] = useState(() => {
    const saved = readLocal('restock.badge', '');
    return isValidBadge(saved) ? saved : '';
  });
  const [badgeDraft, setBadgeDraft] = useState('');
  const [editingBadge, setEditingBadge] = useState(false);
  // Read fresh each time so "Check another" sees the pairing just saved.
  const pair = readLocal(PAIR_KEY, {});
  const [vehicleId, setVehicleId] = useState(null); // id | NONE | null (not picked yet)
  const [kitId, setKitId] = useState(null);
  const [step, setStep] = useState('vehicle'); // vehicle, kit, dates (once a month), progress (pick pieces), check, done
  // Each step opens at the top (on a phone the previous step was usually scrolled down).
  useEffect(() => { window.scrollTo(0, 0); }, [step]);
  const [dateValues, setDateValues] = useState({});
  const [dateText, setDateText] = useState({});
  const [pieces, setPieces] = useState([]);
  const [answers, setAnswers] = useState({}); // `${piece}:${section}` -> true (all good) | false (found)
  const [findings, setFindings] = useState({}); // piece -> [finding]
  const [note, setNote] = useState('');
  const [ids, setIds] = useState({}); // piece -> submission id (kept for safe retry)
  const [sent, setSent] = useState({}); // piece -> result
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const effectiveBadge = badge || (isValidBadge(profile?.badge) ? profile.badge : '');
  const d = data.data;
  const vehicles = useMemo(() => (d?.board.vehicles || []).filter((v) => v.active), [d]);
  const kits = useMemo(() => (d?.board.kits || []).filter((k) => k.active), [d]);
  const vehicle = vehicles.find((v) => v.id === vehicleId) || null;
  const kit = kits.find((k) => k.id === kitId) || null;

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
          <h1>EOM check</h1>
          <p>Check a vehicle or unitized items for expired and missing items. No sign-in needed.</p>
          <div className="cover-steps" aria-hidden>
            <span className="now"><b>1</b>Badge</span>
            <span><b>2</b>Vehicle + unitized items</span>
            <span><b>3</b>Check</span>
          </div>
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

  if (!d && data.loading) return <Loading label="Loading vehicles and kits…" />;
  if (!d) return <Notice kind="error" title="Could not load">{data.error}</Notice>;

  const board = d.board;
  const available = PIECES.filter((p) => (p.kit ? kit : vehicle));
  const latest = (field, id, key) => board.dates.find((x) => x[field] === id && x.key === key);
  // Key dates are asked once a month per vehicle / kit: skip them when already on file this month.
  const datesSet = (defs, field, id) => defs.filter((def) => !def.piece).every((def) => board.dates.some((x) => x[field] === id && x.key === def.key && x.this_month
    && (def.bool ? typeof x.value_bool === 'boolean' : x.value_month || x.value_bool === false)));
  const datesDoneFor = (vid, kid) => (!vid || vid === NONE || datesSet(VEHICLE_DATES, 'vehicle_id', vid))
    && (!kid || kid === NONE || datesSet(KIT_DATES, 'kit_id', kid));
  const skipDates = datesDoneFor(vehicleId, kitId);
  // Dates asked inside one piece's check (shown under its section).
  const pieceDefs = (pk) => [...(vehicle ? VEHICLE_DATES : []), ...(kit ? KIT_DATES : [])].filter((def) => def.piece === pk);

  const whoBar = (
    <div className="who-bar">
      <span className="who-station">
        {vehicle ? vehicle.label : vehicleId === NONE ? 'No vehicle' : ''}
        {(vehicle || vehicleId === NONE) && (kit || kitId === NONE) ? ' · ' : ''}
        {kit ? kit.label : kitId === NONE ? 'No kit' : ''}
      </span>
      <span className="who-me">
        <span>Badge <strong className="who-badge">{effectiveBadge}</strong></span>
        <button type="button" className="link-btn" onClick={() => setEditingBadge(true)}>Not you?</button>
      </span>
    </div>
  );

  const resetDraft = () => {
    setPieces([]);
    setAnswers({});
    setFindings({});
    setNote('');
    setIds({});
    setSent({});
    setDateValues({});
    setDateText({});
    setError(null);
  };

  // ---------- step: vehicle, then kit
  if (step === 'vehicle' || step === 'kit') {
    const isKit = step === 'kit';
    const list = isKit ? kits : vehicles;
    // Kit: the one last paired with this truck on this device (None counts too).
    // A unit the rig check put on this truck wins over this device's last pairing.
    const truck = vehicleId && vehicleId !== NONE ? vehicleId : null;
    const rigUnit = isKit && truck ? d?.rigUnits?.[truck] : null;
    const rigKit = rigUnit ? kits.find((k) => k.label?.toUpperCase() === rigUnit.toUpperCase())?.id : null;
    const suggested = isKit ? (rigKit || (truck ? pair.byVehicle?.[truck] : null)) : pair.vehicleId;
    const tag = (id) => (id !== suggested ? '' : id === rigKit ? ' On this truck (rig check)' : ' Last time');
    const pick = (id) => {
      if (isKit) {
        if (id === NONE && vehicleId === NONE) {
          setError('Pick a vehicle or unitized items. Both can’t be None.');
          return;
        }
        if (id === kitId) {
          setStep(skipDates ? 'progress' : 'dates');
          return;
        }
        resetDraft();
        setKitId(id);
        // Prefill dates from what is on file (latest value up to this month).
        const values = {};
        const text = {};
        const fill = (defs, field, targetId) => {
          for (const def of defs) {
            const v = latest(field, targetId, def.key);
            // Recheck piece dates each month. Never silently carry over a Missing report.
            if (!v || (!v.this_month && (def.piece || v.value_bool === false))) continue;
            if (def.bool) values[def.key] = v.value_bool;
            else if (def.canMiss && v.value_bool === false) values[def.key] = 'missing';
            else if (v.value_month) {
              values[def.key] = toMonthInput(v.value_month);
              text[def.key] = formatShort(v.value_month);
            }
          }
        };
        if (vehicleId !== NONE) fill(VEHICLE_DATES, 'vehicle_id', vehicleId);
        if (id !== NONE) fill(KIT_DATES, 'kit_id', id);
        setDateValues(values);
        setDateText(text);
        const now = currentShiftPiece(new Date(), board.timezone);
        const avail = PIECES.filter((p) => (p.kit ? id !== NONE : vehicleId !== NONE));
        // Pre-tick this shift's piece unless someone already did it this month.
        const nowPiece = avail.find((p) => p.key === now);
        const nowDone = nowPiece && board.checks.some((c) => c.piece === now
          && (nowPiece.kit ? c.kit_id === id : c.vehicle_id === vehicleId));
        setPieces(nowPiece && !nowDone ? [now] : []);
        setStep(datesDoneFor(vehicleId, id) ? 'progress' : 'dates');
      } else {
        if (id !== vehicleId) {
          resetDraft();
          setKitId(null);
        }
        setVehicleId(id);
        // A truck usually carries the same kit: suggest last time's pairing.
        setStep('kit');
      }
      setError(null);
    };
    return (
      <div className="stack narrow">
        {whoBar}
        <h1>{isKit ? 'Which unitized items?' : 'Which vehicle?'}</h1>
        <p className="muted">
          {isKit ? 'The unitized items (jump bag, oxygen bag, AED…). Pick None if this truck has no unitized items.'
            : 'The SO number. Pick None if you are only checking unitized items.'}
        </p>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="station-grid eom-pick">
          <button type="button" className={suggested === NONE ? 'station-btn on' : 'station-btn'} onClick={() => pick(NONE)}>
            None<span className="small">{isKit ? 'No unitized items' : 'Unitized only'}{tag(NONE)}</span>
          </button>
          {list.map((x) => (
            <button key={x.id} type="button" className={x.id === suggested ? 'station-btn on' : 'station-btn'} onClick={() => pick(x.id)}>
              {x.label}
              <span className="small">
                {isKit ? (x.home_name || '') : (x.in_service ? '' : 'Out of service')}
                {tag(x.id)}
              </span>
            </button>
          ))}
        </div>
        {isKit && <button type="button" className="btn" onClick={() => setStep('vehicle')}>Back</button>}
      </div>
    );
  }

  // ---------- step: what is done this month for this vehicle + kit; pick what you are checking
  if (step === 'progress') {
    const now = currentShiftPiece(new Date(), board.timezone);
    const lastCheck = (p) => [...board.checks].reverse().find((c) => c.piece === p.key
      && (p.kit ? c.kit_id === kitId : c.vehicle_id === vehicleId));
    const done = available.filter((p) => lastCheck(p)).length;
    const toggle = (k) => setPieces((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
    return (
      <div className="stack narrow">
        {whoBar}
        <h1>What are you checking?</h1>
        <p className="muted">
          {done} of {available.length} pieces done this month for {[vehicle?.label, kit?.label].filter(Boolean).join(' + ')}.
          Tap the piece you are checking (more than one is fine).
        </p>
        <ul className="plain-list eom-progress">
          {available.map((p) => {
            const c = lastCheck(p);
            const on = pieces.includes(p.key);
            return (
              <li key={p.key} className={[c ? 'done' : '', on ? 'on' : ''].join(' ').trim() || undefined}>
                <label>
                  <input type="checkbox" checked={on} onChange={() => toggle(p.key)} />
                  <span className="eom-progress-text">
                    <strong>{p.label}</strong>
                    <span className="tiny muted">
                      {c ? `Done ${formatDateTime(c.submitted_at)} · badge ${c.badge}` : `Not done yet · usually ${p.shift}`}
                    </span>
                  </span>
                  {c ? <Badge kind="ok"><CircleCheck size={14} aria-hidden /> Done</Badge>
                    : p.key === now ? <Badge kind="accent">This shift</Badge> : <Badge>Waiting</Badge>}
                </label>
              </li>
            );
          })}
        </ul>
        <div className="row-wrap">
          <button type="button" className="btn" onClick={() => setStep(skipDates ? 'kit' : 'dates')}>Back</button>
          <button type="button" className="btn btn-primary" disabled={pieces.length === 0} onClick={() => setStep('check')}>
            Continue <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      </div>
    );
  }

  // One MM/YY date box (Key dates page, and OB kit inside Driver side interior).
  const monthRow = (def, disabled = false) => {
    const t = dateText[def.key] ?? '';
    const parsed = parseMonthText(t);
    const tone = parsed ? expiryTone(`${parsed}-01`, board.month) : null;
    const missing = dateValues[def.key] === 'missing';
    const toggleMissing = () => {
      setDateText((s) => ({ ...s, [def.key]: '' }));
      setDateValues((s) => ({ ...s, [def.key]: missing ? '' : 'missing' }));
    };
    return (
      <div key={def.key} className="eom-date-row">
        <span>{def.label}{def.hint && <span className="tiny muted"> · {def.hint}</span>}</span>
        <span className="eom-date-input">
          {missing ? <Badge kind="danger">Missing</Badge> : <input inputMode="numeric" placeholder="MM/YY" value={t} maxLength={7}
            disabled={disabled} aria-label={def.label}
            aria-invalid={parsed === null}
            onChange={(e) => {
              const text = e.target.value;
              setDateText((s) => ({ ...s, [def.key]: text }));
              const p = parseMonthText(text);
              setDateValues((s) => ({ ...s, [def.key]: p || '' }));
            }} />}
          {!missing && tone && <Badge kind={tone === 'now' ? 'danger' : 'warn'}>{tone === 'now' ? 'Replace now' : 'Next month'}</Badge>}
          {!missing && parsed === null && <span className="tiny danger-text">Use MM/YY</span>}
          {def.canMiss && !disabled && (
            <button type="button" className={missing ? 'btn btn-sm' : 'link-btn'} onClick={toggleMissing}>
              {missing ? 'Found it' : 'Missing'}
            </button>
          )}
        </span>
      </div>
    );
  };

  // ---------- step: key dates first
  if (step === 'dates') {
    const groups = [];
    if (vehicle) groups.push({ title: `${vehicle.label}: vehicle`, defs: VEHICLE_DATES.filter((def) => !def.piece) });
    if (kit && KIT_DATES.some((def) => !def.piece)) groups.push({ title: `${kit.label}: unitized items`, defs: KIT_DATES.filter((def) => !def.piece) });
    const bad = unansweredDates(groups.flatMap(g => g.defs), dateValues);
    const next = () => {
      if (bad.length) return;
      const byVehicle = { ...(pair.byVehicle || {}) };
      if (vehicle) byVehicle[vehicle.id] = kit?.id ?? NONE;
      writeLocal(PAIR_KEY, { vehicleId: vehicle?.id ?? null, kitId: kit?.id ?? null, byVehicle });
      setStep('progress');
    };
    return (
      <div className="stack narrow">
        {whoBar}
        <h1>Key dates</h1>
        <p className="muted">Month and year, like 3/27. Dates already on file are filled in: change any that are wrong.
          Asked once a month: after this, checks on the same vehicle and kit skip this page.</p>
        {groups.map((g) => (
          <section key={g.title} className="card stack-sm">
            <h2 className="section-title">{g.title}</h2>
            {g.defs.map((def) => {
              if (def.bool) {
                const v = dateValues[def.key];
                return (
                  <div key={def.key} className="eom-date-row">
                    <span>{def.label}</span>
                    <div className="segmented">
                      <button type="button" className={v === true ? 'seg on' : 'seg'}
                        onClick={() => setDateValues((s) => ({ ...s, [def.key]: true }))}>Yes</button>
                      <button type="button" className={v === false ? 'seg on' : 'seg'}
                        onClick={() => setDateValues((s) => ({ ...s, [def.key]: false }))}>Missing</button>
                    </div>
                  </div>
                );
              }
              return monthRow(def);
            })}
          </section>
        ))}
        {bad.length > 0 && <p className="small muted">Enter each date or choose Missing. Answer the insurance question too.</p>}
        <div className="row-wrap">
          <button type="button" className="btn" onClick={() => setStep('kit')}>Back</button>
          <button type="button" className="btn btn-primary" disabled={bad.length > 0} onClick={next}>
            Next <ChevronRight size={18} aria-hidden />
          </button>
        </div>
      </div>
    );
  }

  // ---------- step: done
  if (step === 'done') {
    return (
      <div className="stack narrow">
        <div className="receipt card stack-sm">
          <CircleCheck size={32} aria-hidden />
          <h1>Saved</h1>
          <p>
            {pieces.map((k) => PIECES.find((p) => p.key === k).label).join(', ')} for{' '}
            {[vehicle?.label, kit?.label].filter(Boolean).join(' with ')}.
          </p>
          {Object.values(sent).some(r => r.missing_dates > 0) && <p>Missing items sent to supervisors.</p>}
          {Object.values(sent).some((r) => r.used > 0) && <p className="small muted">Replacements taken from a station were logged as used there.</p>}
        </div>
        <div className="row-wrap">
          <Link className="btn" to="/eom">{can('logs.read_all') ? 'See the EOM board' : 'Back to EOM'}</Link>
          <button type="button" className="btn btn-primary" onClick={() => {
            resetDraft();
            setStep('vehicle');
            setVehicleId(null);
            setKitId(null);
            data.reload();
          }}>Check another</button>
        </div>
      </div>
    );
  }

  // ---------- step: the check itself
  const stations = d.locations;
  const itemByName = new Map(d.items.map((i) => [i.name.toLowerCase(), i]));
  const missing = pieces.flatMap((pk) => SECTIONS[pk].filter((s) => answers[`${pk}:${s.key}`] === undefined).map((s) => s.title));
  // Why Save is not ready yet, in plain words (shown under the form).
  // The API takes findings per piece. Keep each section's draft separate until submission.
  const findingsFor = (pk) => SECTIONS[pk].flatMap((section) => {
    const key = `${pk}:${section.key}`;
    return answers[key] === false ? findings[key] || [] : [];
  });
  const findingProblems = pieces.flatMap((pk) => findingsFor(pk).flatMap((f) => {
    const name = f.item.trim() || 'an item';
    const out = [];
    if (!f.item.trim()) out.push(`Type the name of each item found (${PIECE[pk].label}).`);
    if (parseMonthText(f.expText) === null) out.push(`Fix the exp date for ${name}: use MM/YY.`);
    if (f.outcome === 'replaced' && !f.from) out.push(`Pick the station the ${f.item.trim() ? `${f.item.trim()} ` : ''}replacement came from, or choose Not replaced.`);
    return out;
  }));
  const pendingDates = unansweredDates(pieces.flatMap(pieceDefs), dateValues);
  const badPieceDate = pendingDates.length > 0;
  const badFinding = findingProblems.length > 0 || badPieceDate;

  const setFinding = (key, i, patch) => setFindings((s) => ({ ...s, [key]: s[key].map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  const addFinding = (key) => setFindings((s) => ({ ...s, [key]: [...(s[key] || []), { item: '', expText: '', qty: 1, outcome: 'replaced', from: '' }] }));
  const removeFinding = (key, i) => {
    const remaining = findings[key].filter((_, j) => j !== i);
    setFindings((prev) => ({ ...prev, [key]: remaining }));
    if (!remaining.length) setAnswers((prev) => ({ ...prev, [key]: undefined }));
  };

  const send = async () => {
    if (busy || missing.length || badFinding) return;
    setBusy(true);
    setError(null);
    const dates = skipDates ? []
      : [...(vehicle ? datesPayload(VEHICLE_DATES.filter((def) => !def.piece), dateValues) : []),
        ...(kit ? datesPayload(KIT_DATES.filter((def) => !def.piece), dateValues) : [])];
    // Dates asked inside a piece (OB kit, medications, AED pads) go with that piece.
    const pieceDates = (pk) => datesPayload(pieceDefs(pk), dateValues);
    const nextIds = { ...ids };
    try {
      await crewBadgeReady(effectiveBadge);
      let first = true;
      for (const pk of pieces) {
        if (sent[pk]) { first = false; continue; }
        nextIds[pk] = nextIds[pk] || newSubmissionId();
        setIds({ ...nextIds });
        const r = await rpc('submit_eom_check', {
          p_badge: effectiveBadge,
          p_piece: pk,
          p_vehicle_id: vehicle?.id ?? null,
          p_kit_id: kit?.id ?? null,
          p_sections: SECTIONS[pk].map((s) => ({ key: s.key, ok: answers[`${pk}:${s.key}`] })),
          p_findings: findingsFor(pk).map((f) => {
            const match = itemByName.get(f.item.trim().toLowerCase());
            return {
              item: f.item.trim(), item_id: match?.id ?? null, qty: f.qty, exp: parseMonthText(f.expText) || null,
              replaced: f.outcome === 'replaced', from_location_id: f.outcome === 'replaced' ? f.from : null,
              needs_supervisor: f.outcome === 'supervisor',
            };
          }),
          // Key dates go with the first piece; they belong to the vehicle/kit, not the piece.
          p_dates: [...(first ? dates : []), ...pieceDates(pk)],
          p_note: note.trim() || null,
          p_client_submission_id: nextIds[pk],
          p_device_label: deviceLabel(),
        });
        first = false;
        setSent((s) => ({ ...s, [pk]: r }));
      }
      setStep('done');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack narrow">
      {whoBar}
      {pieces.some(pk => pieceDefs(pk).length) && <p className="small muted">Enter each expiration as MM/YY. Choose Missing to flag an absent item for supervisors.</p>}
      {pieces.map((pk) => {
        const piece = PIECES.find((p) => p.key === pk);
        return (
          <section key={pk} className="stack">
            <h1 className="eom-piece-title">{piece.label} {sent[pk] && <Badge kind="ok">Saved</Badge>}</h1>
            {SECTIONS[pk].map((s) => {
              const key = `${pk}:${s.key}`;
              const a = answers[key];
              const sectionDates = pieceDefs(pk).filter(def => def.section === s.key);
              const absent = sectionDates.some(def => dateValues[def.key] === 'missing');
              const list = s.interior ? INTERIOR_LIST : [{ title: null, items: s.items }];
              return (
                <div key={s.key} className={`card stack-sm eom-section ${absent ? 'found' : a === true ? 'ok' : a === false ? 'found' : ''}`}>
                  <div className="row-wrap eom-section-head">
                    <strong>{s.title}</strong>
                    <details className="eom-list">
                      <summary className="link-btn">See list</summary>
                      {list.map((g) => (
                        <div key={g.title || 'items'} className="small">
                          {g.title && <div className="strong">{g.title}</div>}
                          <ul>
                            {g.items.filter((it) => kit || !it.ui).map((it) => {
                              const name = typeof it === 'string' ? it : it.name;
                              return <li key={name}>{name}{it.ui ? <span className="tiny muted"> (unitized)</span> : ''}</li>;
                            })}
                          </ul>
                        </div>
                      ))}
                    </details>
                  </div>
                  <div className="segmented">
                    <button type="button" className={a === true ? 'seg on' : 'seg'} disabled={Boolean(sent[pk])}
                      onClick={() => {
                        setAnswers((x) => ({ ...x, [key]: true }));
                        setFindings((x) => ({ ...x, [key]: [] }));
                      }}>{absent ? 'Other items OK' : 'All good'}</button>
                    <button type="button" className={a === false ? 'seg on' : 'seg'} disabled={Boolean(sent[pk])}
                      onClick={() => {
                        setAnswers((x) => ({ ...x, [key]: false }));
                        if (!findings[key]?.length) addFinding(key);
                      }}>Found something</button>
                  </div>
                  {a === false && (
                    <div className="stack-sm">
                      <strong>Items found</strong>
                      {findings[key].map((f, i) => (
                        <div key={i} className="eom-finding stack-xs">
                          <div className="row-wrap">
                            <input className="eom-item-input" list="eom-items" placeholder="Item" value={f.item}
                              onChange={(e) => setFinding(key, i, { item: e.target.value })} aria-label="Item" />
                            <button type="button" className="icon-btn" aria-label="Remove item" onClick={() => removeFinding(key, i)}><X size={18} /></button>
                          </div>
                          <div className="row-wrap">
                            <label className="inline-field">Exp <input inputMode="numeric" placeholder="MM/YY" maxLength={7} value={f.expText}
                              aria-invalid={parseMonthText(f.expText) === null}
                              onChange={(e) => setFinding(key, i, { expText: e.target.value })} /></label>
                            <label className="inline-field">How many <input type="number" min={1} max={50} value={f.qty}
                              onChange={(e) => setFinding(key, i, { qty: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })} /></label>
                          </div>
                          <div className="segmented">
                            {[['replaced', 'Replaced'], ['supervisor', 'Needs a supervisor'], ['open', 'Not replaced']].map(([k, label]) => (
                              <button key={k} type="button" className={f.outcome === k ? 'seg on' : 'seg'}
                                onClick={() => setFinding(key, i, { outcome: k })}>{label}</button>
                            ))}
                          </div>
                          {f.outcome === 'replaced' && (
                            <label className="field">
                              <span>Taken from</span>
                              <select value={f.from} onChange={(e) => setFinding(key, i, { from: e.target.value })}>
                                <option value="">Pick a station…</option>
                                {stations.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
                              </select>
                              {itemByName.get(f.item.trim().toLowerCase())
                                ? <span className="tiny muted">Logged as used at that station.</span>
                                : <span className="tiny muted">Not a Supplies item, so station stock is not changed.</span>}
                            </label>
                          )}
                          {f.outcome === 'supervisor' && <span className="tiny muted">A supervisor will replace it (for example locked meds or gear the crew cannot get). Goes on the supervisors’ list.</span>}
                        </div>
                      ))}
                      <button type="button" className="btn btn-sm" onClick={() => addFinding(key)}><Plus size={16} aria-hidden /> Another item</button>
                    </div>
                  )}
                  {sectionDates.map((def) => monthRow(def, Boolean(sent[pk])))}
                </div>
              );
            })}
          </section>
        );
      })}
      <datalist id="eom-items">
        {[...new Set([...Object.values(SECTIONS).flatMap((ss) => ss.flatMap((s) => s.items)), ...INTERIOR_LIST.flatMap((g) => g.items)]
          .map((it) => (typeof it === 'string' ? it : it.name)), ...d.items.map((i) => i.name))].map((n) => <option key={n} value={n} />)}
      </datalist>
      <label className="field">
        <span>Notes <span className="muted small">(optional)</span></span>
        <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      {missing.length > 0 && <p className="small muted">Still to answer: {missing.join(', ')}.</p>}
      {[...new Set(findingProblems)].map((m) => <p key={m} className="small text-danger">{m}</p>)}
      {badPieceDate && <p className="small text-danger">Enter MM/YY or choose Missing for {pendingDates.map(d => d.label).join(', ')}.</p>}
      <div className="row-wrap">
        <button type="button" className="btn" disabled={busy || Object.keys(sent).length > 0} onClick={() => setStep('progress')}>Back</button>
        <button type="button" className="btn btn-primary btn-xl" disabled={busy || missing.length > 0 || badFinding} onClick={send}>
          {busy ? 'Saving…' : 'Save check'}
        </button>
      </div>
    </div>
  );
}

function formatShort(value) {
  const ym = toMonthInput(value);
  if (!ym) return '';
  const [y, m] = ym.split('-');
  return `${m}/${y.slice(2)}`;
}

