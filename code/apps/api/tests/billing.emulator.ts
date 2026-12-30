import { nextMonth } from '../src/payments/renewals';
import { beforeAll, afterAll, expect, test, vi } from 'vitest';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, where, limit, setDoc } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';
import { createHmac, randomUUID } from 'node:crypto';
import { Billing } from '../src/payments/billing';
import { Ledger } from '../src/interviews/ledger';
import { hash } from '../src/interviews/lease';
import {
  gateway,
  paymentEvent,
  RefusedError,
  verifyPaymentSignature,
  type PaymentEvent,
  type PaymentGateway,
  type PaymentLink,
  type PaymentOrder,
} from '../src/payments/payments';
import {
  OFFER,
  PACKS,
  SESSION_PACKS,
  YEAR_PACKS,
  type CheckoutResult,
  type ManagedAccount,
} from '@aced/core';
const app = initializeApp({ projectId: 'demo-aced' }, 'billing-tests'),
  db = getFirestore(app),
  auth = getAuth(app);
const base = 'http://127.0.0.1:5001/demo-aced/us-east4';
let rules: RulesTestEnvironment;
beforeAll(async () => {
  rules = await initializeTestEnvironment({
    projectId: 'demo-aced',
    firestore: {
      host: '127.0.0.1',
      port: 8788,
      rules: await readFile('apps/api/firestore.rules', 'utf8'),
    },
  });
  await db.doc('config/pilot').set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
});
afterAll(async () => {
  await rules.cleanup();
});
async function setup() {
  let now = 1700000000;
  const user = { uid: randomUUID(), email: 'billing@example.test', verified: true };
  const ledger = new Ledger(
    db,
    () => 'fixture-signing-secret',
    () => now,
  );
  await ledger.account(user);
  /** Razorpay's side of it: its pages, by order. */
  const pages = new Map<string, PaymentLink>();
  const checkout = vi.fn<PaymentGateway['checkout']>(async (id) => {
    const page = { url: `https://rzp.io/i/${id}`, providerId: `plink_${id}` };
    pages.set(id, { ...page, state: 'open' });
    return page;
  });
  const look = vi.fn(async (id: string) => pages.get(id) ?? null);
  /** How often Razorpay was asked about an order. `catchUp` asks about those of other tests too. */
  const asked = (id: string) => look.mock.calls.filter(([order]) => order === id).length;
  const cancel = vi.fn(async (id: string) => {
    const page = pages.get(id)!;
    if (page.state === 'open') page.state = 'over';
    return page;
  });
  const told: string[] = [];
  const billing = new Billing(
    db,
    () => ({ checkout, look, cancel }),
    () => now,
    (name) => told.push(name),
  );
  const orderOf = async (id: string) => (await db.doc(`orders/${id}`).get()).data() as PaymentOrder;
  /** The buyer pays on the page. Whether Razorpay's message about it arrives is up to the test. */
  const payOn = async (id: string) => {
    const { amount, currency } = await orderOf(id);
    const payment = { paymentId: `pay_${randomUUID()}`, amount, currency, at: now };
    Object.assign(pages.get(id)!, { state: 'paid', payment });
    const { providerId } = pages.get(id)!;
    return {
      ...payment,
      eventId: randomUUID(),
      provider: 'razorpay' as const,
      kind: 'paid' as const,
      orderId: id,
      providerId,
    };
  };
  const buy = async (plan = 'starter-v1') => {
    const result = await billing.checkout(user.uid, plan, randomUUID());
    const order = (await db.doc(`orders/${result.orderId}`).get()).data()!;
    const paid: PaymentEvent = {
      eventId: randomUUID(),
      provider: 'razorpay',
      paymentId: randomUUID(),
      orderId: result.orderId,
      kind: 'paid',
      amount: order.amount,
      currency: order.currency,
      at: now,
      providerId: order.providerId,
    };
    await billing.event(paid, paid.eventId);
    return paid;
  };
  return {
    user,
    ledger,
    billing,
    checkout,
    look,
    asked,
    cancel,
    pages,
    told,
    orderOf,
    payOn,
    buy,
    tick: (s: number) => {
      now += s;
    },
    balance: async () => (await db.doc(`balances/${user.uid}`).get()).data()!,
  };
}
test('the same choice gets the same page, at the price of the server, and another one a new page', async () => {
  const { billing, user, checkout, cancel, orderOf } = await setup();
  const id = randomUUID(),
    first = await billing.checkout(user.uid, 'starter-v1', id);
  expect(await billing.checkout(user.uid, 'starter-v1', id)).toEqual(first);
  expect(await billing.checkout(user.uid, 'starter-v1', randomUUID())).toEqual(first);
  expect(checkout).toHaveBeenCalledTimes(1);
  expect((await db.doc(`orders/${first.orderId}`).get()).data()).toMatchObject({
    amount: 99900,
    currency: 'INR',
    seconds: 36000,
  });
  await expect(billing.checkout(user.uid, 'cheap', randomUUID())).rejects.toMatchObject({
    status: 400,
  });
  // Another plan at once: the first page is called off, so that nobody pays for both.
  const other = await billing.checkout(user.uid, 'pro-v1', randomUUID());
  expect(other.orderId).not.toBe(first.orderId);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(await orderOf(first.orderId)).toMatchObject({ status: 'cancelled' });
  expect(await billing.checkout(user.uid, 'pro-v1', randomUUID())).toEqual(other);
  // And back again, even with the number of the first click.
  const back = await billing.checkout(user.uid, 'starter-v1', id);
  expect([first.orderId, other.orderId]).not.toContain(back.orderId);
  const listed = await billing.orders(user.uid);
  expect(listed.map((order) => [order.id, order.status])).toEqual([[back.orderId, 'pending']]);
});
test('a payment whose message got lost is found by asking, and is credited once', async () => {
  const { billing, user, balance, asked, orderOf, payOn, tick, told } = await setup();
  const { orderId } = await billing.checkout(user.uid, 'starter-v1', randomUUID());
  const status = async () => (await billing.orders(user.uid))[0]!.status;
  expect(await status()).toBe('pending');
  // Asked at every look of the app, Razorpay would hear from it every two seconds.
  expect(asked(orderId)).toBe(0);
  tick(15);
  expect(await status()).toBe('pending');
  expect(await status()).toBe('pending');
  expect(asked(orderId)).toBe(1);
  const message = await payOn(orderId);
  tick(15);
  expect(await status()).toBe('paid');
  expect(await balance()).toMatchObject({ paidSeconds: 36000 });
  expect(told).toEqual(['payment-found']);
  expect(await orderOf(orderId)).toMatchObject({ paymentId: message.paymentId });
  expect(await orderOf(orderId)).not.toHaveProperty('lookAt');
  // The message comes after all.
  await billing.event(message, message.eventId);
  tick(3600);
  await billing.catchUp();
  expect(await status()).toBe('paid');
  expect(await balance()).toMatchObject({ paidSeconds: 36000 });
  expect(asked(orderId)).toBe(2);
});
test('with ACED closed the payment is found within a minute, and an unpaid order is let go', async () => {
  const buyer = await setup();
  const { orderId } = await buyer.billing.checkout(buyer.user.uid, 'own-keys-v1', randomUUID());
  await buyer.payOn(orderId);
  buyer.tick(60);
  await buyer.billing.catchUp();
  expect((await buyer.ledger.account(buyer.user)).ownKeys).toBe('paid');

  const visitor = await setup();
  const left = await visitor.billing.checkout(visitor.user.uid, 'starter-v1', randomUUID());
  let soon = 0;
  for (let minute = 0; minute < 90; minute++) {
    visitor.tick(60);
    if (minute === 60) visitor.pages.get(left.orderId)!.state = 'over';
    await visitor.billing.catchUp();
    if (minute === 5) soon = visitor.asked(left.orderId);
  }
  expect(soon).toBe(6);
  expect(visitor.asked(left.orderId)).toBeLessThan(40);
  expect(await visitor.orderOf(left.orderId)).toMatchObject({ status: 'expired' });
  expect(await visitor.orderOf(left.orderId)).not.toHaveProperty('lookAt');
});
test('whoever has just paid is not sent to pay again, for the same plan or for another', async () => {
  for (const next of ['starter-v1', 'pro-v1']) {
    const { billing, user, balance, checkout, payOn } = await setup();
    const { orderId } = await billing.checkout(user.uid, 'starter-v1', randomUUID());
    await payOn(orderId);
    await expect(billing.checkout(user.uid, next, randomUUID())).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('Your payment has arrived'),
    });
    expect(await balance()).toMatchObject({ paidSeconds: 36000 });
    expect(checkout).toHaveBeenCalledTimes(1);
    // Asked for once more, it is a purchase of its own.
    await billing.checkout(user.uid, next, randomUUID());
    expect(checkout).toHaveBeenCalledTimes(2);
  }
});
test('paid in the very moment it was called off, a page still counts', async () => {
  const { billing, user, balance, cancel, pages, payOn, tick } = await setup();
  await billing.checkout(user.uid, 'starter-v1', randomUUID());
  cancel.mockImplementationOnce(async (id) => {
    await payOn(id);
    return pages.get(id)!;
  });
  await expect(billing.checkout(user.uid, 'pro-v1', randomUUID())).rejects.toMatchObject({
    status: 409,
  });
  expect(await balance()).toMatchObject({ paidSeconds: 36000 });
  // Called off, and paid all the same: Razorpay's message comes later.
  const second = await billing.checkout(user.uid, 'starter-v1', randomUUID());
  await billing.checkout(user.uid, 'pro-v1', randomUUID());
  const message = await payOn(second.orderId);
  tick(30);
  await billing.event(message, message.eventId);
  expect(await balance()).toMatchObject({ paidSeconds: 72000 });
});
test('a page that was made although the answer got lost is found, not made twice', async () => {
  const { billing, user, checkout, pages, orderOf } = await setup();
  const made = checkout.getMockImplementation()!;
  checkout.mockImplementationOnce(async (id, order) => {
    await made(id, order);
    throw new Error('The operation was aborted due to timeout');
  });
  const click = () => billing.checkout(user.uid, 'starter-v1', randomUUID());
  await expect(click()).rejects.toMatchObject({
    status: 502,
    message: expect.stringContaining('Nothing was charged'),
  });
  const [id] = pages.keys();
  expect(await click()).toEqual({ orderId: id, url: `https://rzp.io/i/${id}` });
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(await orderOf(id!)).toMatchObject({ status: 'pending', providerId: `plink_${id}` });
  // Nothing had been made: then it is made now, for the same order.
  const other = await setup();
  other.checkout.mockRejectedValueOnce(new Error('fetch failed'));
  const again = () => other.billing.checkout(other.user.uid, 'starter-v1', randomUUID());
  await expect(again()).rejects.toMatchObject({ status: 502 });
  const { orderId } = await again();
  expect(other.checkout.mock.calls.map(([order]) => order)).toEqual([orderId, orderId]);
});
test('while Razorpay does not answer, the open page still works and no order is lost', async () => {
  const { billing, user, look, pages, payOn, tick, told, balance } = await setup();
  const first = await billing.checkout(user.uid, 'starter-v1', randomUUID());
  look.mockRejectedValue(new Error('fetch failed'));
  tick(20);
  expect((await billing.orders(user.uid))[0]).toMatchObject({ status: 'pending' });
  expect(await billing.checkout(user.uid, 'starter-v1', randomUUID())).toEqual(first);
  await expect(billing.checkout(user.uid, 'pro-v1', randomUUID())).rejects.toMatchObject({
    status: 502,
  });
  await payOn(first.orderId);
  // Out of reach for hours, and the page long closed.
  for (let hour = 0; hour < 5; hour++) {
    tick(3600);
    await billing.catchUp();
  }
  expect(new Set(told)).toEqual(new Set(['payment-look-failed']));
  look.mockReset();
  look.mockImplementation(async (id: string) => pages.get(id) ?? null);
  tick(3600);
  await billing.catchUp();
  expect(await balance()).toMatchObject({ paidSeconds: 36000 });
});
test('buyers abroad pay the dollar price, and a refusal of it is said as it is', async () => {
  const { billing, user, checkout, cancel, orderOf, payOn, balance, tick } = await setup();
  const buy = (plan: string, currency?: 'USD') =>
    billing.checkout(user.uid, plan, randomUUID(), false, currency);
  const cents = async (plan: string) => {
    const { amount, currency } = await orderOf((await buy(plan, 'USD')).orderId);
    return [amount, currency];
  };
  expect(await cents('starter-usage-v3')).toEqual([1000, 'USD']);
  expect(await cents('own-keys-v1')).toEqual([100, 'USD']);
  tick(OFFER.from - 1700000000);
  expect(await cents('pro-usage-v3')).toEqual([1000, 'USD']);
  await expect(buy('starter-v1', 'USD')).rejects.toMatchObject({ status: 400 });
  // The same plan in rupees is another page.
  const { orderId: rupees } = await buy('pro-usage-v3');
  expect(await orderOf(rupees)).toMatchObject({ amount: 100000, currency: 'INR' });
  expect(cancel).toHaveBeenCalledTimes(1);
  const { orderId } = await buy('starter-usage-v3', 'USD');
  expect(await orderOf(orderId)).toMatchObject({ amount: 300, currency: 'USD' });
  const message = await payOn(orderId);
  await expect(billing.event({ ...message, currency: 'INR' }, 'other')).rejects.toThrow('currency');
  await billing.event(message, message.eventId);
  expect(await balance()).toMatchObject({ paidSeconds: 6000 });

  checkout.mockRejectedValueOnce(new RefusedError(502, 'Razorpay refused (400)'));
  await expect(buy('pro-usage-v3', 'USD')).rejects.toMatchObject({
    message: expect.stringContaining('Payment in dollars is not possible right now'),
  });
  // What was refused or called off is not in the list. The first two were just never paid.
  const states = (await billing.orders(user.uid)).map(({ status }) => status);
  expect(states).toEqual(['paid', 'expired', 'expired']);
  await buy('pro-usage-v3');
});
test('a server with one kind of keys leaves the orders of the other kind alone', async () => {
  const { billing, user, look, tick, orderOf } = await setup();
  const real = await billing.checkout(user.uid, 'starter-usage-v3', randomUUID(), true);
  tick(60);
  await billing.orders(user.uid);
  await billing.catchUp();
  expect(look).not.toHaveBeenCalled();
  expect(await orderOf(real.orderId)).toMatchObject({ status: 'pending' });
});
test('an order takes the offer price while the offer runs, and pays out the full pack', async () => {
  const { billing, user, balance, buy, tick } = await setup();
  tick(OFFER.from - 1700000000);
  const paid = await buy('starter-sessions-v2');
  expect(paid).toMatchObject({ amount: 30000, currency: 'INR' });
  expect(await balance()).toMatchObject({ paidSessions: 10 });
  // Someone who opened checkout in the last minute keeps that price until the order expires.
  tick(OFFER.until - OFFER.from - 60);
  const last = await billing.checkout(user.uid, 'pro-sessions-v2', randomUUID());
  tick(120);
  expect(await billing.checkout(user.uid, 'pro-sessions-v2', randomUUID())).toEqual(last);
  expect((await db.doc(`orders/${last.orderId}`).get()).data()).toMatchObject({ amount: 100000 });
  tick(3600);
  const usual = await billing.checkout(user.uid, 'pro-sessions-v2', randomUUID());
  expect((await db.doc(`orders/${usual.orderId}`).get()).data()).toMatchObject({ amount: 239900 });
});
test('concurrent checkouts admit a single provider creation', async () => {
  const { billing, user, checkout } = await setup();
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => billing.checkout(user.uid, 'starter-v1', randomUUID())),
  );
  expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
  expect(checkout).toHaveBeenCalledTimes(1);
  expect((await billing.orders(user.uid)).length).toBe(1);
});
test('Razorpay test and live deliveries can credit only orders in their own mode', async () => {
  const { billing, user, balance } = await setup();
  const requestId = randomUUID();
  const sandbox = await billing.checkout(user.uid, 'starter-v1', requestId);
  const live = await billing.checkout(user.uid, 'starter-usage-v3', requestId, true);
  expect(sandbox.orderId).not.toBe(live.orderId);
  expect(await billing.checkout(user.uid, 'starter-usage-v3', requestId, true)).toEqual(live);

  const paid: PaymentEvent = {
    eventId: randomUUID(),
    paymentId: randomUUID(),
    provider: 'razorpay',
    kind: 'paid',
    amount: 99900,
    currency: 'INR',
    at: 1700000000,
  };
  const sandboxPayment = {
    ...paid,
    orderId: sandbox.orderId,
    providerId: `plink_${sandbox.orderId}`,
  };
  const livePayment = { ...paid, orderId: live.orderId, providerId: `plink_${live.orderId}` };
  await expect(billing.event(sandboxPayment, 'sandbox', true)).rejects.toThrow(
    'Payment mode mismatch',
  );
  await expect(billing.event(livePayment, 'live')).rejects.toThrow('Payment mode mismatch');
  expect((await balance()).paidSeconds ?? 0).toBe(0);
  await billing.event(sandboxPayment, 'sandbox');
  await billing.event(livePayment, 'live', true);
  await billing.event(livePayment, 'live', true);
  expect(await balance()).toMatchObject({ paidSeconds: 42000, usageTotal: 42000 });
});
test('live payments sell the two plans and the own keys, and nothing from before', async () => {
  const { billing, user } = await setup();
  for (const plan of [...SESSION_PACKS, ...YEAR_PACKS, ...PACKS])
    await expect(billing.checkout(user.uid, plan.id, randomUUID(), true)).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Update ACED'),
    });
  for (const [plan, name, amount, says] of [
    ['starter-usage-v3', 'Starter', 99900, 'Aced Starter, valid 30 days'],
    ['pro-usage-v3', 'Pro', 239900, 'Aced Pro, valid 30 days'],
    ['own-keys-v1', 'Your own keys', 10000, 'Aced with your own keys: one payment, no end date'],
  ] as const) {
    const buyer = await setup();
    const { orderId } = await buyer.billing.checkout(buyer.user.uid, plan, randomUUID(), true);
    const order = (await db.doc(`orders/${orderId}`).get()).data() as PaymentOrder;
    expect(order).toMatchObject({ planId: plan, name, amount, currency: 'INR' });
    // What the buyer reads names the plan and how long it lasts, and no minutes.
    const sent = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ id: 'plink_1', short_url: 'https://rzp.io/i/1' }));
    try {
      const config = { razorpayId: '', razorpaySecret: '', base, fake: true, live: false };
      await gateway(config).checkout(orderId, order);
      expect(JSON.parse(String(sent.mock.calls[0]![1]!.body)).description).toBe(says);
    } finally {
      sent.mockRestore();
    }
  }
});
test('a new purchase starts the usage bar anew, with what was left on top', async () => {
  const { buy, ledger, user, balance, tick } = await setup();
  await db.doc(`balances/${user.uid}`).update({ trialSeconds: 0 });
  const use = async (seconds: number) => {
    const s = await ledger.begin(user, randomUUID(), user.uid);
    for (let gone = 60, beat = 1; gone < seconds; gone += 60) {
      tick(60);
      await ledger.heartbeat(user.uid, s.sessionId, beat++);
    }
    tick(60);
    return s.sessionId;
  };
  const percent = async () => (await ledger.account(user)).usage?.percent;
  await buy('starter-usage-v3');
  expect(await balance()).toMatchObject({ paidSeconds: 6000, usageTotal: 6000 });
  await ledger.end(user.uid, await use(3000));
  expect(await percent()).toBe(30);
  await buy('starter-usage-v3');
  expect(await balance()).toMatchObject({ paidSeconds: 9000, usageTotal: 9000 });
  expect(await percent()).toBe(0);
  // Bought while an interview has all of it set aside: that share counts as still there.
  const running = await use(900);
  expect(await percent()).toBe(0);
  await buy('pro-usage-v3');
  expect(await balance()).toMatchObject({ usageTotal: 33000 });
  expect(await percent()).toBe(0);
  await ledger.end(user.uid, running);
  expect(await balance()).toMatchObject({ paidSeconds: 32100, reservedPaid: 0 });
  expect(await percent()).toBe(3);
});
test('own keys are paid for once, next to a plan, and the right goes back with the money', async () => {
  const { billing, buy, ledger, user, balance } = await setup();
  const keys = async () => {
    const { ownKeys, tier, plan, flagged } = await ledger.account(user);
    return { ownKeys, tier, plan, flagged };
  };
  const before = await balance();
  // An open order for a plan is no obstacle.
  await billing.checkout(user.uid, 'pro-usage-v3', randomUUID());
  expect((await keys()).ownKeys).toBe('due');
  const paid = await buy('own-keys-v1');
  await billing.event({ ...paid, eventId: randomUUID() }, 'the same payment again');
  expect(await keys()).toEqual({ ownKeys: 'paid', tier: 'trial', plan: null, flagged: false });
  expect(await balance()).toEqual(before);
  await expect(billing.checkout(user.uid, 'own-keys-v1', randomUUID())).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining('already paid'),
  });
  const refund = { ...paid, kind: 'refund' as const, refundId: 'rfnd_own_keys' };
  await billing.event({ ...refund, eventId: randomUUID() }, 'refund');
  expect(await keys()).toEqual({ ownKeys: 'due', tier: 'trial', plan: null, flagged: false });
  const again = await buy('own-keys-v1');
  expect((await keys()).ownKeys).toBe('paid');
  // The first payment went back long ago. If its bank still asks, the second one stays good.
  await billing.event({ ...paid, eventId: randomUUID(), kind: 'dispute' }, 'late dispute');
  expect(await keys()).toMatchObject({ ownKeys: 'paid', flagged: true });
  await billing.event({ ...again, eventId: randomUUID(), kind: 'dispute' }, 'dispute');
  expect(await keys()).toMatchObject({ ownKeys: 'due', flagged: true });
  // A refund that is heard of before its payment.
  const other = await setup();
  const order = await other.billing.checkout(other.user.uid, 'own-keys-v1', randomUUID());
  const late = { ...paid, orderId: order.orderId, providerId: `plink_${order.orderId}` };
  const event = { ...late, paymentId: randomUUID(), refundId: 'rfnd_early' };
  await other.billing.event({ ...event, eventId: randomUUID(), kind: 'refund' }, 'early');
  await other.billing.event({ ...event, eventId: randomUUID() }, 'late');
  expect((await other.ledger.account(other.user)).ownKeys).toBe('due');
});
test.each([
  { plan: 'starter-sessions-v2', amount: 99900, sessions: 10 },
  { plan: 'pro-sessions-v2', amount: 239900, sessions: 25 },
  { plan: 'starter-year-v1', amount: 999000, sessions: 120 },
  { plan: 'pro-year-v1', amount: 2399000, sessions: 300 },
])(
  '$plan from before still credits what it promised and caps interviews at one hour',
  async ({ plan, amount, sessions }) => {
    const { billing, ledger, user, balance, tick } = await setup();
    const payment = await billing.checkout(user.uid, plan, randomUUID());
    expect((await db.doc(`orders/${payment.orderId}`).get()).data()).toMatchObject({
      planId: plan,
      amount,
      sessions,
      currency: 'INR',
    });
    const event: PaymentEvent = {
      eventId: randomUUID(),
      paymentId: randomUUID(),
      provider: 'razorpay',
      orderId: payment.orderId,
      providerId: `plink_${payment.orderId}`,
      kind: 'paid',
      amount,
      currency: 'INR',
      at: ledger.now(),
    };
    await expect(billing.event({ ...event, amount: amount - 1 }, 'wrong price')).rejects.toThrow(
      'Order payment mismatch',
    );
    await billing.event(event, 'session pack payment');
    await billing.event(event, 'session pack payment');
    // A recording covered by the free trial returns the reserved pack interview.
    const trial = await ledger.begin(user, randomUUID(), 'session-pack-test');
    expect(trial.reservedSeconds).toBe(3600);
    await ledger.grant(user.uid, trial.sessionId, randomUUID(), 'session-pack-test');
    tick(60);
    await ledger.end(user.uid, trial.sessionId);
    expect(await balance()).toMatchObject({ trialSeconds: 1740, paidSessions: sessions });

    // A few leftover seconds will not cut the next interview short.
    await db.doc(`balances/${user.uid}`).update({ trialSeconds: 30 });
    const request = randomUUID();
    const paid = await ledger.begin(user, request, 'session-pack-test');
    expect(paid.maxEnd - ledger.now()).toBe(3600);
    expect((await ledger.begin(user, request, 'session-pack-test')).sessionId).toBe(paid.sessionId);
    expect(await balance()).toMatchObject({ trialSeconds: 0, paidSessions: sessions - 1 });
    await ledger.grant(user.uid, paid.sessionId, randomUUID(), 'session-pack-test');
    tick(60);
    await ledger.end(user.uid, paid.sessionId);
    await ledger.end(user.uid, paid.sessionId);
    expect(await balance()).toMatchObject({ trialSeconds: 0, paidSessions: sessions - 1 });

    await billing.event(
      { ...event, eventId: randomUUID(), kind: 'refund', refundId: 'rfnd_session_pack' },
      'refund',
    );
    expect(await balance()).toMatchObject({ paidSeconds: 0, paidSessions: 0 });
  },
);
test('Practice, Summary and failed starts do not use up a paid interview; real interviews do', async () => {
  const { billing, ledger, user, balance, tick } = await setup();
  const order = await billing.checkout(user.uid, 'starter-sessions-v2', randomUUID());
  const paid: PaymentEvent = {
    eventId: randomUUID(),
    paymentId: randomUUID(),
    provider: 'razorpay',
    orderId: order.orderId,
    providerId: `plink_${order.orderId}`,
    kind: 'paid',
    amount: 99900,
    currency: 'INR',
    at: ledger.now(),
  };
  await billing.event(paid, 'unstarted pack payment');
  await db.doc(`balances/${user.uid}`).update({ trialSeconds: 0 });
  const ip = 'unstarted-test';
  /** Starts an admission and checks it reserved a full paid hour, leaving `left` interviews. */
  const admit = async (left: number) => {
    const s = await ledger.begin(user, randomUUID(), ip);
    expect(s.maxEnd - ledger.now()).toBe(3600);
    expect(await balance()).toMatchObject({ trialSeconds: 0, paidSessions: left });
    return s.sessionId;
  };
  // Practice or Summary: one answer, ended at once.
  let sid = await admit(9);
  await ledger.request(user.uid, sid, randomUUID(), 'answer', 1000);
  tick(20);
  await ledger.end(user.uid, sid);
  expect(await balance()).toMatchObject({ trialSeconds: 0, paidSessions: 10 });
  // The app quit after Start, before transcription began: the reaper settles the expired lease.
  sid = await admit(9);
  tick(200);
  expect(await ledger.reap()).toBeGreaterThanOrEqual(1);
  expect((await db.doc(`sessions/${sid}`).get()).data()).toMatchObject({ chargedSeconds: 90 });
  expect(await balance()).toMatchObject({ paidSessions: 10, reservedSeconds: 0 });
  // The transcriber issued no token, so the grant is taken back: given back.
  sid = await admit(9);
  const failed = randomUUID();
  await ledger.grant(user.uid, sid, failed, ip);
  await ledger.ungrant(user.uid, sid, failed);
  tick(10);
  await ledger.end(user.uid, sid);
  expect((await balance()).paidSessions).toBe(10);
  // The same, but Stop came first: it goes back once the transcriber has failed, and only once.
  sid = await admit(9);
  const slow = randomUUID();
  await ledger.grant(user.uid, sid, slow, ip);
  tick(10);
  await ledger.end(user.uid, sid);
  expect((await balance()).paidSessions).toBe(9);
  await ledger.ungrant(user.uid, sid, slow);
  await ledger.ungrant(user.uid, sid, slow);
  expect(await balance()).toMatchObject({ paidSessions: 10, remainingSeconds: 36_000 });
  expect((await ledger.account(user)).paidSessions).toBe(10);
  // Two answers without transcription is more than Practice or Summary: counted.
  sid = await admit(9);
  const first = randomUUID();
  await ledger.request(user.uid, sid, first, 'answer', 1000);
  await ledger.finishRequest(sid, first, { input: 10, output: 10, costMicro: 5 }, 'complete');
  await ledger.request(user.uid, sid, randomUUID(), 'answer', 1000);
  tick(5);
  await ledger.end(user.uid, sid);
  expect((await balance()).paidSessions).toBe(9);
  // Kept open past the grace without transcription: counted.
  sid = await admit(8);
  for (const sequence of [1, 2, 3]) {
    tick(60);
    await ledger.heartbeat(user.uid, sid, sequence);
  }
  tick(10);
  await ledger.end(user.uid, sid);
  expect((await balance()).paidSessions).toBe(8);
  // A run of Practice questions does not lock out the interview that follows.
  for (let i = 0; i < 12; i++) {
    sid = await admit(7);
    tick(5);
    await ledger.end(user.uid, sid);
  }
  // Transcription started: counted however short.
  sid = await admit(7);
  await ledger.grant(user.uid, sid, randomUUID(), ip);
  tick(5);
  await ledger.end(user.uid, sid);
  expect(await balance()).toMatchObject({ trialSeconds: 0, paidSessions: 7 });
});
test('duplicate events and distinct paid events never double-credit', async () => {
  const { buy, billing, balance, ledger, user } = await setup();
  const event = await buy();
  await Promise.all([
    billing.event(event, event.eventId),
    billing.event({ ...event, eventId: randomUUID() }, 'other-digest'),
  ]);
  expect(await balance()).toMatchObject({
    paidSeconds: 36000,
    trialSeconds: 1800,
    remainingSeconds: 37800,
  });
  expect(await ledger.account(user)).toMatchObject({
    tier: 'paid',
    provider: 'razorpay',
    plan: 'starter-v1',
    billingRevision: 1,
  });
  await expect(billing.event(event, 'tampered')).rejects.toMatchObject({ status: 400 });
});
test('trial is consumed before paid time and settlement is idempotent', async () => {
  const { buy, ledger, user, tick, balance } = await setup();
  await buy();
  await db.doc(`balances/${user.uid}`).update({ trialSeconds: 40, remainingSeconds: 36040 });
  const session = await ledger.begin(user, randomUUID(), user.uid);
  tick(70);
  await ledger.end(user.uid, session.sessionId);
  await ledger.end(user.uid, session.sessionId);
  expect(await balance()).toMatchObject({
    trialSeconds: 0,
    paidSeconds: 35970,
    remainingSeconds: 35970,
    reservedSeconds: 0,
  });
});
test('a session shorter than the remaining trial consumes no paid time', async () => {
  const { buy, ledger, user, tick, balance } = await setup();
  await buy();
  const session = await ledger.begin(user, randomUUID(), user.uid);
  tick(30);
  await ledger.end(user.uid, session.sessionId);
  expect(await balance()).toMatchObject({ trialSeconds: 1770, paidSeconds: 36000 });
});
test('later pack extends unexpired hours; expired hours do not roll into a new purchase', async () => {
  const { buy, ledger, user, tick, balance } = await setup();
  const first = await buy();
  tick(86400);
  const second = await buy('pro-v1');
  expect((await ledger.account(user)).periodEnd).toBe(second.at + 30 * 86400);
  expect((await balance()).paidSeconds).toBe(126000);
  expect(second.at).toBe(first.at + 86400);
  tick(31 * 86400);
  expect((await ledger.account(user)).paidSeconds).toBe(0);
  await buy();
  expect((await balance()).paidSeconds).toBe(36000);
});
test('an ended plan names its last day on the next Start, while an unspent trial remains usable', async () => {
  const { buy, tick, ledger, user } = await setup();
  await buy('pro-usage-v3');
  tick(31 * 86400);
  expect(await ledger.account(user)).toMatchObject({ locked: true, usage: null });
  const trial = await ledger.begin(user, randomUUID(), user.uid);
  expect(trial).toMatchObject({ reservedSeconds: 1800, trial: true });
  await ledger.end(user.uid, trial.sessionId);
  await db.doc(`balances/${user.uid}`).update({ trialSeconds: 0, remainingSeconds: 0 });
  await expect(ledger.begin(user, randomUUID(), user.uid)).rejects.toMatchObject({
    status: 402,
    message: 'Your plan ended on 2023-12-14. Get it again to go on.',
  });
});
test('refund floors paid balance, keeps trial, flags account and blocks admission and purchases', async () => {
  const { buy, billing, balance, ledger, user } = await setup();
  const paid = await buy();
  await db.doc(`balances/${user.uid}`).update({ paidSeconds: 100, remainingSeconds: 1900 });
  const refund = { ...paid, eventId: randomUUID(), kind: 'refund' as const, refundId: 'rfnd_full' };
  await billing.event(refund, refund.eventId);
  await billing.event(refund, refund.eventId);
  expect(await balance()).toMatchObject({
    trialSeconds: 1800,
    paidSeconds: 0,
    remainingSeconds: 1800,
  });
  expect((await ledger.account(user)).flagged).toBe(true);
  await expect(ledger.begin(user, randomUUID(), user.uid)).rejects.toThrow(/refund|chargeback/);
  await expect(billing.checkout(user.uid, 'starter-v1', randomUUID())).rejects.toMatchObject({
    status: 403,
  });
});
test('refund during an admitted interview cannot resurrect revoked reserved credit', async () => {
  const { buy, billing, ledger, user, tick, balance } = await setup();
  const paid = await buy();
  const session = await ledger.begin(user, randomUUID(), user.uid);
  await billing.event(
    { ...paid, eventId: randomUUID(), kind: 'refund', refundId: 'rfnd_full' },
    'refund',
  );
  tick(20);
  await ledger.heartbeat(user.uid, session.sessionId, 1);
  await ledger.end(user.uid, session.sessionId);
  expect(await balance()).toMatchObject({ paidSeconds: 0, trialSeconds: 1780 });
});
test('settling an old admitted session cannot restore expired hours after a new pack', async () => {
  const { buy, tick, ledger, user, balance } = await setup();
  await buy();
  tick(30 * 86400 - 10);
  const session = await ledger.begin(user, randomUUID(), user.uid);
  tick(20);
  await buy();
  await ledger.end(user.uid, session.sessionId);
  expect(await balance()).toMatchObject({ paidSeconds: 36000, trialSeconds: 1780 });
});
test('refund delivered before paid event prevents credit and flags account', async () => {
  const { user, billing, ledger, balance } = await setup();
  const order = await billing.checkout(user.uid, 'starter-v1', randomUUID());
  const data = (await db.doc(`orders/${order.orderId}`).get()).data()!;
  const event: PaymentEvent = {
    eventId: randomUUID(),
    provider: 'razorpay',
    paymentId: randomUUID(),
    kind: 'refund',
    amount: data.amount,
    currency: data.currency,
    at: ledger.now(),
    refundId: 'rfnd_early',
  };
  await billing.event(event, 'early');
  await billing.event(
    {
      ...event,
      eventId: randomUUID(),
      orderId: order.orderId,
      providerId: data.providerId,
      kind: 'paid',
    },
    'late',
  );
  expect((await balance()).paidSeconds).toBe(0);
  expect((await ledger.account(user)).flagged).toBe(true);
});
test('Razorpay distinct refund deliveries deduplicate by refund id, partial refunds deduct proportionally', async () => {
  const { buy, billing, balance } = await setup();
  const paid = await buy();
  const event = {
    ...paid,
    kind: 'refund' as const,
    amount: 49950,
    refundId: 'rfnd_partial',
    eventId: randomUUID(),
  };
  await billing.event(event, 'partial');
  await billing.event({ ...event, eventId: randomUUID() }, 'same-refund-new-event');
  expect((await balance()).paidSeconds).toBe(18000);
  await billing.event({ ...event, refundId: 'rfnd_final', eventId: randomUUID() }, 'final');
  expect((await balance()).paidSeconds).toBe(0);
});
test('chargebacks revoke entire pack and cannot be undone by paid event replay', async () => {
  const { buy, billing, ledger, user, balance } = await setup();
  const paid = await buy();
  await billing.event({ ...paid, eventId: randomUUID(), kind: 'dispute', amount: 100 }, 'dispute');
  await billing.event({ ...paid, eventId: randomUUID() }, 'paid-again');
  expect((await balance()).paidSeconds).toBe(0);
  expect((await ledger.account(user)).flagged).toBe(true);
});
test('order amount, currency and provider payment binding are checked before credit', async () => {
  const { buy, billing } = await setup();
  const event = await buy();
  for (const change of [
    { amount: 1 },
    { currency: 'USD' },
    { providerId: 'plink_other' },
    { paymentId: 'pay_other' },
  ])
    await expect(
      billing.event({ ...event, ...change, eventId: randomUUID() }, randomUUID()),
    ).rejects.toMatchObject({ status: 400 });
});
test('orders are owner-readable, query-isolated and server-write only', async () => {
  const { user, buy, billing } = await setup();
  await buy();
  const order = (await billing.orders(user.uid))[0]!;
  const owner = rules.authenticatedContext(user.uid).firestore(),
    other = rules.authenticatedContext('other').firestore();
  await assertSucceeds(getDoc(doc(owner, `orders/${order.id}`)));
  await assertFails(getDoc(doc(other, `orders/${order.id}`)));
  await assertFails(getDoc(doc(rules.unauthenticatedContext().firestore(), `orders/${order.id}`)));
  await assertFails(setDoc(doc(owner, `orders/${order.id}`), { status: 'paid' }));
  await assertFails(getDocs(collection(owner, 'orders')));
  await assertSucceeds(
    getDocs(query(collection(owner, 'orders'), where('uid', '==', user.uid), limit(20))),
  );
  await assertFails(getDoc(doc(owner, `billingCustomers/${user.uid}`)));
});
test('account deletion purges billing docs and delayed payment cannot resurrect allowance', async () => {
  const { user, ledger, billing, buy } = await setup();
  const event = await buy();
  await ledger.deleteData(user.uid);
  expect(await billing.orders(user.uid)).toEqual([]);
  expect((await db.doc(`billingCustomers/${user.uid}`).get()).exists).toBe(false);
  await billing.event({ ...event, eventId: randomUUID() }, 'post-deletion');
  expect((await db.doc(`balances/${user.uid}`).get()).exists).toBe(false);
});
async function post(name: string, body: unknown, token?: string) {
  return fetch(`${base}/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}
async function login(verified = true) {
  const user = await auth.createUser({
    email: `${randomUUID()}@example.test`,
    password: 'fixture-password-123',
    emailVerified: verified,
  });
  const response = await fetch(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: user.email,
        password: 'fixture-password-123',
        returnSecureToken: true,
      }),
    },
  );
  return { user, token: ((await response.json()) as { idToken: string }).idToken };
}
async function sendWebhook(body: unknown, eventId: string, tamper = false) {
  const raw = JSON.stringify(body);
  const signed = createHmac('sha256', 'emulator_razorpay_webhook_fixture')
    .update(raw)
    .digest('hex');
  return fetch(`${base}/razorpayWebhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': tamper ? '0'.repeat(64) : signed,
      'x-razorpay-event-id': eventId,
    },
    body: raw,
  });
}
test('HTTP checkout rejects anonymous, unverified, and client-provided amounts', async () => {
  const body = { planId: 'starter-v1', provider: 'razorpay', requestId: randomUUID() };
  expect((await post('createCheckout', body)).status).toBe(401);
  const { token } = await login(false);
  expect((await post('createCheckout', body, token)).status).toBe(403);
  expect((await post('createCheckout', { ...body, amount: 1 }, token)).status).toBe(400);
  expect((await post('createCheckout', { ...body, provider: 'paypal' }, token)).status).toBe(400);
});
test('HTTP Razorpay checkout → signed fixture → account → paid admission → refund', async () => {
  const { user, token } = await login();
  const request = { planId: 'starter-v1', provider: 'razorpay', requestId: randomUUID() };
  const response = await post('createCheckout', request, token);
  expect(response.status).toBe(200);
  const checkout = (await response.json()) as CheckoutResult;
  expect(await (await post('createCheckout', request, token)).json()).toEqual(checkout);
  const order = (await db.doc(`orders/${checkout.orderId}`).get()).data()!;
  const paid = JSON.parse(await readFile('apps/api/tests/fixtures/razorpay-paid.json', 'utf8'));
  const paymentId = `razorpay_pay_${randomUUID()}`,
    eventId = randomUUID(),
    now = Math.floor(Date.now() / 1000);
  paid.created_at = now;
  Object.assign(paid.payload.payment_link.entity, {
    id: order.providerId,
    reference_id: checkout.orderId,
  });
  paid.payload.payment.entity.id = paymentId;
  expect((await sendWebhook(paid, eventId, true)).status).toBe(400);
  for (let i = 0; i < 2; i++) expect((await sendWebhook(paid, eventId)).status).toBe(200);
  const account = (await (await post('account', {}, token)).json()) as ManagedAccount;
  expect(account).toMatchObject({
    paidSeconds: 36000,
    remainingSeconds: 37800,
    provider: 'razorpay',
    checkoutProvider: 'razorpay',
    flagged: false,
  });
  expect((await (await post('orders', {}, token)).json()).length).toBe(1);
  expect(account).toMatchObject({ locked: false, usage: null, ownKeys: 'due' });
  await db.doc(`balances/${user.uid}`).update({ trialSeconds: 0, remainingSeconds: 36000 });
  const start = await post('beginSession', { requestId: randomUUID() }, token);
  expect(start.status).toBe(200);
  const session = (await start.json()) as {
    sessionId: string;
    lease: string;
    reservedSeconds: number;
  };
  expect(session.reservedSeconds).toBe(7200);
  expect(
    (await post('endSession', { sessionId: session.sessionId, lease: session.lease }, token))
      .status,
  ).toBe(200);
  const refund = JSON.parse(await readFile('apps/api/tests/fixtures/razorpay-refund.json', 'utf8'));
  const refundId = randomUUID();
  refund.created_at = now;
  refund.payload.refund.entity.payment_id = paymentId;
  refund.payload.refund.entity.id = refundId;
  expect((await sendWebhook(refund, refundId)).status).toBe(200);
  expect(await (await post('account', {}, token)).json()).toMatchObject({
    paidSeconds: 0,
    flagged: true,
  });
  expect((await post('beginSession', { requestId: randomUUID() }, token)).status).toBe(403);
});
test('HTTP a payment without a message: paid on the page, and seen by whoever looks', async () => {
  const { token } = await login();
  const buy = (more: object) =>
    post(
      'createCheckout',
      { planId: 'starter-usage-v3', provider: 'razorpay', requestId: randomUUID(), ...more },
      token,
    );
  const control = db.doc('config/livePayments');
  await control.set({ dollars: false }, { merge: true });
  expect((await buy({ currency: 'USD' })).status).toBe(400);
  expect((await buy({ currency: 'EUR' })).status).toBe(400);
  const account = async () => (await (await post('account', {}, token)).json()) as ManagedAccount;
  expect(await account()).not.toHaveProperty('dollars');
  await control.set({ dollars: true }, { merge: true });
  expect(await account()).toMatchObject({ dollars: true });
  const first = (await (await buy({})).json()) as CheckoutResult;
  const second = (await (await buy({ currency: 'USD' })).json()) as CheckoutResult;
  await control.set({ dollars: false }, { merge: true });
  const order = db.doc(`orders/${second.orderId}`);
  const page = `http://127.0.0.1:8787/razorpay/payment_links`;
  const { providerId } = (await order.get()).data()!;
  const { providerId: old } = (await db.doc(`orders/${first.orderId}`).get()).data()!;
  expect(await (await fetch(`${page}/${old}`)).json()).toMatchObject({ status: 'cancelled' });
  expect((await fetch(`${page}/${providerId}/pay`, { method: 'POST' })).status).toBe(200);
  await order.update({ lookAt: 0 });
  expect(await (await post('orders', {}, token)).json()).toMatchObject([
    { id: second.orderId, status: 'paid', currency: 'USD' },
  ]);
  expect(await account()).toMatchObject({ plan: 'starter-usage-v3', usage: { percent: 0 } });
});
test('raw body tampering, a wrong secret and a short secret are rejected', async () => {
  const raw = Buffer.from(await readFile('apps/api/tests/fixtures/razorpay-paid.json', 'utf8'));
  const secret = 'fixture-signing-secret';
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  verifyPaymentSignature(raw, signature, secret);
  expect(() =>
    verifyPaymentSignature(Buffer.concat([raw, Buffer.from(' ')]), signature, secret),
  ).toThrow('Invalid webhook signature');
  expect(() => verifyPaymentSignature(raw, signature, 'other-fixture-signing-secret')).toThrow(
    'Invalid webhook signature',
  );
  expect(() => verifyPaymentSignature(raw, signature, 'short')).toThrow('not configured');
  // The fixture's link reference is not an ACED order ID, so it is acknowledged and ignored.
  expect(paymentEvent(raw, 'evt_fixture')).toBeNull();
  expect(hash(raw.toString())).toBeTruthy();
});

