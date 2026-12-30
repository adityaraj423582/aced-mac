import {
  OWN_KEYS_PACK,
  PAYMENT_ARRIVED,
  PurchaseTracker,
  type AcedApi,
  type OrderSummary,
  type PublicState,
} from '@aced/core';
import { payingIn } from './plans';

type Progress = 'waiting' | 'paid' | 'not-seen' | 'unclear';

/**
 * Buying a plan, or interviews with own keys: the checkout opens in the browser, and ACED looks for
 * the payment by itself. The account page and setup both start it and show how it goes.
 */
export function createPurchase(deps: {
  api: AcedApi;
  state: () => PublicState;
  refresh: () => Promise<void>;
  /** Nothing is bought or asked for while an interview is on. */
  busy: () => boolean;
  /** How it goes has changed. */
  changed: () => void;
}) {
  const { api, state, refresh, changed } = deps;
  const tracker = new PurchaseTracker();
  let request: { plan: string; id: string } | null = null;
  let order: string | null = null;
  let orders: OrderSummary[] = [];
  let opening = false;
  let progress: { plan: string; value: Progress } | null = null;

  function report(plan: string, value: Progress) {
    progress = { plan, value };
    if (value === 'paid') {
      request = null;
      order = null;
    }
    changed();
  }
  async function buy(plan: string, renew?: true) {
    if (opening) return;
    opening = true;
    changed();
    const choice = [plan, payingIn(state()), renew].join(':');
    if (request?.plan !== choice) request = { plan: choice, id: crypto.randomUUID() };
    try {
      order = await api.createCheckout(plan, 'razorpay', request.id, payingIn(state()), renew);
      tracker.start(sync, (value) => report(plan, value));
    } catch (error) {
      // The server hands out a pending order again, even for a new request: trying later is safe.
      request = null;
      if (error instanceof Error && error.message.endsWith(PAYMENT_ARRIVED)) {
        tracker.cancel();
        await sync();
        return report(plan, 'paid');
      }
      report(plan, 'unclear');
      throw error;
    } finally {
      opening = false;
      changed();
    }
  }
  /** Reads the orders and what is left. True once the order that was just made is paid. */
  async function sync() {
    const uid = state().account?.uid;
    if (!uid || deps.busy()) return false;
    const next = await api.orders();
    // What is left is read after the orders: an order seen as paid has its credit by then.
    await api.refreshAccount();
    if ((await api.state()).account?.uid !== uid) return false;
    orders = next;
    await refresh();
    return !!order && next.some((item) => item.id === order && item.status === 'paid');
  }
  /** Looked for now, because the user asks. */
  async function check() {
    const plan = progress?.plan;
    if (!(await sync()) || !plan) return;
    tracker.cancel();
    report(plan, 'paid');
  }
  // Back from the browser: whoever has just paid wants to see it now, not at the next look.
  window.addEventListener('focus', () => {
    if (order && progress && progress.value !== 'paid') void check().catch(() => {});
  });
  return {
    buy,
    sync,
    check,
    orders: () => orders,
    opening: () => opening,
    /** How the last purchase goes, in words; of own keys alone, or of the plans. */
    status(own: boolean): { text: string; value: Progress | '' } {
      if (!progress || (progress.plan === OWN_KEYS_PACK.id) !== own) return { text: '', value: '' };
      const texts: Record<Progress, string> = own
        ? {
            paid: 'Payment confirmed.',
            waiting: 'Waiting for your payment in the browser…',
            'not-seen': 'No payment seen yet. Do not pay twice for the same order.',
            // Setup itself says what went wrong.
            unclear: '',
          }
        : {
            paid: 'Payment confirmed. Your plan is ready.',
            waiting: 'Checkout is open in your browser. Waiting for payment confirmation…',
            'not-seen':
              'No payment seen yet. Check your Razorpay confirmation first, and do not pay twice for the same order.',
            unclear:
              'The checkout could not be confirmed. Check again before you order once more, and do not pay twice.',
          };
      return { text: texts[progress.value], value: progress.value };
    },
    /** An interview begins: nothing is asked of the server in the background. */
    rest: () => tracker.cancel(),
    /** Another account, or none. */
    forget() {
      tracker.cancel();
      order = null;
      request = null;
      progress = null;
      orders = [];
      changed();
    },
  };
}
export type Purchase = ReturnType<typeof createPurchase>;
