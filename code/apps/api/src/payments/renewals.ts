import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { getAll } from '../firestore';
import { ApiError, hash, requireThat } from '../interviews/lease';
import {
  RefusedError,
  type PaymentGateway,
  type PaymentOrder,
  type PaymentEvent,
  type SubscriptionState,
  type PaymentLink,
} from './payments';

const DAY = 86400;
export const GRACE = 5 * DAY;
export const terminal = (state: string) =>
  ['cancelled', 'halted', 'completed', 'expired'].includes(state);
// Different due queues let the scheduler ignore the other mode without dropping its work.
export const dueField = (live: boolean) => (live ? 'liveLookAt' : 'lookAt');
export const stopFields = (live: boolean, now: number) => ({
  cancelRequested: true,
  [dueField(live)]: now,
});
/** Calendar months on the merchant's clock. Clamp at the end of February, for example. */
export function nextMonth(at: number) {
  const offset = 19800;
  const d = new Date((at + offset) * 1000);
  const date = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + 2, 0);
  d.setUTCDate(Math.min(date, d.getUTCDate()));
  return d.getTime() / 1000 - offset;
}
/** Until when a payment lasts: Razorpay's own day, as long as that is about a month away. Asked while a
 * charge is under way, it can still name the day of the month before, or already the one after next. */
function lastsUntil(at: number, named?: number) {
  const end = nextMonth(at);
  return named && named > at + 20 * DAY && named < end + 2 * DAY ? named : end;
}
export interface Subscription {
  uid: string;
  live: boolean;
  pack: string;
  plan: string;
  firstOrder: string;
  currency: string;
  first: number;
  amount: number;
  state: string;
  expiresAt: number;
  nextAt: number;
  cancelRequested?: boolean;
  superseded?: boolean;
  payments?: string[];
  lastPaidAt?: number;
}
export interface Cycle {
  id: string;
  first: boolean;
  end: number;
}
type Credit = (event: PaymentEvent, digest: string, live: boolean, cycle: Cycle) => Promise<void>;

