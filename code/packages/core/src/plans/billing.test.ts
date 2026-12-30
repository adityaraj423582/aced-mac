import { afterEach, expect, test, vi } from 'vitest';
import {
  OFFER,
  OWN_KEYS_PACK,
  PurchaseTracker,
  dollarPrice,
  packPrice,
  parseCheckoutRequest,
  PACKS,
  SESSION_PACKS,
  USAGE_PACKS,
  YEAR_PACKS,
} from './billing';
afterEach(() => vi.useRealTimers());
test('packs have stable versioned INR prices', () => {
  expect(PACKS.map((p) => [p.seconds, p.razorpay.amount, p.razorpay.currency])).toEqual([
    [36000, 99900, 'INR'],
    [90000, 239900, 'INR'],
  ]);
});
test('the New Year offer starts and ends by itself, and only for the plans', () => {
  const prices = (at: string) =>
    [...SESSION_PACKS, ...USAGE_PACKS, ...PACKS, OWN_KEYS_PACK].map((pack) => {
      const { amount, was } = packPrice(pack, Date.parse(at) / 1000);
      return was === undefined ? amount : [amount, was];
    });
  const usual = [99900, 239900, 99900, 239900, 99900, 239900, 10000];
  const plans = [
    [30000, 99900],
    [100000, 239900],
  ];
  const offered = [...plans, ...plans, 99900, 239900, 10000];
  expect(prices('2026-12-21T23:59:59+05:30')).toEqual(usual);
  expect(prices('2026-12-22T00:00:00+05:30')).toEqual(offered);
  expect(prices('2027-01-15T23:59:59+05:30')).toEqual(offered);
  expect(prices('2027-01-16T00:00:00+05:30')).toEqual(usual);
  // An offer is a lower price for a pack that is on sale.
  const onSale = [...SESSION_PACKS, ...YEAR_PACKS, ...USAGE_PACKS];
  for (const [id, amount] of Object.entries(OFFER.amounts))
    expect(amount).toBeLessThan(onSale.find((pack) => pack.id === id)!.razorpay.amount);
});
test('whatever the app sells has a dollar price, which is on offer for as long as the other', () => {
  const at = (day: string) => Date.parse(`${day}T12:00:00+05:30`) / 1000;
  const prices = (now: number) =>
    [...USAGE_PACKS, OWN_KEYS_PACK].map((pack) => dollarPrice(pack, now));
  expect(prices(at('2026-12-29'))).toEqual([
    { amount: 300, currency: 'USD', was: 1000 },
    { amount: 1000, currency: 'USD', was: 2000 },
    { amount: 100, currency: 'USD' },
  ]);
  expect(prices(at('2027-01-20')).map((price) => price?.amount)).toEqual([1000, 2000, 100]);
  expect(dollarPrice(SESSION_PACKS[0], at('2026-12-29'))).toBeUndefined();
});
test('a year is twelve months of interviews for what ten cost, with the offer and without it', () => {
  YEAR_PACKS.forEach((year, index) => {
    const month = SESSION_PACKS[index]!;
    expect([year.name, year.sessions, year.validityDays]).toEqual([
      month.name,
      month.sessions * 12,
      365,
    ]);
    for (const at of [OFFER.from, OFFER.until])
      expect(packPrice(year, at).amount).toBe(packPrice(month, at).amount * 10);
  });
});
test('purchase confirms once and stops polling after payment', async () => {
  vi.useFakeTimers();
  const tracker = new PurchaseTracker(),
    report = vi.fn(),
    check = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  tracker.start(check, report);
  await vi.advanceTimersByTimeAsync(180000);
  expect(report.mock.calls.flat()).toEqual(['waiting', 'paid']);
  expect(check).toHaveBeenCalledTimes(2);
});
test('a payment made after some minutes is seen within ten seconds', async () => {
  vi.useFakeTimers();
  let paid = false;
  const tracker = new PurchaseTracker(),
    report = vi.fn();
  tracker.start(async () => paid, report);
  await vi.advanceTimersByTimeAsync(247000);
  paid = true;
  await vi.advanceTimersByTimeAsync(10000);
  expect(report.mock.calls.flat()).toEqual(['waiting', 'paid']);
});
test('network failures back off and end within a quarter of an hour with manual refresh state', async () => {
  vi.useFakeTimers();
  const tracker = new PurchaseTracker(),
    report = vi.fn(),
    check = vi.fn().mockRejectedValue(new Error('offline'));
  tracker.start(check, report);
  await vi.advanceTimersByTimeAsync(180000);
  expect(report.mock.calls.flat()).toEqual(['waiting']);
  expect(check.mock.calls.length).toBeLessThanOrEqual(11);
  await vi.advanceTimersByTimeAsync(720000);
  expect(report.mock.calls.flat()).toEqual(['waiting', 'not-seen']);
  const count = check.mock.calls.length;
  expect(count).toBeLessThanOrEqual(36);
  await vi.advanceTimersByTimeAsync(180000);
  expect(check.mock.calls.length).toBe(count);
});
test('sign-out, switching mode, or starting interview cancels in-flight purchase updates', async () => {
  vi.useFakeTimers();
  let finish!: (paid: boolean) => void;
  const tracker = new PurchaseTracker(),
    report = vi.fn();
  tracker.start(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    report,
  );
  tracker.cancel();
  finish(true);
  await vi.advanceTimersByTimeAsync(180000);
  expect(report.mock.calls.flat()).toEqual(['waiting']);
});
test('a new purchase supersedes an old delayed response', async () => {
  vi.useFakeTimers();
  let finish!: (paid: boolean) => void;
  const tracker = new PurchaseTracker(),
    first = vi.fn(),
    second = vi.fn();
  tracker.start(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    first,
  );
  tracker.start(async () => false, second);
  finish(true);
  await vi.advanceTimersByTimeAsync(900000);
  expect(first.mock.calls.flat()).toEqual(['waiting']);
  expect(second.mock.calls.flat()).toEqual(['waiting', 'not-seen']);
});
test('desktop checkout accepts what the app sells: the two plans and the own keys', () => {
  const request = 'a1B2c3D4e5F6g7H8-_';
  for (const plan of [...USAGE_PACKS, OWN_KEYS_PACK])
    expect(parseCheckoutRequest(plan.id, 'razorpay', request)).toEqual({
      plan: plan.id,
      provider: 'razorpay',
      request,
      currency: 'INR',
    });
  expect(parseCheckoutRequest('pro-usage-v3', 'razorpay', request, 'USD')?.currency).toBe('USD');
  expect(parseCheckoutRequest('pro-usage-v3', 'razorpay', request, 'EUR')).toBeNull();
  for (const [plan, provider, id] of [
    ['enterprise-v9', 'razorpay', request],
    ['starter-sessions-v2', 'razorpay', request],
    ['starter-usage-v3', 'paypal', request],
    ['starter-usage-v3', 'razorpay', 'short'],
    ['starter-usage-v3', 'razorpay', 'has spaces in it ok?'],
    [42, 'razorpay', request],
  ] as const)
    expect(parseCheckoutRequest(plan, provider, id)).toBeNull();
});