const DAY = 86400;
const starter = 'starter-usage-v3',
  pro = 'pro-usage-v3';
const remote = 'http://127.0.0.1:8787/razorpay/subscriptions/';
async function monthly(at = OFFER.from + 9 * DAY + 3600) {
  const buyer = await setup();
  const { user, ledger, tick, orderOf, told } = buyer;
  tick(at - ledger.now());
  const provider = gateway({
    fake: true,
    live: false,
    base,
    razorpayId: 'fixture',
    razorpaySecret: 'fixture',
  });
  const billing = new Billing(
    db,
    () => provider,
    ledger.now,
    (name) => told.push(name),
  );
  const control = db.doc('config/livePayments');
  const enable = (renews: boolean) => control.set({ renews }, { merge: true });
  await enable(true);
  const buy = async (
    pack = starter,
    currency: 'USD' | 'INR' = 'INR',
    live = false,
    renew = true,
  ) => {
    const { orderId } = await billing.checkout(user.uid, pack, randomUUID(), live, currency, renew);
    const order = await orderOf(orderId);
    const id = order.providerId!;
    const ref = db.doc('subscriptions/' + id);
    const action = async (name: string, extra = {}) => {
      const result = await fetch(remote + id + '/' + name, {
        method: 'POST',
        body: JSON.stringify({ at: ledger.now(), ...extra }),
      });
      expect(result.status).toBe(200);
      return result.json();
    };
    return {
      orderId,
      order,
      id,
      ref,
      action,
      sync: () => billing.renewals.sync(id, live),
      data: async () => (await ref.get()).data()!,
    };
  };
  return {
    ...buyer,
    provider,
    billing,
    buy,
    enable,
    account: () => ledger.account(user),
    cancel: () => billing.renewals.cancel(user.uid, false),
  };
}

