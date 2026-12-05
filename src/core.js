'use strict';
// Zone, weight, surcharge and rule logic. All money uses exact decimals (see decimal.js).
const fs = require('node:fs');
const { Dec } = require('./decimal');
const { readDicts } = require('./csv');

const EARTH_RADIUS_MI = 3958.8;
const SERVICES = ['GROUND', 'EXPRESS2', 'OVERNIGHT'];
const RULES = ['ZONE001', 'WT001', 'WT002', 'SUR001', 'SUR002', 'SUR003',
  'SUR004', 'DUP001', 'SVC001', 'SVC002'];
const COLUMNS = ('tracking,ship_date,service,origin,dest,weight_lb,length_in,'
  + 'width_in,height_in,residential,billed_weight_lb,billed_zone,'
  + 'base_usd,fuel_usd,residential_usd,das_usd,addl_handling_usd,'
  + 'other_usd,total_usd,transit_days').split(',');
const RATE_KEYS = ('bands_miles first_zone dim_divisor fuel_pct residential_usd '
  + 'das_usd addl_handling_usd addl_weight_lb addl_longest_in '
  + 'das_dest ground_days service_days').split(' ');
const CENT = Dec.parse('0.01');
const TWO_CENTS = Dec.parse('0.02');

// A problem with the input. Exit code 2.
class ValueError extends Error {}

// A schema problem. The text starts with the SCHEMA code.
class SchemaError extends ValueError {
  constructor(code, text) {
    super(`${code} ${text}`);
    this.code = code;
  }
}

// ---------- zone ----------

const rad = (deg) => (deg * Math.PI) / 180;

// Great-circle miles between two [lat, lon] pairs (haversine).
function milesBetween(a, b) {
  const [la1, lo1, la2, lo2] = [...a, ...b].map(rad);
  const h = Math.sin((la2 - la1) / 2) ** 2
    + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1.0, Math.sqrt(h)));
}

function zoneForMiles(miles, rates) {
  const i = rates.bands.findIndex((edge) => miles <= edge);
  return rates.firstZone + (i < 0 ? rates.bands.length : i);
}

// Return { miles, zone } for two hub codes.
function zoneFor(origin, dest, rates, cents) {
  const miles = milesBetween(cents.get(origin), cents.get(dest));
  return { miles, zone: zoneForMiles(miles, rates) };
}

function zoneList(rates) {
  return Array.from({ length: rates.bands.length + 1 }, (_, i) => rates.firstZone + i);
}

// ---------- weight and surcharge triggers ----------

// Round up to whole pounds, using integer tenths. Returns a BigInt.
function actualCeil(weight) {
  const tenths = weight.mul(Dec.int(10)).toIntegerHalfUp();
  const q = tenths / 10n;
  return tenths % 10n > 0n ? q + 1n : q;
}

// Round up the dimensional weight exactly. Returns a BigInt.
function dimCeil(l, w, h, divisor) {
  return l.mul(w).mul(h).ceilDiv(divisor);
}

function expectedWeight(s, rates) {
  const actual = actualCeil(s.weight);
  const dim = dimCeil(s.length, s.width, s.height, rates.dimDivisor);
  return actual > dim ? actual : dim;
}

function needsAddl(s, rates) {
  const longest = [s.length, s.width, s.height].reduce((a, b) => (b.gt(a) ? b : a));
  return s.weight.gt(rates.addlWeightLb) || longest.gt(rates.addlLongestIn);
}

function fuelFor(rates, base, res, das, addl) {
  return rates.fuelPct.mul(base.add(res).add(das).add(addl)).money();
}

// ---------- rules ----------

