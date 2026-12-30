import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PaymentProvider } from '@aced/core';
import { ApiError, requireThat } from '../interviews/lease';
export interface PaymentOrder {
  uid: string;
  planId: string;
  name: string;
  /** New orders say 'razorpay'; orders from before 2026-12 may name a former provider. */
  provider: string;
  razorpayLive?: true;
  /** What an order gives besides time: interviews of an older pack, a plan with a usage bar, or
   * interviews with the user's own keys. */
  sessions?: number;
  usage?: true;
  /** Present only for a subscription checkout and its subsequent invoices. */
  monthly?: number;
  subscriptionId?: string;
  fallback?: true;
  ownKeys?: true;
  amount: number;
  currency: string;
  seconds: number;
  validityDays: number;
  createdAt: number;
  expiresAt: number;
  status: string;
  url?: string;
  providerId?: string;
  paidAt?: number;
  paymentId?: string;
  credited?: boolean;
  revokedSeconds?: number;
  creatingUntil?: number;
  /** When Razorpay is asked about it next. Gone once there is nothing more to ask. */
  lookAt?: number;
  paidGeneration?: number;
}
/** What the buyer reads on Razorpay's page. A plan with a usage bar does not say what fills it. */
function described(order: PaymentOrder): string {
  if (order.ownKeys) return 'Aced with your own keys: one payment, no end date';
  const plan = `Aced ${order.name}`,
    days = `${order.validityDays} days`;
  if (order.usage) return `${plan}, valid ${days}`;
  return order.sessions
    ? `${plan}: ${order.sessions} interviews, up to 60 min each, valid ${days}`
    : `${plan}: ${order.seconds / 3600} hours, ${days}`;
}
/** The payment page of an order, in Razorpay's own words. */
export interface PaymentLink {
  providerId: string;
  url: string;
  /** Over is a page that ran out or was called off: nobody can pay on it any more. */
  state: 'open' | 'over' | 'paid';
  awaitingInvoice?: boolean;
  payment?: Pick<PaymentEvent, 'paymentId' | 'amount' | 'currency' | 'at'>;
}
export interface SubscriptionState {
  state: string;
  nextAt?: number;
  order?: string;
  plan?: string;
}
export type Invoice = Pick<PaymentEvent, 'paymentId' | 'amount' | 'currency' | 'at'>;
export interface PaymentGateway {
  recurring?: {
    plan(order: PaymentOrder): Promise<string>;
    subscribe(
      plan: string,
      id: string,
      order: PaymentOrder,
      start?: number,
    ): Promise<{ providerId: string; url: string }>;
    state(id: string): Promise<SubscriptionState>;
    invoices(id: string): Promise<Invoice[]>;
    cancel(id: string): Promise<SubscriptionState>;
  };
  checkout(id: string, order: PaymentOrder): Promise<{ url: string; providerId: string }>;
  /** Asks Razorpay how the page of an order stands. Null: it never got as far as making one. */
  look(id: string, order: Pick<PaymentOrder, 'providerId'>): Promise<PaymentLink | null>;
  /** Calls the page off, and says how it stands then: somebody may have paid in the meantime. */
  cancel(id: string, link: PaymentLink): Promise<PaymentLink | null>;
}
/** Razorpay has said no, so there is no page. After any other failure there may still be one. */
export class RefusedError extends ApiError {}
export interface PaymentEvent {
  eventId: string;
  provider: PaymentProvider;
  paymentId: string;
  orderId?: string;
  kind: 'paid' | 'refund' | 'dispute';
  amount: number;
  currency: string;
  at: number;
  providerId?: string;
  refundId?: string;
}
const equalHex = (left: string, right: string) =>
  /^[a-f0-9]{64}$/i.test(left) &&
  timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
