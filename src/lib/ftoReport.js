// FTO reports (supervisor screen): put today's on-hand and PAR beside each number the FTO sent,
// and flag numbers far above both, so a typo (100000 pads) is not accepted by mistake.

// stock: stock_levels rows (any stations). Returns a lookup "location|item" -> row.
export function stockLookup(stock) {
  return new Map((stock || []).map((s) => [`${s.location_id}|${s.item_id}`, s]));
}

// True when a sent count is far above what the station normally holds (PAR, or today's on-hand).
export function looksOff(count, stock) {
  const par = stock?.par_set ? stock.par || 0 : 0;
  const onHand = Math.max(stock?.on_hand || 0, 0);
  const ref = Math.max(par, onHand);
  if (ref === 0) return count >= 50;
  return count >= ref * 3 && count - ref >= 10;
}

// Report lines with now / par / off added. stock is missing for reviewed reports (numbers
// changed since), so they get only the sent count.
export function reportRows(report, lookup) {
  return report.lines.map((line) => {
    const s = lookup?.get(`${report.location_id}|${line.item_id}`);
    return {
      ...line,
      now: s ? s.on_hand : null,
      par: s?.par_set ? s.par : null,
      off: lookup ? looksOff(line.count, s) : false,
    };
  });
}
