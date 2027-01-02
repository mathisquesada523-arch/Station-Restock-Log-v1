import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import { Modal } from './ui.jsx';
import { blankCountPairs } from '../lib/countPrint.js';
import { formatDate, formatTime } from '../lib/time.js';
import './print.css';

// Build the report only while the preview is open. The printed copy lives outside
// the scrolling dialog so browsers can paginate the entire table.
export default function PrintReport({ title, reports, label = 'Print', disabled, children }) {
  const [opened, setOpened] = useState(null);
  return <>
    <button type="button" className="btn" disabled={disabled} onClick={() => setOpened(new Date())}>
      <Printer size={17} aria-hidden /> {label}
    </button>
    {opened && <Preview title={title} opened={opened} close={() => setOpened(null)} reports={reports}>
      {children}
    </Preview>}
  </>;
}

export function CategoryPicker({ categories, picked, onChange }) {
  return <fieldset className="print-options">
    <legend>Categories to print</legend>
    <div className="small" role="status">{picked.length ? picked.join(' · ') : 'All categories selected'}</div>
    <div className="print-categories">
      <label><input type="checkbox" checked={!picked.length} onChange={() => onChange([])} /> All categories</label>
      {categories.map(c => <label key={c}><input type="checkbox" checked={picked.includes(c)}
        onChange={e => onChange(e.target.checked ? [...picked, c] : picked.filter(x => x !== c))} /> {c}</label>)}
    </div>
  </fieldset>;
}

function Preview({ children, reports, ...props }) {
  return <Modal open title={'Print · ' + props.title} onClose={props.close}>
    {children ? children(props) : <ReportPicker {...props} reports={reports()} />}
  </Modal>;
}

