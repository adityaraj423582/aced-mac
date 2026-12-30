import { describe, expect, test } from 'vitest';
import { reserve, settle } from './metering';
describe('session allowance arithmetic (not distributed enforcement)', () => {
  test('reserves only existing allowance', () => {
    expect(reserve(900, 600)).toBe(300);
    expect(() => reserve(900, 901)).toThrow();
  });
  test('settles without rounding every heartbeat up to a minute', () => {
    expect(settle(900, 100, 161)).toEqual({ charged: 61, refund: 839 });
  });
  test('never charges beyond the admitted reservation', () => {
    expect(settle(900, 100, 5000)).toEqual({ charged: 900, refund: 0 });
  });
  test.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects bad inputs %s',
    (bad) => {
      expect(() => reserve(bad, 1)).toThrow();
      expect(() => settle(900, 100, bad)).toThrow();
    },
  );
  test('refuses clock rollback and zero reservations', () => {
    expect(() => settle(900, 100, 99)).toThrow();
    expect(() => reserve(900, 0)).toThrow();
  });
  test('conserves reservation for every elapsed second', () => {
    for (let elapsed = 0; elapsed < 1000; elapsed++) {
      const { charged, refund } = settle(900, 100, 100 + elapsed);
      expect(charged + refund).toBe(900);
      expect(charged).toBeGreaterThanOrEqual(0);
      expect(refund).toBeGreaterThanOrEqual(0);
    }
  });
});
