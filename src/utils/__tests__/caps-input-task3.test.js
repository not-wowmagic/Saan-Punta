import { describe, it, expect } from 'vitest';
import { validateCapInput, formatCap } from '../caps';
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
  });

  it('rounds committed values to two decimals', () => {
    expect(validateCapInput('55.555', MAX_FARE_CAP)).toEqual({ status: 'valid', value: 55.56 });
    expect(validateCapInput('0.004', MAX_FARE_CAP)).toEqual({ status: 'invalid' });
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
});