export function ReportPicker({ reports, title, opened, close, controls, loading, error }) {
  const [choice, setChoice] = useState('');
  const report = reports.find(r => r.name === choice) || reports[0];
  const [picked, setPicked] = useState([]);
  const source = report?.sheets || (report ? [report] : []);
  const categories = report?.categoryFirst ? [...new Set(source.flatMap(s => s.rows.map(row => row[0])))].sort() : [];
  const sheets = !picked.length ? source : source.map(s => ({
    ...s, rows: s.rows.filter(row => picked.includes(row[0])),
  })).filter(s => s.rows.length);
  const count = sheets.reduce((sum, s) => sum + (s.rows?.length ?? (s.content || s.sections ? 1 : 0)), 0);
  const ready = !loading && !error && count > 0;
  const output = ready && sheets.map((s, i) => {
    const heading = <>
      <header className="eom-sheet-head">
        <div>
          <div className="tiny muted">{import.meta.env.VITE_TEST_COPY === '1' && (import.meta.env.MODE === 'demo' ? 'ADMIN DEMO · ' : 'TEST COPY · ')}Stay at Par · {title}</div>
          <h2>{s.heading || report.name}</h2>
          {s.heading && <strong>{report.name}</strong>}
        </div>
        {report.blankHeader ? (
          <div className="print-fill-fields small">
            {['Date', 'Counted by', 'Time'].map(label => (
              <label key={label}><span>{label}</span><span className="print-fill-line" /></label>
            ))}
          </div>
        ) : (
          <div className="eom-sheet-meta small">
            <strong>{formatDate(opened)}</strong><div>{formatTime(opened)} ET</div>
            {s.rows && <div>{s.rows.length} {s.rows.length === 1 ? 'entry' : 'entries'}</div>}
          </div>
        )}
      </header>
      {(s.note || report.note) && <p className="small">{s.note || report.note}</p>}
    </>;
    const columns = s.columns || report.columns;
    const cell = (value, column) => {
      if (report.writeIn && column === 'Count') return <span className="print-write-in" />;
      return value == null || value === '' ? '—' : value;
    };
    return (
      <section className={'eom-sheet report-sheet' + (s.roomy || report.roomy ? ' report-roomy' : '') + (report.blankHeader ? ' report-blank-count' : '')} key={i}>
        {s.sections ? (
          <table className="rig-paper">
            <thead><tr><th>{heading}</th></tr></thead>
            <tbody><tr><td className="rig-print-body">{s.sections}</td></tr></tbody>
          </table>
        ) : heading}
        {!s.sections && (s.content || (report.twoColumn && s.rows.length ? (
          <table className="eom-sheet-table blank-count-table">
            <colgroup>
              <col /><col className="blank-par" /><col className="blank-count" />
              <col /><col className="blank-par" /><col className="blank-count" />
            </colgroup>
            <thead>
              <tr className="report-running"><th colSpan={6}>
                {s.heading || title} · {report.name}
                {import.meta.env.VITE_TEST_COPY === '1' && (import.meta.env.MODE === 'demo' ? ' · ADMIN DEMO' : ' · TEST COPY')}
              </th></tr>
              <tr>
                <th scope="col">Supply</th><th scope="col">PAR</th><th scope="col">Count</th>
                <th scope="col">Supply</th><th scope="col">PAR</th><th scope="col">Count</th>
              </tr>
            </thead>
            <tbody>
              {blankCountPairs(s.groups || [{ rows: s.rows }]).map((entry, index) => entry.type === 'cat'
                ? <tr className="report-group blank-count-cat" key={'c' + index}><th scope="rowgroup" colSpan={6}>{entry.name}</th></tr>
                : <tr key={'p' + index}>
                  {[entry.left, entry.right].map((row, side) => row ? [
                    <td key={side + 'n'} className="blank-count-supply">{row[0]}</td>,
                    <td key={side + 'p'} className="blank-count-par">{row[1]}</td>,
                    <td key={side + 'c'} className="blank-count-write"><span className="print-write-in" /></td>,
                  ] : [
                    <td key={side + 'n'} />,
                    <td key={side + 'p'} />,
                    <td key={side + 'c'} />,
                  ])}
                </tr>)}
            </tbody>
          </table>
        ) : s.rows.length ? <table className="eom-sheet-table">
          <thead>
            <tr className="report-running"><th colSpan={columns.length}>
              {s.heading || title} · {report.name}{report.blankHeader ? '' : ' · ' + formatDate(opened)}
              {import.meta.env.VITE_TEST_COPY === '1' && (import.meta.env.MODE === 'demo' ? ' · ADMIN DEMO' : ' · TEST COPY')}
            </th></tr>
            <tr>{columns.map(c => <th scope="col" key={c}>{c}</th>)}</tr>
          </thead>
          {(s.groups || [{ rows: s.rows }]).map((group, index) => <tbody key={index}>
            {group.name && <tr className="report-group"><th scope="rowgroup" colSpan={columns.length}>{group.name}</th></tr>}
            {group.rows.map((row, j) => <tr key={j}>{row.map((value, k) =>
              <td key={k} data-label={columns[k]}>{cell(value, columns[k])}</td>)}</tr>)}
          </tbody>)}
        </table> : <p>No matching entries.</p>))}
        {s.notes && <div className="print-notes">
          <strong>Notes</strong>
          <div className="print-notes-box" aria-hidden="true"><span /><span /><span /><span /></div>
        </div>}
      </section>
    );
  });
  return <div className="report-picker stack">
    {controls}
    {reports.length > 1 && <label className="field">Report
      <select aria-label="Report" value={report.name} onChange={e => { setChoice(e.target.value); setPicked([]); }}>
        {reports.map(r => <option key={r.name}>{r.name}</option>)}
      </select>
    </label>}
    {categories.length > 0 && <CategoryPicker categories={categories} picked={picked} onChange={setPicked} />}
    <div className="card-head">
      <button type="button" className="btn" onClick={close}>Close</button>
      <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => window.print()}>
        Print / Save PDF
      </button>
    </div>
    {!ready ? <p role="status">{error || (loading ? 'Preparing report…' : 'No matching entries.')}</p> : <>
      <div className="report-scroll" key={report.name + sheets[0]?.heading} tabIndex={0} aria-label="Print preview">{output}</div>
      {createPortal(<div className={'report-paper' + (report.blankHeader ? ' report-paper-blank' : '')}>{output}</div>, document.body)}
    </>}
  </div>;
}
