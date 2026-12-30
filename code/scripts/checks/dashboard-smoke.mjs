/**
 * The owner's dashboard with the server on this computer (pnpm smoke:dashboard): who has an account
 * and pays shows there by itself, what is pasted there is what the server then answers with, and a
 * key is never seen again. All people, keys and companies are made up.
 */
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { KEYS_SECRET } from '../emulators/keys.mjs';
import { serverRules } from '../server-rules.mjs';

const fromApi = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { initializeApp } = fromApi('firebase-admin/app');
const { getAuth } = fromApi('firebase-admin/auth');
const { getFirestore } = fromApi('firebase-admin/firestore');
const admin = initializeApp({ projectId: 'demo-aced' });
const db = getFirestore(admin);
const { openKeys, KEYS_DOC, KEYS_IN_USE_DOC } = await serverRules();
const saved = async () => openKeys((await db.doc(KEYS_DOC).get()).data().sealed, KEYS_SECRET);

const GROQ = 'gsk_madeUpForTheDashboardSmokeGroq7f3a';
const OPENROUTER = 'sk-or-v1-made-up-for-the-dashboard-smoke-91bc';
const NAMELESS = 'madeUpKeyOfSomebodyElse0123456789xyzw';
const DEEPGRAM = '0123456789abcdef0123456789abcdef0123d00d';
// What the stand-in for Deepgram makes of these is in their names.
const SAME_ACCOUNT = 'made-up-deepgram-key-of-the-same-account-e1e1';
const SECOND = 'made-up-deepgram-key-of-a-second-account-f2f2';
const EMPTY = 'made-up-deepgram-key-empty-member-a3a3';
const today = `spend/${new Date().toISOString().slice(0, 10)}`;

// What the tests before this one left behind: people, payments, keys.
for (const all of [
  'http://127.0.0.1:9099/emulator/v1/projects/demo-aced/accounts',
  'http://127.0.0.1:8788/emulator/v1/projects/demo-aced/databases/(default)/documents',
])
  assert.equal((await fetch(all, { method: 'DELETE' })).ok, true);
await db.doc('config/livePayments').set({ enabled: true });
await db.doc('config/pilot').set({
  enabled: true,
  dailyBudgetMicro: 40_000_000,
  trialDailyBudgetMicro: 20_000_000,
});
await db.doc(today).set({
  spentMicro: 11_100_000,
  reservedMicro: 1_300_000,
  trialSpentMicro: 3_900_000,
});
// An earlier day counts too, and Deepgram's own count of it.
await db.doc('spend/2026-12-08').set({
  spentMicro: 2_000_000,
  llmSpentMicro: 900_000,
  trialSpentMicro: 500_000,
  providerObservedMicro: 1_000_000,
});
// Other use on the same key: Deepgram has counted it, and no interview of ACED did.
await db.doc('spend/2026-12-29').set({ providerObservedMicro: 300_000 });

const api = 'http://127.0.0.1:5001/demo-aced/us-east4';
const post = async (url, body, token) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  assert.equal(response.ok, true, `${url}: ${JSON.stringify(answer)}`);
  return answer;
};
/** Somebody who has signed up, and for those who have opened the link in the email, their token. */
async function signUp(name, more = {}) {
  const user = { email: `${name}@example.test`, password: 'fixture-password-123' };
  const { uid } = await getAuth(admin).createUser({ ...user, emailVerified: true, ...more });
  if (more.emailVerified === false) return { uid };
  const { idToken } = await post(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',
    { ...user, returnSecureToken: true },
    'owner',
  );
  await post(`${api}/account`, {}, idToken);
  return { uid, idToken };
}
const buyer = await signUp('first.buyer', { displayName: 'Maya <b>Fernandes</b>' });
await signUp('never.opened', { emailVerified: false });
const { idToken } = await signUp('only.looking');

