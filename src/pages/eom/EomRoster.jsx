import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { Badge, Loading, Modal, Notice, PageHeader } from '../../components/ui.jsx';
import { spareTag, unitName } from '../../lib/unitNames.js';

async function load() {
  const [board, locations] = await Promise.all([rpc('eom_board', {}), rpc('public_locations')]);
  return { board, locations };
}

// Supervisors/admins: which vehicles and unit kits the EOM tracks.
export default function EomRoster() {
  const data = useAsync(load, 'eom-roster');
  const [view, setView] = useState('vehicles');
  const [edit, setEdit] = useState(null); // { type, row }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!data.data && data.loading) return <Loading />;
  if (!data.data) return <Notice kind="error">{data.error}</Notice>;
  const { board, locations } = data.data;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = edit.row;
      if (edit.type === 'vehicle') {
        await rpc('eom_save_vehicle', { p_id: r.id ?? null, p_label: r.label, p_in_service: r.in_service, p_active: r.active, p_note: r.note || null });
      } else {
        await rpc('eom_save_kit', { p_id: r.id ?? null, p_label: r.label, p_home_location_id: r.home_location_id || null, p_is_spare: r.is_spare, p_active: r.active });
      }
      setEdit(null);
      data.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const set = (patch) => setEdit((e) => ({ ...e, row: { ...e.row, ...patch } }));

  return (
    <div className="stack-lg">
      <PageHeader eyebrow="EOM" title="EOM roster" sub="What gets checked each month. Turn one off to keep its history.">
        <Link className="btn" to="/eom">Back to EOM</Link>
        <button type="button" className="btn btn-primary" onClick={() => {
          setError(null);
          setEdit(view === 'vehicles'
            ? { type: 'vehicle', row: { label: 'SO-', in_service: true, active: true, note: '' } }
            : { type: 'kit', row: { label: 'MS', home_location_id: '', is_spare: false, active: true } });
        }}>
          <Plus size={18} aria-hidden /> Add {view === 'vehicles' ? 'vehicle' : 'unitized items'}
        </button>
      </PageHeader>

      <div className="segmented" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'vehicles'} className={view === 'vehicles' ? 'seg on' : 'seg'} onClick={() => setView('vehicles')}>
          Vehicles ({board.vehicles.filter((v) => v.active).length})
        </button>
        <button type="button" role="tab" aria-selected={view === 'kits'} className={view === 'kits' ? 'seg on' : 'seg'} onClick={() => setView('kits')}>
          Unitized items ({board.kits.filter((k) => k.active).length})
        </button>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            {view === 'vehicles'
              ? <tr><th>Vehicle</th><th>Status</th><th>Note</th><th /></tr>
              : <tr><th>Unitized items</th><th>Home station</th><th>Status</th><th /></tr>}
          </thead>
          <tbody>
            {(view === 'vehicles' ? board.vehicles : board.kits).map((r) => (
              <tr key={r.id} className={r.active ? '' : 'row-inactive'}>
                <td><strong>{unitName(r.label)}</strong> {spareTag(r) && <Badge>Spare</Badge>}</td>
                {view === 'kits' && <td>{r.home_name || '—'}</td>}
                <td>
                  {!r.active ? <Badge>Off the list</Badge>
                    : view === 'vehicles' && !r.in_service ? <Badge kind="warn">Out of service</Badge>
                      : <Badge kind="ok">Active</Badge>}
                </td>
                {view === 'vehicles' && <td className="small muted">{r.note || ''}</td>}
                <td><button type="button" className="btn btn-sm" onClick={() => { setError(null); setEdit({ type: view === 'vehicles' ? 'vehicle' : 'kit', row: { ...r } }); }}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={Boolean(edit)} onClose={() => setEdit(null)}
        title={edit ? `${edit.row.id ? 'Edit' : 'Add'} ${edit.type === 'vehicle' ? 'vehicle' : 'unitized items'}` : ''}
        actions={<>
          <button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !edit?.row.label.trim()} onClick={save}>Save</button>
        </>}>
        {edit && (
          <div className="stack">
            {error && <Notice kind="error">{error}</Notice>}
            <label className="field">
              <span>{edit.type === 'vehicle' ? 'Vehicle number (like SO-62)' : 'Unit (like MS321 or Event 3)'}</span>
              <input value={edit.row.label} maxLength={30} onChange={(e) => set({ label: e.target.value })} />
              {edit.type === 'kit' && unitName(edit.row.label) !== edit.row.label && <span className="muted small">Shown in the app as {unitName(edit.row.label)}</span>}
            </label>
            {edit.type === 'vehicle' ? (
              <>
                <label className="check"><input type="checkbox" checked={edit.row.in_service} onChange={(e) => set({ in_service: e.target.checked })} /> In service (uncheck for OOS, LOF…)</label>
                <label className="field">
                  <span>Note <span className="muted small">(optional, like “At shop until Friday”)</span></span>
                  <input value={edit.row.note || ''} maxLength={200} onChange={(e) => set({ note: e.target.value })} />
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  <span>Home station (where the unitized items sit)</span>
                  <select value={edit.row.home_location_id || ''} onChange={(e) => set({ home_location_id: e.target.value })}>
                    <option value="">None (moves around, like events)</option>
                    {edit.row.home_location_id && !locations.some((l) => l.id === edit.row.home_location_id) && (
                      <option value={edit.row.home_location_id}>{edit.row.home_name || 'Current station'}</option>
                    )}
                    {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </label>
                <label className="check"><input type="checkbox" checked={edit.row.is_spare} onChange={(e) => set({ is_spare: e.target.checked })} /> Spare</label>
              </>
            )}
            <label className="check"><input type="checkbox" checked={edit.row.active} onChange={(e) => set({ active: e.target.checked })} /> On the EOM list</label>
          </div>
        )}
      </Modal>
    </div>
  );
}