test('monthly checkout is opt-in on both sides, restricted to current plans and falls back only on refusal', async () => {
  const { buy, enable, provider, told } = await monthly();
  await enable(false);
  await expect(buy()).rejects.toThrow('not available');
  expect((await buy(starter, 'INR', false, false)).id).toMatch(/^plink_/);
  await enable(true);
  await expect(buy('own-keys-v1')).rejects.toThrow('not available');
  await expect(buy('starter-v1')).rejects.toThrow('not available');
  expect((await buy('own-keys-v1', 'INR', false, false)).id).toMatch(/^plink_/);
  vi.spyOn(provider.recurring!, 'subscribe').mockRejectedValueOnce(
    new RefusedError(502, 'Refused'),
  );
  const fallback = await buy();
  expect(fallback.id).toMatch(/^plink_/);
  expect(fallback.order).not.toHaveProperty('monthly');
  expect(told).toContain('subscription-refused');
});
test('a refused USD monthly price leaves one unpaid 30-day link and no renewal', async () => {
  const { buy, provider, account, balance, told } = await monthly();
  const plan = vi
    .spyOn(provider.recurring!, 'plan')
    .mockRejectedValueOnce(new RefusedError(502, 'Currency provided is not supported'));
  const subscribe = vi.spyOn(provider.recurring!, 'subscribe');
  const first = await buy(starter, 'USD');
  expect(first.id).toMatch(/^plink_/);
  expect(first.order).toMatchObject({
    currency: 'USD',
    amount: 300,
    validityDays: 30,
    fallback: true,
    status: 'pending',
  });
  expect(first.order).not.toHaveProperty('monthly');
  expect(first.order).not.toHaveProperty('subscriptionId');
  expect((await buy(starter, 'USD')).orderId).toBe(first.orderId);
  expect(plan).toHaveBeenCalledTimes(1);
  expect(subscribe).not.toHaveBeenCalled();
  expect(told).toContain('subscription-refused');
  expect((await account()).renewal).toBeFalsy();
  expect((await balance()).paidSeconds ?? 0).toBe(0);
});
test('concurrent buyers share one monthly price, while modes and private records stay apart', async () => {
  const a = await monthly(),
    b = await monthly();
  const one = vi.spyOn(a.provider.recurring!, 'plan'),
    two = vi.spyOn(b.provider.recurring!, 'plan');
  const [s, t] = await Promise.all([a.buy(pro, 'USD'), b.buy(pro, 'USD')]);
  expect(one.mock.calls.length + two.mock.calls.length).toBe(1);
  expect((await s.data()).plan).toBe((await t.data()).plan);
  expect(await s.data()).toMatchObject({ first: 1000, amount: 1000, live: false });
  const c = await monthly();
  const live = await c.buy(pro, 'USD', true);
  expect((await live.data()).plan).not.toBe((await s.data()).plan);
  await expect(c.billing.renewals.sync(live.id, false)).rejects.toThrow('mode mismatch');
  await live.action('pay');
  c.tick(20);
  await c.billing.orders(c.user.uid, false);
  expect((await c.balance()).paidSeconds ?? 0).toBe(0);
  await live.sync();
  expect((await c.balance()).paidSeconds).toBe(24000);
  const owner = rules.authenticatedContext(a.user.uid).firestore();
  await assertFails(getDoc(doc(owner, s.ref.path)));
  await assertFails(setDoc(doc(owner, s.ref.path), { state: 'cancelled' }));
  expect(await s.data()).not.toHaveProperty('email');
  expect(await s.data()).not.toHaveProperty('name');
});
test('an older two-price order keeps its add-on, counts simultaneous lookups once and resets the bar during an interview', async () => {
  const { billing, ledger, user, buy, account, balance, tick, orderOf } = await monthly();
  await db.doc('balances/' + user.uid).update({ trialSeconds: 0 });
  // An existing checkout from before the price change, still waiting for a page.
  const pending = db.collection('orders').doc();
  await pending.set({
    uid: user.uid,
    planId: starter,
    name: 'Starter',
    provider: 'razorpay',
    usage: true,
    currency: 'INR',
    amount: 30000,
    monthly: 99900,
    seconds: 6000,
    validityDays: 30,
    status: 'creating',
    createdAt: ledger.now(),
    expiresAt: ledger.now() + 3600,
  } satisfies PaymentOrder);
  await db.doc('billingCustomers/' + user.uid).set({ pendingOrderId: pending.id }, { merge: true });
  const s = await buy();
  expect(s.orderId).toBe(pending.id);
  const next = nextMonth(ledger.now());
  const paid = await s.action('pay');
  expect(paid).toMatchObject({
    status: 'authenticated',
    start_at: next,
    addons: [{ item: { name: 'First month', amount: 30000, currency: 'INR' } }],
  });
  const message = {
    event: 'subscription.authenticated',
    created_at: ledger.now(),
    payload: { subscription: { entity: { id: s.id } } },
  };
  expect((await sendWebhook(message, randomUUID(), true)).status).toBe(400);
  tick(16);
  const [sent] = await Promise.all([
    sendWebhook(message, randomUUID()),
    s.sync(),
    s.sync(),
    billing.orders(user.uid),
  ]);
  expect(sent.status).toBe(200);
  expect(await orderOf(s.orderId)).toMatchObject({ status: 'paid', amount: 30000 });
  expect(await balance()).toMatchObject({ paidSeconds: 6000, paidGeneration: 1 });
  expect(await account()).toMatchObject({
    periodEnd: next,
    renewal: { plan: starter, nextAt: next, currency: 'INR', amount: 99900 },
  });
  expect((await db.doc('entitlements/' + user.uid).get()).data()?.periodEnd).toBe(next + 5 * DAY);
  tick(next - ledger.now() + 20);
  const run = await ledger.begin(user, randomUUID(), user.uid);
  await s.action('charge');
  await billing.catchUp();
  await ledger.heartbeat(user.uid, run.sessionId, 1);
  await ledger.end(user.uid, run.sessionId);
  await Promise.all([s.sync(), s.sync()]);
  expect(await balance()).toMatchObject({ paidSeconds: 6000, paidGeneration: 2, usageTotal: 6000 });
  const orders = await billing.orders(user.uid);
  expect(orders.map((o) => o.amount)).toEqual([99900, 30000]);
  expect((await account()).usage).toEqual({ percent: 0 });
  const second = await orderOf(orders[0]!.id);
  const event = {
    paymentId: second.paymentId!,
    provider: 'razorpay' as const,
    currency: 'INR',
    at: ledger.now(),
    amount: 99900,
  };
  await billing.event(
    { ...event, kind: 'refund', eventId: randomUUID(), refundId: randomUUID() },
    'refund',
  );
  expect((await balance()).paidSeconds).toBe(0);
  expect((await orderOf(orders[0]!.id)).status).toBe('refunded');
  expect((await orderOf(s.orderId)).status).toBe('paid');
  await billing.event({ ...event, kind: 'dispute', eventId: randomUUID() }, 'dispute');
  expect((await s.data()).state).toBe('cancelled');
});
test('wrong monthly amount or currency gives nothing and is logged', async () => {
  for (const wrong of [{ amount: 1 }, { currency: 'USD' }]) {
    const { buy, balance, told, orderOf } = await monthly();
    const s = await buy();
    await s.action('pay', wrong);
    await s.sync();
    expect((await balance()).paidSeconds ?? 0).toBe(0);
    expect((await orderOf(s.orderId)).credited).toBeFalsy();
    expect(told).toContain('subscription-invoice-mismatch');
  }
});
test('the ordinary monthly price starts today, pending keeps access, a halt removes grace', async () => {
  const { buy, account, tick, ledger } = await monthly(OFFER.until + DAY);
  const s = await buy(starter, 'USD');
  const result = await s.action('pay');
  expect(result).not.toHaveProperty('addons');
  expect(result).not.toHaveProperty('start_at');
  expect(s.order.amount).toBe(1000);
  await s.sync();
  const day = nextMonth(ledger.now());
  await s.action('pending');
  await s.sync();
  expect((await account()).renewal).not.toHaveProperty('ending');
  expect((await account()).usage).toEqual({ percent: 0 });
  await s.action('halted');
  await s.sync();
  expect((await account()).renewal).toMatchObject({ ending: true, nextAt: day });
  tick(day - ledger.now());
  expect((await account()).usage).toBeNull();
});
test('change only after payment, then cancel even with new sales off and a lost confirmation', async () => {
  const { buy, cancel, account, enable, ledger, tick, billing } = await monthly();
  const old = await buy();
  await old.action('pay');
  await old.sync();
  await expect(buy()).rejects.toThrow('already renews');
  const next = await buy(pro);
  expect((await old.data()).state).toBe('active');
  expect(next.order).toMatchObject({ amount: 100000, monthly: 100000 });
  await next.action('pay');
  await next.sync();
  expect((await old.data()).state).toBe('cancelled');
  await enable(false);
  await next.action('silent');
  expect(await cancel()).toBe(false);
  expect((await account()).renewal).toMatchObject({ plan: pro, cancelling: true, amount: 100000 });
  expect((await account()).renewal).not.toHaveProperty('ending');
  await next.action('resume');
  tick(65);
  await billing.catchUp();
  const day = (await next.data()).nextAt;
  expect((await account()).renewal).toMatchObject({ ending: true, nextAt: day });
  expect((await fetch(remote + next.id + '/charge', { method: 'POST' })).status).toBe(400);
  tick(day - ledger.now() - 1);
  expect((await account()).usage).toEqual({ percent: 0 });
  tick(1);
  expect((await account()).usage).toBeNull();
});
test('orders find a lost first message and the unpaid next month stops polling after seven days', async () => {
  const { buy, ledger, billing, user, tick } = await monthly();
  const s = await buy(starter, 'USD');
  await s.action('pay');
  tick(16);
  expect((await billing.orders(user.uid))[0]).toMatchObject({ amount: 300, status: 'paid' });
  const day = (await s.data()).nextAt;
  tick(day - ledger.now() + 20);
  await s.action('pending');
  await billing.orders(user.uid);
  expect((await s.data()).lookAt).toBeGreaterThan(day + 20);
  tick(7 * DAY);
  await billing.orders(user.uid);
  expect((await s.data()).cancelRequested).toBe(true);
  // A month nobody paid for in seven days ends the renewal for good: no charge comes weeks later.
  await billing.orders(user.uid);
  expect(await s.data()).toMatchObject({ state: 'cancelled' });
  expect((await fetch(remote + s.id + '/charge', { method: 'POST' })).status).toBe(400);
  tick(DAY + 1);
  await billing.catchUp();
  expect(await s.data()).not.toHaveProperty('lookAt');
});
test('money back ends the renewal, and a payment that gave nothing goes back without holding the account', async () => {
  const { buy, billing, ledger, tick, user, orderOf } = await monthly();
  const flagged = async () => (await db.doc('entitlements/' + user.uid).get()).data()?.flagged;
  const back = async (paymentId: string, amount: number) =>
    billing.event(
      {
        paymentId,
        amount,
        provider: 'razorpay',
        currency: 'INR',
        at: ledger.now(),
        kind: 'refund',
        eventId: randomUUID(),
        refundId: randomUUID(),
      },
      randomUUID(),
    );
  const old = await buy();
  await old.action('pay');
  await old.sync();
  // The old plan is charged once more, just before its cancellation arrives.
  await old.action('silent');
  tick(60);
  const next = await buy(pro);
  await next.action('pay');
  await next.sync();
  await old.action('resume');
  await old.action('charge');
  await old.sync();
  const [late] = (await billing.orders(user.uid)).filter(
    (o) => o.id !== old.orderId && o.amount === 30000,
  );
  const order = await orderOf(late!.id);
  expect(order).toMatchObject({ grantedSeconds: 0, status: 'paid' });
  await back(order.paymentId!, 30000);
  expect((await orderOf(late!.id)).status).toBe('refunded');
  expect(await flagged()).toBe(false);
  expect((await next.data()).state).toBe('active');
  // The plan in use: the account is held, so nothing may be charged for it any more.
  await back((await orderOf(next.orderId)).paymentId!, 100000);
  expect(await flagged()).toBe(true);
  expect((await next.data()).state).toBe('cancelled');
});
test('a change of plan keeps what was already paid for, a renewed month starts anew', async () => {
  const { buy, balance, ledger, tick } = await monthly();
  const first = await buy();
  await first.action('pay');
  await first.sync();
  tick(60);
  const next = await buy(pro);
  await next.action('pay');
  await next.sync();
  expect((await balance()).paidSeconds).toBe(6000 + 24000);
  tick((await next.data()).nextAt - ledger.now() + 20);
  await next.action('charge');
  await next.sync();
  expect((await balance()).paidSeconds).toBe(24000);
});
test('a charge in the moment of cancelling is found a day later, and a day named too early costs no month', async () => {
  const { buy, cancel, account, billing, ledger, tick } = await monthly();
  const s = await buy();
  await s.action('pay');
  await s.sync();
  tick((await s.data()).nextAt - ledger.now() + 5);
  // Razorpay still names the end of the month before.
  await s.action('charge', { nextAt: ledger.now() + 60 });
  const day = nextMonth(ledger.now());
  expect(await cancel()).toBe(true);
  expect((await account()).usage).toBeNull();
  tick(DAY + 1);
  await billing.catchUp();
  expect((await account()).renewal).toMatchObject({ ending: true, nextAt: day });
  expect((await account()).usage).toEqual({ percent: 0 });
  expect(await s.data()).not.toHaveProperty('lookAt');
});
test('a halted renewal is also ended at Razorpay, and a price that got no answer is made again', async () => {
  const { buy } = await monthly();
  const s = await buy();
  await s.action('pay');
  await s.sync();
  await s.action('halted');
  await s.sync();
  expect(await (await fetch(remote + s.id)).json()).toMatchObject({ status: 'cancelled' });
  await db.recursiveDelete(db.collection('subscriptionPlans'));
  const other = await monthly();
  vi.spyOn(other.provider.recurring!, 'plan').mockRejectedValueOnce(new Error('No answer'));
  await expect(other.buy(pro)).rejects.toThrow('Nothing was charged');
  other.tick(61);
  expect((await other.buy(pro)).id).toMatch(/^sub_/);
});
test('deletion cancels before purge, and a silent provider leaves only an anonymous retry', async () => {
  for (const silent of [false, true]) {
    const { user, ledger, billing, buy, tick } = await monthly();
    const s = await buy();
    await s.action('pay');
    await s.sync();
    if (silent) await s.action('silent');
    await ledger.deleteData(user.uid, () => billing.renewals.erase(user.uid, false));
    if (silent) {
      expect(await s.data()).toEqual({
        live: false,
        lookAt: expect.any(Number),
        cancelRequested: true,
      });
      await s.action('resume');
      tick(8 * DAY);
      await billing.catchUp();
    }
    expect((await s.ref.get()).exists).toBe(false);
    expect(await (await fetch(remote + s.id)).json()).toMatchObject({ status: 'cancelled' });
  }
  await db.doc('config/livePayments').set({ renews: false }, { merge: true });
});

