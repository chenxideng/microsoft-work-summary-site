export function billingSeries(rows, period) {
  const groups = new Map();
  for (const row of rows) {
    const id = JSON.stringify([row.meter, row.unit, row.currency]);
    if (!groups.has(id)) groups.set(id, { id, meter: row.meter, unit: row.unit, currency: row.currency,
      hasTokens: true, byDate: new Map() });
    const group = groups.get(id);
    group.hasTokens &&= row.tokenQuantity !== null;
    const day = group.byDate.get(row.date) || { quantity: 0, tokenQuantity: 0, cost: 0 };
    day.quantity += row.quantity;
    day.cost += row.cost;
    day.tokenQuantity = day.tokenQuantity !== null && row.tokenQuantity !== null
      ? day.tokenQuantity + row.tokenQuantity : null;
    group.byDate.set(row.date, day);
  }
  const from = Date.parse(`${period.from.slice(0, 10)}T00:00:00Z`);
  return [...groups.values()].sort((a, b) => a.meter.localeCompare(b.meter)
    || (a.unit || '').localeCompare(b.unit || '') || a.currency.localeCompare(b.currency)).map(({ byDate, ...group }) => ({
    ...group, points: Array.from({ length: period.days }, (_, i) => {
      const date = new Date(from + i * 86400000).toISOString().slice(0, 10);
      return { date, ...(byDate.get(date) || { quantity: null, tokenQuantity: null, cost: null }) };
    })
  }));
}
