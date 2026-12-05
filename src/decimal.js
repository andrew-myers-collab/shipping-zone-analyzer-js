'use strict';
// Exact decimal numbers on BigInt. Mirrors the parts of Python's Decimal that the tool needs.
// A value is c * 10^e. The exponent is kept, so "4.50" prints as "4.50".

const pow10 = (n) => 10n ** BigInt(n);
const DIGITS = '\\d+(?:_\\d+)*';
const NUMBER_RE = new RegExp(
  `^([+-])?(?:(${DIGITS})(?:\\.(${DIGITS})?)?|\\.(${DIGITS}))(?:[eE]([+-]?${DIGITS}))?$`);

// Divide two BigInts and round to an integer. mode: 'up' (half away from zero) or 'even'.
function divRound(num, den, mode) {
  if (den < 0n) { num = -num; den = -den; }
  const neg = num < 0n;
  const n = neg ? -num : num;
  let q = n / den;
  const r2 = (n % den) * 2n;
  if (r2 > den || (r2 === den && (mode === 'up' || q % 2n === 1n))) q += 1n;
  return neg ? -q : q;
}

function floorDiv(a, b) {
  const q = a / b;
  return (a % b !== 0n && (a < 0n) !== (b < 0n)) ? q - 1n : q;
}

function ceilDiv(a, b) {
  return -floorDiv(-a, b);
}

class Dec {
  constructor(c, e, negZero = false) {
    this.c = c;
    this.e = e;
    this.negZero = negZero && c === 0n;
  }

  static int(n) { return new Dec(BigInt(n), 0); }

  // Parse text like Python's Decimal(text). Returns null when the text is not a finite number.
  static parse(text) {
    const m = NUMBER_RE.exec(text);
    if (!m) return null;
    const whole = (m[2] || '').replace(/_/g, '');
    const frac = (m[3] || m[4] || '').replace(/_/g, '');
    const exp = m[5] ? Number(m[5].replace(/_/g, '')) : 0;
    const digits = (whole + frac) || '0';
    const neg = m[1] === '-';
    const c = BigInt(digits);
    return new Dec(neg ? -c : c, exp - frac.length, neg);
  }

  sign() { return this.c > 0n ? 1 : this.c < 0n ? -1 : 0; }
  neg() { return new Dec(-this.c, this.e); }
  abs() { return this.c < 0n ? this.neg() : this; }
  isZero() { return this.c === 0n; }

  add(o) {
    const e = Math.min(this.e, o.e);
    return new Dec(this.c * pow10(this.e - e) + o.c * pow10(o.e - e), e);
  }

  sub(o) { return this.add(o.neg()); }
  mul(o) { return new Dec(this.c * o.c, this.e + o.e); }

  cmp(o) {
    const e = Math.min(this.e, o.e);
    const a = this.c * pow10(this.e - e);
    const b = o.c * pow10(o.e - e);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  gt(o) { return this.cmp(o) > 0; }
  lt(o) { return this.cmp(o) < 0; }

  // Round to a given number of decimal places. mode: 'up' or 'even'.
  round(places, mode) {
    const shift = this.e + places;
    if (shift >= 0) return new Dec(this.c * pow10(shift), -places);
    return new Dec(divRound(this.c, pow10(-shift), mode), -places);
  }

  // Money rounding: 2 places, half up.
  money() { return this.round(2, 'up'); }

  // Exact quotient this / o, rounded half up to the given places.
  divRound(o, places) {
    const shift = this.e - o.e + places;
    let num = this.c;
    let den = o.c;
    if (shift >= 0) num *= pow10(shift); else den *= pow10(-shift);
    return new Dec(divRound(num, den, 'up'), -places);
  }

  // Smallest integer (BigInt) not below this / o.
  ceilDiv(o) {
    const shift = this.e - o.e;
    let num = this.c;
    let den = o.c;
    if (shift >= 0) num *= pow10(shift); else den *= pow10(-shift);
    if (den < 0n) { num = -num; den = -den; }
    return ceilDiv(num, den);
  }

  // Round to a whole number, half up. Returns a BigInt.
  toIntegerHalfUp() {
    return this.e >= 0 ? this.c * pow10(this.e) : divRound(this.c, pow10(-this.e), 'up');
  }

  toNumber() { return Number(this.toString()); }

  // Same text as Python's str(Decimal).
  toString() {
    const neg = this.c < 0n || this.negZero;
    const digits = (this.c < 0n ? -this.c : this.c).toString();
    const adjusted = digits.length + this.e - 1;
    let body;
    if (this.e <= 0 && adjusted >= -6) {
      if (this.e === 0) body = digits;
      else if (-this.e >= digits.length) body = '0.' + '0'.repeat(-this.e - digits.length) + digits;
      else body = digits.slice(0, digits.length + this.e) + '.' + digits.slice(digits.length + this.e);
    } else {
      body = digits[0] + (digits.length > 1 ? '.' + digits.slice(1) : '');
      if (adjusted !== 0) body += 'E' + (adjusted > 0 ? '+' : '-') + Math.abs(adjusted);
    }
    return (neg ? '-' : '') + body;
  }

  // Same text as Python's format(Decimal, '.Nf'): half-even rounding, plain notation.
  toFixed(places) {
    const r = this.round(places, 'even');
    const neg = r.c < 0n || (r.c === 0n && (this.c < 0n || this.negZero));
    let digits = (r.c < 0n ? -r.c : r.c).toString();
    if (places > 0) {
      digits = digits.padStart(places + 1, '0');
      digits = digits.slice(0, -places) + '.' + digits.slice(-places);
    }
    return (neg ? '-' : '') + digits;
  }
}

Dec.ZERO = Dec.int(0);

module.exports = { Dec, divRound, floorDiv, ceilDiv, pow10 };
