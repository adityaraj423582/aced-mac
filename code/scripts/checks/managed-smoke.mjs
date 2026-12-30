import { _electron as electron, chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { randomUUID, createHmac } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { OFFER } from '../../packages/core/src/plans/billing.ts';
import { ALL_WAYS } from '../brand/marks.mjs';
import { seedKeys } from '../emulators/keys.mjs';
if (process.platform !== 'win32')
  throw new Error('Managed desktop smoke needs Windows system audio and Edge.');
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8788';
const apiRequire = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { initializeApp } = apiRequire('firebase-admin/app');
const { getAuth } = apiRequire('firebase-admin/auth');
const { getFirestore } = apiRequire('firebase-admin/firestore');
const admin = initializeApp({ projectId: 'demo-aced' });
const auth = getAuth(admin),
  db = getFirestore(admin);
await db.doc('config/pilot').set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
await seedKeys(db);
const email = `${randomUUID()}@example.test`,
  password = 'fixture-password-123';
await mkdir('.local', { recursive: true });
const data = await mkdtemp(path.resolve('.local/managed-smoke-'));
const desktopRequire = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));
const STAND_INS = 'http://127.0.0.1:8787';
const env = {
  ...process.env,
  ACED_TEST_DATA: data,
  ACED_MANAGED_EMULATOR: '1',
  ACED_TEST_DEEPGRAM: STAND_INS,
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  executablePath: desktopRequire('electron'),
  args: [path.resolve('apps/desktop')],
  env,
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Exercise the real external browser page in an isolated test browser profile.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      global.acedSignInURL = url;
    };
  });
  // The first screen is the account: nothing of the app shows until someone is signed in.
  await page.locator('#welcome-signin').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.shell').isHidden(), true);
  await page.screenshot({ path: '.local/welcome-signin.png' });
  /** Presses something that opens the browser, and gives the page it asked for. */
  const opened = async (press) => {
    await app.evaluate(() => {
      global.acedSignInURL = null;
    });
    await press();
    for (let i = 0; i < 100; i++) {
      const url = await app.evaluate(() => global.acedSignInURL);
      if (url) return new URL(url);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The browser was not asked to open.');
  };
  /** Follows the emulator's actual verification link, as a mailbox user would. */
  const openLink = async (address) => {
    const response = await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-aced/oobCodes');
    const links = (await response.json()).oobCodes.filter(
      (code) => code.email === address && code.requestType === 'VERIFY_EMAIL',
    );
    assert.equal(links.length, 1, 'one link for one address');
    const mail = await browser.newPage();
    await mail.goto(links[0].oobLink);
    await mail.close();
  };
  // Something that is no address stays here; an address goes to the browser page.
  await page.locator('#welcome-address').fill('someone@');
  await page.locator('#welcome-email button').click();
  await page.locator('#welcome-error').filter({ hasText: 'email address' }).waitFor();
  await page.locator('#welcome-address').fill(email);
  const url = await opened(() => page.locator('#welcome-email button').click());
  assert.equal(url.searchParams.get('method'), 'email');
  // Only behind the #: that part is never sent to a server.
  assert.ok(!url.search.includes('example.test'));
  const signin = await browser.newPage();
  signin.on('pageerror', (error) => errors.push(error.message));
  await signin.goto(url.href);
  assert.equal(await signin.locator('#email').inputValue(), email);
  assert.equal(new URL(signin.url()).hash, '');
  await signin.locator('#password:focus').fill(password);
  // A new address: the same form makes the account, and the inbox comes next.
  await signin.locator('#signin').click();
  await signin.locator('#inbox-email').filter({ hasText: email }).waitFor();
  const user = await auth.getUserByEmail(email);
  assert.equal((await db.doc(`balances/${user.uid}`).get()).exists, false);
  await openLink(email);
  // The sign-in page notices by itself that the link was opened.
  // Signed in for the first time: how ACED should answer, with ACED minutes chosen.
  await page.locator('#welcome-choice').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('#welcome-account').filter({ hasText: email }).waitFor();
  assert.equal(
    await page.locator('.pick[data-mode="managed"]').getAttribute('aria-checked'),
    'true',
  );
  await page.screenshot({ path: '.local/welcome-choice.png' });
  await page.locator('#welcome-continue').click();
  // Setup follows in the same window: the meeting's sound, the interview, then practice.
  await page.locator('#pane-sound').waitFor({ state: 'visible' });
  assert.deepEqual(await page.locator('#setup-steps .wl-step-name').allTextContents(), [
    'Account',
    'Meeting sound',
    'Your interview',
    'Practice',
  ]);
  await page.locator('#setup-next').click();
  await page.locator('#resume-edit').click();
  await page
    .locator('#resume-text')
    .fill('Built a scheduling tool using TypeScript and tested its failure boundaries.');
  await page.locator('#job-role').fill('Software Engineer');
  await page.locator('#job-company').fill('Example Company');
  await page.locator('#setup-next').click();
  await page.locator('#pane-practice').waitFor({ state: 'visible' });
  await page
    .locator('#minutes-left')
    .filter({ hasText: /^30$/ })
    .waitFor({ state: 'attached', timeout: 30000 });
  const state = await page.evaluate(() => window.aced.state());
  assert.equal(state.account.remainingSeconds, 1800);
  assert.deepEqual(
    [state.keys.deepgram.set, state.keys.main.set, state.keys.backup.set],
    [false, false, false],
  );
  assert.ok(!JSON.stringify(state).includes('refreshToken'));
  const encrypted = await readFile(path.join(data, 'vault.enc'));
  assert.ok(!encrypted.includes(Buffer.from(email)));
  // A practice answer from the guided setup: a short admitted session, ended at once.
  await page.locator('#practice-ask').click();
  await page.waitForFunction(() =>
    document.querySelector('#practice-answer').textContent.includes('small components'),
  );
  for (let i = 0; i < 100; i += 1) {
    const balance = (await db.doc(`balances/${user.uid}`).get()).data();
    if (balance && !balance.activeSessionId) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const practised = (await db.doc(`balances/${user.uid}`).get()).data();
  assert.equal(practised.activeSessionId ?? null, null);
  assert.ok(1800 - practised.trialSeconds < 30, `practice used ${1800 - practised.trialSeconds}s`);
  // Finished later: the app shows, and setup comes again with the next account.
  await page.locator('#setup-later').click();
  await page.locator('#overlay').waitFor({ state: 'visible' });
  // In the free trial others see the window: nothing begins before that has been read.
  await page.locator('#start').click();
  await page.locator('#warn-start').waitFor({ state: 'visible' });
  assert.equal(
    (await db.collection('sessions').where('uid', '==', user.uid).get()).docs.filter(
      (session) => session.data().status === 'active',
    ).length,
    0,
  );
  // Half a minute of the trial is left: this interview has to end by itself, with its last second.
  await db.doc(`balances/${user.uid}`).update({ trialSeconds: 30, remainingSeconds: 30 });
  await page.locator('#warn-start').click();
  /** Whether Windows leaves the window out of a shared screen, by its own word. */
  const leftOut = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isContentProtected());
  /** The row at the bottom left: a name and the account's type, and never how much is used. */
  const corner = async () => {
    const said = await page.locator('#manage-me').innerText();
    assert.ok(!/%|used|left|min\b/.test(said), said);
    return page.locator('#me-type').textContent();
  };
  const answered = (text) =>
    page.waitForFunction(
      (wanted) => document.querySelector('#answer')?.textContent.includes(wanted),
      text,
      { timeout: 30000 },
    );
  await answered('small components');
  assert.equal(await leftOut(), false);
  assert.equal(await page.locator('#manage-open').isDisabled(), true);
  const switchResult = await page.evaluate(() =>
    window.aced
      .setMode('byok')
      .then(() => 'changed')
      .catch(() => 'denied'),
  );
  assert.equal(switchResult, 'denied');
  await page.waitForFunction(() => !document.querySelector('#stop').disabled);
  // At least 50 PCM acknowledgements are needed for the sampled IPC metric.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const notice = () => page.locator('#error-text').textContent();
  assert.equal(await notice(), '1 minute left in your free trial. Then ACED stops.');
  await page.locator('#start').filter({ hasText: 'See plans' }).waitFor({ timeout: 45000 });
  assert.equal(
    await notice(),
    'Your free trial is used up. Finishing the current answer, then stopping.',
  );
  // Then the page says it, and the notice above it is gone.
  await page.locator('#error').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#profile-summary').textContent(), 'Your free trial is used up');
  await page.screenshot({ path: '.local/trial-over.png' });
  const cut = (await db.collection('sessions').where('uid', '==', user.uid).get()).docs
    .map((session) => session.data())
    .filter(({ grants }) => grants > 0);
  assert.deepEqual(
    cut.map(({ status, chargedSeconds }) => [status, chargedSeconds]),
    [['ended', 30]],
  );
  assert.equal((await db.doc(`balances/${user.uid}`).get()).data().trialSeconds, 0);
  assert.equal(await leftOut(), true);
  // Pressed again, it leads to the plans, and no other interview begins.
  await page.locator('#start').click();
  await page.locator('#account-packs').waitFor({ state: 'visible' });
  await page.locator('[data-view="usage"]').click();
  await page.locator('#account-refresh').click();
  for (let i = 0; i < 100; i++) {
    if ((await page.evaluate(() => window.aced.state())).account.remainingSeconds === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal((await page.evaluate(() => window.aced.state())).account.remainingSeconds, 0);
  await page.locator('#minutes-used').filter({ hasText: 'Used up. Choose a plan' }).waitFor();
  assert.equal(await corner(), 'Free');
  await page.locator('#usage-go').click();
  await page.locator('#account-packs').waitFor({ state: 'visible' });
  // What comes with a plan is not there: not in the window, and not behind it.
  assert.equal((await page.evaluate(() => window.aced.state())).trial, true);
  // Hosted destinations are intercepted above; the emulator receives a signed Razorpay fixture,
  // never a card number or a request to the real payment provider.
  const uid = (await page.evaluate(() => window.aced.state())).account.uid;
  const ordersOf = async (buyer) =>
    (await db.collection('orders').where('uid', '==', buyer).get()).docs;
  // Rupees alone, until the owner says that Razorpay takes dollars as well.
  const payIn = page.locator('#pay-in');
  const pays = page.locator('[data-kind="starter"] .plan-pays');
  assert.equal(await payIn.isVisible(), false);
  /** A plan for 30 days names the price that is charged, in one currency, on one line. */
  const checkOneTime = async (sign, other) => {
    const cards = page.locator('#hour-packs .plan');
    assert.equal(await cards.count(), 2);
    for (const words of await cards.allTextContents()) {
      assert.ok(words.includes(sign) && !words.includes(other), 'Only one currency on a card');
      assert.ok(words.includes('for 30 days'));
    }
    assert.ok(
      await page
        .locator('#hour-packs .plan-price')
        .evaluateAll((all) =>
          all.every(
            (p) =>
              p.scrollWidth <= p.clientWidth &&
              p.querySelector('small').getClientRects().length === 1,
          ),
        ),
      'The price for 30 days must fit on a single line inside its card.',
    );
  };
  await checkOneTime('₹', '$');
  await page.locator('#hour-packs').scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await page.screenshot({ path: '.local/plans-once-INR.png' });
  const selling = db.doc('config/livePayments');
  await selling.set({ dollars: true }, { merge: true });
  await page.locator('#account-refresh').dispatchEvent('click');
  await payIn.waitFor({ state: 'visible' });
  await payIn.locator('[value=USD]').click();
  await pays.filter({ hasText: /^\$/ }).waitFor();
  await checkOneTime('$', '₹');
  await page.locator('#hour-packs').scrollIntoViewIfNeeded();
  // Once the switch has slid over and the cards have faded in.
  await page.waitForTimeout(700);
  await page.screenshot({ path: '.local/pay-in-dollars.png' });
  const abroad = await opened(() => page.locator('[data-plan="starter-usage-v3"]').click());
  assert.equal(abroad.hostname, 'rzp.io');
  await payIn.locator('[value=INR]').click();
  await pays.filter({ hasText: /^₹/ }).waitFor();
  await selling.set({ dollars: false }, { merge: true });
  // Another plan, and then a change of mind: each time the page before is called off, and the new
  // one opens at once.
  await opened(() => page.locator('[data-plan="pro-usage-v3"]').click());
  const packs = page.locator('#hour-packs');
  const billing = page.locator('#account-billing');
  assert.equal(await billing.isVisible(), false);
  const offer = Date.now() / 1000 >= OFFER.from && Date.now() / 1000 < OFFER.until;
  const checkCards = async (currency) => {
    const inr = currency === 'INR';
    const usual = inr ? ['₹999', '₹2,399'] : ['$10', '$20'];
    const special = inr ? ['₹300', '₹1,000'] : ['$3', '$10'];
    await packs.locator(`[data-monthly="${currency}"]`).first().waitFor();
    await packs.scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);
    assert.equal(await packs.locator('.plan').count(), 2);
    assert.deepEqual(await packs.locator('button').allTextContents(), ['Get Starter', 'Get Pro']);
    assert.deepEqual(
      await packs.locator('.plan-price b').allTextContents(),
      offer ? special : usual,
    );
    assert.deepEqual(await packs.locator('.plan-price small').allTextContents(), [
      'a month',
      'a month',
    ]);
    assert.deepEqual(await packs.locator('.plan-price s').allTextContents(), offer ? usual : []);
    assert.deepEqual(
      await packs.locator('.plan-tag').allTextContents(),
      offer ? ['New Year offer', 'New Year offer'] : [],
    );
    assert.equal(await packs.locator('.plan-pays').count(), 0);
    assert.ok(
      await packs.evaluate((packs) => packs.scrollWidth <= packs.clientWidth),
      'Both plan cards have to fit beside each other.',
    );
    assert.ok(
      await packs.evaluate((packs) => {
        const [one, two] = packs.querySelectorAll('.plan');
        return (
          one.offsetTop === two.offsetTop &&
          one.getBoundingClientRect().right <= two.getBoundingClientRect().left &&
          [...packs.querySelectorAll('.plan-price')].every(
            (p) =>
              p.scrollWidth <= p.clientWidth &&
              p.querySelector('small').getClientRects().length === 1,
          )
        );
      }),
      'Both monthly prices must fit on a single line inside their cards.',
    );
    await page.screenshot({ path: `.local/plans-monthly-${currency}.png` });
  };
  await selling.set({ renews: true }, { merge: true });
  await page.locator('#account-refresh').dispatchEvent('click');
  await payIn.waitFor({ state: 'hidden' });
  await checkCards('INR');
  await page.screenshot({ path: '.local/plans-monthly.png' });
  await selling.set({ dollars: true }, { merge: true });
  await page.locator('#account-refresh').dispatchEvent('click');
  await payIn.locator('[value=USD]').click();
  await checkCards('USD');
  await payIn.locator('[value=INR]').click();
  await checkCards('INR');
  await selling.set({ dollars: false }, { merge: true });
  await page.locator('#account-refresh').dispatchEvent('click');
  await payIn.waitFor({ state: 'hidden' });
  await opened(() => page.locator('[data-plan="starter-usage-v3"]').click());
  await page
    .locator('#purchase-status')
    .filter({ hasText: 'Waiting for payment' })
    .waitFor({ timeout: 30000 });
  assert.deepEqual(
    (await ordersOf(uid))
      .map((order) => order.data())
      .sort((a, b) => a.createdAt - b.createdAt || (a.status < b.status ? -1 : 1))
      .map(({ planId, currency, status }) => `${planId} ${currency} ${status}`),
    [
      'starter-usage-v3 USD cancelled',
      'pro-usage-v3 INR cancelled',
      'starter-usage-v3 INR pending',
    ],
  );
  /** The open order of this account is paid. Razorpay's signed message about it arrives, or not. */
  const payOrder = async (buyer, { message }) => {
    const pending = (await ordersOf(buyer)).filter((order) => order.data().status === 'pending');
    assert.equal(pending.length, 1);
    const [order] = pending;
    // Paid is what the order says, which is less while there is an offer.
    const { amount, providerId } = order.data();
    if (!message) {
      const page = `${STAND_INS}/razorpay/payment_links/${providerId}/pay`;
      assert.equal((await fetch(page, { method: 'POST' })).status, 200);
      return order;
    }
    const paid = JSON.parse(await readFile('apps/api/tests/fixtures/razorpay-paid.json', 'utf8'));
    paid.created_at = Math.floor(Date.now() / 1000);
    Object.assign(paid.payload.payment_link.entity, {
      id: providerId,
      reference_id: order.id,
      amount,
      amount_paid: amount,
    });
    Object.assign(paid.payload.payment.entity, { id: `pay_${randomUUID()}`, amount });
    if (providerId.startsWith('sub_')) {
      assert.equal(
        (
          await fetch(STAND_INS + '/razorpay/subscriptions/' + providerId + '/pay', {
            method: 'POST',
          })
        ).status,
        200,
      );
      paid.event = 'subscription.authenticated';
      paid.payload = { subscription: { entity: { id: providerId } } };
    }
    const raw = JSON.stringify(paid);
    const confirmed = await fetch('http://127.0.0.1:5001/demo-aced/us-east4/razorpayWebhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': createHmac('sha256', 'emulator_razorpay_webhook_fixture')
          .update(raw)
          .digest('hex'),
        'x-razorpay-event-id': randomUUID(),
      },
      body: raw,
    });
    assert.equal(confirmed.status, 200);
    return order;
  };
  // Whoever pays is in the browser, and ACED is out of the way. It comes back by itself.
  const onScreen = () =>
    app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      return window.isVisible() && !window.isMinimized() && window.isAlwaysOnTop();
    });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  assert.equal(await onScreen(), false);
  const order = await payOrder(uid, { message: true });
  await page
    .locator('#purchase-status')
    .filter({ hasText: 'Payment confirmed' })
    .waitFor({ timeout: 35000 });
  assert.equal(await onScreen(), true, 'ACED has to come back after the payment.');
  await page.locator('#order-history').filter({ hasText: order.id }).waitFor();
  const bought = await page.evaluate(() => window.aced.state());
  assert.match(order.data().providerId, /^sub_/);
  const day = new Date(bought.account.renewal.nextAt * 1000).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Kolkata',
  });
  const info = billing.locator('#billing-plan');
  assert.equal(order.data().monthly, offer ? 30000 : 99900);
  assert.equal(bought.account.renewal.amount, order.data().monthly);
  assert.equal(await info.textContent(), 'Starter · ' + (offer ? '₹300' : '₹999') + ' a month');
  assert.equal(await billing.locator('#billing-date').textContent(), 'Next payment on ' + day);
  const manage = billing.getByRole('button', { name: 'Manage', exact: true });
  const cancel = billing.getByRole('button', { name: 'Cancel subscription', exact: true });
  assert.equal(await cancel.isVisible(), false);
  await manage.click();
  await billing.getByRole('button', { name: 'Close', exact: true }).click();
  assert.equal(await cancel.isVisible(), false);
  await manage.click();
  await billing
    .locator('#billing-until')
    .filter({ hasText: 'Your plan stays until ' + day + '.' })
    .waitFor();
  await billing.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: '.local/cancel-renewal.png' });
  await cancel.click();
  await info.filter({ hasText: 'Starter · ends on ' + day }).waitFor();
  assert.equal(await billing.getByRole('button').count(), 0);
  assert.equal(
    (await db.doc('subscriptions/' + order.data().providerId).get()).data().state,
    'cancelled',
  );
  await selling.set({ renews: false }, { merge: true });
  // The bar is all the app is told. How much time is behind it stays on the server.
  assert.deepEqual(
    [bought.account.paidSeconds, bought.account.usage, bought.trial],
    [0, { percent: 0 }, false],
  );
  assert.equal((await db.doc(`balances/${uid}`).get()).data().paidSeconds, 6000);
  await page.locator('[data-view="usage"]').click();
  await page.locator('#minutes-left').filter({ hasText: /^0%$/ }).waitFor();
  assert.equal(await corner(), 'Starter');
  await page.locator('[data-view="account"]').click();
  await page.locator('#hour-packs').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.local/phase3-account.png' });
  // With a plan it begins at once, and the plan's own AI answers.
  await page.locator('#manage-start').click();
  await answered('answers this one');
  assert.equal(await leftOut(), true);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await page.locator('#stop').click();
  await page.locator('#stop').click();
  await page.waitForFunction(() => !document.querySelector('#start').disabled, undefined, {
    timeout: 15000,
  });
  // The first account that hears was full: the app went over to the backup, and the second time
  // straight to it.
  const interviews = (await db.collection('sessions').where('uid', '==', uid).get()).docs
    .map((session) => session.data())
    .filter(({ grants }) => grants > 0)
    .sort((a, b) => a.startedAt - b.startedAt);
  assert.deepEqual(
    interviews.map(({ grants }) => grants),
    [2, 1],
  );
  // Fifty minutes of the plan are gone: the bar says 30%, and nothing says minutes.
  await db.doc(`balances/${uid}`).update({ trialSeconds: 0, paidSeconds: 6000 - 50 * 60 });
  await page.locator('#manage-open').click();
  await page.locator('[data-view="usage"]').click();
  await page.locator('#account-refresh').click();
  await page.locator('#minutes-left').filter({ hasText: /^30%$/ }).waitFor({ timeout: 15000 });
  assert.equal(/minute/i.test(await page.locator('#usage').innerText()), false);
  await page.screenshot({ path: '.local/phase3-usage.png' });
  await page.locator('[data-view="account"]').click();
  await page.locator('#sign-out').click();
  // Signed out, the app goes back to the welcome.
  await page.locator('#welcome-signin').waitFor({ state: 'visible' });
  // A sign-in left open in the browser can be cancelled from the app, without an error.
  const way = (name) => page.locator(`#welcome-buttons [data-way="${name}"]`);
  await way('google').click();
  await page.locator('#welcome-wait').waitFor({ state: 'visible' });
  await page.locator('#welcome-cancel').click();
  await way('google').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#welcome-error').isHidden(), true);
  /** A new account at one of the companies: from the app's button to that company's window. */
  const signUp = async (name) => {
    const url = await opened(() => way(name).click());
    assert.equal(url.searchParams.get('method'), name);
    const tab = await browser.newPage();
    tab.on('pageerror', (error) => errors.push(error.message));
    await tab.goto(url.href);
    // What was pressed in the app is the first here, and a second press opens its window again.
    const first = tab.locator('#ways > :first-child');
    assert.equal(await first.getAttribute('data-way'), name);
    const press = async () => {
      const popup = tab.waitForEvent('popup');
      await first.click();
      return popup;
    };
    const lost = await press();
    const popup = await press();
    if (!lost.isClosed()) await lost.waitForEvent('close');
    await popup.waitForLoadState('load');
    await popup.locator('#add-account-button').click();
    const address = `${randomUUID()}@example.test`;
    await popup.locator('#email-input').fill(address);
    await popup.locator('#sign-in').click();
    return { tab, address };
  };
  // Every other way that shows leads into the app too. An address its company has not checked gets
  // one link first.
  const checked = {};
  for (const name of Object.keys(ALL_WAYS).filter((name) => name !== 'google')) {
    const { tab, address } = await signUp(name);
    const inbox = tab.locator('#inbox-email').filter({ hasText: address });
    const choice = page.locator('#welcome-choice');
    await inbox.or(tab.getByText('You’re signed in')).first().waitFor({ timeout: 30000 });
    checked[name] = await inbox.isVisible();
    if (checked[name]) await openLink(address);
    await choice.waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('#welcome-account').filter({ hasText: address }).waitFor();
    await page.locator('#welcome-switch').click();
    await way(name).waitFor({ state: 'visible' });
    await tab.close();
  }
  await signUp('google');
  // Setup was never finished, so the choice comes again, then setup. Everything it asks for is
  // there by now, so it opens at its end.
  await page.locator('#welcome-choice').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('#welcome-continue').click();
  await page.locator('#pane-ready').waitFor({ state: 'visible' });
  // Left for later it goes back to where it came from: the page they signed out on.
  await page.locator('#setup-prev').click();
  await page.locator('#setup-later').click();
  await page.locator('#account-mode').waitFor({ state: 'visible' });
  await page.locator('[data-view="usage"]').click();
  await page.locator('#minutes-left').filter({ hasText: /^30$/ }).waitFor({ timeout: 30000 });
  assert.ok((await page.evaluate(() => window.aced.state())).account);
  await page.locator('[data-view="account"]').click();
  await page.locator('#sign-out').click();
  await page.locator('#welcome-signin').waitFor({ state: 'visible' });

  // Own keys: they are pasted and tested, everything is filled in, and then it is paid for, once.
  // Before that no interview begins, whichever way it is tried.
  await signUp('google');
  await page.locator('#welcome-choice').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('.pick[data-mode="byok"]').click();
  await page.locator('#welcome-continue').click();
  await page.locator('#pane-keys').waitFor({ state: 'visible' });
  const next = async (label) => {
    await page.locator('#setup-next').filter({ hasText: label }).waitFor();
    await page.locator('#setup-next').click();
  };
  await page.locator('#vendor-main .dd-btn').click();
  await page.locator('#vendor-main .dd-item[data-value="custom"]').click();
  await page.locator('#url-main').fill(`${STAND_INS}/own`);
  await page.locator('#key-main').fill('fixture-own-key');
  await page.locator('#key-deepgram').fill('fixture-deepgram-key-for-smoke');
  await next('Test and save');
  await page.locator('#status-main').filter({ hasText: 'works' }).waitFor();
  await page.locator('#status-deepgram').filter({ hasText: 'Works' }).waitFor();
  await next('Continue');
  await page.locator('#pane-sound').waitFor({ state: 'visible' });
  await next('Continue');
  await page.locator('#pane-interview').waitFor({ state: 'visible' });
  await next('Continue');
  await page.locator('#pane-practice').waitFor({ state: 'visible' });
  await next('Continue');
  await page.locator('#pane-pay').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#pay-price').innerText(), '₹100');
  const begin = () =>
    page.evaluate(() =>
      window.aced
        .begin(true)
        .then(() => 'began')
        .catch((problem) => problem.message),
    );
  assert.match(await begin(), /paid for once/);
  const link = await opened(() => page.locator('#pay-buy').click());
  assert.equal(link.hostname, 'rzp.io');
  await page.locator('#pay-says').filter({ hasText: 'Waiting for your payment' }).waitFor();
  assert.match(await begin(), /paid for once/);
  const ownUid = (await page.evaluate(() => window.aced.state())).account.uid;
  // Razorpay's message gets lost: ACED asks about the order by itself, and finds the payment.
  const ownOrder = await payOrder(ownUid, { message: false });
  assert.deepEqual([ownOrder.data().amount, ownOrder.data().currency], [10000, 'INR']);
  await page.locator('#pay-price').filter({ hasText: 'Paid' }).waitFor({ timeout: 35000 });
  await page.screenshot({ path: '.local/own-keys-paid.png' });
  await next('Continue');
  await page.locator('#pane-ready').waitFor({ state: 'visible' });
  await next('Open ACED');
  await page.locator('#overlay').waitFor({ state: 'visible' });
  const withOwnKeys = await page.evaluate(() => window.aced.state());
  assert.deepEqual([withOwnKeys.ownKeys, withOwnKeys.trial], ['paid', false]);
  await page.locator('#start').click();
  await answered('Your own key answers this one');
  assert.equal(await leftOut(), true);
  await page.locator('#stop').click();
  await page.locator('#stop').click();
  await page.waitForFunction(() => !document.querySelector('#start').disabled, undefined, {
    timeout: 15000,
  });
  // With own keys nothing of the interview touches the server, nor the free minutes: they are all
  // there when ACED's own AI is chosen instead, and what is locked in the trial is locked then.
  assert.equal(
    (await db.collection('sessions').where('uid', '==', ownUid).get()).size,
    0,
    'no interview on the server',
  );
  await page.locator('#manage-open').click();
  await page.locator('[data-view="account"]').click();
  await page.locator('#mode-managed').click();
  await page
    .locator('#minutes-left')
    .filter({ hasText: /^30$/ })
    .waitFor({ state: 'attached', timeout: 30000 });
  assert.equal((await page.evaluate(() => window.aced.state())).trial, true);
  await page.locator('#mode-byok').click();
  await page.waitForFunction(async () => !(await window.aced.state()).trial);
  assert.deepEqual(errors, []);
  const events = (await readFile(path.join(data, 'diagnostics.log'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const timing = events.filter((event) =>
    [
      'source-final',
      'turn-fire',
      'answer-dispatch',
      'question-first-paint',
      'pcm-ipc-roundtrip',
    ].includes(event.event),
  );
  assert.ok(
    timing.some(
      (event) =>
        event.event === 'question-first-paint' && Number.isFinite(event.sourceEndToPaintMs),
    ),
  );
  assert.ok(timing.some((event) => event.event === 'pcm-ipc-roundtrip'));
  const evidence = {
    status: 'passed',
    browserSignup: true,
    googleEmulatorSignup: true,
    otherWaysSentALink: checked,
    emailVerification: true,
    realLoopbackPKCE: true,
    encryptedAuth: true,
    realProviderKeys: 0,
    realWindowsPCM: true,
    fakeProviders: true,
    razorpayPurchase: true,
    aLostMessageCostsNobodyTheirPlan: true,
    dollarsAndAChangeOfPlan: true,
    trialIsWarned: true,
    planAnswersAndShowsItsBar: true,
    ownKeysPaidOnceBeforeTheFirstStart: true,
    hostedDestinationsIntercepted: true,
    signOut: true,
    timing,
  };
  await writeFile('.local/managed-evidence.json', JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} finally {
  await app.close();
  await browser.close();
}
