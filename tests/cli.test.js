'use strict';
// Input tests, option tests and the demo test. Each checks the documented exit code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, SAMPLES, COMMON, RATES, CENTROIDS, run, tmpDir } = require('./helpers');

const SHIPMENTS = path.join(SAMPLES, 'shipments.csv');

test('audit on the sample exits 1 and prints the finding count', () => {
  const r = run(['audit', SHIPMENTS, ...COMMON]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /\n37 findings\n$/);
});

test('audit matches the planted counts in samples/expected.json', () => {
  const expected = JSON.parse(fs.readFileSync(path.join(SAMPLES, 'expected.json'), 'utf8'));
  const r = run(['audit', SHIPMENTS, ...COMMON]);
  for (const [rule, { count, impact_usd: impact }] of Object.entries(expected.rules)) {
    const m = new RegExp(`^${rule}\\s+(\\d+)\\s+impact (-?)\\$(\\S+)$`, 'm').exec(r.stdout);
    assert.ok(m, rule);
    assert.equal(Number(m[1]), count);
    assert.equal(`${m[2]}${m[3]}`, impact);
  }
});

test('report exits 0 and writes three CSV files', () => {
  const dir = path.join(tmpDir(), 'nested', 'csv');
  const r = run(['report', SHIPMENTS, ...COMMON, '--csv-dir', dir]);
  assert.equal(r.code, 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['services.csv', 'surcharges.csv', 'zones.csv']);
  assert.match(fs.readFileSync(path.join(dir, 'services.csv'), 'utf8'), /\n\nzone,GROUND,EXPRESS2,OVERNIGHT\n/);
});

test('report drops duplicate tracking numbers', () => {
  const r = run(['report', SHIPMENTS, ...COMMON]);
  const total = r.stdout.split('\n').slice(2, 10).reduce((n, line) => n + Number(line.trim().split(/\s+/)[1]), 0);
  assert.equal(total, 598);
});

test('zone prints miles and zone', () => {
  const r = run(['zone', 'H00', 'D04', ...COMMON]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^H00 D04  miles \d+\.\d  zone \d\n$/);
});

test('options may be abbreviated and written with an equals sign', () => {
  const r = run(['zone', 'H00', 'D04', `--rate=${RATES}`, '--cent', CENTROIDS]);
  assert.equal(r.code, 0);
});

test('zone with an unknown code exits 2', () => {
  const r = run(['zone', 'H00', 'NOPE', ...COMMON]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown code NOPE/);
});

test('missing shipments file exits 2', () => {
  assert.equal(run(['audit', path.join(tmpDir(), 'none.csv'), ...COMMON]).code, 2);
});

test('missing rates file exits 2', () => {
  assert.equal(run(['audit', SHIPMENTS, '--rates', path.join(tmpDir(), 'none.json'), '--centroids', CENTROIDS]).code, 2);
});

test('bad JSON in the rates file exits 2', () => {
  const file = path.join(tmpDir(), 'rates.json');
  fs.writeFileSync(file, '{not json');
  assert.equal(run(['zone', 'H00', 'D04', '--rates', file, '--centroids', CENTROIDS]).code, 2);
});

test('empty shipments file exits 2 with SCHEMA001', () => {
  const file = path.join(tmpDir(), 's.csv');
  fs.writeFileSync(file, '');
  const r = run(['audit', file, ...COMMON]);
  assert.equal(r.code, 2);
  assert.equal(r.stderr, 'SCHEMA001 column tracking\n');
});

test('a file that is not UTF-8 exits 2', () => {
  const file = path.join(tmpDir(), 's.csv');
  fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0x41, 0x80]));
  assert.equal(run(['audit', file, ...COMMON]).code, 2);
});

test('missing --rates exits 2', () => {
  assert.equal(run(['audit', SHIPMENTS, '--centroids', CENTROIDS]).code, 2);
});

test('missing positional argument exits 2', () => {
  assert.equal(run(['audit', ...COMMON]).code, 2);
  assert.equal(run(['zone', 'H00', ...COMMON]).code, 2);
});

test('extra argument, unknown option, unknown command and no command exit 2', () => {
  assert.equal(run(['audit', SHIPMENTS, 'extra', ...COMMON]).code, 2);
  assert.equal(run(['audit', SHIPMENTS, '--bogus', 'x', ...COMMON]).code, 2);
  assert.equal(run(['frobnicate']).code, 2);
  assert.equal(run([]).code, 2);
  assert.equal(run(['audit', SHIPMENTS, ...COMMON, '--findings']).code, 2);
});

test('--help exits 0', () => {
  assert.equal(run(['--help']).code, 0);
  assert.equal(run(['audit', '-h']).code, 0);
});

test('audit --findings writes a CSV with LF line ends', () => {
  const file = path.join(tmpDir(), 'f.csv');
  run(['audit', SHIPMENTS, ...COMMON, '--findings', file]);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.split('\n')[0], 'tracking,rule,message,impact_usd');
  assert.equal(text.includes('\r'), false);
  assert.equal(text.split('\n').length, 39);
});

test('demo exits 0 and prints the summary line', () => {
  const r = run(['demo']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /37 findings\n/);
  assert.match(r.stdout, /demo ok: audit exit 1 \(expected\), report exit 0\n$/);
});

test('demo runs from the command line with exit 0', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'cli.js'), 'demo'], { cwd: tmpDir(), encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /demo ok/);
});

test('the command line exits 1 for audit findings', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'cli.js'), 'audit', SHIPMENTS, ...COMMON], { encoding: 'utf8' });
  assert.equal(r.status, 1);
});
