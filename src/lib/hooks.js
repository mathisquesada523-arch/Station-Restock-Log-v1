import { useCallback, useEffect, useState } from 'react';

// Loads data with `fn` whenever `key` changes or reload() is called.
// Keeps the previous data on screen while reloading, so lists don't flash.
export function useAsync(fn, key) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(fn)
      .then(
        (data) => alive && setState({ data, error: null, loading: false }),
        (error) => alive && setState((s) => ({ data: s.data, error: error.message || String(error), loading: false })),
      );
    return () => {
      alive = false;
    };
    // `fn` is recreated every render; `key` says when the request really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
