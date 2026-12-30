import type { PublicState } from '@aced/core';
import { expect, test } from 'vitest';
import { usedOf } from './usage';

const free = { email: 'maya@example.com', tier: 'trial', remainingSeconds: 1800 };
const plan = (kind: string, percent: number) => ({
  ...free,
  tier: 'paid',
  plan: `${kind}-usage-v3`,
  usage: { percent },
  periodEnd: 1801094400,
});
const used = (account: object | null, more: object = {}) =>
  usedOf({
    mode: 'managed',
    managedConfigured: true,
    accountRead: true,
    ownKeys: 'due',
    account,
    ...more,
  } as PublicState);

test('the free trial shows the minutes left', () => {
  const { card, more } = used({ ...free, remainingSeconds: 1070 });
  expect(card).toMatchObject({ look: 'trial', number: '18', unit: 'of 30 minutes left', bar: 60 });
  expect(more).toMatchObject({ go: 'plans' });
  expect(more!.now).toBeUndefined();
});

test('a trial that is used up leads to the plans', () => {
  const { card, more } = used({ ...free, remainingSeconds: 0 });
  expect(card).toMatchObject({ number: '0', bar: 0 });
  expect(card!.notes).toEqual(['Used up. Choose a plan for your next interview.']);
  expect(more).toMatchObject({ go: 'plans', now: true });
});

test('a plan shows how much is used, and never what that counts', () => {
  const pro = used(plan('pro', 40));
  expect(pro.card).toMatchObject({
    look: 'pro',
    kind: 'Pro plan',
    number: '40%',
    unit: 'used',
    bar: 40,
  });
  expect(pro.more!.title).toMatch(/^Runs until .*2027/);
  expect(JSON.stringify(pro)).not.toMatch(/minute|hour/i);
  const over = used(plan('starter', 100));
  expect(over.card).toMatchObject({ look: 'starter', kind: 'Starter plan', number: '100%' });
  expect(over.card!.notes[0]).toMatch(/^Used up/);
  expect(over.more!.now).toBe(true);
});

test('what else is on the account is said below the bar', () => {
  const { card } = used({ ...plan('pro', 10), trialSeconds: 600, flagged: true });
  expect(card!.notes.join(' ')).toMatch(/10 trial minutes as well\. A refund or dispute/);
});

test('an earlier plan still counts in interviews', () => {
  const { card } = used({
    ...free,
    tier: 'paid',
    plan: 'pro-monthly-v2',
    sessionPacks: true,
    paidSessions: 1,
    paidSeconds: 0,
  });
  expect(card).toMatchObject({ number: '1', unit: 'interview left' });
  expect(card!.bar).toBeUndefined();
});

test('own keys have no limit, and what ACED’s AI still has is said below', () => {
  const own = { mode: 'byok', ownKeys: 'paid' };
  expect(used(free, own).card).toMatchObject({ number: 'Unlimited', unit: 'interviews' });
  expect(used(free, own).more).toMatchObject({ say: 'Free trial: 30 minutes left.', go: 'mode' });
  expect(used(plan('pro', 40), own).more!.say).toBe('Pro: 40% used.');
  expect(used(free, { mode: 'byok' }).card).toMatchObject({ unit: 'once to start' });
  // A copy that has no accounts at all.
  const alone = used(null, { ...own, managedConfigured: false });
  expect(alone.card!.number).toBe('Unlimited');
  expect(alone.more).toBeUndefined();
});

test('what is not known is not shown as nothing', () => {
  expect(used(free, { accountRead: false }).card!.number).toBe('–');
  expect(used(free, { accountRead: false }).more).toBeUndefined();
  expect(used(null)).toEqual({ lede: 'Sign in to see how much is left.' });
});
