import { ChevronRight } from 'lucide-react';
import { CategoryList, Notice } from '../components/ui.jsx';
import UnitTag from '../components/UnitTag.jsx';
import { columnRows, unitPlan, unitRows, unitsByRegion, vehiclesFor } from '../lib/announcements.js';
import { unitName } from '../lib/unitNames.js';

const SEVERAL = 'several';

// Edit mode of "Units and vehicles": pick the vehicle for any unit, then save them together.
export default function AnnouncementUnits({ page, draft, setDraft, busy, error, save }) {
  const rows = unitRows(page);
  const { changes, lost, clash } = unitPlan(rows, draft, page.vehicles);
  const vehicle = Object.fromEntries(page.vehicles.map((v) => [v.id, v]));
  const names = (list) => list.map((id) => vehicle[id]?.label).filter(Boolean).join(' and ');
  const option = (v, row) => {
    const other = v.unit && !row.now.includes(v.id) && `now ${unitName(v.unit)}`;
    return [v.label, other, v.status && v.status !== 'In service' && v.status].filter(Boolean).join(' · ');
  };

  return (
    <section className="stack-sm">
      <h2 className="ann-title">Units and vehicles</h2>
      <p className="muted small">Pick the vehicle each unit is using, then save. It also updates VPM.{!page.show_units && ' Crews do not see this list while it is off.'}</p>
      <CategoryList>
        {unitsByRegion(rows).map(([region, list]) => {
          const n = list.filter((r) => changes.some((c) => c.unit === r.unit)).length;
          const placed = list.filter((r) => r.now.length).length;
          return (
            <details key={region} name="ann-regions">
              <summary>
                <span>{region}</span>
                <span className="small muted">{n > 0 ? `${n} changed` : `${placed} of ${list.length} on a vehicle`}</span>
                <ChevronRight size={18} aria-hidden />
              </summary>
              <ul className="plain-list ann-units ann-units-edit" style={columnRows(list.length)}>
                {list.map((row) => {
                  const groups = vehiclesFor(row, page.vehicles);
                  const offered = groups.some((g) => g.list.some((v) => v.id === row.now[0]));
                  const changed = changes.some((c) => c.unit === row.unit);
                  return (
                    <li key={row.unit}>
                      <label><UnitTag unit={row.unit} />
                        <select disabled={busy} value={draft[row.unit] ?? (row.now.length > 1 ? SEVERAL : row.now[0] || '')}
                          onChange={(e) => setDraft({ ...draft, [row.unit]: e.target.value })}>
                          {row.now.length > 1 && <option value={SEVERAL} disabled>{names(row.now)}: pick one</option>}
                          <option value="">No vehicle</option>
                          {row.now.length === 1 && !offered && <option value={row.now[0]}>{names(row.now)}</option>}
                          {groups.map((g) => <optgroup key={g.tab} label={g.tab}>
                            {g.list.map((v) => <option key={v.id} value={v.id}>{option(v, row)}</option>)}</optgroup>)}
                        </select></label>
                      {changed && <span className="small ann-was">Was {names(row.now) || 'no vehicle'}</span>}
                      {lost.includes(row.unit) && <span className="small ann-was">Loses {names(row.now)} when you save</span>}
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </CategoryList>
      {changes.length > 0 && (
        <div className="submit-bar">
          {error && <Notice kind="error">{error}</Notice>}
          {clash && <Notice kind="error">{clash.units.map(unitName).join(' and ')} are both on {vehicle[clash.vehicle]?.label}. Change one of them.</Notice>}
          {!clash && lost.length > 0 && <Notice kind="warn">{lost.map(unitName).join(', ')} will have no vehicle. Pick another one if needed.</Notice>}
          <div className="modal-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setDraft({})}>Undo changes</button>
            <button type="button" className="btn btn-primary" disabled={busy || !!clash} onClick={() => save(changes)}>
              {busy ? 'Saving…' : `Save ${changes.length} ${changes.length === 1 ? 'unit' : 'units'}`}</button>
          </div>
        </div>
      )}
    </section>
  );
}