// Return all findings for one row, except DUP001.
function checkRow(s, rates, cents) {
  const out = [];
  const add = (rule, message, impact) =>
    out.push({ tracking: s.tracking, rule, message, impact: impact.money() });
  const zero = Dec.ZERO;

  const { zone } = zoneFor(s.origin, s.dest, rates, cents);
  if (s.billedZone !== BigInt(zone)) {
    add('ZONE001', `billed zone ${s.billedZone}, computed ${zone}`, zero);
  }

  const want = expectedWeight(s, rates);
  const wantDec = Dec.int(want);
  if (s.billedWeight.lt(wantDec)) {
    add('WT001', `billed ${s.billedWeight} lb, expected ${want} (under-billed)`, zero);
  } else if (s.billedWeight.gt(wantDec)) {
    add('WT002', `billed ${s.billedWeight} lb, expected ${want} (over-billed)`, zero);
  }

  const lines = [
    { name: 'residential', amount: s.res, flag: s.residential, fee: rates.residentialUsd },
    { name: 'DAS', amount: s.das, flag: rates.dasDest.includes(s.dest), fee: rates.dasUsd },
    { name: 'additional handling', amount: s.addl, flag: needsAddl(s, rates),
      fee: rates.addlHandlingUsd },
  ];
  for (const l of lines) {
    if (l.amount.gt(zero) && !l.flag) {
      add('SUR001', `${l.name} ${l.amount} billed with no trigger`, l.amount);
    }
  }
  for (const l of lines) {
    if (l.flag && l.amount.isZero()) {
      add('SUR002', `${l.name} trigger present, charge is 0`, l.fee.neg());
    }
  }

  const fuel = fuelFor(rates, s.base, s.res, s.das, s.addl);
  if (s.fuel.sub(fuel).abs().gt(TWO_CENTS)) {
    add('SUR003', `fuel billed ${s.fuel}, computed ${fuel}`, s.fuel.sub(fuel));
  }

  const total = s.base.add(s.fuel).add(s.res).add(s.das).add(s.addl).add(s.other);
  if (s.total.sub(total).abs().gt(CENT)) {
    add('SUR004', `total billed ${s.total}, sum of parts ${total}`, s.total.sub(total));
  }

  const ground = lookup(rates.groundDays, String(zone), 'ground_days');
  if (s.service !== 'GROUND') {
    const days = lookup(rates.serviceDays, s.service, 'service_days');
    if (ground <= days) {
      add('SVC001', `${s.service} in zone ${zone}: ground takes ${ground} day(s)`, zero);
    }
  }
  const promised = s.service === 'GROUND' ? ground : lookup(rates.serviceDays, s.service, 'service_days');
  if (BigInt(promised) < s.transitDays) {
    add('SVC002', `promised ${promised} day(s), took ${s.transitDays}`, zero);
  }
  return out;
}

function lookup(table, key, name) {
  if (!Object.hasOwn(table, key)) throw new ValueError(`rates file: no ${name} entry for ${key}`);
  return table[key];
}

// Return every finding, in file order. Mark repeat tracking numbers DUP001.
function audit(shipments, rates, cents) {
  const out = [];
  const seen = new Set();
  for (const s of shipments) {
    out.push(...checkRow(s, rates, cents));
    if (seen.has(s.tracking)) {
      out.push({ tracking: s.tracking, rule: 'DUP001',
        message: 'tracking number seen earlier in the file', impact: s.total.money() });
    }
    seen.add(s.tracking);
  }
  return out;
}

// Return a Map of rule -> { count, impact } for rules that have findings.
function summarize(findings) {
  const out = new Map();
  for (const rule of RULES) {
    const hits = findings.filter((f) => f.rule === rule);
    if (hits.length) {
      out.set(rule, { count: hits.length,
        impact: hits.reduce((sum, f) => sum.add(f.impact), Dec.parse('0.00')) });
    }
  }
  return out;
}

// ---------- input files ----------

// Read a UTF-8 file. A byte that is not UTF-8 is an input error, as in the original.
function readText(path) {
  const bytes = fs.readFileSync(path);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new ValueError(`${path}: file is not valid UTF-8`);
  }
}

function asDec(value, name) {
  if (!(value instanceof Dec)) throw new ValueError(`rates file: bad value for ${name}`);
  return value;
}

function asInt(value, name) {
  if (!(value instanceof Dec)) throw new ValueError(`rates file: bad value for ${name}`);
  const n = value.toNumber();
  if (!Number.isInteger(n)) throw new ValueError(`rates file: bad value for ${name}`);
  return n;
}

function asTable(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValueError(`rates file: bad value for ${name}`);
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = asInt(v, name);
  return out;
}

// Load the rates file. Numbers keep their text, so 4.50 stays an exact decimal.
function loadRates(path) {
  let raw;
  try {
    raw = JSON.parse(readText(path), function revive(_key, value, ctx) {
      return typeof value === 'number' ? Dec.parse(ctx.source) : value;
    });
  } catch (e) {
    if (e instanceof SyntaxError) throw new ValueError(`rates file: bad JSON (${e.message})`);
    throw e;
  }
  const isObject = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
  const missing = RATE_KEYS.find((k) => !isObject || !Object.hasOwn(raw, k));
  if (missing) throw new ValueError(`rates file: missing key ${missing}`);
  if (!Array.isArray(raw.bands_miles) || !Array.isArray(raw.das_dest)) {
    throw new ValueError('rates file: bad value for bands_miles or das_dest');
  }
  return {
    bands: raw.bands_miles.map((v) => asDec(v, 'bands_miles').toNumber()),
    firstZone: asInt(raw.first_zone, 'first_zone'),
    dimDivisor: asDec(raw.dim_divisor, 'dim_divisor'),
    fuelPct: asDec(raw.fuel_pct, 'fuel_pct'),
    residentialUsd: asDec(raw.residential_usd, 'residential_usd'),
    dasUsd: asDec(raw.das_usd, 'das_usd'),
    addlHandlingUsd: asDec(raw.addl_handling_usd, 'addl_handling_usd'),
    addlWeightLb: asDec(raw.addl_weight_lb, 'addl_weight_lb'),
    addlLongestIn: asDec(raw.addl_longest_in, 'addl_longest_in'),
    dasDest: raw.das_dest.map(String),
    groundDays: asTable(raw.ground_days, 'ground_days'),
    serviceDays: asTable(raw.service_days, 'service_days'),
  };
}

