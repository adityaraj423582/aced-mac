import { expect, it } from 'vitest';
import { loudness } from './ear';

/** A tone this loud, in decibels below full scale. */
const tone = (level: number) =>
  Int16Array.from(
    { length: 1600 },
    (_, at) => Math.sin(at / 5) * 32767 * Math.SQRT2 * 10 ** (level / 20),
  );

it('hears nothing in silence, and in no sound at all', () => {
  expect(loudness(new Int16Array(1600))).toBe(0);
  expect(loudness(new Int16Array(0))).toBe(0);
  expect(loudness(tone(-60))).toBe(0);
});
it('rises with the voice, and stays within its bars', () => {
  const levels = [-48, -36, -24].map((level) => loudness(tone(level)));
  expect(levels).toEqual([...levels].sort((a, b) => a - b));
  expect(levels[0]).toBeGreaterThan(0.05);
  expect(levels[2]).toBeLessThan(1);
  expect(loudness(tone(-6))).toBe(1);
});
