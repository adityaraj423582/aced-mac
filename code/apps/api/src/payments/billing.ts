import { randomUUID } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  OWN_KEYS_PACK,
  PACKS,
  PAID_INTERVIEW_MAX_SECONDS,
  SESSION_PACKS,
  TRIAL_SECONDS,
  USAGE_PACKS,
  PAYMENT_ARRIVED,
  YEAR_PACKS,
  dollarPrice,
  packPrice,
  type CheckoutResult,
  type Currency,
  type OrderSummary,
} from '@aced/core';
import {
  Renewals,
  GRACE,
  dueField,
  stopFields,
  terminal,
  type Cycle,
  type Subscription,
} from './renewals';
import { getAll } from '../firestore';
import { ApiError, hash, requireThat } from '../interviews/lease';
import { credits } from '../interviews/balance';
import {
  RefusedError,
  type PaymentEvent,
  type PaymentGateway,
  type PaymentLink,
  type PaymentOrder,
} from './payments';

/** What an order for a plan would hold. Only the first two are on sale: the others are what people
 * may have bought before, and Razorpay's test mode still sells them so that they stay tested. */
function offered(planId: string, live: boolean) {
  if (planId === OWN_KEYS_PACK.id)
    return { ...OWN_KEYS_PACK, seconds: 0, validityDays: 0, gives: { ownKeys: true as const } };
  const usage = USAGE_PACKS.find((pack) => pack.id === planId);
  if (usage) return { ...usage, gives: { usage: true as const } };
  if (live) return undefined;
  const counted = [...SESSION_PACKS, ...YEAR_PACKS].find((pack) => pack.id === planId);
  if (counted) return { ...counted, gives: { sessions: counted.sessions } };
  const hours = PACKS.find((pack) => pack.id === planId);
  return hours && { ...hours, gives: {} };
}

/** How long a payment page stays open. */
const PAGE_SECONDS = 3600;
/** A payment begun in the last moment arrives a little after its page has closed. */
const AFTERMATH_SECONDS = 900;
/** While Razorpay cannot be reached, an order is not given up that soon. */
const GIVE_UP_SECONDS = 86400;
/** Whoever has opened the page pays soon or not at all: Razorpay is asked less and less often. */
const nextLook = (order: PaymentOrder, now: number) =>
  now + Math.min(300, Math.max(15, Math.floor((now - order.createdAt) / 10)));
const OPENING = 'Your payment page is being opened. Try again in a moment.';
const NOT_REACHED = 'Razorpay does not answer right now. Try again in a moment.';
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : 'Unknown');

/** What somebody wants to pay for, and how. */
interface Wanted {
  renew: boolean;
  uid: string;
  plan: NonNullable<ReturnType<typeof offered>>;
  live: boolean;
  currency: Currency;
  /** The number of the order, should it be a new one. */
  id: string;
}

/**
 * Orders, payments and what they give.
 *
 * A payment is heard of in two ways. Razorpay sends a message, as a rule within seconds; and ACED
 * asks about every open order itself, when the buyer looks and once a minute, so that a message
 * that gets lost costs nobody their plan. Both end in `event`, which credits an order once.
 */