test.each([
  [starter, 'INR', 30000, 99900],
  [pro, 'INR', 100000, 239900],
  [starter, 'USD', 300, 1000],
  [pro, 'USD', 1000, 2000],
] as const)(
  '%s in %s keeps the agreed monthly price across the offer deadline',
  async (plan, currency, offer, usual) => {
    for (const [at, amount] of [
      [OFFER.until - 1, offer],
      [OFFER.until, usual],
    ] as const) {
      const { buy, account, tick, ledger, billing, user } = await monthly(at);
      const sub = await buy(plan, currency);
      expect(sub.order).toMatchObject({ amount, monthly: amount, currency });
      const page = await sub.action('pay');
      expect(page).toMatchObject({ status: 'active' });
      expect(page).not.toHaveProperty('addons');
      expect(page).not.toHaveProperty('start_at');
      await sub.sync();
      for (let month = 2; month <= 3; month++) {
        const nextAt = nextMonth(ledger.now());
        expect((await account()).renewal).toMatchObject({ plan, currency, amount, nextAt });
        tick(nextAt - ledger.now());
        await sub.action('charge');
        await sub.sync();
      }
      const orders = await billing.orders(user.uid);
      expect(orders).toHaveLength(3);
      for (const order of orders) expect(order).toMatchObject({ amount, currency, status: 'paid' });
    }
  },
);

test('upgrading after the offer uses the Pro price on the day of the change', async () => {
  const { buy, account, tick, enable } = await monthly(OFFER.until - DAY);
  const old = await buy();
  await old.action('pay');
  await old.sync();
  tick(DAY);
  expect((await account()).renewal).toMatchObject({ plan: starter, amount: 30000 });
  const next = await buy(pro);
  expect(next.order).toMatchObject({ amount: 239900, monthly: 239900 });
  await next.action('pay');
  await next.sync();
  expect((await old.data()).state).toBe('cancelled');
  expect((await account()).renewal).toMatchObject({ plan: pro, amount: 239900 });
  await enable(false);
});
