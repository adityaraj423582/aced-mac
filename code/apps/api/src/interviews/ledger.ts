import {
  IN_FLIGHT,
  PAID_INTERVIEW_MAX_SECONDS,
  TRIAL_SECONDS,
  usagePercent,
  type AdmissionPurpose,
} from '@aced/core';
import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { hash, requireThat, signLease, type Lease } from './lease';
import { getAll } from '../firestore';
import { credits } from './balance';
import { dayMoney, NEW_UNTIL } from './budget';
import { planOf, type Task } from '../answers/models';
import type { Plan } from '../keys/keys';
import type { AnswerTask } from '../answers/answers';

/** What the app shows while Managed admission is closed (config/pilot). */
export const ADMISSION_CLOSED =
  'ACED is not starting Managed interviews right now. Try again later; nothing was charged.';
/** What the app shows when answers stop during an interview that is already running: its time
 * so far still counts, so this must not say that nothing was charged. */
export const ANSWERS_PAUSED = 'ACED has paused Managed answers for now. Try again later.';
/** A paid interview admission that never received transcription, asked for at most one written
 * answer and no Code, and ended within this many seconds was Practice, Summary or a start that
 * failed: the interview is given back. Anything more counts as an interview. */
export const UNSTARTED_GRACE_SECONDS = 180;
/** Hours bought before the plans may be used two at a time. Everything else ends after an hour. */
const HOUR_PACK_MAX_SECONDS = 7200;
/** What transcription costs, in millionths of a dollar a second. */
const SPEECH_MICRO = 154;
/** The most one account can ask of the AI in a minute, in tokens. */
export const TOKENS_A_MINUTE = 100_000;
/** For how long the interview that used up a plan can still be summed up. */
const SUMMARY_SECONDS = 3600;
/** What the free trial does not have, and what it is told. */
const WITH_A_PLAN: Partial<Record<AnswerTask, string>> = {
  code: 'Solving code from the screen',
  explain: 'Explaining code from the screen',
  pseudocode: 'Pseudocode',
  summary: 'The summary',
};
/** How long a request may hold its place, should it never be closed: as long as it may take. */
const HOLD_SECONDS: Record<Task, number> = { classify: 35, answer: 65, code: 175 };

export interface Identity {
  uid: string;
  email: string;
  verified: boolean;
}
export interface AnswerRequest {
  /** What is asked for, where the kind of request leaves it open. */
  task?: AnswerTask;
  replaces?: string;
}
export interface Admission {
  uid: string;
  startedAt: number;
  maxEnd: number;
  leaseExpiry: number;
  sequence: number;
  reservedSeconds: number;
  chargedSeconds: number;
  status: 'active' | 'ended';
  tier: 'trial' | 'paid';
  /** Which models answer; absent from admissions of before 2027. */
  plan?: Plan;
  /** An interview of the free trial: spoken answers only, paid from the trial's money. */
  trial?: true;
  /** Admitted for one thing after the plan was used up, and not for an interview. */
  only?: AdmissionPurpose;
  reservedTrial?: number;
  reservedPaid?: number;
  reservedSession?: true;
  paidGeneration?: number;
  grants: number;
  code: number;
  /** Answers, summaries and Code requests admitted (turn checks excluded). */
  requests?: number;
  spendDay: string;
  slots: Record<string, { id: string; until: number }>;
}
/** The places taken in a session, but for the one of this request. */
const without = (session: FirebaseFirestore.DocumentData | undefined, requestId: string) =>
  Object.fromEntries(
    Object.entries((session as Admission | undefined)?.slots ?? {}).filter(
      ([, slot]) => slot.id !== requestId,
    ),
  );
/** The day's money after a change, for everybody and, in the trial, in the trial's own share too. */
function booked(
  spend: FirebaseFirestore.DocumentData | undefined,
  change: { reserved: number; spent?: number; ai?: number },
  trial: boolean,
) {
  const plus = (name: string, more = 0) => Math.max(0, Number(spend?.[name] ?? 0) + more);
  return {
    reservedMicro: plus('reservedMicro', change.reserved),
    spentMicro: plus('spentMicro', change.spent),
    ...(change.ai === undefined ? {} : { llmSpentMicro: plus('llmSpentMicro', change.ai) }),
    ...(trial
      ? {
          trialReservedMicro: plus('trialReservedMicro', change.reserved),
          trialSpentMicro: plus('trialSpentMicro', change.spent),
        }
      : {}),
  };
}
/**
 * Whether an interview of a pack goes back when it ends after `charged` seconds: time credits have
 * paid for it, or nothing was heard and next to nothing asked.
 */