// Python's float() accepts these forms. JavaScript's Number() accepts others, so check first.
const FLOAT_RE = /^[+-]?(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?$/;
const SPECIAL_RE = /^[+-]?(?:inf|infinity|nan)$/i;

function parseFloatText(text) {
  const t = text.trim();
  if (SPECIAL_RE.test(t)) return NaN;
  if (!FLOAT_RE.test(t)) throw new ValueError('bad float');
  return Number(t.replace(/_/g, ''));
}

// Return a Map of code -> [lat, lon].
function loadCentroids(path) {
  const { rows } = readDicts(readText(path));
  const cents = new Map();
  rows.forEach((row, i) => {
    try {
      if (row.code === undefined || row.lat === undefined || row.lon === undefined) {
        throw new ValueError('missing field');
      }
      const lat = parseFloatText(row.lat);
      const lon = parseFloatText(row.lon);
      // A row is stored only when both numbers parse; "nan" parses in Python too.
      cents.set(row.code, [lat, lon]);
    } catch (e) {
      if (e instanceof ValueError) throw new ValueError(`centroids file: bad row ${i + 1}`);
      throw e;
    }
  });
  return cents;
}

// ---------- shipment rows ----------

const INT_RE = /^[+-]?\d+(?:_\d+)*$/;

const parsers = {
  text(v) {
    if (!v) throw new ValueError('empty');
    return v;
  },
  dec(v) {
    const d = Dec.parse(v);
    if (!d) throw new ValueError('not a number');
    return d;
  },
  int(v) {
    if (!INT_RE.test(v)) throw new ValueError('not an integer');
    return BigInt(v.replace(/_/g, ''));
  },
  flag(v) {
    if (v !== 'Y' && v !== 'N') throw new ValueError('not Y or N');
    return v === 'Y';
  },
  service(v) {
    if (!SERVICES.includes(v)) throw new ValueError('unknown service');
    return v;
  },
  date(v) {
    const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(v);
    if (!m || (v.includes('-') && !/^\d{4}-\d{2}-\d{2}$/.test(v))) throw new ValueError('bad date');
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(2000, mo - 1, d));
    dt.setUTCFullYear(y);
    if (y < 1 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
      throw new ValueError('bad date');
    }
    return v;
  },
};

// Build a shipment from a CSV row object. A bad field gives SCHEMA002.
function parseRow(raw, n) {
  const get = (name, parse) => {
    try {
      const value = raw[name];
      if (typeof value !== 'string') throw new ValueError('missing');
      return parse(value.trim());
    } catch (e) {
      if (e instanceof ValueError) throw new SchemaError('SCHEMA002', `row ${n} field ${name}`);
      throw e;
    }
  };
  return {
    tracking: get('tracking', parsers.text),
    shipDate: get('ship_date', parsers.date),
    service: get('service', parsers.service),
    origin: get('origin', parsers.text),
    dest: get('dest', parsers.text),
    weight: get('weight_lb', parsers.dec),
    length: get('length_in', parsers.dec),
    width: get('width_in', parsers.dec),
    height: get('height_in', parsers.dec),
    residential: get('residential', parsers.flag),
    billedWeight: get('billed_weight_lb', parsers.dec),
    billedZone: get('billed_zone', parsers.int),
    base: get('base_usd', parsers.dec),
    fuel: get('fuel_usd', parsers.dec),
    res: get('residential_usd', parsers.dec),
    das: get('das_usd', parsers.dec),
    addl: get('addl_handling_usd', parsers.dec),
    other: get('other_usd', parsers.dec),
    total: get('total_usd', parsers.dec),
    transitDays: get('transit_days', parsers.int),
  };
}

// Read and validate a shipments CSV. Row numbers start at 1 (first data row).
function readShipments(path, cents) {
  const { fieldnames, rows } = readDicts(readText(path));
  for (const col of COLUMNS) {
    if (!(fieldnames || []).includes(col)) throw new SchemaError('SCHEMA001', `column ${col}`);
  }
  return rows.map((raw, i) => {
    const s = parseRow(raw, i + 1);
    for (const field of ['origin', 'dest']) {
      if (!cents.has(s[field])) throw new SchemaError('SCHEMA002', `row ${i + 1} field ${field}`);
    }
    return s;
  });
}

module.exports = {
  SERVICES, RULES, COLUMNS, ValueError, SchemaError, milesBetween, zoneForMiles, zoneFor,
  zoneList, actualCeil, dimCeil, expectedWeight, needsAddl, fuelFor, checkRow, audit,
  summarize, loadRates, loadCentroids, parseRow, readShipments,
};
