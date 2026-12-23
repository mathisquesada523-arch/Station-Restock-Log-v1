import { useEffect, useState } from 'react';
import { rpc } from '../lib/supabase.js';
import { Modal } from './ui.jsx';

function syncGeneration(generation, reload) {
  try {
    const key = 'demo.reset.generation';
    if (Number(localStorage.getItem(key)) !== generation) {
      for (const name of Object.keys(localStorage)) {
        if (/^restock\.(rig\.draft$|count-draft\.|activity-hidden\.|eom\.pair$)/.test(name)) localStorage.removeItem(name);
      }
      localStorage.setItem(key, String(generation));
      reload = true;
    }
  } catch { /* Storage may be restricted. */ }
  if (reload) window.location.reload();
}

export default function DemoReset({ admin }) {
  const [state, setState] = useState(null);
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true, pending = false, seen;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const data = await rpc('admin_demo_state');
        if (!active) return;
        syncGeneration(data.generation, seen !== undefined && seen !== data.generation);
        seen = data.generation;
        setState(data);
      } catch { if (active) setState(null); }
      finally { pending = false; }
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);

  if (!admin) return null;
  async function reset() {
    if (!state || busy || word !== 'RESET') return;
    setBusy(true);
    try {
      await rpc('admin_demo_reset', { confirmation: word, expected_generation: state.generation });
      syncGeneration(state.generation + 1, true);
    } catch {
      setError('Reset could not be confirmed. Refresh and check the last reset before trying again.');
      setBusy(false);
      setWord('');
    }
  }
  return <>
    <button type="button" disabled={!state} onClick={() => { setWord(''); setError(''); setOpen(true); }}
      style={{ marginLeft: 10, padding: '6px 10px', minHeight: 36, border: 0, borderRadius: 7, fontWeight: 700, color: '#843403', background: 'white', cursor: 'pointer' }}>
      Reset Demo
    </button>
    {state?.at && <small style={{ display: 'block', overflowWrap: 'anywhere' }}>Last reset by {state.by} · {new Date(state.at).toLocaleString()}</small>}
    <Modal open={open} title="Reset the demo for everyone?" onClose={() => !busy && setOpen(false)}>
      <div className="stack" style={{ textAlign: 'left', fontWeight: 400 }}>
        <p>Check that everyone is finished. Open demo pages will refresh and unsaved work may be lost.</p>
        <p><strong>Clears what was sent as a test:</strong> supply logs, counts, needs, restocks, deliveries, FTO reports, rig checks, EOM checks, vehicle readings, damage reports, LOF tickets, oxygen trips and Activity. Takes every unit off its vehicle.</p>
        <p><strong>Keeps what was set up:</strong> people and passwords, vehicles and their details, the unit list, oxygen bottles and where staff marked them, supplies, PARs and templates, stations, storage spots, checklists and announcements.</p>
        <label className="field"><span>Type RESET to confirm</span>
          <input autoComplete="off" spellCheck={false} disabled={busy} value={word} onChange={e => setWord(e.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="btn" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn btn-danger" disabled={!state || busy || word !== 'RESET'} onClick={reset}>{busy ? 'Resetting…' : 'Reset Demo'}</button>
        </div>
      </div>
    </Modal>
  </>;
}
