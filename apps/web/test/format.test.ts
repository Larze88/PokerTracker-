import { describe, expect, it } from 'vitest';
import { centsToInput, formatBucket, formatEuro, formatMinutes, parseEuro } from '../src/format';

describe('Euro-Eingabe', () => {
  it.each([
    ['12,50', 1250],
    ['12.5', 1250],
    ['1.234,56', 123456],
    ['1.000', 100000],
    ['-3', -300],
    ['0,05', 5],
    ['  7 € ', 700],
    ['', null],
    ['abc', null],
    ['1,234', null],
  ])('%s → %s', (input, cents) => {
    expect(parseEuro(input)).toBe(cents);
  });
  it('Rundreise Cent → Text → Cent', () => {
    for (const c of [0, 5, 100, 1250, -1999, 123456]) expect(parseEuro(centsToInput(c))).toBe(c);
  });
});

describe('Darstellung', () => {
  it('formatiert Euro, Dauer und Zeitabschnitte deutsch', () => {
    expect(formatEuro(123456).replace(/\s/g, ' ')).toBe('1.234,56 €');
    expect(formatEuro(-500, { signed: true }).replace(/\s/g, ' ')).toBe('-5,00 €');
    expect(formatMinutes(135)).toBe('2:15 h');
    expect(formatBucket('2026-11')).toBe('Nov 26');
    expect(formatBucket('2026-W05')).toBe('KW 05/26');
  });
});

import { niceTicks } from '../src/components/charts';
describe('Diagrammachsen', () => {
  it.each([
    [0, 4450],
    [-1234, 0],
    [-500, 98765],
    [0, 0],
    [3, 3],
  ])('Achse %i..%i umfasst alle Werte', (min, max) => {
    const t = niceTicks(min, max);
    expect(t[0]).toBeLessThanOrEqual(min);
    expect(t.at(-1)).toBeGreaterThanOrEqual(max);
    expect(t.length).toBeLessThan(12);
  });
});
