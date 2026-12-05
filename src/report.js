'use strict';
// Report tables: zones, service mix, surcharges. A table is { header, rows } of text.
const { Dec, pow10 } = require('./decimal');
const { SERVICES, zoneFor, zoneList } = require('./core');

const SURCHARGES = [['fuel', 'fuel'], ['residential', 'res'], ['DAS', 'das'],
  ['additional handling', 'addl'], ['other', 'other']];

const sum = (values) => values.reduce((a, b) => a.add(b), Dec.ZERO);

// Percent shares to 0.1, adjusted so they add to exactly 100.0. Returns text such as "9.9".
function shares(values) {
  if (values.length === 0) return [];
  const scale = Math.min(0, ...values.map((v) => v.e));
  const ints = values.map((v) => v.c * pow10(v.e - scale));
  const total = ints.reduce((a, b) => a + b, 0n);
  if (total === 0n) return values.map(() => '0.0');
  // Integer tenths first, then hand the leftover tenths to the largest remainders.
  const tenths = ints.map((v) => (v * 1000n) / total);
  const remainder = ints.map((v, i) => v * 1000n - tenths[i] * total);
  const order = values.map((_, i) => i)
    .sort((a, b) => (remainder[a] === remainder[b] ? a - b : (remainder[a] > remainder[b] ? -1 : 1)));
  const left = 1000 - Number(tenths.reduce((a, b) => a + b, 0n));
  order.slice(0, left).forEach((i) => { tenths[i] += 1n; });
  return tenths.map((t) => {
    const abs = t < 0n ? -t : t;
    return `${t < 0n ? '-' : ''}${abs / 10n}.${abs % 10n}`;
  });
}

const money0 = Dec.parse('0.00');

function avg(total, n) {
  return n ? total.divRound(Dec.int(n), 2) : money0;
}

// Drop rows whose tracking number already appeared.
function unique(shipments) {
  const seen = new Set();
  return shipments.filter((s) => !seen.has(s.tracking) && seen.add(s.tracking));
}

function buildReport(shipments, rates, cents) {
  const rows = unique(shipments);
  const zoned = rows.map((s) => ({ s, zone: zoneFor(s.origin, s.dest, rates, cents).zone }));
  const zones = zoneList(rates);

  // Table 1: zones
  const groups = zones.map((z) => zoned.filter((r) => r.zone === z).map((r) => r.s));
  const pct = shares(groups.map((g) => Dec.int(g.length)));
  const t1 = zones.map((z, i) => {
    const g = groups[i];
    const lbs = sum(g.map((s) => s.billedWeight));
    const spend = sum(g.map((s) => s.total));
    const perLb = lbs.isZero() ? money0 : spend.divRound(lbs, 2);
    return [String(z), String(g.length), pct[i], avg(lbs, g.length).toFixed(2),
      avg(spend, g.length).toFixed(2), perLb.toFixed(2),
      String(g.filter((s) => s.billedZone !== BigInt(z)).length)];
  });
  const zoneTable = { header: ['zone', 'shipments', 'share_pct', 'avg_billed_lb',
    'avg_total_usd', 'usd_per_billed_lb', 'zone_mismatches'], rows: t1 };

  // Table 2: service mix and zone-by-service matrix
  const bySvc = SERVICES.map((v) => rows.filter((s) => s.service === v));
  const spends = bySvc.map((g) => sum(g.map((s) => s.total)));
  const countPct = shares(bySvc.map((g) => Dec.int(g.length)));
  const spendPct = shares(spends);
  const t2 = SERVICES.map((v, i) => [v, String(bySvc[i].length), countPct[i],
    spends[i].toFixed(2), spendPct[i], avg(spends[i], bySvc[i].length).toFixed(2)]);
  const serviceTable = { header: ['service', 'shipments', 'share_pct', 'spend_usd',
    'spend_share_pct', 'avg_total_usd'], rows: t2 };
  const matrix = { header: ['zone', ...SERVICES],
    rows: zones.map((z) => [String(z), ...SERVICES.map((v) =>
      String(zoned.filter((r) => r.zone === z && r.s.service === v).length))]) };

  // Table 3: surcharges
  const baseTotal = sum(rows.map((s) => s.base));
  const t3 = SURCHARGES.map(([label, attr]) => {
    const amounts = rows.map((s) => s[attr]);
    const spend = sum(amounts);
    const ratio = baseTotal.isZero() ? money0 : spend.mul(Dec.int(100)).divRound(baseTotal, 2);
    return [label, String(amounts.filter((a) => a.gt(Dec.ZERO)).length), spend.toFixed(2),
      ratio.toFixed(2)];
  });
  const surchargeTable = { header: ['type', 'lines', 'spend_usd', 'pct_of_base_spend'], rows: t3 };

  return { zones: zoneTable, services: serviceTable, matrix, surcharges: surchargeTable };
}

// Format one table as aligned text. The first column is left-aligned.
function render(title, table) {
  const { header, rows } = table;
  const widths = header.map((_, c) => Math.max(...[header, ...rows].map((r) => r[c].length)));
  const line = (cells) => cells
    .map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i])))
    .join('  ');
  return [title, line(header), ...rows.map(line)].join('\n');
}

module.exports = { shares, unique, buildReport, render };