function goesBack(s: Admission, charged: number): boolean {
  const reserved = (s.reservedTrial ?? s.reservedSeconds) + (s.reservedPaid ?? 0);
  const paidByTime = reserved > 0 && charged <= reserved;
  const unstarted =
    s.grants === 0 && s.code === 0 && (s.requests ?? 0) <= 1 && charged <= UNSTARTED_GRACE_SECONDS;
  return s.reservedSession === true && (paidByTime || unstarted);
}
export class Ledger {
  constructor(
    readonly db: Firestore,
    private secret: () => string,
    readonly now = () => Math.floor(Date.now() / 1000),
  ) {}
  private ref(path: string) {
    return this.db.doc(path);
  }
  private async limits(tx: Transaction, entries: [string, number, number][]) {
    const refs = entries.map(([key, period]) =>
      this.ref(`limits/${hash(key)}_${Math.floor(this.now() / period)}`),
    );
    const docs = await getAll(tx, ...refs);
    docs.forEach((doc, i) => {
      const period = entries[i]![1],
        minutes = Math.ceil((period - (this.now() % period)) / 60);
      requireThat(
        (doc.data()?.count ?? 0) < entries[i]![2],
        429,
        `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      );
    });
    return () =>
      docs.forEach((doc, i) =>
        tx.set(refs[i]!, {
          count: (doc.data()?.count ?? 0) + 1,
          expiresAt: this.now() + entries[i]![1] * 2,
        }),
      );
  }
  async account(identity: Identity, live = false) {
    requireThat(identity.verified, 403, 'Verify your email before claiming the trial');
    const uid = identity.uid;
    await this.db.runTransaction(async (tx) => {
      const [user, balance, deleted] = await getAll(
        tx,
        this.ref(`users/${uid}`),
        this.ref(`balances/${uid}`),
        this.ref(`deletions/${hash(uid)}`),
      );
      requireThat(
        !deleted.exists && !user.data()?.deletionRequested,
        410,
        'Account deletion is in progress',
      );
      if (!user.exists) {
        requireThat(!balance.exists, 409, 'Account requires reconciliation');
        tx.create(user.ref, {
          createdAt: this.now(),
          trialClaimed: true,
          deletionRequested: false,
        });
        tx.create(balance.ref, {
          remainingSeconds: TRIAL_SECONDS,
          reservedSeconds: 0,
          activeSessionId: null,
          trialSeconds: TRIAL_SECONDS,
          paidSeconds: 0,
          paidGeneration: 0,
          revokedReservedPaid: 0,
        });
        tx.create(this.ref(`entitlements/${uid}`), {
          tier: 'trial',
          allowanceSeconds: TRIAL_SECONDS,
          revision: 1,
        });
      }
    });
    const [balance, entitlement] = await getAll(
      this.db,
      this.ref(`balances/${uid}`),
      this.ref(`entitlements/${uid}`),
    );
    const b = credits(balance.data()!),
      e = entitlement.data()!;
    const lasts = e.periodEnd > this.now();
    const paid = lasts ? b.paidSeconds : 0;
    const paidSessions = lasts ? b.paidSessions : 0;
    // What a running interview has set aside is not used yet.
    const held = lasts ? b.reservedPaid : 0;
    const usage =
      lasts && b.usageTotal > 0
        ? {
            percent: usagePercent(
              planOf(true, e.plan) === 'pro' ? 'pro' : 'starter',
              paid + held,
              b.usageTotal,
            ),
          }
        : null;
    // With a usage bar nobody is told the time behind it. Whatever is left is good for an interview.
    const time = usage ? Number(paid > 0) * PAID_INTERVIEW_MAX_SECONDS : paid;
    const left = b.trialSeconds + time + paidSessions * PAID_INTERVIEW_MAX_SECONDS;
    const open = Math.max(0, b.openUntil - this.now());
    const hasPlan = paid + held + paidSessions > 0 || (lasts && b.reservedSession);
    // The interview that used up a plan can still go on, or be summed up for a while.
    const lingers = open > 0 || b.summaryUntil > this.now();
    return {
      uid,
      email: identity.email,
      tier: entitlement.data()?.tier ?? 'trial',
      // The interview that used up the rest may go on for the rest of its hour.
      remainingSeconds: left || open,
      trialSeconds: b.trialSeconds,
      paidSeconds: usage ? 0 : paid,
      paidSessions,
      usage,
      locked: !hasPlan && (left > 0 || !lingers),
      ownKeys: e.ownKeys === true ? ('paid' as const) : ('due' as const),
      periodEnd: e.renewal?.nextAt ?? e.periodEnd ?? null,
      ...(e.renewal && e.renewalLive === live && (!e.renewal.ending || lasts)
        ? { renewal: e.renewal }
        : {}),
      plan: e.plan ?? null,
      provider: e.provider ?? null,
      flagged: e.flagged === true,
      billingRevision: e.billingRevision ?? 0,
      activeSessionId: balance.data()?.activeSessionId ?? null,
    };
  }
  private result(sid: string, s: Admission) {
    const lease: Lease = { uid: s.uid, sid, exp: s.leaseExpiry, maxEnd: s.maxEnd, v: 1 };
    return {
      sessionId: sid,
      lease: signLease(lease, this.secret()),
      maxEnd: s.maxEnd,
      leaseExpiry: s.leaseExpiry,
      reservedSeconds: s.reservedSeconds,
      serverTime: this.now(),
      ...(s.trial ? { trial: s.trial } : {}),
    };
  }
  async begin(identity: Identity, requestId: string, ip: string, purpose?: AdmissionPurpose) {
    const { activeSessionId } = await this.account(identity);
    const uid = identity.uid,
      sid = hash(`${uid}:${requestId}`),
      now = this.now(),
      day = new Date(now * 1000).toISOString().slice(0, 10);
    if (activeSessionId && activeSessionId !== sid) {
      // An interview whose connection was lost must not be in the way until the next clean-up.
      const running = (await this.ref(`sessions/${activeSessionId}`).get()).data();
      if (running && running.leaseExpiry <= now) await this.end(uid, activeSessionId, 'lost');
    }
    return this.db.runTransaction(async (tx) => {
      const [existing, balanceDoc, ent, user, control, spend] = await getAll(
        tx,
        this.ref(`sessions/${sid}`),
        this.ref(`balances/${uid}`),
        this.ref(`entitlements/${uid}`),
        this.ref(`users/${uid}`),
        this.ref('config/pilot'),
        this.ref(`spend/${day}`),
      );
      requireThat(!user.data()?.deletionRequested, 410, 'Account deleting');
      requireThat(
        ent.data()?.flagged !== true,
        403,
        'Billing review required after a refund or chargeback. Contact support before starting another Managed interview.',
      );
      if (existing.exists) {
        const s = existing.data() as Admission;
        requireThat(
          s.status === 'active' && s.leaseExpiry > now,
          409,
          'This admission has already ended',
        );
        return this.result(sid, s);
      }
      const recordLimits = await this.limits(tx, [
        // Practice and Summary each admit briefly too, so practising must not lock out the interview.
        [`begin:uid:${uid}`, 3600, 20],
        [`begin:ip:${ip}`, 3600, 60],
      ]);
      const balance = credits(balanceDoc.data()!);
      requireThat(!balance.activeSessionId, 409, 'An interview is already active');
      const tier = ent.data()?.tier === 'paid' ? 'paid' : 'trial';
      const periodEnd = ent.data()?.periodEnd ?? 0;
      const paid = periodEnd > now ? balance.paidSeconds : 0;
      const paidSessions = periodEnd > now ? balance.paidSessions : 0;
      const time = balance.trialSeconds + paid;
      // Interviews of an older pack are for when its time credits do not cover the interview.
      const usesSession = paidSessions > 0 && time < PAID_INTERVIEW_MAX_SECONDS;
      const left = time > 0 || paidSessions > 0;
      // The interview that used up a plan was perhaps interrupted: it may go on until its hour is
      // over. After that it can still be summed up.
      const goesOn = !left && !purpose && balance.openUntil > now;
      const summingUp = !left && purpose === 'summary' && balance.summaryUntil > now;
      requireThat(
        left || goesOn || summingUp,
        402,
        !periodEnd
          ? 'Your free trial is used up. Choose a plan to go on.'
          : periodEnd > now
            ? 'You have used up your plan. Get it again to go on.'
            : `Your plan ended on ${new Date(periodEnd * 1000).toISOString().slice(0, 10)}. Get it again to go on.`,
      );
      const trial = left && paid <= 0 && paidSessions <= 0;
      // An interview of the trial ends with the trial, also in the middle. With a plan whatever is
      // left is enough for a whole one: if it runs out on the way, the next interview cannot start,
      // and this one is never cut off.
      const least = trial ? 0 : PAID_INTERVIEW_MAX_SECONDS;
      const longest =
        paid > 0 && balance.usageTotal === 0 ? HOUR_PACK_MAX_SECONDS : PAID_INTERVIEW_MAX_SECONDS;
      const seconds = summingUp
        ? UNSTARTED_GRACE_SECONDS
        : goesOn
          ? balance.openUntil - now
          : Math.max(least, usesSession ? 0 : Math.min(time, longest));
      const cost = seconds * SPEECH_MICRO;
      this.checkSpend(uid, control.data(), spend.data(), cost, { trial });
      const reservedTrial = Math.min(balance.trialSeconds, seconds);
      const reservedPaid = Math.min(paid, seconds - reservedTrial);
      const s: Admission = {
        uid,
        startedAt: now,
        maxEnd: now + seconds,
        leaseExpiry: Math.min(now + 90, now + seconds),
        sequence: 0,
        reservedSeconds: seconds,
        chargedSeconds: 0,
        status: 'active',
        tier,
        plan: planOf(!trial, ent.data()?.plan),
        ...(trial ? { trial } : {}),
        ...(summingUp ? { only: 'summary' as const } : {}),
        reservedTrial,
        reservedPaid,
        ...(usesSession ? { reservedSession: true } : {}),
        paidGeneration: balance.paidGeneration,
        grants: 0,
        code: 0,
        requests: 0,
        spendDay: day,
        slots: {},
      };
      recordLimits();
      tx.create(existing.ref, s);
      const sessionsRemaining = paidSessions - Number(usesSession);
      tx.update(ent.ref, { paidSeconds: paid - reservedPaid, paidSessions: sessionsRemaining });
      tx.update(balanceDoc.ref, {
        trialSeconds: balance.trialSeconds - reservedTrial,
        paidSeconds: paid - reservedPaid,
        paidSessions: sessionsRemaining,
        paidGeneration: balance.paidGeneration,
        revokedReservedPaid: 0,
        remainingSeconds:
          balance.trialSeconds -
          reservedTrial +
          paid -
          reservedPaid +
          sessionsRemaining * PAID_INTERVIEW_MAX_SECONDS,
        reservedSeconds: seconds,
        reservedPaid,
        reservedSession: usesSession,
        activeSessionId: sid,
      });
      tx.set(spend.ref, booked(spend.data(), { reserved: cost }, trial), { merge: true });
      tx.create(this.ref(`usageEvents/${sid}_reserve`), {
        uid,
        sessionId: sid,
        type: 'reserve',
        seconds,
        at: now,
      });
      return this.result(sid, s);
    });
  }
  /**
   * The pilot is open to everyone, or, while it is paused, to accounts named in
   * `config/pilot.testers` as `{ uid: expiry }` (Unix seconds). Only an administrator can write
   * there, every entry expires by itself, and all other limits still apply to them.
   */
  private open(control: Record<string, unknown> | undefined, uid: string): boolean {
    if (control?.enabled === true) return true;
    const until = (control?.testers as Record<string, unknown> | undefined)?.[uid];
    return Number.isSafeInteger(until) && (until as number) > this.now();
  }
  async canAccessPilot(uid: string, scope: 'pilot' | 'livePayments') {
    const control = await this.ref(`config/${scope}`).get();
    return this.open(control.data(), uid);
  }
  async requirePilotAccess(uid: string, scope: 'pilot' | 'livePayments' = 'pilot') {
    requireThat(
      await this.canAccessPilot(uid, scope),
      503,
      scope === 'livePayments'
        ? 'Interview packs are not on sale right now. Try again later; nothing was charged.'
        : ADMISSION_CLOSED,
    );
  }
  /** Is there money left for today? */
  private checkSpend(
    uid: string,
    control: Record<string, unknown> | undefined,
    spend: Record<string, unknown> | undefined,
    extra: number,
    { running = false, trial = false },
  ) {
    requireThat(this.open(control, uid), 503, running ? ANSWERS_PAUSED : ADMISSION_CLOSED);
    const today = dayMoney(control, spend);
    const fits = (gone: number, cap: number) =>
      cap > 0 && gone + extra <= (running ? cap : cap * NEW_UNTIL);
    requireThat(
      Number.isSafeInteger(today.all) &&
        fits(today.gone, today.all) &&
        (!trial || fits(today.trialGone, today.trial)),
      503,
      running
        ? "ACED has reached today's Managed limit. Try again later."
        : "ACED has reached today's Managed limit. Try again later; nothing was charged.",
    );
  }
  private async active(tx: Transaction, uid: string, sid: string) {
    const [doc, balance, user] = await getAll(
      tx,
      this.ref(`sessions/${sid}`),
      this.ref(`balances/${uid}`),
      this.ref(`users/${uid}`),
    );
    const s = doc.data() as Admission | undefined;
    requireThat(
      s?.uid === uid &&
        s.status === 'active' &&
        s.leaseExpiry > this.now() &&
        s.maxEnd > this.now() &&
        balance.data()?.activeSessionId === sid &&
        !user.data()?.deletionRequested,
      409,
      'Session is no longer admitted',
    );
    return { doc, s };
  }
  async heartbeat(uid: string, sid: string, sequence: number) {
    return this.db.runTransaction(async (tx) => {
      const { doc, s } = await this.active(tx, uid, sid);
      if (sequence > s.sequence) {
        s.sequence = sequence;
        s.leaseExpiry = Math.min(this.now() + 90, s.maxEnd);
        tx.update(doc.ref, { sequence, leaseExpiry: s.leaseExpiry });
      }
      return this.result(sid, s);
    });
  }
  async grant(uid: string, sid: string, requestId: string, ip: string) {
    await this.db.runTransaction(async (tx) => {
      const { doc, s } = await this.active(tx, uid, sid);
      const req = await tx.get(this.ref(`sessions/${sid}/requests/${requestId}`));
      const recordLimits = await this.limits(tx, [
        [`grant:uid:${uid}`, 60, 3],
        [`grant:ip:${ip}`, 60, 10],
      ]);
      const control = await tx.get(this.ref('config/pilot'));
      requireThat(this.open(control.data(), uid), 503, ANSWERS_PAUSED);
      requireThat(!req.exists, 409, 'Grant request already used');
      requireThat(!s.only, 403, 'This session is not for an interview');
      // A weak connection needs a new one now and then, for as long as the interview lasts.
      requireThat(
        s.grants < 8 + Math.floor((this.now() - s.startedAt) / 180),
        429,
        'Transcription reconnected too many times in this interview. Stop, then start again.',
      );
      recordLimits();
      tx.update(doc.ref, { grants: s.grants + 1 });
      tx.create(req.ref, { uid, kind: 'grant', status: 'issued', at: this.now() });
    });
  }
  /** Takes back a grant the transcriber never issued a token for, so a Start that failed there does
   * not count as transcription having begun. */
  async ungrant(uid: string, sid: string, requestId: string) {
    await this.db.runTransaction(async (tx) => {
      const [doc, req, balance, ent] = await getAll(
        tx,
        this.ref(`sessions/${sid}`),
        this.ref(`sessions/${sid}/requests/${requestId}`),
        this.ref(`balances/${uid}`),
        this.ref(`entitlements/${uid}`),
      );
      const s = doc.data() as Admission | undefined;
      if (s?.uid !== uid || req.data()?.status !== 'issued') return;
      const grants = Math.max(0, s.grants - 1);
      tx.update(doc.ref, { grants });
      tx.update(req.ref, { status: 'failed', failedAt: this.now() });
      // Stopped while the transcriber was still being asked: it was settled as one that had begun.
      const wronged =
        s.status === 'ended' &&
        goesBack({ ...s, grants }, s.chargedSeconds) &&
        !goesBack(s, s.chargedSeconds);
      if (!wronged || !this.mayGoBack(s, balance.data(), ent.data())) return;
      const one = FieldValue.increment(1);
      tx.update(ent.ref, { paidSessions: one });
      tx.update(balance.ref, {
        paidSessions: one,
        remainingSeconds: FieldValue.increment(PAID_INTERVIEW_MAX_SECONDS),
      });
      tx.create(this.ref(`usageEvents/${sid}_back`), {
        uid,
        sessionId: sid,
        type: 'back',
        sessionRefund: 1,
        at: this.now(),
      });
    });
  }
  /** What was bought with the interview is still good: not over, not replaced, not in dispute. */
  private mayGoBack(
    s: Admission,
    balance: FirebaseFirestore.DocumentData | undefined,
    ent: FirebaseFirestore.DocumentData | undefined,
  ): boolean {
    return (
      ent?.flagged !== true &&
      (ent?.periodEnd ?? 0) > this.now() &&
      s.paidGeneration === credits(balance ?? {}).paidGeneration
    );
  }
  /**
   * Admits one request to the AI and resolves to the plan whose models answer it. `tokens` counts
   * against the minute, `mayCost` (in millionths of a dollar) against the day until it is settled.
   * `replaces` names the answer this one is asked for instead of: its place is free at once.
   */
  async request(
    uid: string,
    sid: string,
    requestId: string,
    kind: Task,
    tokens: number,
    mayCost: (plan: Plan) => number = () => tokens * (kind === 'code' ? 2 : 1),
    { task = kind === 'code' ? 'code' : 'answer', replaces }: AnswerRequest = {},
  ): Promise<Plan> {
    const day = new Date(this.now() * 1000).toISOString().slice(0, 10);
    return this.db.runTransaction(async (tx) => {
      const { doc, s } = await this.active(tx, uid, sid);
      const locked = s.trial ? WITH_A_PLAN[task] : undefined;
      requireThat(!locked, 403, `${locked} comes with Starter and Pro.`);
      requireThat(!s.only || s.only === task, 403, 'This session is not for an interview');
      const plan = s.plan ?? planOf(s.tier === 'paid', undefined),
        cost = mayCost(plan),
        minute = Math.floor(this.now() / 60),
        until = this.now() + HOLD_SECONDS[kind];
      const [request, control, spend, budget, codeBudget] = await getAll(
        tx,
        this.ref(`sessions/${sid}/requests/${requestId}`),
        this.ref('config/pilot'),
        this.ref(`spend/${day}`),
        this.ref(`tokenBudgets/${uid}_${minute}`),
        this.ref(`codeBudgets/${uid}_${Math.floor(this.now() / 3600)}`),
      );
      requireThat(!request.exists, 409, 'Request already used; do not replay generation');
      const slots = Object.fromEntries(
        Object.entries(s.slots).filter(([, slot]) => slot.until > this.now()),
      );
      const slot = kind === 'classify' ? 'classify' : 'answer';
      if (replaces && slots[slot]?.id === replaces) delete slots[slot];
      requireThat(!slots[slot] && Object.keys(slots).length < 2, 429, IN_FLIGHT);
      requireThat(
        (budget.data()?.tokens ?? 0) + tokens <= TOKENS_A_MINUTE,
        429,
        'Per-minute token budget reached',
      );
      if (kind === 'code')
        requireThat((codeBudget.data()?.count ?? 0) < 10, 429, 'Code fair-use limit reached');
      this.checkSpend(uid, control.data(), spend.data(), cost, { running: true, trial: !!s.trial });
      slots[slot] = { id: requestId, until };
      tx.update(doc.ref, {
        slots,
        code: s.code + Number(kind === 'code'),
        requests: (s.requests ?? 0) + Number(kind !== 'classify'),
      });
      if (kind === 'code')
        tx.set(codeBudget.ref, {
          uid,
          count: (codeBudget.data()?.count ?? 0) + 1,
          expiresAt: this.now() + 7200,
        });
      tx.create(request.ref, {
        uid,
        kind,
        status: 'inflight',
        at: this.now(),
        until,
        day,
        minute,
        ...(s.trial ? { trial: s.trial } : {}),
        reservedMicro: cost,
        tokenReservation: tokens,
      });
      tx.set(budget.ref, {
        uid,
        tokens: (budget.data()?.tokens ?? 0) + tokens,
        expiresAt: this.now() + 120,
      });
      tx.set(spend.ref, booked(spend.data(), { reserved: cost }, !!s.trial), { merge: true });
      return plan;
    });
  }
  /** Makes room for the next question while the check of this answer still runs. */
  async release(sid: string, requestId: string) {
    await this.db.runTransaction(async (tx) => {
      const session = await tx.get(this.ref(`sessions/${sid}`));
      if (session.exists) tx.update(session.ref, { slots: without(session.data(), requestId) });
    });
  }
  async finishRequest(
    sid: string,
    requestId: string,
    usage: { input: number; output: number; costMicro: number; models?: string[] } | null,
    status: string,
  ) {
    await this.db.runTransaction(async (tx) => {
      const [request, session] = await getAll(
        tx,
        this.ref(`sessions/${sid}/requests/${requestId}`),
        this.ref(`sessions/${sid}`),
      );
      if (request.data()?.status !== 'inflight') return;
      const r = request.data()!;
      const [spend, budget] = await getAll(
        tx,
        this.ref(`spend/${r.day}`),
        this.ref(`tokenBudgets/${r.uid}_${r.minute}`),
      );
      // Missing usage (a crash) charges the conservative reservation.
      const charged = usage?.costMicro ?? r.reservedMicro;
      if (session.exists) tx.update(session.ref, { slots: without(session.data(), requestId) });
      tx.update(request.ref, { status, usage, settledAt: this.now() });
      // The minute gets back what was not used, so that quick questions one after another fit in.
      if (budget.exists && usage)
        tx.update(budget.ref, {
          tokens: Math.max(
            0,
            budget.data()!.tokens - r.tokenReservation + usage.input + usage.output,
          ),
        });
      tx.set(
        spend.ref,
        booked(
          spend.data(),
          { reserved: -r.reservedMicro, spent: charged, ai: charged },
          r.trial === true,
        ),
        { merge: true },
      );
    });
  }
  async end(uid: string, sid: string, reason = 'stopped') {
    return this.db.runTransaction(async (tx) => {
      const [doc, balance, ent] = await getAll(
        tx,
        this.ref(`sessions/${sid}`),
        this.ref(`balances/${uid}`),
        this.ref(`entitlements/${uid}`),
      );
      const s = doc.data() as Admission | undefined;
      requireThat(s?.uid === uid, 404, 'Session not found');
      if (s.status === 'ended') return { chargedSeconds: s.chargedSeconds };
      const spend = await tx.get(this.ref(`spend/${s.spendDay}`));
      const end = Math.min(this.now(), s.maxEnd, s.leaseExpiry);
      const charged = Math.max(0, end - s.startedAt);
      requireThat(balance.data()?.activeSessionId === sid, 409, 'Session balance mismatch');
      const b = credits(balance.data()!);
      const trialReserved = s.reservedTrial ?? s.reservedSeconds;
      const trialRefund = Math.max(0, trialReserved - charged);
      const paidRefund =
        (ent.data()?.periodEnd ?? 0) > this.now() && (s.paidGeneration ?? 0) === b.paidGeneration
          ? Math.max(
              0,
              (s.reservedPaid ?? 0) - Math.max(0, charged - trialReserved) - b.revokedReservedPaid,
            )
          : 0;
      const paidRemaining = (ent.data()?.periodEnd ?? 0) > this.now() ? b.paidSeconds : 0;
      const sessionsRemaining = (ent.data()?.periodEnd ?? 0) > this.now() ? b.paidSessions : 0;
      const sessionRefund = Number(
        goesBack(s, charged) && this.mayGoBack(s, balance.data(), ent.data()),
      );
      tx.update(doc.ref, { status: 'ended', chargedSeconds: charged, endedAt: this.now(), reason });
      tx.update(ent.ref, {
        paidSeconds: paidRemaining + paidRefund,
        paidSessions: sessionsRemaining + sessionRefund,
      });
      tx.update(balance.ref, {
        activeSessionId: null,
        reservedSeconds: 0,
        reservedPaid: 0,
        reservedSession: false,
        ...(s.grants > 0 && !s.trial
          ? { openUntil: s.maxEnd, summaryUntil: this.now() + SUMMARY_SECONDS }
          : {}),
        trialSeconds: b.trialSeconds + trialRefund,
        paidSeconds: paidRemaining + paidRefund,
        paidSessions: sessionsRemaining + sessionRefund,
        revokedReservedPaid: 0,
        remainingSeconds:
          b.trialSeconds +
          trialRefund +
          paidRemaining +
          paidRefund +
          (sessionsRemaining + sessionRefund) * PAID_INTERVIEW_MAX_SECONDS,
      });
      tx.create(this.ref(`usageEvents/${sid}_settle`), {
        uid,
        sessionId: sid,
        type: 'settle',
        seconds: charged,
        refund: trialRefund + paidRefund,
        ...(s.reservedSession ? { sessionRefund } : {}),
        at: this.now(),
      });
      tx.set(
        spend.ref,
        booked(
          spend.data(),
          { reserved: -s.reservedSeconds * SPEECH_MICRO, spent: charged * SPEECH_MICRO },
          !!s.trial,
        ),
        { merge: true },
      );
      return { chargedSeconds: charged };
    });
  }
  async reap() {
    const expired = await this.db
      .collection('sessions')
      .where('status', '==', 'active')
      .where('leaseExpiry', '<=', this.now())
      .limit(200)
      .get();
    for (const doc of expired.docs) await this.end(doc.data().uid, doc.id, 'lease-expired');
    const requests = await this.db
      .collectionGroup('requests')
      .where('status', '==', 'inflight')
      .where('until', '<=', this.now())
      .limit(200)
      .get();
    for (const doc of requests.docs)
      await this.finishRequest(doc.ref.parent.parent!.id, doc.id, null, 'reconciled');
    for (const collection of ['limits', 'authCodes', 'tokenBudgets', 'codeBudgets', 'deletions']) {
      const old = await this.db
        .collection(collection)
        .where('expiresAt', '<=', this.now())
        .limit(200)
        .get();
      for (const doc of old.docs) await doc.ref.delete();
    }
    return expired.size;
  }
  async deleteData(uid: string, beforePurge?: () => Promise<void>) {
    await this.ref(`deletions/${hash(uid)}`).set({ uid, status: 'pending', at: this.now() });
    await this.ref(`users/${uid}`).set({ deletionRequested: true }, { merge: true });
    await beforePurge?.();
    const sessions = await this.db.collection('sessions').where('uid', '==', uid).get();
    for (const s of sessions.docs) {
      if (s.data().status === 'active') await this.end(uid, s.id, 'deleted');
      const requests = await s.ref.collection('requests').get();
      for (const r of requests.docs)
        if (r.data().status === 'inflight') await this.finishRequest(s.id, r.id, null, 'deleted');
      await this.db.recursiveDelete(s.ref);
    }
    const orders = await this.db.collection('orders').where('uid', '==', uid).get();
    for (const order of orders.docs) {
      const payments = await this.db
        .collection('billingPayments')
        .where('orderId', '==', order.id)
        .get();
      for (const payment of payments.docs) await payment.ref.delete();
    }
    for (const collection of [
      'usageEvents',
      'tokenBudgets',
      'codeBudgets',
      'authCodes',
      'orders',
      'billingEvents',
    ]) {
      const documents = await this.db.collection(collection).where('uid', '==', uid).get();
      for (const doc of documents.docs) await this.db.recursiveDelete(doc.ref);
    }
    for (const p of [
      `users/${uid}`,
      `balances/${uid}`,
      `entitlements/${uid}`,
      `billingCustomers/${uid}`,
    ])
      await this.db.recursiveDelete(this.ref(p));
  }
}
