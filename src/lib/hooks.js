import { useCallback, useEffect, useRef, useState } from 'react';
import { nextSort } from './sort.js';

// Loads data with `fn` whenever `key` changes or reload() is called.
// Keeps the previous data on screen while reloading the same key, so lists don't flash.
// A new key (another page, search, or tab) clears the old rows and shows loading.
export function useAsync(fn, key) {
  const [state, setState] = useState({ data: null, error: null, loading: true, refreshing: false, updatedAt: null });
  const [tick, setTick] = useState(0);
  const keyRef = useRef(key);

  useEffect(() => {
    let alive = true;
    if (keyRef.current !== key) {
      keyRef.current = key;
      setState({ data: null, error: null, loading: true, refreshing: false, updatedAt: null });
    }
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
  const setData = useCallback((updater) => {
    setState((s) => ({
      ...s,
      data: typeof updater === 'function' ? updater(s.data) : updater,
    }));
  }, []);
  return { ...state, reload, setData };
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

// Pack fields for Option B. Missing columns (migration not applied) fall back to unit only.
export function useItemPacks(query) {
  const res = useAsync(async () => {
    try {
      const rows = await query((sb) => sb.from('items').select('id, unit, units_per_box, pieces_per_unit, case_size'));
      return Object.fromEntries(rows.map((r) => [r.id, r]));
    } catch {
      try {
        const rows = await query((sb) => sb.from('items').select('id, unit, units_per_box, pieces_per_unit'));
        return Object.fromEntries(rows.map((r) => [r.id, r]));
      } catch {
        const rows = await query((sb) => sb.from('items').select('id, unit')).catch(() => []);
        return Object.fromEntries((rows || []).map((r) => [r.id, r]));
      }
    }
  }, 'item-packs');
  return res.data || {};
}

// Where items are restocked from (Dec 16 update): { ready, byItem: { id: { supply, emptyOf } },
// suppliers: Set of location ids that supply something }. Empty until that update is live.
export function useSupply(query) {
  const res = useAsync(async () => {
    const rows = await query((sb) => sb.from('items').select('id, supply_location_id, empty_of')
      .or('supply_location_id.not.is.null,empty_of.not.is.null')).catch(() => null);
    if (!rows) return { ready: false, byItem: {}, suppliers: new Set() };
    return {
      ready: true,
      byItem: Object.fromEntries(rows.map((r) => [r.id, { supply: r.supply_location_id, emptyOf: r.empty_of }])),
      suppliers: new Set(rows.map((r) => r.supply_location_id).filter(Boolean)),
    };
  }, 'item-supply');
  return res.data || { ready: false, byItem: {}, suppliers: new Set() };
}