/** Razorpay operations happen outside transactions. Only the local payment transaction grants access. */
export class Renewals {
  constructor(
    private db: Firestore,
    private gateway: () => PaymentGateway,
    private now: () => number,
    private tell: (name: string, about: Record<string, unknown>) => void,
    private credit: Credit,
  ) {}
  private provider() {
    const provider = this.gateway().recurring;
    requireThat(provider, 503, 'Subscriptions unavailable');
    return provider;
  }
  private ref(id: string) {
    return this.db.doc('subscriptions/' + id);
  }
  /** One buyer makes the price, the others wait for it. Whoever began more than a minute ago never got
   * an answer: then it is made anew. A price too many at Razorpay does no harm. */
  private async plan(order: PaymentOrder) {
    const key = [
      order.razorpayLive ? 'live' : 'test',
      order.planId,
      order.currency,
      order.monthly,
    ].join('_');
    const ref = this.db.doc('subscriptionPlans/' + key);
    const found = await this.db.runTransaction(async (tx) => {
      const price = (await tx.get(ref)).data();
      if (price?.id) return String(price.id);
      if (price && price.createdAt > this.now() - 60) return undefined;
      tx.set(ref, { createdAt: this.now() });
      return null;
    });
    if (found) return found;
    if (found === null) {
      try {
        const id = await this.provider().plan(order);
        await ref.set({ id });
        return id;
      } catch (error) {
        if (error instanceof RefusedError) await ref.delete();
        else this.tell('subscription-plan-check', { key });
        throw error;
      }
    }
    for (let i = 0; i < 20; i++) {
      await new Promise((done) => setTimeout(done, 200));
      const doc = await ref.get();
      if (doc.data()?.id) return String(doc.data()!.id);
      if (!doc.exists) break;
    }
    throw new ApiError(503, 'The monthly price is being prepared. Try again shortly.');
  }
  async open(id: string, order: PaymentOrder) {
    const plan = await this.plan(order);
    const start = order.monthly !== order.amount ? nextMonth(this.now()) : undefined;
    const page = await this.provider().subscribe(plan, id, order, start);
    const live = order.razorpayLive === true;
    const saved = await this.db.runTransaction(async (tx) => {
      const [buyer, pending] = await getAll(
        tx,
        this.db.doc('users/' + order.uid),
        this.db.doc('orders/' + id),
      );
      const ref = this.ref(page.providerId);
      if (
        !buyer.exists ||
        buyer.data()?.deletionRequested ||
        !pending.exists ||
        pending.data()?.providerId ||
        pending.data()?.status !== 'creating' ||
        pending.data()?.expiresAt !== order.expiresAt
      ) {
        tx.create(ref, { live, ...stopFields(live, this.now()) });
        return false;
      }
      const sub: Subscription = {
        uid: order.uid,
        pack: order.planId,
        plan,
        firstOrder: id,
        live,
        currency: order.currency,
        first: order.amount,
        amount: order.monthly!,
        nextAt: start ?? nextMonth(this.now()),
        expiresAt: order.expiresAt,
        state: 'created',
      };
      tx.create(ref, { ...sub, [dueField(live)]: this.now() + 15 });
      tx.update(pending.ref, {
        ...page,
        subscriptionId: page.providerId,
        status: 'pending',
        lookAt: FieldValue.delete(),
      });
      return true;
    });
    if (!saved) {
      await this.stop(page.providerId, live);
      throw new ApiError(409, 'This payment page is no longer available.');
    }
    return page.url;
  }
  /** Record the wish before contacting the bank. Never claim success on a timeout. */
  async cancel(uid: string, live: boolean, plan?: string, nextAt?: number) {
    const id = await this.db.runTransaction(async (tx) => {
      const ent = await tx.get(this.db.doc('entitlements/' + uid));
      const data = ent.data();
      const renewal = data?.renewal;
      requireThat(
        renewal &&
          data?.renewalLive === live &&
          (!plan || renewal.plan === plan) &&
          (!nextAt || renewal.nextAt === nextAt),
        409,
        'Refresh your account before cancelling.',
      );
      if (renewal.ending) return null;
      const sub = await tx.get(this.ref(data!.renewalId));
      requireThat(
        sub.data()?.uid === uid && sub.data()?.live === live,
        409,
        'Refresh your account before cancelling.',
      );
      tx.update(sub.ref, stopFields(live, this.now()));
      tx.update(ent.ref, { 'renewal.cancelling': true, billingRevision: FieldValue.increment(1) });
      return sub.id;
    });
    return !id || this.stop(id, live);
  }
  async stop(id: string, live: boolean): Promise<boolean> {
    const ref = this.ref(id);
    const sub = (await ref.get()).data() as Subscription | undefined;
    if (!sub || sub.live !== live) return false;
    if (terminal(sub.state)) {
      if (sub.cancelRequested) await this.finish(id, live, { state: sub.state });
      return true;
    }
    try {
      const provider = this.provider();
      // A lost confirmation can cause the next cancel to be refused as already cancelled.
      const result = await provider.cancel(id).catch(() => provider.state(id));
      if (terminal(result.state)) {
        await this.finish(id, live, result);
        return true;
      }
    } catch {
      /* the durable request remains due */
    }
    this.tell('subscription-cancel-pending', { subscription: id });
    await this.db.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (current.exists && !terminal(current.data()!.state))
        tx.update(ref, stopFields(live, this.now() + 60));
    });
    return false;
  }
  private async finish(id: string, live: boolean, result: SubscriptionState) {
    const ref = this.ref(id);
    await this.db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      const sub = doc.data() as Subscription | undefined;
      if (!sub || sub.live !== live) return;
      if (!sub.uid) {
        tx.delete(ref);
        return;
      }
      const [ent, order] = await getAll(
        tx,
        this.db.doc('entitlements/' + sub.uid),
        this.db.doc('orders/' + sub.firstOrder),
      );
      if (ent.data()?.renewalId === id && !ent.data()!.renewal.ending) {
        const next = ent.data()!.renewal.nextAt;
        tx.update(ent.ref, {
          periodEnd: next,
          'renewal.ending': true,
          'renewal.cancelling': FieldValue.delete(),
          billingRevision: FieldValue.increment(1),
        });
      }
      if (order.exists && !order.data()?.credited)
        tx.update(order.ref, {
          status: result.state === 'expired' ? 'expired' : 'cancelled',
          expiresAt: this.now(),
          lookAt: FieldValue.delete(),
        });
      // One last look a day later finds a charge that was made in the same moment.
      const known = terminal(sub.state);
      tx.update(ref, {
        state: result.state,
        cancelRequested: FieldValue.delete(),
        [dueField(live)]: known ? FieldValue.delete() : this.now() + DAY,
      });
    });
  }
  /** A signed message is just a hint. Read the whole invoice history, oldest first. */
  async sync(id: string, live: boolean): Promise<PaymentLink | null> {
    const ref = this.ref(id);
    const doc = await ref.get();
    const sub = doc.data() as Subscription | undefined;
    if (!sub) return null;
    requireThat(sub.live === live, 400, 'Subscription mode mismatch');
    if (!sub.uid) {
      await this.stop(id, live);
      return null;
    }
    const provider = this.provider();
    const [status, invoices] = await Promise.all([provider.state(id), provider.invoices(id)]);
    requireThat(
      (!status.order || status.order === sub.firstOrder) &&
        (!status.plan || status.plan === sub.plan),
      502,
      'Subscription details mismatch',
    );
    // Razorpay would go on with a halted one as soon as the card works again. Nobody expects that.
    if (status.state === 'halted') await provider.cancel(id).catch(() => undefined);
    const payments = [...new Map(invoices.map((p) => [p.paymentId, p])).values()];
    if (!payments.length && !terminal(status.state) && status.state !== 'created')
      this.tell('subscription-invoice-missing', { subscription: id, state: status.state });
    for (const [index, payment] of payments.entries()) {
      if (sub.payments?.includes(payment.paymentId)) continue;
      const first = index === 0;
      if (
        payment.amount !== (first ? sub.first : sub.amount) ||
        payment.currency !== sub.currency ||
        !payment.at
      ) {
        this.tell('subscription-invoice-mismatch', {
          subscription: id,
          payment: payment.paymentId,
        });
        continue;
      }
      const following = payments[index + 1];
      const end = following
        ? Math.min(following.at, nextMonth(payment.at))
        : lastsUntil(payment.at, status.nextAt);
      const orderId = first ? sub.firstOrder : hash(id + ':' + payment.paymentId).slice(0, 40);
      await this.credit(
        {
          ...payment,
          kind: 'paid',
          provider: 'razorpay',
          eventId: 'invoice_' + payment.paymentId,
          providerId: id,
          orderId,
        },
        hash(JSON.stringify([id, payment.paymentId, payment.amount, payment.currency, payment.at])),
        live,
        { id, first, end },
      );
    }
    const ended = terminal(status.state);
    if (ended) await this.finish(id, live, status);
    else
      await this.db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        const current = latest.data() as Subscription | undefined;
        if (!current?.uid || terminal(current.state) || current.cancelRequested) return;
        // Never let a slower lookup put an old due date back.
        if ((current.lastPaidAt ?? 0) > (payments.at(-1)?.at ?? 0)) return;
        tx.update(ref, { state: status.state, ...this.schedule(current) });
      });
    const order = (await this.db.doc('orders/' + sub.firstOrder).get()).data();
    if (!order) return null;
    return {
      providerId: id,
      url: order.url,
      state: order.credited ? 'paid' : ended ? 'over' : 'open',
      awaitingInvoice:
        !order.credited && (payments.length > 0 || (!ended && status.state !== 'created')),
    };
  }
  /** When to look again. A month that nobody paid for in 7 days ends the renewal, so that no charge can
   * come weeks after the plan has ended. */
  private schedule(sub: Subscription): Record<string, unknown> {
    const now = this.now();
    const due = sub.payments?.length ? sub.nextAt : sub.expiresAt;
    const elapsed = now - due;
    if (elapsed >= 7 * DAY && sub.payments?.length) return stopFields(sub.live, now);
    const delay =
      elapsed < 0
        ? sub.payments?.length
          ? due - now + 15
          : Math.min(120, Math.max(15, Math.floor((now - sub.expiresAt + 3600) / 10)))
        : Math.min(21600, Math.max(60, Math.floor(elapsed / 4)));
    return {
      [dueField(sub.live)]:
        elapsed >= 7 * DAY ? FieldValue.delete() : Math.min(now + delay, due + 7 * DAY),
    };
  }
  async due(live: boolean, uid?: string) {
    const field = dueField(live);
    const all = this.db.collection('subscriptions');
    const docs = await (
      uid
        ? all.where('uid', '==', uid)
        : all.where(field, '<=', this.now()).orderBy(field).limit(20)
    ).get();
    const due = docs.docs.filter(
      (doc) => doc.data().live === live && doc.data()[field] <= this.now(),
    );
    for (let i = 0; i < due.length; i += 5)
      await Promise.all(
        due.slice(i, i + 5).map(async (doc) => {
          if (doc.data().cancelRequested) return this.stop(doc.id, live);
          try {
            await this.sync(doc.id, live);
          } catch {
            this.tell('subscription-look-failed', { subscription: doc.id });
            await this.db.runTransaction(async (tx) => {
              const fresh = await tx.get(doc.ref);
              if (fresh.updateTime?.isEqual(doc.updateTime))
                tx.update(doc.ref, this.schedule(doc.data() as Subscription));
            });
          }
        }),
      );
    return due.length;
  }
  /** Deletion is already locked. Leave only the remote number and its mode until confirmed. */
  async erase(uid: string, live: boolean) {
    const docs = await this.db.collection('subscriptions').where('uid', '==', uid).get();
    await Promise.all(
      docs.docs.map(async (doc) => {
        const sub = doc.data() as Subscription;
        if (terminal(sub.state)) return doc.ref.delete();
        await doc.ref.set({ live: sub.live, ...stopFields(sub.live, this.now()) });
        if (sub.live === live) await this.stop(doc.id, live);
      }),
    );
  }
}
