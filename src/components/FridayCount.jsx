import { useEffect, useState } from 'react';
import { rpc } from '../lib/supabase.js';
import { fleetTime, friday, pending } from '../lib/vpm.js';

export default function FridayCount() {
  const [count, setCount] = useState(null);
  useEffect(() => {
    let alive = true;
    async function refresh() {
      const board = friday(fleetTime().slice(0,10)) ? await rpc('vpm_board').catch(() => null) : null;
      if (alive) setCount(board?.vehicles?.filter(pending).length ?? null);
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener('vpm-saved', refresh);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('vpm-saved', refresh); };
  }, []);
  return count == null ? null : <strong aria-label={count + ' Friday checks left'}> ({count})</strong>;
}
