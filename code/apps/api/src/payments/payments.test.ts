import { nextMonth } from './renewals';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterEach, expect, test, vi } from 'vitest';
import {
  gateway,
  paymentEvent,
  RefusedError,
  verifyPaymentSignature,
  type PaymentOrder,
} from './payments';
const order: PaymentOrder = {
  uid: 'user_fixture',
  name: 'Starter',
  planId: 'starter-v1',
  provider: 'razorpay',
  amount: 99900,
  currency: 'INR',
  seconds: 36000,
  validityDays: 30,
  createdAt: 1700000000,
  expiresAt: 1700003600,
  status: 'creating',
};
const config = {
  razorpayId: 'rzp_test_fixture',
  razorpaySecret: 'fixture',
  base: 'https://example.test',
  fake: false,
  live: false,
};
afterEach(() => vi.unstubAllGlobals());
test('Razorpay creates a complete-payment hosted link with matching order reference', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ id: 'plink_fixture', short_url: 'https://rzp.io/i/test' }));
  vi.stubGlobal('fetch', fetcher);
  await gateway(config).checkout('order_fixture', order);
  expect(fetcher.mock.calls[0]![0]).toBe('https://api.razorpay.com/v1/payment_links');
  expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({
    amount: 99900,
    currency: 'INR',
    reference_id: 'order_fixture',
    accept_partial: false,
    expire_by: 1700003600,
    callback_url: 'https://example.test/checkoutReturn',
  });
});
test('test configuration rejects live credentials before sending any provider request', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  await expect(
    gateway({ ...config, razorpayId: 'rzp_live_fixture' }).checkout('order_fixture', order),
  ).rejects.toMatchObject({ status: 503 });
  expect(fetcher).not.toHaveBeenCalled();
});
/** A payment page as Razorpay's own documentation shows it. */
const page = (more = {}) => ({
  id: 'plink_fixture',
  short_url: 'https://rzp.io/i/test',
  reference_id: 'order_fixture',
  status: 'created',
  accept_partial: false,
  amount: 99900,
  amount_paid: 0,
  currency: 'INR',
  payments: null,
  ...more,
});
const paid = page({
  status: 'paid',
  amount_paid: 99900,
  payments: [
    { payment_id: 'pay_failed', amount: 99900, status: 'failed', created_at: 1700000050 },
    { payment_id: 'pay_fixture', amount: 99900, status: 'captured', created_at: 1700000100 },
  ],
});
const open = { providerId: 'plink_fixture', url: 'https://rzp.io/i/test', state: 'open' } as const;
test('Razorpay is asked about a page by its number, or by the order when that is not known', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { look } = gateway(config);
  const answers = async (body: unknown, order = {}) => {
    fetcher.mockResolvedValueOnce(Response.json(body));
    return look('order_fixture', order);
  };
  const known = { providerId: 'plink_fixture' };
  expect(await answers(page(), known)).toEqual(open);
  expect(fetcher).toHaveBeenLastCalledWith(
    'https://api.razorpay.com/v1/payment_links/plink_fixture',
    expect.objectContaining({ method: 'GET' }),
  );
  expect(fetcher.mock.lastCall![1]).not.toHaveProperty('body');
  expect(await answers(paid, known)).toEqual({
    ...open,
    state: 'paid',
    payment: { paymentId: 'pay_fixture', amount: 99900, currency: 'INR', at: 1700000100 },
  });
  for (const status of ['expired', 'cancelled'])
    expect(await answers(page({ status }), known)).toEqual({ ...open, state: 'over' });
  // Found by the order: only the page that carries its number counts.
  const other = page({ id: 'plink_other', reference_id: 'order_other' });
  expect(await answers({ payment_links: [other, page()] })).toEqual(open);
  expect(fetcher.mock.lastCall![0]).toBe(
    'https://api.razorpay.com/v1/payment_links/?reference_id=order_fixture',
  );
  expect(await answers({ payment_links: [other] })).toBeNull();
  expect(await answers({ payment_links: [] })).toBeNull();
  await expect(answers(other, known)).rejects.toThrow('Unexpected payment page');
  await expect(answers(page({ status: 'paid', amount_paid: 99900 }), known)).rejects.toThrow(
    'Paid page without a payment',
  );
});
test('a page is called off, or turns out to be paid already', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { cancel } = gateway(config);
  fetcher.mockResolvedValueOnce(Response.json(page({ status: 'cancelled' })));
  expect(await cancel('order_fixture', open)).toMatchObject({ state: 'over' });
  expect(fetcher).toHaveBeenCalledWith(
    'https://api.razorpay.com/v1/payment_links/plink_fixture/cancel',
    expect.objectContaining({ method: 'POST' }),
  );
  fetcher
    .mockResolvedValueOnce(Response.json({ error: { code: 'BAD_REQUEST_ERROR' } }, { status: 400 }))
    .mockResolvedValueOnce(Response.json(paid));
  expect(await cancel('order_fixture', open)).toMatchObject({ state: 'paid' });
});
test('a refusal is told apart from a failure, after which there may be a page', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: {} }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({}, { status: 503 })),
  );
  const make = () => gateway(config).checkout('order_fixture', order);
  await expect(make()).rejects.toBeInstanceOf(RefusedError);
  await expect(make()).rejects.not.toBeInstanceOf(RefusedError);
});
test('a busy moment at Razorpay is waited out, and is a refusal only when it does not end', async () => {
  const busy = () => Response.json({ error: {} }, { status: 429 });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(busy())
    .mockResolvedValueOnce(
      Response.json({ id: 'plink_fixture', short_url: 'https://rzp.io/i/test' }),
    );
  vi.stubGlobal('fetch', fetcher);
  const make = () => gateway(config).checkout('order_fixture', order);
  expect(await make()).toEqual({ url: 'https://rzp.io/i/test', providerId: 'plink_fixture' });
  // The same request again, so that nothing is made twice under another name.
  expect(fetcher.mock.calls[1]![1].body).toBe(fetcher.mock.calls[0]![1].body);
  fetcher.mockReset().mockImplementation(async () => busy());
  await expect(make()).rejects.toBeInstanceOf(RefusedError);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
test('Razorpay links made outside ACED are ignored, and ACED links are still checked strictly', () => {
  const event = (link: Record<string, unknown>) =>
    Buffer.from(
      JSON.stringify({
        created_at: 1700000000,
        event: 'payment_link.paid',
        payload: {
          payment_link: {
            entity: {
              id: 'plink_fixture',
              status: 'paid',
              amount: 50000,
              amount_paid: 50000,
              currency: 'INR',
              ...link,
            },
          },
          payment: {
            entity: { id: 'pay_fixture', status: 'captured', amount: 50000, currency: 'INR' },
          },
        },
      }),
    );
  for (const link of [
    {},
    { reference_id: 'INV-42' },
    { reference_id: 'INV-42', accept_partial: true },
  ])
    expect(paymentEvent(event(link), 'evt_fixture')).toBeNull();
  const order = 'A'.repeat(40);
  expect(paymentEvent(event({ reference_id: order }), 'evt_fixture')).toMatchObject({
    kind: 'paid',
    orderId: order,
    amount: 50000,
  });
  expect(() =>
    paymentEvent(event({ reference_id: order, accept_partial: true }), 'evt_fixture'),
  ).toThrow('Incomplete payment');
});
test('dispute payloads normalize to full-revocation events', () => {
  const dispute = {
    created_at: 1700000000,
    event: 'payment.dispute.created',
    payload: { dispute: { entity: { payment_id: 'pay_fixture', amount: 99900, currency: 'INR' } } },
  };
  expect(paymentEvent(Buffer.from(JSON.stringify(dispute)), 'evt_fixture')).toMatchObject({
    provider: 'razorpay',
    kind: 'dispute',
    paymentId: 'pay_fixture',
  });
});
test('webhook signatures accept only the exact signed bytes and a configured secret', async () => {
  const raw = await readFile(new URL('../../tests/fixtures/razorpay-paid.json', import.meta.url)),
    secret = 'fixture-razorpay-webhook-secret',
    signature = createHmac('sha256', secret).update(raw).digest('hex');
  expect(() => verifyPaymentSignature(raw, signature, secret)).not.toThrow();
  expect(() =>
    verifyPaymentSignature(Buffer.concat([raw, Buffer.from(' ')]), signature, secret),
  ).toThrow('Invalid webhook signature');
  expect(() => verifyPaymentSignature(raw, signature, `${secret}-other`)).toThrow(
    'Invalid webhook signature',
  );
  expect(() => verifyPaymentSignature(raw, '0'.repeat(64), secret)).toThrow(
    'Invalid webhook signature',
  );
  expect(() => verifyPaymentSignature(raw, signature, 'short')).toThrow(
    expect.objectContaining({ status: 503 }),
  );
});

test('monthly dates clamp in India, including leap years', () => {
  for (const [year, day] of [
    [2027, 28],
    [2028, 29],
  ] as const) {
    const at = Date.UTC(year, 0, 30, 19, 30) / 1000;
    expect(nextMonth(at)).toBe(Date.UTC(year, 1, day - 1, 19, 30) / 1000);
  }
});
test('subscription messages identify what to look up without trusting payment data', () => {
  const raw = (id: string) =>
    Buffer.from(
      JSON.stringify({
        event: 'subscription.authenticated',
        created_at: 123,
        payload: { subscription: { entity: { id } } },
      }),
    );
  expect(paymentEvent(raw('sub_example'), 'evt_1')).toEqual({
    kind: 'subscription',
    subscriptionId: 'sub_example',
  });
  expect(() => paymentEvent(raw('plink_example'), 'evt_1')).toThrow('Invalid subscription');
});
