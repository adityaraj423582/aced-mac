/** What is sold, and for how much. The website's build reads this file as it is, so it imports
 * nothing. */
export type PaymentProvider = 'razorpay';
/** India pays in rupees, everybody else in dollars. */
export type Currency = 'INR' | 'USD';
export const PACKS = [
  {
    id: 'starter-v1',
    name: 'Starter',
    seconds: 36000,
    validityDays: 30,
    razorpay: { amount: 99900, currency: 'INR' },
  },
  {
    id: 'pro-v1',
    name: 'Pro',
    seconds: 90000,
    validityDays: 30,
    razorpay: { amount: 239900, currency: 'INR' },
  },
] as const;
export const PAID_INTERVIEW_MAX_SECONDS = 3600;
export const SESSION_PACKS = [
  { ...PACKS[0], id: 'starter-sessions-v2', sessions: 10 },
  { ...PACKS[1], id: 'pro-sessions-v2', sessions: 25 },
] as const;
/** A year of a pack: twelve months of interviews, paid once, for what ten months cost. */
export const YEAR_PACKS = [
  {
    ...PACKS[0],
    id: 'starter-year-v1',
    sessions: 120,
    seconds: 120 * PAID_INTERVIEW_MAX_SECONDS,
    validityDays: 365,
    razorpay: { amount: 999000, currency: 'INR' },
  },
  {
    ...PACKS[1],
    id: 'pro-year-v1',
    sessions: 300,
    seconds: 300 * PAID_INTERVIEW_MAX_SECONDS,
    validityDays: 365,
    razorpay: { amount: 2399000, currency: 'INR' },
  },
] as const;
/** The free trial: this much in all. An interview of it ends with the last second. */
export const TRIAL_SECONDS = 1800;
/**
 * How the usage bar of a plan fills: minutes of interviews, and what the bar shows by then. The
 * owner chose these numbers. From one point to the next the bar grows steadily, and the last point
 * of a plan is what one purchase holds. This is the only place that knows it: the server sends a
 * percentage (usage.ts), and nobody is told what it counts.
 */
export type UsagePoints = readonly (readonly [minutes: number, percent: number])[];
export const USAGE_FILL = {
  starter: [
    [50, 30],
    [70, 50],
    [100, 100],
  ],
  pro: [
    [100, 25],
    [200, 50],
    [300, 75],
    [400, 100],
  ],
} as const satisfies Record<string, UsagePoints>;
export type UsagePlan = keyof typeof USAGE_FILL;
/** The seconds of interviews behind one purchase of a plan. */
export function usageSeconds(plan: UsagePlan): number {
  const points: UsagePoints = USAGE_FILL[plan];
  return points[points.length - 1]![0] * 60;
}
/** What the app sells: a plan for 30 days with as much use as its bar shows. */
export const USAGE_PACKS = [
  { ...PACKS[0], id: 'starter-usage-v3', seconds: usageSeconds('starter') },
  { ...PACKS[1], id: 'pro-usage-v3', seconds: usageSeconds('pro') },
] as const;
/** Interviews with the user's own AI keys: paid once, and it does not end. */
export const OWN_KEYS_PACK = {
  id: 'own-keys-v1',
  name: 'Your own keys',
  razorpay: { amount: 10000, currency: 'INR' },
} as const;
/** The New Year offer: lower prices between two moments (Unix seconds), then the usual ones again by
 * themselves. The website, the payment server and the app all ask `packPrice`, so what a buyer sees
 * is what the server charges. */
