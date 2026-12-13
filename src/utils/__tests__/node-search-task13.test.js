import { describe, it, expect } from 'vitest';
import { normalizeSearchText, rankNodeOptions } from '../node-search';

const option = (value, label) => ({ value, label });

// Synthetic names only: src/data/routes.json carries no accented node names
// (verified), so diacritic equivalence is exercised here without editing the
// frozen dataset.
const OPTIONS = [
  option('plv', 'Pamantasan ng Lungsod ng Valenzuela (PLV)'),
  option('val_city_hall', 'Valenzuela City Hall'),
  option('monumento', 'Monumento (Caloocan)'),
  option('sm_fairview', 'SM Fairview'),
  option('pena', 'Peña Blanca'),
  option('pena_road', 'Camino de Peña'),
  option('star', '★ Terminal Uno')
];

const labels = (options) => options.map((entry) => entry.label);

describe('normalizeSearchText', () => {
  it('lowercases and strips combining diacritics', () => {
    expect(normalizeSearchText('Peña')).toBe('pena');
    expect(normalizeSearchText('PEÑA')).toBe('pena');
    expect(normalizeSearchText('Café')).toBe('cafe');
  });

  it('collapses surrounding and repeated whitespace', () => {
    expect(normalizeSearchText('  Pamantasan   ng  Lungsod ')).toBe('pamantasan ng lungsod');
  });

  it('keeps characters it does not know instead of dropping them', () => {
    expect(normalizeSearchText('★ Terminal')).toBe('★ terminal');
    expect(normalizeSearchText('José ①')).toBe('jose ①');
  });

  it('is safe for empty and undefined-ish input', () => {
    expect(normalizeSearchText('')).toBe('');
    expect(normalizeSearchText(undefined)).toBe('');
    expect(normalizeSearchText(null)).toBe('');
  });
});

describe('rankNodeOptions', () => {
  it('returns every option in dataset order for an empty query', () => {
    expect(rankNodeOptions(OPTIONS, '')).toEqual(OPTIONS);
    expect(rankNodeOptions(OPTIONS, '   ')).toEqual(OPTIONS);
  });

  it('matches case- and diacritic-insensitively (accented query)', () => {
    expect(labels(rankNodeOptions(OPTIONS, 'PEÑA'))).toEqual(['Peña Blanca', 'Camino de Peña']);
    expect(labels(rankNodeOptions(OPTIONS, 'pena'))).toEqual(['Peña Blanca', 'Camino de Peña']);
  });

  it('ranks exact, then prefix, then word-start, then substring', () => {
    expect(labels(rankNodeOptions(OPTIONS, 'valenzuela'))).toEqual([
      'Valenzuela City Hall',
      'Pamantasan ng Lungsod ng Valenzuela (PLV)'
    ]);
  });

  it('ranks an exact normalized match first', () => {
    const options = [option('a', 'Terminal'), option('b', 'Terminal Uno'), option('c', 'Old Terminal Road')];
    expect(labels(rankNodeOptions(options, 'terminal'))).toEqual([
      'Terminal',
      'Terminal Uno',
      'Old Terminal Road'
    ]);
  });

  it('treats a match after a space or punctuation as word-start', () => {
    const options = [
      option('a', 'Malanday Terminal'),
      option('b', 'Old Malanday Road'),
      option('c', 'Malanday')
    ];
    expect(labels(rankNodeOptions(options, 'malanday'))).toEqual([
      'Malanday',
      'Malanday Terminal',
      'Old Malanday Road'
    ]);
  });

  it('keeps dataset order inside a tier (stable tiebreak)', () => {
    const options = [option('a', 'Fairview One'), option('b', 'Fairview Two'), option('c', 'Fairview Three')];
    expect(labels(rankNodeOptions(options, 'fair'))).toEqual([
      'Fairview One',
      'Fairview Two',
      'Fairview Three'
    ]);
  });

  it('returns [] when nothing matches, including a lone punctuation query', () => {
    expect(rankNodeOptions(OPTIONS, 'zzz')).toEqual([]);
    expect(rankNodeOptions(OPTIONS, '★★')).toEqual([]);
  });

  it('does not mutate the input array', () => {
    const input = [...OPTIONS];
    rankNodeOptions(input, 'valenzuela');
    expect(input).toEqual(OPTIONS);
  });
});