export class Billing {
  readonly renewals: Renewals;
  constructor(
    private db: Firestore,
    private gateway: () => PaymentGateway,
    private now = () => Math.floor(Date.now() / 1000),
    /** For the log. */
    private tell: (name: string, about: Record<string, unknown>) => void = () => {},
    private readonly providerLive?: boolean,
  ) {
    this.renewals = new Renewals(db, gateway, now, tell, (e, digest, live, cycle) =>
      this.event(e, digest, live, cycle),
    );
  }
  async renews() {
    return (await this.db.doc('config/livePayments').get()).data()?.renews === true;
  }
  /** Whether buyers abroad can pay in dollars. The owner says so, once Razorpay has allowed it. */
  async dollars() {
    return (await this.db.doc('config/livePayments').get()).data()?.dollars === true;
  }
  /**
   * The payment page for a plan, or for the own keys. One of each kind is open at a time: the same
   * choice gets the same page again, and another choice calls the old page off. Razorpay is asked
   * before either, so nobody who has just paid is sent to pay once more.
   */
  async checkout(
    uid: string,
    planId: string,
    requestId: string,
    live = false,
    currency: Currency = 'INR',
    renew = false,
  ): Promise<CheckoutResult> {
    const plan = offered(planId, live);
    requireThat(plan, 400, 'Unknown interview pack. Update ACED to view the current plans.');
    const id = hash(`${live ? 'razorpay-live:' : ''}${uid}:${requestId}`).slice(0, 40);
    if (renew)
      requireThat(
        'usage' in plan.gives && (await this.renews()),
        400,
        'Monthly renewal is not available. Pay once instead.',
      );
    const wanted = { uid, plan, live, currency, id, renew };
    let asked: { id: string; made: boolean } | undefined;
    for (let round = 0; round < 3; round++) {
      const { id, order, fits, make } = await this.choose(wanted, asked);
      if (make) return { orderId: id, url: await this.open(id, order) };
      let link = await this.ask(id, order);
      if (link?.state === 'open' && !link.awaitingInvoice && !fits) {
        if (order.subscriptionId) {
          const ended = await this.renewals.stop(order.subscriptionId, live);
          requireThat(ended, 502, NOT_REACHED);
          link = await this.renewals.sync(order.subscriptionId, live);
        } else
          link = await this.gateway()
            .cancel(id, link)
            .catch(() => undefined);
        if (link && !order.subscriptionId) await this.keep(id, order, link);
      }
      requireThat(
        !link?.awaitingInvoice,
        409,
        'The monthly payment needs confirmation. Please check your account before paying again.',
      );
      requireThat(link?.state !== 'paid', 409, PAYMENT_ARRIVED);
      // The page that is there already works, also while Razorpay cannot be asked about it.
      const url = link === undefined ? order.url : link?.state === 'open' ? link.url : undefined;
      if (url && fits) return { orderId: id, url };
      requireThat(link !== undefined && !url, 502, NOT_REACHED);
      asked = { id, made: link !== null };
    }
    throw new ApiError(409, OPENING);
  }
  /** The order to go on with: the open one, as long as Razorpay has not been asked about it, or a
   * new one, for which the page has still to be made. */
  private choose(
    { uid, plan, live, currency, id, renew }: Wanted,
    asked?: { id: string; made: boolean },
  ) {
    const now = this.now();
    const forOwnKeys = 'ownKeys' in plan.gives;
    // An open order for a plan does not keep anybody from paying for their own keys.
    const field = forOwnKeys
      ? live
        ? 'liveOwnKeysOrderId'
        : 'ownKeysOrderId'
      : live
        ? 'liveRazorpayPendingOrderId'
        : 'pendingOrderId';
    const price = currency === 'USD' ? dollarPrice(plan, now) : packPrice(plan, now);
    requireThat(price, 400, 'This is sold in rupees only.');
    const page = { creatingUntil: now + 45, expiresAt: now + PAGE_SECONDS, lookAt: now + 15 };
    return this.db.runTransaction(async (tx) => {
      const [user, customer, taken, entitlement] = await getAll(
        tx,
        this.db.doc(`users/${uid}`),
        this.db.doc(`billingCustomers/${uid}`),
        this.db.doc(`orders/${id}`),
        this.db.doc(`entitlements/${uid}`),
      );
      requireThat(user.exists && !user.data()?.deletionRequested, 410, 'Account deleting');
      requireThat(
        !entitlement.data()?.flagged,
        403,
        'Billing review required. Contact support before buying another pack.',
      );
      requireThat(
        !forOwnKeys || entitlement.data()?.ownKeys !== true,
        409,
        'This is already paid for. Refresh your account.',
      );
      const ent = entitlement.data();
      if (!forOwnKeys && ent?.renewal && !ent.renewal.ending) {
        requireThat(
          ent.renewalLive === live,
          409,
          'Please contact support before changing payment mode.',
        );
        requireThat(
          ent.renewal.plan !== plan.id,
          409,
          'This plan already renews each month. You can manage it in Account.',
        );
        requireThat(
          !ent.renewal.cancelling,
          409,
          'Your cancellation is being confirmed. Please wait before changing plans.',
        );
      }
      const openId = customer.data()?.[field] as string | undefined;
      const open = openId ? await tx.get(this.db.doc(`orders/${openId}`)) : null;
      const before = open?.data() as PaymentOrder | undefined;
      if (open && before && !before.credited && before.expiresAt > now) {
        const fits =
          before.planId === plan.id &&
          before.currency === currency &&
          (Boolean(before.monthly) === renew || before.fallback === true);
        // Another click is having its page made at this moment.
        requireThat(before.url || (before.creatingUntil ?? 0) <= now, 409, OPENING);
        if (open.id !== asked?.id) return { id: open.id, order: before, fits, make: false };
        if (fits && !asked.made) {
          tx.update(open.ref, page);
          return { id: open.id, order: { ...before, ...page }, fits, make: true };
        }
        tx.update(open.ref, { status: 'cancelled', expiresAt: now, lookAt: now + 60 });
      }
      const hour = Math.floor(now / 3600);
      const count = customer.data()?.checkoutHour === hour ? customer.data()!.checkoutCount : 0;
      requireThat(count < 10, 429, 'Checkout limit reached; try again later.');
      const order: PaymentOrder = {
        uid,
        planId: plan.id,
        provider: 'razorpay',
        ...(live ? { razorpayLive: true } : {}),
        ...plan.gives,
        ...(renew ? { monthly: price.amount } : {}),
        name: plan.name,
        amount: price.amount,
        currency: price.currency,
        seconds: plan.seconds,
        validityDays: plan.validityDays,
        createdAt: now,
        status: 'creating',
        ...page,
      };
      const fresh = taken.exists ? hash(randomUUID()).slice(0, 40) : id;
      tx.create(this.db.doc(`orders/${fresh}`), order);
      tx.set(
        customer.ref,
        { [field]: fresh, checkoutHour: hour, checkoutCount: count + 1 },
        { merge: true },
      );
      return { id: fresh, order, fits: true, make: true };
    });
  }
  /** Has Razorpay make the page of an order, outside of the transactions, which may run twice. */
  private async open(id: string, { uid, currency }: PaymentOrder) {
    const ref = this.db.doc(`orders/${id}`);
    const order = (await ref.get()).data() as PaymentOrder;
    let page: Awaited<ReturnType<PaymentGateway['checkout']>>;
    try {
      if (order.monthly) {
        try {
          return await this.renewals.open(id, order);
        } catch (error) {
          if (!(error instanceof RefusedError)) throw error;
          this.tell('subscription-refused', { order: id, currency });
          await ref.update({ monthly: FieldValue.delete(), fallback: true });
          delete order.monthly;
        }
      }
      page = await this.gateway().checkout(id, order);
    } catch (error) {
      this.tell('payment-page-failed', { order: id, currency, reason: reasonOf(error) });
      const now = this.now();
      // Refused: there is none. Otherwise the next click asks Razorpay whether there is one.
      await ref.update(
        error instanceof RefusedError
          ? { status: 'cancelled', expiresAt: now, lookAt: FieldValue.delete() }
          : { creatingUntil: now },
      );
      throw new ApiError(
        502,
        currency === 'USD' && error instanceof RefusedError
          ? 'Payment in dollars is not possible right now. Nothing was charged. Write to support, or pay in rupees.'
          : 'Razorpay could not open the payment page. Nothing was charged. Try again in a moment.',
      );
    }
    await this.db.runTransaction(async (tx) => {
      const [order, user] = await getAll(tx, ref, this.db.doc(`users/${uid}`));
      requireThat(
        order.exists && user.exists && !user.data()?.deletionRequested,
        410,
        'Account deleting',
      );
      tx.update(order.ref, {
        ...page,
        status: order.data()?.credited ? order.data()!.status : 'pending',
        updatedAt: this.now(),
      });
    });
    return page.url;
  }
  /** Asks Razorpay about an order, and keeps what it says. Undefined: it did not answer. */
  private async ask(id: string, order: PaymentOrder) {
    let link: PaymentLink | null | undefined;
    try {
      if (order.subscriptionId)
        return await this.renewals.sync(order.subscriptionId, order.razorpayLive === true);
      if (order.monthly) {
        await this.keep(id, order, null);
        return null;
      } // No URL was ever handed to the buyer.
      link = await this.gateway().look(id, order);
    } catch (error) {
      this.tell('payment-look-failed', { order: id, reason: reasonOf(error) });
    }
    if (!order.subscriptionId) await this.keep(id, order, link);
    return link;
  }
  /** Credits an order that Razorpay calls paid, and settles when to ask about it again. */
  private async keep(id: string, order: PaymentOrder, link: PaymentLink | null | undefined) {
    if (link?.payment) {
      const { paymentId } = link.payment;
      const told = { order: id, after: this.now() - order.createdAt };
      try {
        await this.event(
          {
            ...link.payment,
            eventId: `look_${paymentId}`,
            provider: 'razorpay',
            kind: 'paid',
            orderId: id,
            providerId: link.providerId,
          },
          hash(`${id}:${paymentId}`),
          order.razorpayLive === true,
        );
        this.tell('payment-found', told);
      } catch (error) {
        this.tell('payment-look-failed', { ...told, reason: reasonOf(error) });
      }
    }
    await this.db.runTransaction(async (tx) => {
      const doc = await tx.get(this.db.doc(`orders/${id}`));
      const current = doc.data() as PaymentOrder | undefined;
      if (!current || current.credited || current.subscriptionId) return;
      const now = this.now();
      const wait = link === undefined ? GIVE_UP_SECONDS : AFTERMATH_SECONDS;
      if (now >= current.expiresAt + wait)
        tx.update(doc.ref, {
          lookAt: FieldValue.delete(),
          ...(current.status === 'cancelled' ? {} : { status: 'expired' }),
        });
      else
        tx.update(doc.ref, {
          lookAt: nextLook(current, now),
          ...(link && current.status === 'creating'
            ? { url: link.url, providerId: link.providerId, status: 'pending' }
            : {}),
        });
    });
  }
  /** Once a minute: the open orders that nobody is looking at, because ACED was closed, say. */
  async catchUp(live = false) {
    const due = await this.db
      .collection('orders')
      .where('lookAt', '<=', this.now())
      .orderBy('lookAt')
      .limit(30)
      .get();
    for (let i = 0; i < due.size; i += 5)
      await Promise.all(
        due.docs.slice(i, i + 5).map(async (doc) => {
          const order = doc.data() as PaymentOrder;
          // With the keys for real payments nobody can ask about a test, nor the other way round.
          if ((order.razorpayLive === true) !== live)
            await doc.ref.update({ lookAt: FieldValue.delete() });
          else await this.ask(doc.id, order);
        }),
      );
    return due.size + (await this.renewals.due(live));
  }
  /** The orders of somebody who is looking at them now, so what is open is asked about first. */
  async orders(uid: string, live = false): Promise<OrderSummary[]> {
    const read = () =>
      this.db
        .collection('orders')
        .where('uid', '==', uid)
        .orderBy('createdAt', 'desc')
        .limit(20)
        .get();
    const now = this.now();
    await this.renewals.due(live, uid);
    let found = await read();
    const due = found.docs.filter((doc) => {
      const o = doc.data() as PaymentOrder;
      // An order from before ACED asked by itself has no time for it yet.
      const open = /^(creating|pending)$/.test(o.status) && now < o.expiresAt + AFTERMATH_SECONDS;
      return (
        !o.credited &&
        !o.subscriptionId &&
        (o.razorpayLive === true) === live &&
        (o.lookAt === undefined ? open : o.lookAt <= now)
      );
    });
    if (due.length) {
      await Promise.all(due.slice(0, 3).map((doc) => this.ask(doc.id, doc.data() as PaymentOrder)));
      found = await read();
    }
    return found.docs
      .filter((doc) => doc.data().status !== 'cancelled')
      .map((doc) => {
        const o = doc.data() as PaymentOrder;
        return {
          id: doc.id,
          planId: o.planId,
          provider: o.provider,
          amount: o.amount,
          currency: o.currency,
          status: !o.credited && o.expiresAt <= now ? 'expired' : o.status,
          createdAt: o.createdAt,
          ...(o.paidAt ? { paidAt: o.paidAt } : {}),
        };
      });
  }
  async event(e: PaymentEvent, digest: string, razorpayLive = false, cycle?: Cycle): Promise<void> {
    const isLiveRazorpay = razorpayLive;
    const providerKey = isLiveRazorpay ? 'razorpay_live' : 'razorpay';
    const eventRef = this.db.doc(`billingEvents/${providerKey}_${hash(e.eventId)}`);
    const paymentRef = this.db.doc(`billingPayments/${providerKey}_${hash(e.paymentId)}`);
    const cancel = await this.db.runTransaction(async (tx) => {
      const [event, payment] = await getAll(tx, eventRef, paymentRef);
      if (event.exists) {
        requireThat(event.data()?.digest === digest, 400, 'Event ID payload mismatch');
        return;
      }
      const p = payment.data() ?? {};
      requireThat(!p.currency || p.currency === e.currency, 400, 'Payment currency mismatch');
      let refunded = Number(p.refundedAmount ?? 0);
      const refunds = { ...p.refunds } as Record<string, number>;
      if (e.kind === 'refund') {
        if (e.refundId && refunds[e.refundId] === undefined) {
          refunded += e.amount;
          refunds[e.refundId] = e.amount;
        }
      }
      const disputed = p.disputed === true || e.kind === 'dispute';
      requireThat(
        !p.orderId || !e.orderId || p.orderId === e.orderId,
        400,
        'Payment/order mismatch',
      );
      const orderId = e.orderId ?? (p.orderId as string | undefined);
      const orderDoc = orderId ? await tx.get(this.db.doc(`orders/${orderId}`)) : null;
      const subDoc = cycle ? await tx.get(this.db.doc('subscriptions/' + cycle.id)) : null;
      const sub = subDoc?.data() as Subscription | undefined;
      // A deletion can finish while the provider is answering.
      if (cycle && (!sub?.uid || !orderDoc)) return;
      let found = orderDoc?.data() as
        | (PaymentOrder & {
            grantedSeconds?: number;
            grantedSessions?: number;
            revokedSessions?: number;
          })
        | undefined;
      if (cycle && sub && orderDoc) {
        requireThat(
          sub.live === isLiveRazorpay &&
            (cycle.first
              ? sub.firstOrder === orderId
              : orderId === hash(cycle.id + ':' + e.paymentId).slice(0, 40)),
          400,
          'Unexpected subscription order',
        );
        if (!found && !cycle.first) {
          const firstOrder = (await tx.get(this.db.doc('orders/' + sub.firstOrder))).data() as
            | PaymentOrder
            | undefined;
          if (!firstOrder) return;
          found = {
            uid: sub.uid,
            planId: sub.pack,
            name: firstOrder.name,
            provider: 'razorpay',
            providerId: cycle.id,
            subscriptionId: cycle.id,
            ...(sub.live ? { razorpayLive: true as const } : {}),
            usage: true,
            monthly: sub.amount,
            amount: sub.amount,
            currency: sub.currency,
            seconds: firstOrder.seconds,
            validityDays: firstOrder.validityDays,
            createdAt: e.at,
            expiresAt: cycle.end,
            status: 'pending',
          };
        }
        requireThat(
          found?.uid === sub.uid && found.subscriptionId === cycle.id,
          400,
          'Wrong subscription owner',
        );
      }
      const o = found;
      if (o) {
        if (e.kind === 'paid')
          requireThat(
            o.subscriptionId === cycle?.id && (!o.monthly || !!cycle),
            400,
            'Subscription invoice required',
          );
        requireThat((o.razorpayLive === true) === isLiveRazorpay, 400, 'Payment mode mismatch');
      } else if (isLiveRazorpay && e.kind === 'paid') {
        // The merchant can collect payments through other Razorpay links.
        return;
      }
      const related = o
        ? await getAll(
            tx,
            this.db.doc(`users/${o.uid}`),
            this.db.doc(`balances/${o.uid}`),
            this.db.doc(`entitlements/${o.uid}`),
          )
        : null;
      if (o) {
        requireThat(
          o.provider === e.provider && o.currency === e.currency,
          400,
          'Order provider/currency mismatch',
        );
        if (e.kind === 'paid')
          requireThat(
            e.amount === o.amount &&
              (!o.providerId || o.providerId === e.providerId) &&
              (!o.paymentId || o.paymentId === e.paymentId),
            400,
            'Order payment mismatch',
          );
      }
      const user = related?.[0],
        balance = related?.[1],
        entitlement = related?.[2];
      const known =
        o &&
        orderDoc &&
        user?.exists &&
        !user.data()?.deletionRequested &&
        balance?.exists &&
        entitlement?.exists;
      let cancelId: string | undefined;
      // Money back holds the account, so nothing may be charged for it any more. A payment that gave
      // nothing, because it came after a change of plan, goes back without that.
      const held = disputed || (refunded > 0 && !o?.ownKeys && o?.grantedSeconds !== 0);
      if (known && held) {
        const { renewal, renewalId, renewalLive } = entitlement.data()!;
        const running = renewal && !renewal.ending && renewalLive === isLiveRazorpay;
        cancelId = running ? (renewalId as string) : o.subscriptionId;
        if (cancelId)
          tx.update(
            this.db.doc('subscriptions/' + cancelId),
            stopFields(isLiveRazorpay, this.now()),
          );
        if (running)
          tx.update(entitlement.ref, {
            'renewal.cancelling': true,
            billingRevision: FieldValue.increment(1),
          });
      }
      if (known && o.ownKeys) {
        // Of the plans nothing changes. The right goes back with the money.
        if (o.credited || e.kind === 'paid') {
          const ent = entitlement.data()!;
          // Only the payment that gave the right can take it back: an older one, refunded long ago
          // and now disputed, says nothing about the one after it.
          const itsRight = o.credited
            ? (ent.ownKeysOrder ?? orderDoc.id) === orderDoc.id
            : ent.ownKeys !== true;
          tx.update(orderDoc.ref, {
            status: disputed ? 'disputed' : refunded > 0 ? 'refunded' : 'paid',
            ...(o.credited
              ? {}
              : {
                  credited: true,
                  paidAt: e.at,
                  paymentId: e.paymentId,
                  providerId: e.providerId,
                  lookAt: FieldValue.delete(),
                }),
          });
          tx.set(
            entitlement.ref,
            {
              ...(itsRight
                ? { ownKeys: !disputed && refunded < o.amount, ownKeysOrder: orderDoc.id }
                : {}),
              flagged: ent.flagged === true || disputed,
              billingRevision: (ent.billingRevision ?? 0) + 1,
            },
            { merge: true },
          );
        }
      } else if (known) {
        const b = credits(balance.data()!),
          ent = entitlement.data()!;
        const counted = o.sessions !== undefined;
        const purchased = o.sessions ?? o.seconds;
        const revoked = disputed
          ? purchased
          : Math.min(purchased, Math.ceil((purchased * refunded) / o.amount));
        const periodEnd = Number(ent.periodEnd ?? 0),
          now = this.now();
        let paid = periodEnd > now ? b.paidSeconds : 0;
        let paidSessions = periodEnd > now ? b.paidSessions : 0;
        let generation = b.paidGeneration,
          withheld = b.revokedReservedPaid,
          usageTotal = b.usageTotal;
        if (e.kind === 'paid' && !o.credited) {
          const receipt = (fields: Record<string, unknown>) => {
            if (orderDoc.exists)
              tx.update(orderDoc.ref, { ...fields, lookAt: FieldValue.delete() });
            else tx.create(orderDoc.ref, { ...o, ...fields });
          };
          let purchaseEnd = e.at + o.validityDays * 86400;
          const previous =
            ent.renewalLive === isLiveRazorpay ? (ent.renewalId as string | undefined) : undefined;
          const replace = previous && previous !== cycle?.id && !ent.renewal?.ending;
          const renewal: Record<string, unknown> = {};
          if (cycle && sub && subDoc) {
            const ended = terminal(sub.state);
            const replaced =
              previous !== cycle.id &&
              (cycle.first ? o.createdAt < (ent.lastPlanOrderAt ?? 0) : !!previous);
            const stale = sub.superseded || (sub.lastPaidAt ?? 0) > e.at || replaced;
            if (replaced && !ended) {
              cancelId = cycle.id;
              tx.update(subDoc.ref, { superseded: true, ...stopFields(sub.live, now) });
            }
            tx.update(subDoc.ref, {
              payments: FieldValue.arrayUnion(e.paymentId),
              ...(!stale
                ? {
                    lastPaidAt: e.at,
                    nextAt: cycle.end,
                    ...(!ended && !sub.cancelRequested
                      ? { [dueField(sub.live)]: cycle.end + 15 }
                      : {}),
                  }
                : {}),
            });
            if (stale) {
              this.tell('subscription-late-invoice', {
                subscription: cycle.id,
                payment: e.paymentId,
              });
              // Keep a receipt for support, but never reopen an old plan after a switch.
              receipt({
                credited: true,
                grantedSeconds: 0,
                status: disputed ? 'disputed' : refunded ? 'refunded' : 'paid',
                paidAt: e.at,
                paymentId: e.paymentId,
              });
              tx.set(paymentRef, {
                ...p,
                orderId: orderDoc.id,
                currency: e.currency,
                refundedAmount: refunded,
                refunds,
                disputed,
              });
              tx.create(eventRef, {
                digest,
                kind: e.kind,
                at: now,
                uid: o.uid,
                paymentKey: paymentRef.id,
              });
              return cancelId;
            }
            purchaseEnd = cycle.end + (ended ? 0 : GRACE);
            Object.assign(renewal, {
              renewalId: cycle.id,
              renewalLive: sub.live,
              renewal: {
                plan: sub.pack,
                nextAt: cycle.end,
                amount: sub.amount,
                currency: sub.currency,
                ...(ended ? { ending: true } : {}),
                ...(sub.cancelRequested || held ? { cancelling: true } : {}),
              },
            });
          } else if (previous) {
            Object.assign(renewal, {
              renewal: FieldValue.delete(),
              renewalId: FieldValue.delete(),
              renewalLive: FieldValue.delete(),
            });
          }
          if (previous && previous !== cycle?.id) {
            if (replace) cancelId ??= previous;
            tx.update(this.db.doc('subscriptions/' + previous), {
              superseded: true,
              ...(replace ? stopFields(isLiveRazorpay, now) : {}),
            });
          }
          // A renewed month starts anew. What is left of another plan stays, as with single payments.
          const fresh = periodEnd <= now || (!!cycle && !cycle.first);
          if (fresh) {
            paid = 0;
            paidSessions = 0;
            generation++;
            withheld = 0;
          }
          const grant = purchaseEnd > now ? Math.max(0, purchased - revoked) : 0;
          if (counted) paidSessions += grant;
          else paid += grant;
          // The bar starts anew from what there is now, a running interview's share included.
          if (o.usage) usageTotal = paid + (fresh ? 0 : b.reservedPaid);
          receipt({
            credited: true,
            paidAt: e.at,
            paymentId: e.paymentId,
            providerId: e.providerId,
            paidGeneration: generation,
            ...(counted
              ? { grantedSessions: grant, revokedSessions: revoked }
              : { grantedSeconds: grant, revokedSeconds: revoked }),
            status: disputed ? 'disputed' : refunded > 0 ? 'refunded' : 'paid',
          });
          tx.update(entitlement.ref, {
            tier: 'paid',
            plan: o.planId,
            provider: o.provider,
            periodEnd: fresh ? purchaseEnd : Math.max(periodEnd, purchaseEnd),
            ...renewal,
            ...(!cycle || cycle.first ? { lastPlanOrderAt: o.createdAt } : {}),
            paidSeconds: paid,
            paidSessions,
            allowanceSeconds:
              (ent.allowanceSeconds ?? TRIAL_SECONDS) +
              (counted ? grant * PAID_INTERVIEW_MAX_SECONDS : grant),
            flagged: ent.flagged === true || refunded > 0 || disputed,
            billingRevision: (ent.billingRevision ?? 0) + 1,
          });
        } else if (
          o.credited &&
          revoked > (counted ? (o.revokedSessions ?? 0) : (o.revokedSeconds ?? 0))
        ) {
          const alreadyRevoked = counted ? (o.revokedSessions ?? 0) : (o.revokedSeconds ?? 0);
          const granted = counted
            ? (o.grantedSessions ?? purchased)
            : (o.grantedSeconds ?? purchased);
          const deduction = Math.min(granted, revoked - alreadyRevoked);
          if (o.paidGeneration === generation && periodEnd > now) {
            if (counted) paidSessions = Math.max(0, paidSessions - deduction);
            else {
              withheld += Math.max(0, deduction - paid);
              paid = Math.max(0, paid - deduction);
            }
          }
          tx.update(orderDoc.ref, {
            ...(counted ? { revokedSessions: revoked } : { revokedSeconds: revoked }),
            status: disputed ? 'disputed' : 'refunded',
          });
          tx.set(
            entitlement.ref,
            {
              paidSeconds: paid,
              paidSessions,
              flagged: ent.flagged === true || held,
              billingRevision: (ent.billingRevision ?? 0) + 1,
            },
            { merge: true },
          );
        }
        // A second event for an already revoked payment never restores credit or clears a flag.
        tx.update(balance.ref, {
          trialSeconds: b.trialSeconds,
          paidSeconds: paid,
          paidSessions,
          paidGeneration: generation,
          revokedReservedPaid: withheld,
          usageTotal,
          ...(generation !== b.paidGeneration ? { reservedPaid: 0, reservedSession: false } : {}),
          remainingSeconds: b.trialSeconds + paid + paidSessions * PAID_INTERVIEW_MAX_SECONDS,
        });
      }
      tx.set(paymentRef, {
        ...p,
        currency: e.currency,
        refundedAmount: refunded,
        refunds,
        disputed,
        ...(orderId ? { orderId } : {}),
      });
      tx.create(eventRef, {
        digest,
        kind: e.kind,
        at: this.now(),
        ...(o ? { uid: o.uid } : {}),
        paymentKey: paymentRef.id,
      });
      return cancelId;
    });
    if (cancel && (this.providerLive === undefined || this.providerLive === isLiveRazorpay))
      await this.renewals.stop(cancel, isLiveRazorpay);
  }
}
