import { beforeAll, afterAll, expect, test } from 'vitest';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { readFile } from 'node:fs/promises';
import { randomUUID, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { ANSWERS_PAUSED, Ledger, TOKENS_A_MINUTE } from '../src/interviews/ledger';
import { hash, verifyLease } from '../src/interviews/lease';
import { AuthExchange } from '../src/accounts/auth-exchange';
import { reconcileProviderUsage } from '../src/interviews/provider-usage';
import { ManagedAuth } from '../../desktop/src/main/account/managed-auth';
import { ManagedClient } from '../../desktop/src/main/account/managed-client';
import { ANSWERS_HEADER, ANSWERS_VERSION, usageSeconds, type AuthCredentials } from '@aced/core';
import { seedKeys } from '../../../scripts/emulators/keys.mjs';
const app = initializeApp({ projectId: 'demo-aced' }, 'tests');
const db = getFirestore(app),
  auth = getAuth(app);
let rules: RulesTestEnvironment;
const secret = 'fixture-only-signing-secret';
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
  await seedKeys(db);
});
afterAll(async () => {
  await rules.cleanup();
});
function setup(clock = 1_700_000_000) {
  const user = { uid: randomUUID(), email: 'candidate@example.test', verified: true };
  const ledger = new Ledger(
    db,
    () => secret,
    () => clock,
  );
  return {
    ledger,
    user,
    tick: (seconds: number) => {
      clock += seconds;
    },
  };
}
type Setup = ReturnType<typeof setup>;
/** Gives an account a plan with a usage bar, as buying one does, with its trial used up. */
async function buyPlan({ ledger, user }: Setup, plan: 'starter' | 'pro' = 'starter') {
  await ledger.account(user);
  const seconds = usageSeconds(plan);
  await db.doc(`entitlements/${user.uid}`).set({
    tier: 'paid',
    plan: `${plan}-usage-v3`,
    periodEnd: ledger.now() + 30 * 86400,
  });
  await db.doc(`balances/${user.uid}`).update({
    trialSeconds: 0,
    paidSeconds: seconds,
    usageTotal: seconds,
    remainingSeconds: seconds,
  });
}
/** An interview that goes on for so long and is then stopped, with the sound listened to. */
async function interview({ ledger, user, tick }: Setup, seconds: number) {
  const s = await ledger.begin(user, randomUUID(), user.uid);
  await ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid);
  for (let gone = 0, beat = 1; gone < seconds; gone += 60) {
    tick(Math.min(60, seconds - gone));
    if (gone + 60 < seconds) await ledger.heartbeat(user.uid, s.sessionId, beat++);
  }
  return ledger.end(user.uid, s.sessionId);
}
test.each(['balances', 'entitlements', 'usageEvents'])(
  'rules prohibit client writes to %s, including own account',
  async (collection) => {
    const store = rules.authenticatedContext('rules-owner').firestore();
    await assertFails(
      setDoc(doc(store, `${collection}/rules-owner`), { remainingSeconds: 999999 }),
    );
  },
);
test('rules expose only owner user/entitlement/profile/session reads, not balances or other users', async () => {
  await rules.withSecurityRulesDisabled(async (context) => {
    for (const p of [
      'users/rules-owner',
      'entitlements/rules-owner',
      'users/rules-owner/profiles/default',
      'sessions/rules-session',
      'balances/rules-owner',
    ])
      await setDoc(doc(context.firestore(), p), { uid: 'rules-owner' });
  });
  const owner = rules.authenticatedContext('rules-owner').firestore(),
    other = rules.authenticatedContext('rules-other').firestore();
  for (const p of [
    'users/rules-owner',
    'entitlements/rules-owner',
    'users/rules-owner/profiles/default',
    'sessions/rules-session',
  ]) {
    await assertSucceeds(getDoc(doc(owner, p)));
    await assertFails(getDoc(doc(other, p)));
    await assertFails(getDoc(doc(rules.unauthenticatedContext().firestore(), p)));
  }
  await assertFails(getDoc(doc(owner, 'balances/rules-owner')));
  await assertFails(setDoc(doc(owner, 'users/rules-owner'), { trialClaimed: false }));
});
test("nobody can read or change the service's keys, not even sealed", async () => {
  for (const store of [
    rules.authenticatedContext('rules-owner').firestore(),
    rules.unauthenticatedContext().firestore(),
  ])
    for (const path of ['config/keys', 'config/keysInUse', 'config/pilot']) {
      await assertFails(getDoc(doc(store, path)));
      await assertFails(setDoc(doc(store, path), { sealed: '' }));
    }
});
test('unverified accounts receive no trial; verified accounts claim exactly once', async () => {
  const { ledger, user } = setup();
  await expect(ledger.account({ ...user, verified: false })).rejects.toMatchObject({ status: 403 });
  expect((await db.doc(`balances/${user.uid}`).get()).exists).toBe(false);
  await Promise.all([ledger.account(user), ledger.account(user)]);
  expect((await ledger.account(user)).remainingSeconds).toBe(1800);
});
test('concurrent starts from two clients admit one session only', async () => {
  const { ledger, user } = setup();
  const results = await Promise.allSettled([
    ledger.begin(user, randomUUID(), 'one'),
    ledger.begin(user, randomUUID(), 'two'),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect((await ledger.account(user)).remainingSeconds).toBe(0);
});
test('duplicate begin and end settle once, refund unused seconds and never mint another trial', async () => {
  const { ledger, user, tick } = setup();
  const requestId = randomUUID();
  const [a, b] = await Promise.all([
    ledger.begin(user, requestId, 'one'),
    ledger.begin(user, requestId, 'one'),
  ]);
  expect(a.sessionId).toBe(b.sessionId);
  tick(40);
  const results = await Promise.all([
    ledger.end(user.uid, a.sessionId),
    ledger.end(user.uid, a.sessionId),
  ]);
  expect(results.map((r) => r.chargedSeconds)).toEqual([40, 40]);
  expect((await ledger.account(user)).remainingSeconds).toBe(1760);
  await expect(ledger.begin(user, requestId, 'one')).rejects.toMatchObject({ status: 409 });
});
test('duplicate and stale heartbeats do not extend the lease; expiry stops work', async () => {
  const { ledger, user, tick } = setup();
  const session = await ledger.begin(user, randomUUID(), 'one');
  tick(30);
  const fresh = await ledger.heartbeat(user.uid, session.sessionId, 4);
  tick(10);
  const stale = await ledger.heartbeat(user.uid, session.sessionId, 3);
  const duplicate = await ledger.heartbeat(user.uid, session.sessionId, 4);
  expect(stale.leaseExpiry).toBe(fresh.leaseExpiry);
  expect(duplicate.leaseExpiry).toBe(fresh.leaseExpiry);
  expect(() => verifyLease(fresh.lease, secret, 'different-user', ledger.now())).toThrow();
  tick(81);
  expect(() => verifyLease(fresh.lease, secret, user.uid, ledger.now())).toThrow('expired');
  await expect(ledger.heartbeat(user.uid, session.sessionId, 5)).rejects.toMatchObject({
    status: 409,
  });
});
test('reaper settles a crashed session to the last lease boundary, idempotently', async () => {
  const { ledger, user, tick } = setup();
  const session = await ledger.begin(user, randomUUID(), 'one');
  tick(200);
  await ledger.reap();
  await ledger.reap();
  expect((await db.doc(`sessions/${session.sessionId}`).get()).data()?.chargedSeconds).toBe(90);
  expect((await ledger.account(user)).remainingSeconds).toBe(1710);
});
test('two distributed slots permit answer plus classifier, and reject replay after completion', async () => {
  const { ledger, user } = setup();
  const s = await ledger.begin(user, randomUUID(), 'one');
  const answer = randomUUID(),
    classifier = randomUUID();
  await Promise.all([
    ledger.request(user.uid, s.sessionId, answer, 'answer', 1000),
    ledger.request(user.uid, s.sessionId, classifier, 'classify', 1000),
  ]);
  await expect(
    ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000),
  ).rejects.toMatchObject({ status: 429 });
  await ledger.finishRequest(
    s.sessionId,
    answer,
    { input: 100, output: 20, costMicro: 27 },
    'complete',
  );
  await expect(ledger.request(user.uid, s.sessionId, answer, 'answer', 1000)).rejects.toMatchObject(
    { status: 409 },
  );
  await ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000);
});
test('a written answer makes room for the next question while it is still being checked', async () => {
  const { ledger, user } = setup();
  const s = await ledger.begin(user, randomUUID(), 'one');
  const first = randomUUID(),
    next = randomUUID();
  await ledger.request(user.uid, s.sessionId, first, 'answer', 1000);
  await ledger.release(s.sessionId, first);
  await ledger.request(user.uid, s.sessionId, next, 'answer', 1000);
  await ledger.finishRequest(
    s.sessionId,
    first,
    { input: 10, output: 10, costMicro: 5, models: ['one', 'two'] },
    'complete',
  );
  // Settling the first one leaves the place of the second alone.
  await expect(
    ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000),
  ).rejects.toMatchObject({ status: 429 });
  const settled = await db.doc(`sessions/${s.sessionId}/requests/${first}`).get();
  expect(settled.data()).toMatchObject({
    status: 'complete',
    usage: { costMicro: 5, models: ['one', 'two'] },
  });
});
test.each([
  [undefined, 'trial'],
  ['starter-sessions-v2', 'starter'],
  ['starter-year-v1', 'starter'],
  ['pro-sessions-v2', 'pro'],
  ['pro-year-v1', 'pro'],
  ['starter-usage-v3', 'starter'],
  ['pro-usage-v3', 'pro'],
])('the pack that was bought (%s) decides whose models answer: %s', async (pack, plan) => {
  const { ledger, user } = setup();
  await ledger.account(user);
  if (pack) {
    await db
      .doc(`entitlements/${user.uid}`)
      .set({ tier: 'paid', plan: pack, periodEnd: ledger.now() + 3600 });
    await db
      .doc(`balances/${user.uid}`)
      .update({ trialSeconds: 0, paidSeconds: 1800, remainingSeconds: 1800 });
  }
  const s = await ledger.begin(user, randomUUID(), user.uid);
  const asked: string[] = [];
  const request = randomUUID();
  const answered = await ledger.request(user.uid, s.sessionId, request, 'answer', 1000, (plan) => {
    asked.push(plan);
    return 4_321;
  });
  expect(answered).toBe(plan);
  expect(new Set(asked)).toEqual(new Set([plan]));
  const kept = await db.doc(`sessions/${s.sessionId}/requests/${request}`).get();
  expect(kept.data()?.reservedMicro).toBe(4_321);
});
test('per-user token budget and global spend breaker fail closed', async () => {
  const { ledger, user } = setup();
  const s = await ledger.begin(user, randomUUID(), 'one');
  await expect(
    ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', TOKENS_A_MINUTE + 1),
  ).rejects.toMatchObject({ status: 429 });
  await db.doc('config/pilot').set({ enabled: true, dailyBudgetMicro: 1 });
  try {
    await expect(
      ledger.request(user.uid, s.sessionId, randomUUID(), 'classify', 1000),
    ).rejects.toMatchObject({ status: 503 });
  } finally {
    await db.doc('config/pilot').set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
  }
});
test('a paused pilot admits only named testers, until their entry expires', async () => {
  const { ledger, user, tick } = setup();
  const other = { ...user, uid: randomUUID() };
  const pilot = db.doc('config/pilot');
  const now = 1_700_000_000;
  try {
    await pilot.set({
      enabled: false,
      dailyBudgetMicro: 1_000_000_000,
      testers: { [user.uid]: now + 600, [other.uid]: 'yes' },
    });
    await expect(ledger.begin(other, randomUUID(), other.uid)).rejects.toMatchObject({
      status: 503,
    });
    const s = await ledger.begin(user, randomUUID(), user.uid);
    await ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid);
    await ledger.request(user.uid, s.sessionId, randomUUID(), 'classify', 1000);
    // The spending limit still applies to them.
    await pilot.update({ dailyBudgetMicro: 1 });
    await expect(
      ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000),
    ).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining("today's Managed limit"),
    });
    await pilot.update({ dailyBudgetMicro: 1_000_000_000 });
    for (let sequence = 1; sequence <= 8; sequence++) {
      tick(80);
      await ledger.heartbeat(user.uid, s.sessionId, sequence);
    }
    await expect(ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid)).rejects.toMatchObject(
      { status: 503 },
    );
    await expect(
      ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000),
    ).rejects.toMatchObject({ status: 503, message: ANSWERS_PAUSED });
  } finally {
    await pilot.set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
  }
});
test('the free trial has spoken answers, and nothing that comes with a plan', async () => {
  const it = setup();
  const { ledger, user } = it;
  expect(await ledger.account(user)).toMatchObject({ locked: true, usage: null });
  const s = await ledger.begin(user, randomUUID(), user.uid);
  expect(s.trial).toBe(true);
  const ask = (kind: 'answer' | 'code', task: 'answer' | 'code' | 'explain' | 'summary') =>
    ledger.request(user.uid, s.sessionId, randomUUID(), kind, 1000, undefined, { task });
  for (const [kind, task] of [
    ['code', 'code'],
    ['code', 'explain'],
    ['answer', 'summary'],
  ] as const)
    await expect(ask(kind, task)).rejects.toMatchObject({
      status: 403,
      message: expect.stringMatching(/ comes with Starter and Pro\.$/),
    });
  await expect(
    ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000, undefined, {
      task: 'pseudocode',
    }),
  ).rejects.toMatchObject({ status: 403 });
  await ledger.request(user.uid, s.sessionId, randomUUID(), 'classify', 1000);
  expect(await ask('answer', 'answer')).toBe('trial');
  await ledger.end(user.uid, s.sessionId);
  // With a plan all of it is there, ten solutions an hour, and none more after a new start.
  await buyPlan(it);
  expect(await ledger.account(user)).toMatchObject({ locked: false, usage: { percent: 0 } });
  for (let i = 0; i < 2; i++) {
    const paid = await ledger.begin(user, randomUUID(), user.uid);
    expect(paid.trial).toBeUndefined();
    // Still a plan while the interview has set all of it aside.
    expect(await ledger.account(user)).toMatchObject({ locked: false, usage: { percent: 0 } });
    for (let j = 0; j < 5; j++) {
      const request = randomUUID();
      await ledger.request(user.uid, paid.sessionId, request, 'code', 1000);
      const usage = { input: 10, output: 10, costMicro: 24 };
      await ledger.finishRequest(paid.sessionId, request, usage, 'complete');
    }
    if (i)
      await expect(
        ledger.request(user.uid, paid.sessionId, randomUUID(), 'code', 1000),
      ).rejects.toMatchObject({ status: 429 });
    await ledger.end(user.uid, paid.sessionId);
  }
});
test('the free trial ends with its last second, also in the middle of an interview', async () => {
  const it = setup();
  const { ledger, user, tick } = it;
  expect(await ledger.account(user)).toMatchObject({ remainingSeconds: 1800 });
  // Stopped after ten minutes: the other twenty are left, and not a second more.
  expect(await interview(it, 600)).toEqual({ chargedSeconds: 600 });
  expect(await ledger.account(user)).toMatchObject({ trialSeconds: 1200, remainingSeconds: 1200 });
  const s = await ledger.begin(user, randomUUID(), user.uid);
  expect(s).toMatchObject({ reservedSeconds: 1200, maxEnd: s.serverTime + 1200, trial: true });
  const pass = () => ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid);
  const ask = () => ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000);
  await pass();
  for (let beat = 1; beat < 20; beat++) {
    tick(60);
    await ledger.heartbeat(user.uid, s.sessionId, beat);
  }
  tick(59);
  expect(await ask()).toBe('trial');
  tick(1);
  const over = { status: 409, message: 'Session is no longer admitted' };
  await expect(ask()).rejects.toMatchObject(over);
  await expect(pass()).rejects.toMatchObject(over);
  await expect(ledger.heartbeat(user.uid, s.sessionId, 20)).rejects.toMatchObject(over);
  // However late the app says that it has stopped, no more is taken than there was.
  tick(45);
  expect(await ledger.end(user.uid, s.sessionId)).toEqual({ chargedSeconds: 1200 });
  expect(await ledger.account(user)).toMatchObject({
    trialSeconds: 0,
    remainingSeconds: 0,
    locked: true,
  });
  await expect(ledger.begin(user, randomUUID(), user.uid)).rejects.toMatchObject({
    status: 402,
    message: 'Your free trial is used up. Choose a plan to go on.',
  });
});
test('an interview whose connection was lost goes on at once, for the rest of its time', async () => {
  const begin = ({ ledger, user }: Setup) => ledger.begin(user, randomUUID(), user.uid);
  const free = setup();
  await free.ledger.account(free.user);
  const first = await begin(free);
  await free.ledger.grant(free.user.uid, first.sessionId, randomUUID(), free.user.uid);
  free.tick(60);
  await free.ledger.heartbeat(free.user.uid, first.sessionId, 1);
  await expect(begin(free)).rejects.toMatchObject({ status: 409 });
  // Nothing was heard of it for as long as its lease runs, and no clean-up has been there yet.
  free.tick(120);
  // In the trial it has what is left of the trial.
  expect(await begin(free)).toMatchObject({ reservedSeconds: 1650, trial: true });
  expect((await db.doc(`sessions/${first.sessionId}`).get()).data()).toMatchObject({
    status: 'ended',
    chargedSeconds: 150,
  });
  // The one that used up a plan has the rest of its hour, still as one of the plan.
  const paid = setup();
  const { ledger, user } = paid;
  await buyPlan(paid);
  await db.doc(`balances/${user.uid}`).update({ paidSeconds: 60 });
  await interview(paid, 600);
  expect(await ledger.account(user)).toMatchObject({
    usage: { percent: 100 },
    remainingSeconds: 3000,
    locked: false,
  });
  const again = await begin(paid);
  expect(again.reservedSeconds).toBe(3000);
  expect(again.trial).toBeUndefined();
  expect(await ledger.request(user.uid, again.sessionId, randomUUID(), 'code', 1000)).toBe(
    'starter',
  );
  await ledger.end(user.uid, again.sessionId);
  paid.tick(3000);
  expect(await ledger.account(user)).toMatchObject({ remainingSeconds: 0 });
  await expect(begin(paid)).rejects.toMatchObject({ status: 402 });
});
test('a usage bar fills with the interviews, lets the last one end and says nothing of minutes', async () => {
  const it = setup();
  const { ledger, user, tick } = it;
  await buyPlan(it);
  const shown = async () => {
    const { usage, paidSeconds, remainingSeconds, paidSessions } = await ledger.account(user);
    expect([paidSeconds, paidSessions]).toEqual([0, 0]);
    return [usage?.percent, remainingSeconds];
  };
  expect(await shown()).toEqual([0, 3600]);
  await interview(it, 3000);
  expect(await shown()).toEqual([30, 3600]);
  await interview(it, 1200);
  expect(await shown()).toEqual([50, 3600]);
  // Thirty minutes are left, and an interview of an hour begins.
  expect(await interview(it, 3600)).toEqual({ chargedSeconds: 3600 });
  expect(await shown()).toEqual([100, 0]);
  const refused = { status: 402, message: 'You have used up your plan. Get it again to go on.' };
  await expect(ledger.begin(user, randomUUID(), user.uid)).rejects.toMatchObject(refused);
  // What was said in that interview can still be summed up, and nothing else be asked.
  expect((await ledger.account(user)).locked).toBe(false);
  const s = await ledger.begin(user, randomUUID(), user.uid, 'summary');
  const ask = (task: 'answer' | 'summary') =>
    ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000, undefined, { task });
  await expect(ask('answer')).rejects.toMatchObject({ status: 403 });
  await expect(ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid)).rejects.toMatchObject({
    status: 403,
  });
  expect(await ask('summary')).toBe('starter');
  tick(30);
  await ledger.end(user.uid, s.sessionId);
  expect(await shown()).toEqual([100, 0]);
  tick(3600);
  expect((await ledger.account(user)).locked).toBe(true);
  await expect(ledger.begin(user, randomUUID(), user.uid, 'summary')).rejects.toMatchObject(
    refused,
  );
});
test('Pro holds four times as much, and an interview of it is an hour long at most', async () => {
  const it = setup();
  await buyPlan(it, 'pro');
  const s = await it.ledger.begin(it.user, randomUUID(), it.user.uid);
  expect(s.reservedSeconds).toBe(3600);
  await it.ledger.end(it.user.uid, s.sessionId);
  await interview(it, 3600);
  await interview(it, 2400);
  expect((await it.ledger.account(it.user)).usage).toEqual({ percent: 25 });
});
test('free users never use up the money that is there for those who have paid', async () => {
  // A day of its own, so that nothing else counts into it.
  const day = 1_710_000_000;
  const begin = async (it: Setup) => {
    const s = await it.ledger.begin(it.user, randomUUID(), it.user.uid);
    return { ...it, sid: s.sessionId };
  };
  const cost = (it: { ledger: Ledger; user: Setup['user']; sid: string }, micro: number) =>
    it.ledger.request(it.user.uid, it.sid, randomUUID(), 'answer', 1000, () => micro);
  const pilot = db.doc('config/pilot');
  const limit = { status: 503, message: expect.stringContaining("today's Managed limit") };
  try {
    // An hour of an interview sets 554,400 aside, and a whole trial half of that. New ones stop at
    // four fifths of a purse.
    await pilot.set({
      enabled: true,
      dailyBudgetMicro: 5_000_000,
      trialDailyBudgetMicro: 750_000,
    });
    const free = [await begin(setup(day)), await begin(setup(day))];
    await expect(begin(setup(day))).rejects.toMatchObject(limit);
    const paid = setup(day);
    await buyPlan(paid);
    const running = await begin(paid);
    // What is running goes on with the rest of its purse, and only of its own.
    await cost(free[0]!, 195_000);
    await expect(cost(free[1]!, 10_000)).rejects.toMatchObject(limit);
    await cost(running, 2_500_000);
    await expect(begin(await bought(day))).rejects.toMatchObject(limit);
    // What was not used comes back.
    for (const it of free) await it.ledger.end(it.user.uid, it.sid);
    await begin(setup(day));
    // Without a share of its own the trial has half of the day.
    await pilot.set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
    expect((await db.doc('spend/2024-03-09').get()).data()?.trialReservedMicro).toBe(472_200);
  } finally {
    await pilot.set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
  }
});
async function bought(clock: number) {
  const it = setup(clock);
  await buyPlan(it);
  return it;
}
test('a question takes the place of the one it is asked instead of, and no other', async () => {
  const { ledger, user } = setup();
  const s = await ledger.begin(user, randomUUID(), user.uid);
  const [first, second] = [randomUUID(), randomUUID()];
  const ask = (id: string, replaces?: string) =>
    ledger.request(user.uid, s.sessionId, id, 'answer', 1000, undefined, { replaces });
  await ask(first);
  await expect(ask(randomUUID())).rejects.toMatchObject({ status: 429 });
  await expect(ask(randomUUID(), randomUUID())).rejects.toMatchObject({ status: 429 });
  await ask(second, first);
  // The first one ends when it notices, and leaves the place of the second alone.
  await ledger.finishRequest(s.sessionId, first, { input: 5, output: 0, costMicro: 1 }, 'failed');
  await expect(ask(randomUUID())).rejects.toMatchObject({ status: 429 });
});
test('a minute gets back the tokens that were set aside and not used', async () => {
  const { ledger, user } = setup();
  const s = await ledger.begin(user, randomUUID(), user.uid);
  const usage = { input: 5_000, output: 400, costMicro: 5 };
  for (let i = 0; i < 6; i++) {
    const request = randomUUID();
    await ledger.request(user.uid, s.sessionId, request, 'answer', 30_000);
    await ledger.finishRequest(s.sessionId, request, usage, 'complete');
  }
  const [minute] = (await db.collection('tokenBudgets').where('uid', '==', user.uid).get()).docs;
  expect(minute!.data().tokens).toBe(6 * 5_400);
});
test('a weak connection gets a new pass for the hearing as long as the interview lasts', async () => {
  const { ledger, user, tick } = setup();
  const s = await ledger.begin(user, randomUUID(), user.uid);
  const pass = () => ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid);
  let beat = 0;
  const wait = async () => {
    tick(60);
    await ledger.heartbeat(user.uid, s.sessionId, ++beat);
  };
  for (const passes of [3, 3, 2]) {
    for (let i = 0; i < passes; i++) await pass();
    if (passes === 3) await wait();
  }
  await expect(pass()).rejects.toMatchObject({ status: 429 });
  await wait();
  await pass();
});
test('a plan that ends during an interview does not cut it off, and the next one is refused', async () => {
  const { ledger, user, tick } = setup();
  await ledger.account(user);
  await db.doc(`entitlements/${user.uid}`).set({ tier: 'paid', periodEnd: ledger.now() + 10 });
  await db
    .doc(`balances/${user.uid}`)
    .update({ trialSeconds: 0, paidSeconds: 1800, remainingSeconds: 1800 });
  const s = await ledger.begin(user, randomUUID(), user.uid);
  tick(20);
  await ledger.heartbeat(user.uid, s.sessionId, 1);
  await ledger.request(user.uid, s.sessionId, randomUUID(), 'answer', 1000);
  await ledger.end(user.uid, s.sessionId);
  await expect(ledger.begin(user, randomUUID(), user.uid)).rejects.toMatchObject({ status: 402 });
});
test('grant replay and per-user grant throttles are enforced transactionally', async () => {
  const { ledger, user } = setup();
  const s = await ledger.begin(user, randomUUID(), 'one'),
    request = randomUUID();
  await ledger.grant(user.uid, s.sessionId, request, user.uid);
  await expect(ledger.grant(user.uid, s.sessionId, request, user.uid)).rejects.toMatchObject({
    status: 409,
  });
  await ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid);
  await ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid);
  await expect(ledger.grant(user.uid, s.sessionId, randomUUID(), user.uid)).rejects.toMatchObject({
    status: 429,
  });
});
test('PKCE exchange rejects wrong verifier/redirect, expires, and is single use', async () => {
  let now = 1000;
  const exchange = new AuthExchange(db, () => now),
    verifier = randomBytes(32).toString('base64url'),
    redirect = 'http://127.0.0.1:12345/callback';
  const uid = randomUUID(),
    code = await exchange.authorize(uid, hash(verifier), redirect, uid);
  await expect(
    exchange.exchange(code, randomBytes(32).toString('base64url'), redirect),
  ).rejects.toThrow();
  await expect(
    exchange.exchange(code, verifier, 'http://127.0.0.1:12346/callback'),
  ).rejects.toThrow();
  expect(await exchange.exchange(code, verifier, redirect)).toBe(uid);
  await expect(exchange.exchange(code, verifier, redirect)).rejects.toThrow();
  const expired = await exchange.authorize(uid, hash(verifier), redirect, uid);
  now += 121;
  await expect(exchange.exchange(expired, verifier, redirect)).rejects.toThrow();
  await expect(
    exchange.authorize(uid, hash(verifier), 'https://example.test/callback', uid),
  ).rejects.toThrow();
});
test('grant IP budget is shared across accounts, even with different request IDs', async () => {
  const ip = randomUUID();
  const clients = await Promise.all(
    Array.from({ length: 4 }, async () => {
      const { ledger, user } = setup();
      const session = await ledger.begin(user, randomUUID(), user.uid);
      return { ledger, user, session };
    }),
  );
  for (let index = 0; index < 10; index++) {
    const { ledger, user, session } = clients[Math.floor(index / 3)]!;
    await ledger.grant(user.uid, session.sessionId, randomUUID(), ip);
  }
  const { ledger, user, session } = clients[3]!;
  await expect(ledger.grant(user.uid, session.sessionId, randomUUID(), ip)).rejects.toMatchObject({
    status: 429,
  });
});

