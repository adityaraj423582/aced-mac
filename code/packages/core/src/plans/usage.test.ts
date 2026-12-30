import { expect, test } from 'vitest';
import { USAGE_PACKS, usageSeconds, type UsagePlan } from './billing';
import { usagePercent } from './usage';

const shown = (plan: UsagePlan, minutes: number[], extra = 0) => {
  const total = usageSeconds(plan) + extra * 60;
  return minutes.map((used) => usagePercent(plan, total - used * 60, total));
};

test('one purchase holds 100 minutes of Starter or 400 of Pro, for 30 days', () => {
  expect(USAGE_PACKS.map((pack) => [pack.name, pack.seconds / 60, pack.validityDays])).toEqual([
    ['Starter', 100, 30],
    ['Pro', 400, 30],
  ]);
});
test('the bar shows the numbers that were chosen for it', () => {
  expect(shown('starter', [0, 50, 70, 100])).toEqual([0, 30, 50, 100]);
  expect(shown('pro', [0, 100, 200, 300, 400])).toEqual([0, 25, 50, 75, 100]);
});
test('between them it grows steadily, and it is full only when nothing is left', () => {
  expect(shown('starter', [25, 60, 85, 99.9])).toEqual([15, 40, 75, 99]);
  expect(shown('pro', [40, 160, 260, 399.9])).toEqual([10, 40, 65, 99]);
  for (const plan of ['starter', 'pro'] as const) {
    const minutes = Array.from({ length: usageSeconds(plan) / 60 + 1 }, (_, used) => used);
    const bar = shown(plan, minutes);
    expect(bar).toEqual([...bar].sort((a, b) => a - b));
  }
});
test('what is left from the purchase before stretches the bar, and it keeps its shape', () => {
  expect(shown('starter', [0, 60, 84, 120], 20)).toEqual([0, 30, 50, 100]);
});
test('a bar never falls outside its frame, whatever the numbers say', () => {
  expect(usagePercent('pro', 25_000, 24_000)).toBe(0);
  expect(usagePercent('pro', -5, 24_000)).toBe(100);
  expect(usagePercent('pro', 0, 0)).toBe(100);
});
