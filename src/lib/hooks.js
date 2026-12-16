import { useCallback, useEffect, useState } from 'react';
import { nextSort } from './sort.js';

// Loads data with `fn` whenever `key` changes or reload() is called.
// Keeps the previous data on screen while reloading, so lists don't flash.
export function useAsync(fn, key) {
  const [state, setState] = useState({ data: null, error: null, loading: true, refreshing: false, updatedAt: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(fn)
      .then(
        (data) => alive && setState({ data, error: null, loading: false, refreshing: false, updatedAt: Date.now() }),
        (error) => alive && setState((s) => ({ ...s, error: error.message || String(error), loading: false, refreshing: false })),
      );
    return () => {
      alive = false;
    };
    // `fn` is recreated every render; `key` says when the request really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, refreshing: true }));
    setTick((t) => t + 1);
  }, []);
  return { ...state, reload };
}

// Sort state for a table: sort = { key, dir } | initial, onSort(key) cycles asc → desc → initial.
export function useSort(initial = null) {
  const [sort, setSort] = useState(initial);
  const onSort = useCallback((key) => setSort((current) => nextSort(current, key, initial)), [initial]);
  return { sort, onSort };
}

// { itemId: unit } for items counted in something other than "each" (rolls, boxes...).
// Signed-in screens only; the crew list gets the unit from public_items.
export function useItemUnits(query) {
  const res = useAsync(async () => {
    const rows = await query((sb) => sb.from('items').select('id, unit').neq('unit', 'each'));
    return Object.fromEntries(rows.map((r) => [r.id, r.unit]));
  }, 'item-units');
  return res.data || {};
}