export const OFFER = {
  name: 'New Year offer',
  /** The start of 22 December 2026 in India. */
  from: Date.UTC(2026, 11, 21, 18, 30) / 1000,
  /** The end of 15 January 2027 in India. */
  until: Date.UTC(2027, 0, 15, 18, 30) / 1000,
  amounts: {
    'starter-sessions-v2': 30000,
    'pro-sessions-v2': 100000,
    'starter-year-v1': 300000,
    'pro-year-v1': 1000000,
    'starter-usage-v3': 30000,
    'pro-usage-v3': 100000,
  } as Readonly<Record<string, number>>,
  cents: { 'starter-usage-v3': 300, 'pro-usage-v3': 1000 } as Readonly<Record<string, number>>,
};
/** The same prices for buyers abroad, in cents. Only what is on sale has one. */
export const CENTS: Readonly<Record<string, number>> = {
  'starter-usage-v3': 1000,
  'pro-usage-v3': 2000,
  'own-keys-v1': 100,
};
export interface Price {
  amount: number;
  currency: Currency;
  /** What it cost before, when it is on offer. */
  was?: number;
}
function priced(amount: number, offer: number | undefined, currency: Currency, now: number): Price {
  return offer !== undefined && now >= OFFER.from && now < OFFER.until
    ? { amount: offer, currency, was: amount }
    : { amount, currency };
}
/** What a pack costs at a moment. */
export function packPrice(
  pack: { id: string; razorpay: { amount: number; currency: 'INR' } },
  now: number,
): Price {
  const { amount, currency } = pack.razorpay;
  return priced(amount, OFFER.amounts[pack.id], currency, now);
}
/** What a pack costs at a moment for a buyer abroad. */
export function dollarPrice(pack: { id: string }, now: number): Price | undefined {
  const amount = CENTS[pack.id];
  return amount === undefined ? undefined : priced(amount, OFFER.cents[pack.id], 'USD', now);
}
/** What the server says instead of opening a second payment page: the first one is paid. */
export const PAYMENT_ARRIVED =
  'Your payment has arrived, and what you bought is ready. Nothing new was opened.';
const CHECKOUT_PLAN_IDS: readonly string[] = [...USAGE_PACKS, OWN_KEYS_PACK].map((pack) => pack.id);
export interface CheckoutRequest {
  plan: string;
  provider: PaymentProvider;
  request: string;
  currency: Currency;
  renew?: true;
}
/** The desktop's check before asking the server for checkout. The server decides what is on sale. */
export function parseCheckoutRequest(
  plan: unknown,
  provider: unknown,
  request: unknown,
  currency: unknown = 'INR',
  renew?: unknown,
): CheckoutRequest | null {
  return typeof plan === 'string' &&
    CHECKOUT_PLAN_IDS.includes(plan) &&
    provider === 'razorpay' &&
    typeof request === 'string' &&
    /^[A-Za-z0-9_-]{16,100}$/.test(request) &&
    (currency === 'INR' || currency === 'USD') &&
    (renew === undefined || (renew === true && plan !== OWN_KEYS_PACK.id))
    ? { plan, provider, request, currency, ...(renew ? { renew: true as const } : {}) }
    : null;
}
export interface OrderSummary {
  id: string;
  planId: string;
  /** Stored value; orders from before 2026-12 may name a former provider. */
  provider: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: number;
  paidAt?: number;
}
export interface CheckoutResult {
  orderId: string;
  url: string;
}

/** Paying with a foreign card, or by UPI on another phone, takes some people longer than others. */
const WATCH_MS = 15 * 60_000;
/** Poll only account metadata; checkout/browser redirects never grant credit. */
export class PurchaseTracker {
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  cancel() {
    this.generation++;
    clearTimeout(this.timer);
  }
  start(check: () => Promise<boolean>, report: (state: 'waiting' | 'paid' | 'not-seen') => void) {
    this.cancel();
    const generation = this.generation,
      deadline = Date.now() + WATCH_MS;
    let looks = 0,
      failures = 0;
    report('waiting');
    const poll = async () => {
      if (generation !== this.generation) return;
      let paid = false;
      try {
        paid = await check();
        failures = 0;
      } catch {
        /* bounded retries; manual Refresh remains available */
        failures++;
      }
      if (generation !== this.generation) return;
      if (paid) {
        report('paid');
        return;
      }
      if (Date.now() >= deadline) {
        report('not-seen');
        return;
      }
      this.timer = setTimeout(
        () => {
          void poll();
        },
        // Whoever has paid is waiting to be brought back: at most ten seconds, longer only offline.
        Math.min(
          failures ? 1000 * 2 ** failures : 2000 * 2 ** looks++,
          failures ? 30000 : 10000,
          deadline - Date.now(),
        ),
      );
    };
    void poll();
  }
}