const base = 'http://127.0.0.1:5001/demo-aced/us-east4';
test('provider reconciliation is repeatable and pauses admission on unmetered provider spend', async () => {
  const day = '2023-11-13';
  await db.doc('config/pilot').set({ enabled: true, dailyBudgetMicro: 100 });
  try {
    const result = await reconcileProviderUsage(db, day, {
      results: [{ total_hours: 1, requests: 2 }],
    });
    expect(result.exceeded).toBe(true);
    expect((await db.doc('config/pilot').get()).data()?.enabled).toBe(false);
    await reconcileProviderUsage(db, day, { results: [{ total_hours: 1, requests: 2 }] });
    expect((await db.doc(`spend/${day}`).get()).data()?.providerObservedMicro).toBe(554400);
    await expect(
      reconcileProviderUsage(db, day, { results: [{ total_hours: -1 }] }),
    ).rejects.toThrow();
  } finally {
    await db.doc('config/pilot').set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
  }
});

test('an interview that is running counts once, and a day that is over closes nothing', async () => {
  const pilot = db.doc('config/pilot');
  const closed = async () => (await pilot.get()).data()?.enabled !== true;
  const hour = { results: [{ total_hours: 1, requests: 2 }] };
  const { ledger, user } = setup();
  const day = new Date(ledger.now() * 1000).toISOString().slice(0, 10);
  const before = (await db.doc(`spend/${day}`).get()).data() ?? {};
  try {
    await pilot.set({ enabled: true, dailyBudgetMicro: 2_000_000 });
    // An hour is being heard: Deepgram has counted it (554,400), and it is reserved here as well.
    await db.doc(`spend/${day}`).set({ spentMicro: 0, reservedMicro: 600_000, llmSpentMicro: 0 });
    expect((await reconcileProviderUsage(db, day, hour)).exceeded).toBe(false);
    // 600,000 and another hour of 554,400 fit into 80% of the day; counted twice they would not.
    const s = await ledger.begin(user, randomUUID(), user.uid);
    await ledger.end(user.uid, s.sessionId);
    // The limit was lowered to less than what we know has been spent: that needs no alarm.
    await pilot.set({ enabled: true, dailyBudgetMicro: 100_000 });
    expect((await reconcileProviderUsage(db, day, hour)).exceeded).toBe(false);
    expect(await closed()).toBe(false);
    // Far more than we know of: told for any day, and today nobody gets in.
    const much = { results: [{ total_hours: 9, requests: 2 }] };
    expect((await reconcileProviderUsage(db, day, much, false)).exceeded).toBe(true);
    expect(await closed()).toBe(false);
    expect((await reconcileProviderUsage(db, day, much)).exceeded).toBe(true);
    expect(await closed()).toBe(true);
  } finally {
    await db.doc(`spend/${day}`).set(before);
    await pilot.set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
  }
});

