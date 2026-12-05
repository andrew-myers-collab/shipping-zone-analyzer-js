'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Dec } = require('../src/decimal');
const { parseCsv, readDicts, toCsv } = require('../src/csv');
const { shares } = require('../src/report');

const d = (t) => Dec.parse(t);

test('Dec keeps the exponent of the input text', () => {
  assert.equal(d('4.50').toString(), '4.50');
  assert.equal(d('45').toString(), '45');
  assert.equal(d('1e2').toString(), '1E+2');
  assert.equal(d('0.0000001').toString(), '1E-7');
  assert.equal(d('1_000.5').toString(), '1000.5');
});

test('Dec.parse rejects text that is not a finite number', () => {
  for (const bad of ['', 'abc', 'NaN', 'inf', '1.2.3', '--1', '1_', '0x10', ' ']) {
    assert.equal(Dec.parse(bad), null, bad);
  }
});

test('Dec arithmetic is exact', () => {
  assert.equal(d('0.1').add(d('0.2')).toString(), '0.3');
  assert.equal(d('1.10').add(d('2.205')).toString(), '3.305');
  assert.equal(d('12').mul(d('0.12')).toString(), '1.44');
  assert.equal(d('1.00').sub(d('3.25')).toString(), '-2.25');
});

test('money rounding is half up, away from zero', () => {
  assert.equal(d('2.345').money().toString(), '2.35');
  assert.equal(d('-2.345').money().toString(), '-2.35');
  assert.equal(d('2.344').money().toString(), '2.34');
  assert.equal(d('7').money().toString(), '7.00');
});

test('toFixed rounds half even like Python format', () => {
  assert.equal(d('2.345').toFixed(2), '2.34');
  assert.equal(d('2.355').toFixed(2), '2.36');
  assert.equal(d('-0.001').toFixed(2), '-0.00');
  assert.equal(d('5').toFixed(1), '5.0');
});

test('divRound divides exactly and rounds half up', () => {
  assert.equal(d('10').divRound(Dec.int(3), 2).toString(), '3.33');
  assert.equal(d('1').divRound(Dec.int(8), 2).toString(), '0.13');
  assert.equal(d('20').divRound(d('6'), 2).toString(), '3.33');
});

test('whole-pound rounding uses integer tenths and ceilings', () => {
  const { actualCeil, dimCeil } = require('../src/core');
  assert.equal(actualCeil(d('12.0')), 12n);
  assert.equal(actualCeil(d('12.1')), 13n);
  assert.equal(actualCeil(d('0.05')), 1n);
  assert.equal(dimCeil(d('11'), d('8'), d('15'), d('139')), 10n);
  assert.equal(dimCeil(d('139'), d('1'), d('1'), d('139')), 1n);
  assert.equal(dimCeil(d('140'), d('1'), d('1'), d('139')), 2n);
});

test('CSV reader follows Python csv rules', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x,y","q""z"\n\nlast,'), [['a', 'b'], ['x,y', 'q"z'], [], ['last', '']]);
  const { fieldnames, rows } = readDicts('﻿a,b\n1\n\n2,3\n');
  assert.deepEqual(fieldnames, ['a', 'b']);
  assert.deepEqual(rows, [{ a: '1', b: undefined }, { a: '2', b: '3' }]);
});

test('CSV writer quotes only when needed', () => {
  assert.equal(toCsv([['a', 'b,c', 'd"e'], [], ['']]), 'a,"b,c","d""e"\n\n""\n');
});

test('shares add to exactly 100.0 and break ties by position', () => {
  assert.deepEqual(shares([Dec.int(1), Dec.int(1), Dec.int(1)]), ['33.4', '33.3', '33.3']);
  assert.deepEqual(shares([Dec.int(0), Dec.int(0)]), ['0.0', '0.0']);
  assert.deepEqual(shares([Dec.int(59), Dec.int(41)]), ['59.0', '41.0']);
  assert.deepEqual(shares([d('10.00'), d('5.25'), d('2.10')]), ['57.6', '30.3', '12.1']);
});
