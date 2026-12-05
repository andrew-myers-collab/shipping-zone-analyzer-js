'use strict';
// One test for each rule that fires and one for each rule that stays quiet.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/core');
const { RATES, CENTROIDS } = require('./helpers');

const rates = core.loadRates(RATES);
const cents = core.loadCentroids(CENTROIDS);

const CLEAN = {
  tracking: 'DEMO-1001', ship_date: '2026-10-05', service: 'GROUND', origin: 'H00', dest: 'D04',
  weight_lb: '12.4', length_in: '14', width_in: '10', height_in: '8', residential: 'N',
  billed_weight_lb: '13', billed_zone: '4', base_usd: '11.80', fuel_usd: '1.42',
  residential_usd: '0.00', das_usd: '0.00', addl_handling_usd: '0.00', other_usd: '0.00',
  total_usd: '13.22', transit_days: '3',
};

const findings = (over = {}) => core.checkRow(core.parseRow({ ...CLEAN, ...over }, 1), rates, cents);
const ids = (over) => findings(over).map((f) => f.rule);

test('a clean row has no findings', () => assert.deepEqual(ids(), []));

test('ZONE001 fires on a wrong billed zone', () => {
  const f = findings({ billed_zone: '6' });
  assert.deepEqual(f.map((x) => x.rule), ['ZONE001']);
  assert.equal(f[0].message, 'billed zone 6, computed 4');
  assert.equal(f[0].impact.toString(), '0.00');
});

test('WT001 fires when under-billed, WT002 when over-billed', () => {
  assert.deepEqual(ids({ billed_weight_lb: '12' }), ['WT001']);
  assert.deepEqual(ids({ billed_weight_lb: '14' }), ['WT002']);
  assert.equal(findings({ billed_weight_lb: '12' })[0].message, 'billed 12 lb, expected 13 (under-billed)');
  assert.equal(findings({ billed_weight_lb: '14' })[0].message, 'billed 14 lb, expected 13 (over-billed)');
});

test('billed weight uses the larger of actual and dimensional weight', () => {
  // 34 x 38 x 15 = 19380 cubic inches, divided by 139 gives 139.4, so 140 lb.
  const f = ids({ weight_lb: '3.6', length_in: '34', width_in: '38', height_in: '15', billed_weight_lb: '4' });
  assert.deepEqual(f, ['WT001']);
});

test('SUR001 fires for a surcharge with no trigger and reports the amount', () => {
  const f = findings({ residential_usd: '4.50', fuel_usd: '1.95', total_usd: '18.25' });
  assert.deepEqual(f.map((x) => x.rule), ['SUR001']);
  assert.equal(f[0].message, 'residential 4.50 billed with no trigger');
  assert.equal(f[0].impact.toString(), '4.50');
});

test('SUR001 stays quiet when the trigger is present', () => {
  const over = { residential: 'Y', residential_usd: '4.50', fuel_usd: '1.95', total_usd: '18.25' };
  assert.deepEqual(ids(over), []);
});

test('SUR002 fires for a trigger with a zero charge and gives a negative impact', () => {
  const f = findings({ residential: 'Y' });
  assert.deepEqual(f.map((x) => x.rule), ['SUR002']);
  assert.equal(f[0].message, 'residential trigger present, charge is 0');
  assert.equal(f[0].impact.toString(), '-4.50');
});

test('SUR002 fires for DAS and for additional handling', () => {
  assert.ok(ids({ dest: 'D05', billed_zone: '5' }).includes('SUR002'));
  assert.ok(ids({ weight_lb: '60', billed_weight_lb: '60' }).includes('SUR002'));
  assert.ok(ids({ length_in: '49', billed_weight_lb: '13' }).includes('SUR002'));
});

test('SUR003 fires above 0.02 and stays quiet at 0.02', () => {
  assert.deepEqual(ids({ fuel_usd: '1.45', total_usd: '13.25' }), ['SUR003']);
  assert.deepEqual(ids({ fuel_usd: '1.44', total_usd: '13.24' }), []);
  assert.equal(findings({ fuel_usd: '1.45', total_usd: '13.25' })[0].message, 'fuel billed 1.45, computed 1.42');
});

test('SUR004 fires above 0.01 and stays quiet at 0.01', () => {
  const f = findings({ total_usd: '13.30' });
  assert.deepEqual(f.map((x) => x.rule), ['SUR004']);
  assert.equal(f[0].message, 'total billed 13.30, sum of parts 13.22');
  assert.equal(f[0].impact.toString(), '0.08');
  assert.deepEqual(ids({ total_usd: '13.23' }), []);
});

test('DUP001 marks the later row and uses its total', () => {
  const rows = [core.parseRow(CLEAN, 1), core.parseRow({ ...CLEAN, total_usd: '13.22' }, 2)];
  const f = core.audit(rows, rates, cents);
  assert.deepEqual(f.map((x) => x.rule), ['DUP001']);
  assert.equal(f[0].impact.toString(), '13.22');
  assert.equal(f[0].message, 'tracking number seen earlier in the file');
});

test('SVC001 fires when ground is as fast as the faster service', () => {
  const f = findings({ service: 'EXPRESS2', dest: 'D02', billed_zone: '2', transit_days: '2' });
  assert.deepEqual(f.map((x) => x.rule), ['SVC001']);
  assert.equal(f[0].message, 'EXPRESS2 in zone 2: ground takes 1 day(s)');
});

test('SVC001 stays quiet when the faster service is faster', () => {
  assert.deepEqual(ids({ service: 'EXPRESS2', transit_days: '2' }), []);
});

test('SVC002 fires when transit exceeds the days promised', () => {
  const f = findings({ transit_days: '4' });
  assert.deepEqual(f.map((x) => x.rule), ['SVC002']);
  assert.equal(f[0].message, 'promised 3 day(s), took 4');
});

test('findings keep the order of the rules inside one row', () => {
  const over = { billed_zone: '9', billed_weight_lb: '10', fuel_usd: '9.00', total_usd: '99.00', transit_days: '9' };
  assert.deepEqual(ids(over), ['ZONE001', 'WT001', 'SUR003', 'SUR004', 'SVC002']);
});

test('summarize gives counts and impacts in rule order', () => {
  const sur = { residential_usd: '4.50', fuel_usd: '1.95', total_usd: '18.25' };
  const rows = [core.parseRow({ ...CLEAN, ...sur }, 1),
    core.parseRow({ ...CLEAN, tracking: 'DEMO-1002', billed_zone: '3' }, 2)];
  const s = core.summarize(core.audit(rows, rates, cents));
  assert.deepEqual([...s.keys()], ['ZONE001', 'SUR001']);
  assert.equal(s.get('SUR001').impact.toString(), '4.50');
});

test('zone bands: a distance on the edge stays in the lower zone', () => {
  assert.equal(core.zoneForMiles(150, rates), 2);
  assert.equal(core.zoneForMiles(150.01, rates), 3);
  assert.equal(core.zoneForMiles(2400.5, rates), 9);
  assert.equal(core.zoneForMiles(0, rates), 2);
});

test('haversine gives about 69 miles for one degree of latitude', () => {
  const miles = core.milesBetween([40, -90], [39, -90]);
  assert.ok(Math.abs(miles - 69.098) < 0.01, String(miles));
});
