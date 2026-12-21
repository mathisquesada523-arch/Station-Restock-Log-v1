import { useState } from 'react';

export default function SupplyPages({ rows, name, children }) {
  const [page, setPage] = useState(0);
  const size = 8;
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1));
  const start = current * size;
  return <div className="stack-sm">
    {rows.length > size && <nav className="card-head" aria-label={`${name} pages`}>
      <button type="button" className="btn btn-sm" disabled={!current} onClick={() => setPage(current - 1)}>Previous</button>
      <span className="small" aria-live="polite">{start + 1}&ndash;{Math.min(start + size, rows.length)} of {rows.length}</span>
      <button type="button" className="btn btn-sm" disabled={start + size >= rows.length} onClick={() => setPage(current + 1)}>Next</button>
    </nav>}
    {children(rows.slice(start, start + size))}
  </div>;
}
