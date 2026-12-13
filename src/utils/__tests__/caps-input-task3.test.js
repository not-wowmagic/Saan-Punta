import { describe, it, expect } from 'vitest';
import { validateCapInput, formatCap, normalizeCap, parseCapParam } from '../caps';
import { MAX_FARE_CAP, MAX_WALK_CAP } from '../caps';

describe('cap input validation (PR-12 slice 3)', () => {
  it('treats empty/blank text as "no cap"', () => {
    expect(validateCapInput('', MAX_FARE_CAP)).toEqual({ status: 'empty' });
    expect(validateCapInput('   ', MAX_FARE_CAP)).toEqual({ status: 'empty' });
  });

  it('accepts positive numbers, including decimals and exponent text', () => {
    expect(validateCapInput('50', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 50 });
    expect(validateCapInput('55.5', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 55.5 });
    expect(validateCapInput(' 2.25 ', MAX_WALK_CAP)).toEqual({ status: 'valid', value: 2.25 });
    expect(validateCapInput('1e3', MAX_WALK_CAP)).toEqual({ status: 'valid', value: 1000 });
    expect(validateCapInput('50.', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 50 });
  });

  it('rounds committed values to two decimals', () => {
    expect(validateCapInput('55.555', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 55.56 });
    expect(validateCapInput('0.004', MAX_FARE_CAP)).toEqual({ status: 'invalid' });
  });

  it('accepts thousands separators because the error guidance prints them', () => {
    expect(validateCapInput('50,000', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 50000 });
    expect(validateCapInput('100,000', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 100000 });
    expect(validateCapInput('50,000.5', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 50000.5 });
    for (const malformed of ['1,2,3', '1,5', '50,0000', ',500', '50,']) {
      expect(validateCapInput(malformed, MAX_FARE_CAP)).toEqual({ status: 'invalid' });
    }
  });

  it('rejects zero, negatives, text and values over the bound', () => {
    for (const text of ['0', '-1', 'abc', '5x', '.', 'NaN', 'Infinity', String(MAX_FARE_CAP + 1)]) {
      expect(validateCapInput(text, MAX_FARE_CAP)).toEqual({ status: 'invalid' });
    }
    expect(validateCapInput(String(MAX_WALK_CAP + 0.01), MAX_WALK_CAP)).toEqual({ status: 'invalid' });
    expect(validateCapInput('0.001', MAX_FARE_CAP)).toEqual({ status: 'invalid' });
  });

  it('formats a stored cap as plain decimal text, or empty when unset', () => {
    expect(formatCap(50)).toBe('50');
    expect(formatCap(1.5)).toBe('1.5');
    expect(formatCap(undefined)).toBe('');
  });

  it('normalizes every layer to the same two-decimal, positive domain', () => {
    expect(normalizeCap(12.345, MAX_FARE_CAP)).toBe(12.35);
    expect(normalizeCap(0.004, MAX_FARE_CAP)).toBeUndefined();
    expect(normalizeCap(0, MAX_FARE_CAP)).toBeUndefined();
    expect(normalizeCap(MAX_FARE_CAP + 0.01, MAX_FARE_CAP)).toBeUndefined();
    expect(parseCapParam('12.345', MAX_FARE_CAP)).toBe(12.35);
    expect(parseCapParam('0.004', MAX_FARE_CAP)).toBeUndefined();
    expect(parseCapParam('12,5', MAX_FARE_CAP)).toBeUndefined();
  });

  it('keeps the URL wire format plain decimal only', () => {
    expect(parseCapParam('12', MAX_FARE_CAP)).toBe(12);
    expect(parseCapParam('12.5', MAX_FARE_CAP)).toBe(12.5);
    for (const bad of ['+12.5', '1e3', '0x10', '12,5', '.5', '12.', ' 12 .5 ']) {
      expect(parseCapParam(bad, MAX_FARE_CAP)).toBeUndefined();
    }
  });
});