test('desktop main auth and ManagedClient use real loopback PKCE, custom token, refresh, streaming and sign-out', async () => {
  const user = await auth.createUser({
    email: `${randomUUID()}@example.test`,
    password: 'fixture-password-123',
    emailVerified: true,
  });
  const login = await fetch(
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
  const { idToken } = (await login.json()) as { idToken: string };
  const store = {
    value: null as AuthCredentials | null,
    auth() {
      return this.value;
    },
    async setAuth(value: AuthCredentials | null) {
      this.value = value;
    },
  };
  const clientAuth = new ManagedAuth(
    { base, apiKey: 'demo-key', emulator: true },
    store,
    async (url) => {
      const page = new URL(url);
      const redirect = page.searchParams.get('redirect')!;
      const bad = new URL(redirect);
      bad.searchParams.set('state', 'wrong');
      expect((await fetch(bad)).status).toBe(400);
      const response = await post(
        'authAuthorize',
        { challenge: page.searchParams.get('challenge'), redirect },
        idToken,
      );
      expect(response.status).toBe(200);
      const { code } = (await response.json()) as { code: string };
      const callback = new URL(redirect);
      callback.search = new URLSearchParams({
        code,
        state: page.searchParams.get('state')!,
      }).toString();
      expect((await fetch(callback)).status).toBe(200);
    },
  );
  const notices: string[] = [];
  const client = new ManagedClient(
    clientAuth,
    (message) => notices.push(message),
    () => notices.push('expired'),
  );
  try {
    await clientAuth.signIn();
    expect(clientAuth.identity()?.uid).toBe(user.uid);
    expect(store.value?.refreshToken).toBeTruthy();
    store.value!.expiresAt = 0;
    const refreshed = await Promise.all([clientAuth.token(), clientAuth.token()]);
    expect(refreshed[0]).toBe(refreshed[1]);
    await client.refreshAccount();
    expect(client.account?.remainingSeconds).toBe(1800);
    await client.begin();
    await client.preflight(AbortSignal.timeout(10000));
    expect((await client.credential()).scheme).toBe('Bearer');
    expect(client.trial).toBe(true);
    let answer = '';
    await client.answer({
      profile: {
        resume: 'Built reliable scheduling software and tested its boundaries.',
        role: 'Engineer',
        company: 'Example',
      },
      question: 'How do you design reliable software?',
      memory: '',
      transcript: '',
      signal: AbortSignal.timeout(15000),
      onDelta: (delta) => {
        answer += delta;
      },
      onRestart: () => {},
      onServed: () => {},
    });
    expect(answer).toContain('small components');
    let solved = '';
    const steps: string[] = [];
    const screen = {
      images: ['data:image/jpeg;base64,AAAA'],
      memory: '',
      transcript: 'Them: solve this',
      signal: AbortSignal.timeout(15000),
      onDelta: (delta: string) => {
        solved += delta;
      },
      onRestart: () => {},
      onServed: () => {},
      onStage: (stage: string) => steps.push(stage),
      onProblem: () => steps.push('problem read'),
      onWritten: () => steps.push('written'),
      onFixed: () => steps.push('changed'),
    };
    await expect(client.code(screen)).rejects.toThrow('comes with Starter and Pro');
    await client.end();
    await db.doc(`entitlements/${user.uid}`).update({
      tier: 'paid',
      plan: 'starter-usage-v3',
      periodEnd: Math.floor(Date.now() / 1000) + 3600,
    });
    await db.doc(`balances/${user.uid}`).update({ paidSeconds: 6000, usageTotal: 6000 });
    await client.begin();
    expect(client.trial).toBe(false);
    // Groq answers here, as it does for every plan until other keys are in.
    await db.doc(`sessions/${client.admission!.sessionId}`).update({ plan: 'trial' });
    await client.code(screen);
    expect(solved).toContain('small components');
    expect(steps).toEqual(['reading', 'problem read', 'solving', 'written', 'checking', 'checked']);
    await client.end();
    expect(notices).toEqual([]);
    await clientAuth.signOut();
    expect(store.value).toBeNull();
    await expect(clientAuth.token()).rejects.toThrow('Sign in');
  } finally {
    await client.end();
    await post('deleteAccount', { confirm: 'DELETE' }, idToken);
  }
});
async function post(
  name: string,
  body: unknown,
  token: string,
  headers: Record<string, string> = {},
) {
  return fetch(`${base}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify(body),
  });
}
/** A verified account with the pack it has bought, signed in and in a session. */
async function subscriber(pack: string) {
  const user = await auth.createUser({
    email: `${randomUUID()}@example.test`,
    password: 'fixture-password-123',
    emailVerified: true,
  });
  const login = await fetch(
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
  const { idToken } = (await login.json()) as { idToken: string };
  expect((await post('account', {}, idToken)).status).toBe(200);
  await db
    .doc(`entitlements/${user.uid}`)
    .set({ tier: 'paid', plan: pack, periodEnd: Math.floor(Date.now() / 1000) + 3600 });
  await db
    .doc(`balances/${user.uid}`)
    .update({ trialSeconds: 0, paidSeconds: 1800, usageTotal: 6000, remainingSeconds: 1800 });
  const start = await post('beginSession', { requestId: randomUUID() }, idToken);
  expect(start.status).toBe(200);
  const { sessionId, lease } = (await start.json()) as { sessionId: string; lease: string };
  return { idToken, session: { sessionId, lease } };
}
test.each([
  ['starter-usage-v3', 'claude-sonnet-5-6'],
  ['pro-usage-v3', 'claude-fable-5-2'],
])(
  '%s is answered by %s, to a new app step by step and to an old one as text',
  async (pack, model) => {
    const { idToken, session } = await subscriber(pack);
    const question = {
      ...session,
      task: 'answer',
      profile: {
        resume: 'Built reliable scheduling software and tested its boundaries.',
        role: 'Engineer',
        company: 'Example',
      },
      question: 'How do you design reliable software?',
      memory: '',
      transcript: '',
    };
    try {
      const requestId = randomUUID();
      const now = await post('answer', { ...question, requestId }, idToken, {
        [ANSWERS_HEADER]: ANSWERS_VERSION,
      });
      expect(now.headers.get(ANSWERS_HEADER)).toBe(ANSWERS_VERSION);
      expect(await now.text()).toContain(`${model} answers this one.`);
      // What it really cost is counted, for the model that wrote it.
      const kept = await db.doc(`sessions/${session.sessionId}/requests/${requestId}`).get();
      expect(kept.data()).toMatchObject({ status: 'complete', usage: { models: [model] } });
      expect(kept.data()?.usage.costMicro).toBeGreaterThan(0);
      const old = await post('answer', { ...question, requestId: randomUUID() }, idToken);
      expect(old.headers.get(ANSWERS_HEADER)).toBeNull();
      const text = await old.text();
      expect(text).toContain(`${model} answers this one.`);
      expect(text).not.toContain('event: stage');
      expect(text).toContain('event: done');
    } finally {
      await post('deleteAccount', { confirm: 'DELETE' }, idToken);
    }
  },
);
test('a plan has everything: code from up to three pictures, its explanation, pseudo code, the summary', async () => {
  const { idToken, session } = await subscriber('pro-usage-v3');
  const image = 'data:image/jpeg;base64,AAAA';
  const screen = { ...session, memory: '', transcript: '', images: [image] };
  try {
    // Answers of the strongest models are not begun before they are asked for.
    const ready = await post('preflight', {}, idToken);
    expect(await ready.json()).toEqual({ ready: true, early: false });
    // The dashboard can tell that what was saved is in use.
    const [saved, used] = await db.getAll(db.doc('config/keys'), db.doc('config/keysInUse'));
    expect(used!.data()?.savedAt).toBe(saved!.data()?.savedAt);
    for (const body of [
      // The most pictures there may be, all in the budget of one minute with the rest.
      { ...screen, task: 'code', images: [image, image, image] },
      { ...screen, task: 'explain' },
      { ...session, task: 'pseudocode', memory: 'Approach: one pass.' },
      { ...session, task: 'summary', record: 'Them: Tell me about yourself.', role: 'Engineer' },
    ]) {
      const reply = await post('answer', { ...body, requestId: randomUUID() }, idToken);
      expect(await reply.text()).toContain('event: done');
    }
  } finally {
    await post('deleteAccount', { confirm: 'DELETE' }, idToken);
  }
});
test.skipIf(process.env.ACED_BILLING_MODE !== 'live')(
  'managed trial works when public access is open and live checkout remains closed',
  async () => {
    const user = await auth.createUser({
      email: `${randomUUID()}@example.test`,
      password: 'fixture-password-123',
      emailVerified: true,
    });
    const billing = db.doc('config/livePayments');
    const pilot = db.doc('config/pilot');
    const [existing, existingPilot] = await Promise.all([billing.get(), pilot.get()]);
    try {
      await billing.set({ enabled: false });
      const login = await fetch(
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
      expect(login.status).toBe(200);
      const { idToken } = (await login.json()) as { idToken: string };
      const account = await post('account', {}, idToken);
      expect(account.status).toBe(200);
      expect(await account.json()).toMatchObject({
        trialSeconds: 1800,
        checkoutProvider: 'razorpay',
        checkoutAvailable: false,
        // What cannot be paid for is not asked for.
        ownKeys: 'free',
      });
      const authorize = await post(
        'authAuthorize',
        { challenge: 'A'.repeat(43), redirect: 'http://127.0.0.1:24680/callback' },
        idToken,
      );
      expect(authorize.status).toBe(200);
      expect((await post('orders', {}, idToken)).status).toBe(200);
      const checkout = await post(
        'createCheckout',
        { planId: 'starter-usage-v3', provider: 'razorpay', requestId: randomUUID() },
        idToken,
      );
      expect(checkout.status).toBe(503);
      const session = await post('beginSession', { requestId: randomUUID() }, idToken);
      expect(session.status).toBe(200);
      const { sessionId, lease } = await session.json();
      expect((await post('endSession', { sessionId, lease }, idToken)).status).toBe(200);

      await billing.set({ enabled: true });
      const open = await post('account', {}, idToken);
      expect(await open.json()).toMatchObject({ checkoutAvailable: true, ownKeys: 'due' });
      await pilot.set({ enabled: false }, { merge: true });
      const paused = await post(
        'createCheckout',
        { planId: 'starter-usage-v3', provider: 'razorpay', requestId: randomUUID() },
        idToken,
      );
      expect(paused.status).toBe(503);
    } finally {
      if (existingPilot.exists) await pilot.set(existingPilot.data()!);
      else await pilot.delete();
      if (existing.exists) await billing.set(existing.data()!);
      else await billing.delete();
      await auth.deleteUser(user.uid);
    }
  },
);
test('HTTP end-to-end: verified signup → trial → grant → direct fake PCM/STT → classify/answer SSE → stop → deletion', async () => {
  const user = await auth.createUser({
    email: `${randomUUID()}@example.test`,
    password: 'fixture-password-123',
    emailVerified: true,
  });
  const login = await fetch(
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
  const { idToken } = (await login.json()) as { idToken: string };
  expect((await post('account', {}, idToken)).status).toBe(200);
  // The app knocks when an interview begins, which brings up all that it would wait for.
  for (const name of ['preflight', 'sttGrant', 'answer', 'classify']) {
    expect(await (await post(name, { wake: true }, idToken)).json()).toEqual({ awake: true });
    expect((await post(name, { wake: true }, 'nobody')).status).toBe(401);
  }
  // The trial is answered by a small model, so an answer may be begun before it is asked for.
  expect(await (await post('preflight', {}, idToken)).json()).toEqual({ ready: true, early: true });
  const start = await post('beginSession', { requestId: randomUUID() }, idToken);
  expect(start.status).toBe(200);
  const s = (await start.json()) as { sessionId: string; lease: string; reservedSeconds: number };
  expect(s).toMatchObject({ reservedSeconds: 1800, trial: true });
  const lease = { sessionId: s.sessionId, lease: s.lease };
  const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
  const { default: WebSocket } = (await import(require.resolve('ws'))) as typeof import('ws');
  const listen = async (more: object, account: string) => {
    const grant = await post('sttGrant', { ...lease, requestId: randomUUID(), ...more }, idToken);
    expect(grant.status).toBe(200);
    const pass = (await grant.json()) as { token: string; websocket: string; account: string };
    expect(pass.account).toBe(account);
    return new WebSocket(pass.websocket, { headers: { Authorization: `Bearer ${pass.token}` } });
  };
  expect((await post('sttGrant', { ...lease, refused: 'nobody' }, idToken)).status).toBe(400);
  // The first account is full, which only the app gets to know. The backup hears.
  const full = await listen({}, 'main');
  const status = new Promise((resolve) =>
    full.on('unexpected-response', (_request, response) => resolve(response.statusCode)),
  );
  expect(await status).toBe(429);
  const socket = await listen({ refused: 'main' }, 'backup');
  const transcript = await new Promise<string>((resolve, reject) => {
    socket.on('error', reject);
    socket.on('open', () => socket.send(Buffer.alloc(640)));
    socket.on('message', (data) => {
      socket.close();
      resolve(JSON.parse(data.toString()).channel.alternatives[0].transcript);
    });
  });
  const classifier = await post(
    'classify',
    { ...lease, requestId: randomUUID(), text: transcript },
    idToken,
  );
  expect(await classifier.text()).toContain('"complete":true');
  const requestId = randomUUID();
  const input = {
    ...lease,
    requestId,
    profile: {
      resume: 'Built reliable scheduling software and tested its boundaries.',
      role: 'Engineer',
      company: 'Example',
    },
    task: 'answer',
    question: transcript,
    memory: '',
    transcript: `Them: ${transcript}`,
  };
  const response = await post('answer', input, idToken);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const text = await response.text();
  expect(text).toContain('small components');
  expect(text).toContain('event: done');
  expect((await post('answer', input, idToken)).status).toBe(409);
  const requests = () => db.collection(`sessions/${s.sessionId}/requests`).count().get();
  const before = (await requests()).data().count;
  // Ready-made replies reach no provider and use none of the allowance.
  const fixed = await post(
    'answer',
    { ...input, requestId: randomUUID(), question: 'What is your expected salary?' },
    idToken,
  );
  expect(await fixed.text()).toContain('full package');
  expect((await requests()).data().count).toBe(before);
  const screen = { ...lease, memory: '', transcript: '', images: ['data:image/jpeg;base64,AAAA'] };
  const record = { ...lease, task: 'summary', record: 'Them: Tell me about yourself.' };
  const pseudocode = { ...lease, task: 'pseudocode', memory: 'Approach: one pass.' };
  for (const locked of [
    { ...screen, task: 'code' },
    { ...screen, task: 'explain' },
    record,
    pseudocode,
  ]) {
    const reply = await post('answer', { ...locked, requestId: randomUUID() }, idToken);
    expect(reply.status).toBe(403);
    expect((await reply.json()).error).toContain('comes with Starter and Pro');
  }
  const styled = await post(
    'answer',
    { ...input, requestId: randomUUID(), length: 'short', words: ['Kubernetes', 'Priya'] },
    idToken,
  );
  expect(await styled.text()).toContain('event: done');
  // Every task takes exactly its own fields, bounded.
  for (const bad of [
    { ...input, task: undefined },
    { ...input, task: 'code' },
    { ...input, images: screen.images },
    { ...screen, task: 'code', images: [] },
    { ...screen, task: 'code', images: Array(4).fill(screen.images[0]) },
    { ...screen, task: 'code', images: ['data:image/jpeg;base64,' + 'A'.repeat(1_950_000)] },
    { ...input, length: 'huge' },
    { ...input, words: ['x'] },
    { ...lease, task: 'summary', record: '' },
    { ...lease, task: 'summary', record: 'x'.repeat(16_001) },
    { ...input, memory: 'x'.repeat(10_001) },
    { ...input, transcript: 'x'.repeat(3_501) },
    { ...screen, task: 'code', images: ['https://example.test/a.jpg'] },
    { ...screen, task: 'code', question: 'extra' },
    { ...pseudocode, memory: '' },
  ])
    expect((await post('answer', { ...bad, requestId: randomUUID() }, idToken)).status).toBe(400);
  expect((await post('heartbeat', { ...lease, sequence: 1 }, idToken)).status).toBe(200);
  expect((await post('endSession', lease, idToken)).status).toBe(200);
  expect((await post('endSession', lease, idToken)).status).toBe(200);
  // A resume stays on its owner's computer: no copy is taken, and one from an older app can go.
  const copy = db.doc(`users/${user.uid}/profiles/default`);
  const profile = { resume: 'Four years of planning deliveries', role: '', company: '' };
  expect((await post('syncProfile', { version: 1, profile }, idToken)).status).toBe(410);
  expect((await copy.get()).exists).toBe(false);
  await copy.set({ version: 1, profile });
  expect((await post('syncProfile', { version: 1, profile: null }, idToken)).status).toBe(200);
  expect((await copy.get()).exists).toBe(false);
  expect((await post('deleteAccount', { confirm: 'DELETE' }, idToken)).status).toBe(200);
  expect([401, 410]).toContain((await post('account', {}, idToken)).status);
  await expect(
    new Ledger(db, () => secret).account({ uid: user.uid, email: user.email!, verified: true }),
  ).rejects.toMatchObject({ status: 410 });
  expect((await db.doc(`balances/${user.uid}`).get()).exists).toBe(false);
  expect((await db.collection('sessions').where('uid', '==', user.uid).get()).empty).toBe(true);
  await expect(auth.getUser(user.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' });
});
