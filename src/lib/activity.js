// Activity list: lines saved together (one restock, delivery or crew entry) sit next to each
// other. A run of `min` or more lines from the same entry becomes one group, so a 100-line
// restock is one row instead of pushing everything else off the page.
// Returns [{ key, lines }]: groups have lines.length >= min, the rest are single lines.
export function groupEntries(rows, min = 4) {
  const runs = [];
  for (const row of rows) {
    const last = runs[runs.length - 1];
    if (last && row.batch_id && last.lines[0].batch_id === row.batch_id) last.lines.push(row);
    else runs.push({ lines: [row] });
  }
  const out = [];
  for (const run of runs) {
    if (run.lines.length >= min) out.push({ key: `batch-${run.lines[0].batch_id}`, lines: run.lines });
    else for (const line of run.lines) out.push({ key: `event-${line.id}`, lines: [line] });
  }
  return out;
}