export function verifyPaymentSignature(raw: Buffer, signature: string, secret: string) {
  requireThat(secret.length >= 16, 503, 'Billing signing secret is not configured');
  requireThat(
    equalHex(signature, createHmac('sha256', secret).update(raw).digest('hex')),
    400,
    'Invalid webhook signature',
  );
}
type ObjectData = Record<string, unknown>;
function obj(value: unknown): ObjectData {
  requireThat(
    value && typeof value === 'object' && !Array.isArray(value),
    400,
    'Malformed webhook',
  );
  return value as ObjectData;
}
function str(value: unknown): string {
  requireThat(
    typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value),
    400,
    'Invalid payment identifier',
  );
  return value;
}
function num(value: unknown): number {
  requireThat(Number.isSafeInteger(value) && Number(value) >= 0, 400, 'Invalid payment amount');
  return Number(value);
}
/** ACED order IDs are the first 40 characters of a base64url SHA-256 (see Billing.checkout). */
const isOrderId = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{40}$/.test(value);
export function paymentEvent(
  raw: Buffer,
  eventHeader: string,
): PaymentEvent | { kind: 'subscription'; subscriptionId: string } | null {
  const root = obj(JSON.parse(raw.toString())),
    at = num(root.created_at);
  const eventId = str(eventHeader),
    payload = obj(root.payload);
  if (typeof root.event === 'string' && root.event.startsWith('subscription.')) {
    const subscriptionId = str(obj(obj(payload.subscription).entity).id);
    requireThat(/^sub_[a-zA-Z0-9_-]+$/.test(subscriptionId), 400, 'Invalid subscription');
    return { kind: 'subscription', subscriptionId };
  }
  if (root.event === 'payment_link.paid') {
    const link = obj(obj(payload.payment_link).entity),
      payment = obj(obj(payload.payment).entity);
    // Links the merchant made outside ACED carry no ACED order ID. Answering them with an error
    // would make Razorpay retry them, and keep failing, on the same webhook ACED depends on.
    if (!isOrderId(link.reference_id)) return null;
    requireThat(
      link.status === 'paid' && payment.status === 'captured' && link.accept_partial !== true,
      400,
      'Incomplete payment',
    );
    requireThat(
      num(link.amount) === num(link.amount_paid) && num(payment.amount) === num(link.amount),
      400,
      'Unexpected partial payment',
    );
    requireThat(payment.currency === link.currency, 400, 'Payment currency mismatch');
    return {
      eventId,
      provider: 'razorpay',
      at,
      kind: 'paid',
      orderId: str(link.reference_id),
      providerId: str(link.id),
      paymentId: str(payment.id),
      amount: num(link.amount),
      currency: str(link.currency).toUpperCase(),
    };
  }
  if (root.event === 'refund.processed') {
    const refund = obj(obj(payload.refund).entity);
    requireThat(refund.status === 'processed', 400, 'Refund is not processed');
    return {
      eventId,
      provider: 'razorpay',
      at,
      kind: 'refund',
      paymentId: str(refund.payment_id),
      amount: num(refund.amount),
      currency: str(refund.currency).toUpperCase(),
      refundId: str(refund.id),
    };
  }
  if (root.event === 'payment.dispute.created') {
    const dispute = obj(obj(payload.dispute).entity);
    return {
      eventId,
      provider: 'razorpay',
      at,
      kind: 'dispute',
      paymentId: str(dispute.payment_id),
      amount: num(dispute.amount),
      currency: str(dispute.currency).toUpperCase(),
    };
  }
  return null;
}

/** Reads a page as Razorpay describes it. Its payments are listed only once there are any. */
function paymentLink(value: unknown, id: string): PaymentLink {
  const link = obj(value);
  requireThat(link.reference_id === id, 502, 'Unexpected payment page');
  const page = { providerId: str(link.id), url: String(link.short_url) };
  if (link.status !== 'paid')
    return { ...page, state: /^(expired|cancelled)$/.test(String(link.status)) ? 'over' : 'open' };
  const made = Array.isArray(link.payments) ? link.payments.map(obj) : [];
  const payment = made.find(({ status }) => status === 'captured');
  requireThat(payment, 502, 'Paid page without a payment');
  return {
    ...page,
    state: 'paid',
    payment: {
      paymentId: str(payment.payment_id),
      amount: num(link.amount_paid),
      currency: str(link.currency).toUpperCase(),
      at: num(payment.created_at),
    },
  };
}

/** How often something is asked of Razorpay while it says that it is too busy, and how far apart. */
const BUSY_TRIES = 3;
const BUSY_WAIT_MS = 700;

