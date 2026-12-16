import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { newSubmissionId } from '../../lib/device.js';
import { suggestFulls, swapLines, tankCount, tankSize } from '../../lib/oxygen.js';
import { EmptyState, Loading, Notice, PageHeader, Stepper } from '../../components/ui.jsx';

// One step at a station: drop full tanks from Station 32, take every empty back.
export default function OxygenSwap() {
  const { id } = useParams();
  const { state } = useLocation();
  const status = useAsync(() => rpc('oxygen_status', { p_location: id }), `oxygen-${id}`);
  const [values, setValues] = useState({});
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const rows = status.data || [];
  const name = rows[0]?.location_name || 'Station';
  const from = rows[0]?.supply_name || 'Station 32';
  const set = (itemId, key, v) => { setSubmissionId(null); setError(null); setValues((prev) => ({ ...prev, [itemId]: { ...prev[itemId], [key]: v } })); };
  const valueOf = (r, key) => values[r.item_id]?.[key] ?? (key === 'fulls' ? suggestFulls(r) : r.empties);
  const lines = swapLines(rows, values);

  const save = async () => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const res = await rpc('oxygen_swap', { p_location_id: id, p_lines: lines, p_client_submission_id: sid });
      setDone({ ...res, lines });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (status.loading && !status.data) return <Loading />;
  if (status.error && !status.data) return <Notice kind="error">{status.error}</Notice>;

  const back = <Link to={{ pathname: '/needs', search: state?.needsSearch || '' }} className="btn btn-xl">{state?.needsSearch ? 'Back to regional needs' : 'All needs'}</Link>;

  if (done) {
    const byId = Object.fromEntries(rows.map((r) => [r.item_id, r]));
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Oxygen swap saved">
          {done.duplicate ? 'This swap was already saved.' : done.lines.map((l) => {
            const n = byId[l.item_id]?.item_name;
            return [l.fulls > 0 && `${tankCount(l.fulls, n)} full dropped`, l.empties > 0 && `${tankCount(l.empties, n)} empty picked up`].filter(Boolean).join(', ');
          }).join(' · ')}
          . Take the empties back to {from}.
        </Notice>
        <Link to={`/stations/${id}`} className="btn btn-primary btn-xl">Back to {name}</Link>
        {back}
      </div>
    );
  }

  return (
    <div className="stack restock">
      <p><Link to={`/stations/${id}`} className="back-link">← {name}</Link></p>
      <PageHeader eyebrow="Oxygen swap" title={name}
        sub={`Full tanks come from ${from}. Take every empty back with you.`} />
      {rows.length === 0 && <EmptyState title="No oxygen tanks here">This station gets no tanks from another station.</EmptyState>}
      {rows.map((r) => (
        <section key={r.item_id} className="card stack-sm" aria-label={`${tankSize(r.item_name)} tanks`}>
          <h2>{tankSize(r.item_name)} tanks</h2>
          <p className="muted small">
            Here now: {r.fulls} full{r.par > 0 ? ` (PAR ${r.par})` : ''} · {r.empties} empty waiting for pickup
          </p>
          <div className="row-wrap">
            <label className="field">
              <span>Full tanks dropped</span>
              <Stepper label={`full ${tankSize(r.item_name)} tanks dropped`} value={valueOf(r, 'fulls')} max={1000}
                onChange={(v) => set(r.item_id, 'fulls', v)} />
            </label>
            <label className="field">
              <span>Empties picked up</span>
              <Stepper label={`empty ${tankSize(r.item_name)} tanks picked up`} value={valueOf(r, 'empties')} max={1000}
                onChange={(v) => set(r.item_id, 'empties', v)} />
            </label>
          </div>
        </section>
      ))}
      {error && <Notice kind="error">{error}</Notice>}
      {rows.length > 0 && (
        <button type="button" className="btn btn-primary btn-xl" disabled={busy || lines.length === 0} onClick={save}>
          {busy ? 'Saving…' : lines.length === 0 ? 'Nothing to save' : 'Save swap'}
        </button>
      )}
      {back}
    </div>
  );
}
