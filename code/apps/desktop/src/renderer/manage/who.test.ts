import type { PublicState } from '@aced/core';
import { expect, test } from 'vitest';
import { nameFrom, typeOf } from './who';

test.each([
  ['asha@example.com', 'Pro', 'Asha'],
  ['maya.rao.1998@example.com', 'Starter', 'Maya Rao'],
  ['liam_o-brien@example.com', 'Free', 'Liam O Brien'],
  ['noor4235@example.com', 'Free', 'Noor'],
  ['mia+jobs@example.com', 'Free', 'Mia'],
  // The row has room for so much: then the first name is enough.
  ['maya.lakshmi.raghunathan@example.com', 'Pro', 'Maya'],
  ['ricky.chako@example.com', 'Own keys', 'Ricky'],
  ['j.raghunathan-iyer@example.com', 'Starter', 'J Raghunathan Iyer'],
  // Where hardly anything would be left, it stays as it is.
  ['j2@example.com', 'Free', 'J2'],
  ['12345@example.com', 'Free', '12345'],
  ['', '', ''],
])('%s with %s is shown as "%s"', (email, type, name) => {
  expect(nameFrom(email, type)).toBe(name);
});

test.each([
  [{ account: { tier: 'trial' } }, 'Free'],
  [{ account: { tier: 'paid', plan: 'starter-usage-v3' } }, 'Starter'],
  [{ account: { tier: 'paid', plan: 'pro-usage-v3' } }, 'Pro'],
  [{ account: { tier: 'paid', plan: 'hours-5' } }, 'Paid'],
  [{ account: { tier: 'paid', plan: 'pro-usage-v3' }, mode: 'byok' }, 'Own keys'],
  // Not known is not said.
  [{ account: { tier: 'trial' }, accountRead: false }, ''],
  [{ account: null }, ''],
])('the account type of %j is "%s"', (state, type) => {
  expect(typeOf({ mode: 'managed', accountRead: true, ...state } as PublicState)).toBe(type);
});