await mkdir('.local', { recursive: true });
const env = { ...process.env, ACED_DASHBOARD_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  executablePath: createRequire(new URL('../../apps/desktop/package.json', import.meta.url))(
    'electron',
  ),
  args: [path.resolve('apps/dashboard')],
  env,
});
const errors = [];
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (line) => line.type() === 'error' && errors.push(line.text()));
  const picture = (name) => page.screenshot({ path: `.local/dashboard-${name}.png` });
  /** A place for a key, and what is told about it. */
  const at = (it) => ({
    it,
    state: it.locator('.state'),
    model: it.locator('.model b'),
    price: it.locator('.model p'),
    field: it.locator('.key .field'),
    key: it.locator('.has'),
    hint: it.locator('.hint'),
    problem: it.locator('.problem'),
    press: (name) => it.getByRole('button', { name, exact: true }).click(),
    async paste(key) {
      if (await it.locator('[data-mode=saved]').count()) await this.press('Replace');
      await this.field.fill(key);
      await this.press('Save');
    },
  });
  const [free, starter, pro] = [0, 1, 2].map((n) => at(page.locator('.plan').nth(n)));
  const backup = at(page.locator('#backup'));
  const [main, second] = [0, 1].map((n) => at(page.locator('.ear').nth(n)));
  const all = [free, starter, pro, backup, main, second];
  const has = async (locator, text) => {
    await locator.filter({ hasText: text }).waitFor();
  };
  const spent = (n) => page.locator('.spend').nth(n);
  const pick = page.locator('#pick');
  const open = (tab) => page.locator(`[data-tab=${tab}]`).click();
  const refresh = () => page.locator('#again').click();

  // Everybody who has an account, the newest first, with what they really have and paid.
  const line = (email) => page.locator('#people tbody tr', { hasText: email });
  const cells = async (email) =>
    (await line(email).locator('td').allInnerTexts()).map((text) => text.replaceAll('\n', ' | '));
  const total = (n) => page.locator('#totals b').nth(n);
  await has(page.locator('#saved'), 'Up to date');
  assert.equal(await page.locator('#people tbody tr').count(), 3);
  assert.deepEqual((await cells('only.looking')).slice(0, 4), [
    '3',
    'only.looking@example.test',
    'Free',
    '',
  ]);
  assert.equal((await cells('never.opened'))[2], 'Not confirmed');
  // A name is what somebody typed somewhere: it is shown as it is, and never as a part of the page.
  assert.equal((await cells('first.buyer'))[1], 'first.buyer@example.test | Maya <b>Fernandes</b>');
  assert.deepEqual(await page.locator('#totals b').allInnerTexts(), [
    '2',
    '0',
    '₹0',
    'Pay in rupees',
  ]);
  await has(page.locator('#abroad'), 'Dollars: next version');

  // Bought the way the app does it, with the stand-in for Razorpay: a test, so nobody gave money.
  const { orderId } = await post(
    `${api}/createCheckout`,
    { planId: 'starter-usage-v3', provider: 'razorpay', requestId: randomUUID() },
    buyer.idToken,
  );
  const order = db.doc(`orders/${orderId}`);
  const { providerId, amount } = (await order.get()).data();
  await fetch(`http://127.0.0.1:8787/razorpay/payment_links/${providerId}/pay`, { method: 'POST' });
  await order.update({ lookAt: 1 });
  await post(`${api}/orders`, {}, buyer.idToken);
  // The page looks by itself, and shows what is new for a moment.
  await has(line('first.buyer'), 'No money');
  assert.equal(await line('first.buyer').getAttribute('data-fresh'), 'true');
  assert.match((await cells('first.buyer'))[2], /^Starter \| until /);
  assert.equal((await cells('first.buyer'))[3], 'Test | No money');
  const entitlement = db.doc('entitlements/' + buyer.uid);
  const nextAt = Math.floor(Date.now() / 1000) + 30 * 86400;
  await entitlement.update({ renewal: { nextAt } });
  await refresh();
  await has(line('first.buyer'), 'renews ');
  await entitlement.update({ 'renewal.ending': true });
  await refresh();
  await has(line('first.buyer'), 'ends ');
  assert.equal(await total(1).textContent(), '0');

  // The same with real money.
  const rupees = `₹${(amount / 100).toLocaleString('en-IN')}`;
  await order.update({ razorpayLive: true });
  await refresh();
  await has(total(2), rupees);
  assert.equal(await total(1).textContent(), '1');
  assert.match((await cells('first.buyer'))[3], new RegExp(`^${rupees} \\| Today, `));
  await line('first.buyer').getByRole('button').click();
  const one = page.locator('#one');
  await has(one.locator('li'), (await order.get()).data().paymentId);
  await picture('customer');
  await one.getByRole('button', { name: 'Close' }).click();
  // Somebody new comes while the page is open.
  await signUp('just.now');
  await line('just.now').waitFor({ timeout: 25_000 });
  await has(total(0), '3');
  await picture('customers');

  // Whom to show.
  const kind = (name) => page.locator('#kinds button', { hasText: name });
  await kind('Starter').click();
  assert.equal(await page.locator('#people tbody tr').count(), 1);
  await kind('All').click();
  await page.locator('#find').fill('maya');
  assert.equal(await page.locator('#people tbody tr').count(), 1);
  await page.locator('#find').fill('nobody like that');
  await has(page.locator('#nobody'), 'Nobody fits that.');
  await page.locator('#find').fill('');

  // The money goes back: it counts no more, and the account waits for the owner.
  const [payment] = (await db.collection('billingPayments').where('orderId', '==', orderId).get())
    .docs;
  await payment.ref.update({ refundedAmount: amount });
  await order.update({ status: 'refunded' });
  await db.doc(`entitlements/${buyer.uid}`).update({ flagged: true });
  await refresh();
  await has(line('first.buyer'), 'On hold');
  assert.equal((await cells('first.buyer'))[3], '₹0 | Refunded');
  assert.deepEqual([await total(1).textContent(), await total(2).textContent()], ['0', '₹0']);

  // Nothing is saved: every field is empty and hides what is typed into it.
  await open('keys');
  await has(page.locator('#saved'), 'No keys yet');
  for (const { state, field } of all) {
    assert.equal(await state.textContent(), 'No key');
    assert.equal(await field.inputValue(), '');
    assert.equal(await field.getAttribute('type'), 'password');
  }
  // Everything since the first day, without a limit, and the longest bar is full.
  await has(spent(0), '$14.70');
  await has(spent(1), '$4.40');
  await has(spent(2), '$1.30');
  await has(page.locator('#other'), '$0.30 of it Other use and tests');
  await has(page.locator('#since'), 'Since 8 December 2026');
  assert.deepEqual(
    await page
      .locator('.spend .bar i')
      .evaluateAll((all) => all.map((bar) => Math.round(parseFloat(bar.style.width)))),
    [100, 30, 7, 2],
  );
  await has(page.locator('#limits .limit').nth(0), 'About 42 hours of interviews');
  await has(page.locator('#limits .limit').nth(1), 'About 55 full free trials');
  assert.deepEqual(
    [await page.locator('#limit-day').inputValue(), await page.locator('#limit-free').inputValue()],
    ['40', '20'],
  );
  await picture('empty');

  // Only a key that its company accepts is saved, and only where it belongs.
  await pro.paste('gsk_wrongKeyThatGroqDoesNotKnow0000');
  await has(pro.problem, 'Groq does not accept this key.');
  assert.equal((await db.doc(KEYS_DOC).get()).exists, false);
  await free.paste(DEEPGRAM);
  await has(free.problem, 'This key is for hearing.');
  await main.paste(GROQ);
  await has(main.problem, 'This key is for answers.');

  // One of Groq's in Pro: Starter may use it too, and Free may not.
  await pro.paste(GROQ);
  await has(pro.state, 'Works');
  assert.equal(await pro.model.textContent(), 'Qwen 3.8 27B');
  assert.equal(await pro.price.textContent(), 'About $0.005 an answer');
  assert.equal(await pro.field.inputValue(), '');
  assert.match(await pro.key.textContent(), /^Groq ····7f3a/);
  await has(starter.state, 'On the key of Pro');
  assert.equal(await starter.model.textContent(), 'Qwen 3.8 27B');
  assert.equal(await free.model.textContent(), 'No answers yet');

  // The backup stands behind all three, and is another key than theirs, best of another company.
  await backup.paste(GROQ);
  await has(backup.problem, 'A backup has to be another one.');
  await backup.paste(GROQ.replace('7f3a', '1b1b'));
  await has(backup.state, 'In use');
  await has(free.state, 'On the backup');
  await has(backup.it, 'Also Groq: no help when Groq is down');
  await backup.paste(OPENROUTER);
  await has(backup.key, '····91bc$18.40 left');
  await has(backup.it, 'For all three, if a key fails');
  assert.equal(await free.model.textContent(), await backup.model.textContent());
  await free.paste(OPENROUTER);
  await has(free.problem, 'This key is the backup already.');
  await free.paste(GROQ);
  await has(free.state, 'Works');
  await has(backup.state, 'Ready');
  await has(backup.it, 'Currently off for interviews.');

  // Another model than the best one, here and for a plan.
  await backup.press('Change');
  await has(pick.locator('h2'), 'Model for the backup');
  await picture('models');
  await pick.getByRole('searchbox').fill('haiku');
  assert.equal(await pick.locator('li').count(), 1);
  await pick.locator('li button').click();
  await pick.waitFor({ state: 'hidden' });
  await has(backup.model, 'Haiku 5.5');
  assert.equal((await saved()).backup.model, 'anthropic/claude-haiku-5.5');
  await pro.press('Change model');
  await has(pick.locator('h2'), 'Model for Pro');
  await has(pick.locator('li').first(), 'Automaticnow Qwen 3.8 27B');
  await pick.locator('li button', { hasText: /^GPT-OSS 120B/ }).click();
  await has(pro.model, 'GPT-OSS 120B');

  // Another key of the same company keeps it. It was copied with the name in front.
  await backup.paste(`OPENROUTER_API_KEY="${OPENROUTER.replace('91bc', '55ee')}"`);
  await has(backup.key, '····55ee');
  assert.equal((await saved()).backup.model, 'anthropic/claude-haiku-5.5');

  // A key that does not say whose it is goes to nobody before the owner has said it.
  await starter.paste(`"${NAMELESS}"`);
  const whose = page.locator('#whose');
  await whose.waitFor();
  await picture('whose');
  await whose.getByRole('button', { name: 'Mistral' }).click();
  await whose.waitFor({ state: 'hidden' });
  await has(starter.key, 'Mistral');
  assert.equal((await saved()).starter.company, 'mistral');

  // Hearing: two accounts of Deepgram.
  await main.paste(DEEPGRAM);
  await has(main.key, '$187.42 left');
  assert.deepEqual((await saved()).deepgram, { key: DEEPGRAM, project: 'stand-in-project' });
  await second.paste(DEEPGRAM);
  await has(second.problem, 'A backup has to be another one.');
  await second.paste(SAME_ACCOUNT);
  await has(second.hint, 'Same account as Main');
  await second.paste('made-up-deepgram-key-second-member-b4b4');
  await has(second.state, 'Ready');
  await has(second.key, 'Balance hidden');
  await has(second.hint, 'permission to read the Deepgram balance');
  await has(main.key, '$187.42 left');
  await second.paste(SECOND);
  await has(second.key, '····f2f2');
  await has(second.key, '$193.25 left');
  await has(main.key, '$187.42 left');
  await has(second.state, 'Ready');
  assert.equal(await second.hint.textContent(), '');
  // Nothing is left on the first, which its key may not see: a moment of silence tells.
  await main.paste(EMPTY);
  await has(main.state, 'Empty');
  await has(main.hint, 'Add money at Deepgram.');
  await has(main.key, 'Balance hidden');
  await has(second.key, '$193.25 left');
  await has(second.state, 'In use');
  await picture('backup');

  // Removing asks once more, in the same place, and can be left alone.
  await starter.press('Replace');
  await starter.press('Cancel');
  await starter.press('Replace');
  await starter.press('Remove key');
  await starter.press('Really remove it?');
  await has(starter.state, 'On the key of Pro');
  assert.equal((await saved()).starter, undefined);
  await starter.paste(GROQ);
  await has(starter.state, 'Works');
  await main.paste(DEEPGRAM);
  await has(main.state, 'Works');

  await free.press('Test');
  const tryIt = page.locator('#try');
  await tryIt.getByRole('button', { name: 'Ask' }).click();
  await has(tryIt.locator('.answer'), 'test their boundaries');
  await has(tryIt.locator('.answer + .fine'), 'Qwen 3.8 27B on Groq');
  await picture('try');
  await tryIt.getByRole('button', { name: 'Close' }).click();

  // The server answers with exactly what was pasted, and the dashboard says so.
  await has(page.locator('#saved'), 'live with the next version');
  // What is awake already looks for new keys once a minute.
  const { savedAt } = (await db.doc(KEYS_DOC).get()).data();
  const inUse = async () => (await db.doc(KEYS_IN_USE_DOC).get()).data()?.savedAt === savedAt;
  for (let tries = 0; tries < 15; tries += 1) {
    assert.equal((await post(`${api}/preflight`, {}, idToken)).ready, true);
    if (await inUse()) break;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  assert.equal(await inUse(), true);

  // Dollars for buyers abroad, once the server knows them and the owner has said twice that he may.
  await open('customers');
  await page.getByRole('button', { name: 'Allow dollars' }).click();
  assert.equal((await db.doc('config/livePayments').get()).data().dollars, undefined);
  await page.getByRole('button', { name: 'Razorpay takes foreign cards now' }).click();
  await has(page.locator('#abroad'), 'Pay in dollars');
  const selling = { enabled: true, dollars: true };
  assert.deepEqual((await db.doc('config/livePayments').get()).data(), selling);
  await page.getByRole('button', { name: 'Renew every month' }).click();
  assert.deepEqual((await db.doc('config/livePayments').get()).data(), selling);
  await page.getByRole('button', { name: 'Razorpay allows subscriptions now' }).click();
  await has(page.locator('#abroad'), 'Back to single payments');
  assert.deepEqual((await db.doc('config/livePayments').get()).data(), {
    ...selling,
    renews: true,
  });

  await page.reload();
  await open('keys');
  await has(page.locator('#saved'), 'Live since');
  await has(pro.state, 'Works');
  await has(main.key, '$187.42 left');
  await has(second.key, '$193.25 left');
  await picture('ready');

  // What a day may cost, and the doors that the server has closed by itself.
  const limits = page.locator('#limits');
  // Free cannot have more than all of it: moving one takes the other along.
  await limits.locator('.slide').nth(1).fill('12');
  assert.deepEqual(
    [await page.locator('#limit-day').inputValue(), await page.locator('#limit-free').inputValue()],
    ['50', '50'],
  );
  await limits.locator('.slide').nth(0).fill('10');
  assert.equal(await page.locator('#limit-free').inputValue(), '20');
  await limits.scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await picture('limits');
  // Hearing, the three bars and the limit stand below and beside each other, and nothing covers anything.
  assert.ok(
    await page.evaluate(() => {
      const box = (it) => it.getBoundingClientRect();
      const [one, two, three] = [...document.querySelectorAll('.spend')].map(box);
      const card = box(document.querySelector('#money'));
      const form = box(document.querySelector('#limits'));
      return (
        one.bottom <= two.top + 1 &&
        two.bottom <= three.top + 1 &&
        three.bottom <= card.bottom + 1 &&
        card.bottom < form.top &&
        document.documentElement.scrollWidth <= document.documentElement.clientWidth
      );
    }),
    'The three bars and the limit must not cover each other.',
  );
  const limit = async (n, sum) => {
    await limits.locator('.sum input').nth(n).fill(sum);
    await limits.getByRole('button', { name: 'Save' }).click();
  };
  await limit(0, '0.2');
  await has(limits.locator('.problem'), 'at least $1');
  await limit(0, '60');
  await limits.getByRole('button').waitFor({ state: 'hidden' });
  assert.equal((await db.doc('config/pilot').get()).data().dailyBudgetMicro, 60_000_000);
  await limit(1, '4');
  await has(limits.locator('.full'), 'Nobody in Free can start today.');
  await limit(0, '15');
  await has(limits.locator('.full'), 'No new interview can start today.');
  await db.doc('config/pilot').update({
    enabled: false,
    circuitReason: 'provider-spend',
    circuitAt: Math.floor(Date.now() / 1000),
  });
  await page.reload();
  await has(page.locator('#notice'), 'Nobody can start an interview: ACED is closed since');
  await open('keys');
  await picture('closed');
  await page.getByRole('button', { name: 'Open again' }).click();
  await page.locator('#notice').waitFor({ state: 'hidden' });
  assert.deepEqual((await db.doc('config/pilot').get()).data(), {
    enabled: true,
    dailyBudgetMicro: 15_000_000,
    trialDailyBudgetMicro: 4_000_000,
  });

  // Somebody else saved in the meantime: that is not written over.
  await db.doc(KEYS_DOC).update({ savedAt: 1 });
  await free.paste(OPENROUTER.replace('91bc', '77aa'));
  await has(free.problem, 'Something else was saved in the meantime.');

  // No key is ever seen again: not on the page, in the database, or on this computer's disk. Of the
  // customers nothing is on the disk either.
  const shown = await page.content();
  const { sealed } = (await db.doc(KEYS_DOC).get()).data();
  const folder = path.join(tmpdir(), 'aced-dashboard-test');
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), folder);
  const kept = await Promise.all(
    (await readdir(folder, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => readFile(path.join(entry.parentPath, entry.name)).catch(() => '')),
  );
  const onDisk = (text) => kept.some((file) => file.includes(text));
  assert.equal(onDisk('first.buyer@') || onDisk('Fernandes'), false);
  for (const key of [GROQ, OPENROUTER, NAMELESS, DEEPGRAM, SECOND, EMPTY]) {
    assert.equal(shown.includes(key), false);
    assert.equal(sealed.includes(key), false);
    assert.equal(onDisk(key), false);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ dashboard: 'works', files: kept.length, pageErrors: 0 }));
} catch (error) {
  const page = app.windows()[0];
  await page?.screenshot({ path: '.local/dashboard-failed.png' });
  console.error(errors, await page?.locator('.state, .problem, #saved').allTextContents());
  throw error;
} finally {
  await app.close();
}