export function gateway(config: {
  razorpayId: string;
  razorpaySecret: string;
  base: string;
  fake: boolean;
  live: boolean;
}): PaymentGateway {
  async function call(
    method: 'GET' | 'POST',
    route: string,
    body?: Record<string, unknown>,
    tries = 1,
  ): Promise<ObjectData> {
    requireThat(
      config.fake || config.razorpayId.startsWith(config.live ? 'rzp_live_' : 'rzp_test_'),
      503,
      'Billing provider mode/key is not configured',
    );
    const base = config.fake ? 'http://127.0.0.1:8787/razorpay' : 'https://api.razorpay.com/v1';
    const response = await fetch(`${base}${route}`, {
      method,
      signal: AbortSignal.timeout(method === 'GET' ? 5000 : 12000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.razorpayId}:${config.razorpaySecret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    // Too many requests at once: nothing was done, and it goes through a moment later.
    if (response.status === 429 && tries < BUSY_TRIES) {
      await new Promise((done) => setTimeout(done, BUSY_WAIT_MS * tries));
      return call(method, route, body, tries + 1);
    }
    if (response.status >= 400 && response.status < 500)
      throw new RefusedError(502, `Razorpay refused (${response.status})`);
    requireThat(response.ok, 502, `Razorpay failed (${response.status})`);
    return obj(await response.json());
  }
  const look: PaymentGateway['look'] = async (id, { providerId }) => {
    if (providerId) return paymentLink(await call('GET', `/payment_links/${providerId}`), id);
    // The answer to its making got lost. The order's own number finds it: no two pages share one.
    const { payment_links: found } = await call('GET', `/payment_links/?reference_id=${id}`);
    const links = Array.isArray(found) ? found.map(obj) : [];
    const link = links.find(({ reference_id: reference }) => reference === id);
    return link ? paymentLink(link, id) : null;
  };
  const state = (data: ObjectData, id: string): SubscriptionState => {
    requireThat(data.id === id, 502, 'Unexpected subscription');
    const next = data.current_end || data.charge_at || data.start_at;
    return {
      state: str(data.status),
      ...(next ? { nextAt: num(next) } : {}),
      ...(data.plan_id ? { plan: str(data.plan_id) } : {}),
      ...(data.notes && !Array.isArray(data.notes) && obj(data.notes).orderId
        ? { order: str(obj(data.notes).orderId) }
        : {}),
    };
  };
  return {
    recurring: {
      async plan(order) {
        const data = await call('POST', '/plans', {
          period: 'monthly',
          interval: 1,
          item: { name: 'Aced ' + order.name, amount: order.monthly, currency: order.currency },
        });
        return str(data.id);
      },
      async subscribe(plan, id, order, start) {
        const data = await call('POST', '/subscriptions', {
          plan_id: plan,
          total_count: 120,
          quantity: 1,
          customer_notify: true,
          expire_by: order.expiresAt,
          notes: { orderId: id },
          ...(start
            ? {
                start_at: start,
                addons: [
                  { item: { name: 'First month', amount: order.amount, currency: order.currency } },
                ],
              }
            : {}),
        });
        const providerId = str(data.id);
        requireThat(
          providerId.startsWith('sub_') &&
            typeof data.short_url === 'string' &&
            data.short_url.startsWith('https://'),
          502,
          'Subscription page unavailable',
        );
        return { providerId, url: data.short_url };
      },
      async state(id) {
        return state(await call('GET', '/subscriptions/' + id), id);
      },
      async cancel(id) {
        return state(
          await call('POST', '/subscriptions/' + id + '/cancel', { cancel_at_cycle_end: false }),
          id,
        );
      },
      async invoices(id) {
        const paid: Invoice[] = [];
        for (let skip = 0; ; skip += 100) {
          const data = await call(
            'GET',
            '/invoices?subscription_id=' + id + '&count=100&skip=' + skip,
          );
          requireThat(Array.isArray(data.items), 502, 'Missing invoices');
          for (const invoice of data.items.map(obj)) {
            if (invoice.status !== 'paid' || !invoice.payment_id) continue;
            requireThat(
              !invoice.subscription_id || invoice.subscription_id === id,
              502,
              'Invoice subscription mismatch',
            );
            paid.push({
              paymentId: str(invoice.payment_id),
              amount: num(invoice.amount_paid),
              currency: str(invoice.currency),
              at: num(invoice.paid_at),
            });
          }
          if (data.items.length < 100) break;
          requireThat(skip < 900, 502, 'Too many invoices');
        }
        return paid.sort((a, b) => a.at - b.at || a.paymentId.localeCompare(b.paymentId));
      },
    },
    look,
    async cancel(id, link) {
      try {
        return paymentLink(await call('POST', `/payment_links/${link.providerId}/cancel`), id);
      } catch {
        // Paid or run out a moment ago cannot be called off. How it stands now is what counts.
        return look(id, link);
      }
    },
    async checkout(id, order) {
      const data = await call('POST', '/payment_links', {
        amount: order.amount,
        currency: order.currency,
        reference_id: id,
        description: described(order),
        accept_partial: false,
        expire_by: order.expiresAt,
        notify: { sms: false, email: false },
        reminder_enable: false,
        notes: { orderId: id },
        callback_url: `${config.base}/checkoutReturn`,
        callback_method: 'get',
      });
      requireThat(typeof data.short_url === 'string', 502, 'Checkout URL unavailable');
      return { url: data.short_url, providerId: str(data.id) };
    },
  };
}
