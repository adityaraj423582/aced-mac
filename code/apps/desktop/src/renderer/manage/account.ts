import {
  OWN_KEYS_PACK,
  PACKS,
  SESSION_PACKS,
  SIGN_IN_CANCELLED,
  USAGE_PACKS,
  YEAR_PACKS,
  type AcedApi,
  type PublicState,
} from '@aced/core';
import { button, byId, make } from '../shared/dom';
import { money, ownKeysPrice, payIn, payingIn, planCard, TODAY } from './plans';
import type { Purchase } from './purchase';
import { nameFrom, typeOf } from './who';

/** Everything that was ever sold, for the names of the orders. */
const SOLD = [...PACKS, ...SESSION_PACKS, ...YEAR_PACKS, ...USAGE_PACKS, OWN_KEYS_PACK];

/** The Account page: who is signed in, the plans, the orders and the data kept. */
export function createAccount(deps: {
  api: AcedApi;
  state: () => PublicState;
  refresh: () => Promise<void>;
  purchase: Purchase;
  /** Signed out: the sign-in comes again. */
  signedOut: () => Promise<void>;
  showError: (error: unknown) => void;
}) {
  const { api, state, refresh, purchase, showError } = deps;
  /** While the browser sign-in is open, the same button stops waiting for it. */
  let signingIn = false;

  const on = (id: string, work: () => unknown) =>
    button(id).addEventListener('click', () => void (async () => work())().catch(showError));

  /** The account's initial, or the outline of a person while there is none. */
  function avatar(id: string, email: string | undefined) {
    if (email) byId(id).textContent = email.charAt(0);
    else byId(id).replaceChildren(byId<HTMLTemplateElement>('mg-anon').content.cloneNode(true));
  }
  /** Rupees or dollars, once the server takes both. */
  const currencies = [...document.querySelectorAll<HTMLInputElement>('#pay-in input')];
  function renderPlans() {
    const { account } = state();
    const currency = payingIn(state());
    const paused = account?.checkoutAvailable === false;
    byId('checkout-paused').hidden = !paused;
    const packs = paused ? [] : USAGE_PACKS;
    byId('pay-in').hidden = !account?.dollars || paused;
    for (const choice of currencies) choice.checked = choice.value === currency;
    byId('packs-note').textContent = packs.length ? TODAY : '';
    byId('hour-packs').replaceChildren(
      ...packs.map((pack) =>
        planCard(pack, {
          currency,
          disabled: !account || account.flagged === true || purchase.opening(),
          buy: () => void purchase.buy(pack.id, account?.renews).catch(showError),
          renews: !!account?.renews,
        }),
      ),
    );
    const { text, value } = purchase.status(false);
    const status = byId('purchase-status');
    byId('purchase-say').textContent = text;
    status.dataset.state = value;
    status.hidden = !text;
    // While it waits, ACED looks by itself; after that, when it is asked to.
    button('purchase-check').hidden = value !== 'not-seen' && value !== 'unclear';
  }
  function renderOrders() {
    byId('order-history').replaceChildren(
      ...(state().account ? purchase.orders() : []).map((item) => {
        const row = make('div', 'order');
        const pack = SOLD.find(({ id }) => id === item.planId);
        const what = make('span');
        what.append(
          make('b', '', pack?.name ?? item.planId),
          make(
            'small',
            '',
            `${new Date(item.createdAt * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })}, order ${item.id}`,
          ),
        );
        const status = make(
          'span',
          'order-state',
          item.status.charAt(0).toUpperCase() + item.status.slice(1),
        );
        status.dataset.status = item.status;
        row.append(what, make('span', 'order-amount', money(item.currency, item.amount)), status);
        return row;
      }),
    );
  }
  // A change of account, plan or due date closes the previous plan's controls.
  let managing: string | undefined;
  let pending: string | undefined;
  const renewalId = () => {
    const account = state().account;
    const r = account?.renewal;
    return r && !r.ending && !r.cancelling
      ? JSON.stringify([account.uid, r.plan, r.nextAt])
      : undefined;
  };
  function renderRenewal() {
    const r = state().account?.renewal;
    byId('account-billing').hidden = !r;
    const current = renewalId();
    if (managing !== current) {
      managing = undefined;
      byId('billing-error').textContent = '';
    }
    const busy = !!current && pending === current;
    const open = !!managing && !busy;
    byId('billing-actions').hidden = !open;
    const manage = button('billing-manage');
    manage.hidden = !current || busy;
    manage.setAttribute('aria-expanded', String(open));
    if (!r) return;
    const day = new Date(r.nextAt * 1000).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: 'Asia/Kolkata',
    });
    const plan = SOLD.find((p) => p.id === r.plan)?.name ?? 'Your plan';
    byId('billing-plan').textContent = r.ending
      ? `${plan} · ends on ${day}`
      : `${plan} · ${money(r.currency, r.amount)} a month`;
    byId('billing-date').textContent = r.ending
      ? ''
      : busy || r.cancelling
        ? 'Cancelling…'
        : 'Next payment on ' + day;
    byId('billing-until').textContent = 'Your plan stays until ' + day + '.';
  }
  on('billing-manage', () => {
    managing = renewalId();
    renderRenewal();
  });
  on('billing-close', () => {
    managing = undefined;
    byId('billing-error').textContent = '';
    renderRenewal();
    button('billing-manage').focus();
  });
  on('billing-cancel', async () => {
    const r = state().account?.renewal;
    const request = renewalId();
    if (!r || !request || managing !== request || pending) return;
    pending = request;
    byId('billing-error').textContent = '';
    renderRenewal();
    try {
      await api.cancelRenewal(r.plan, r.nextAt);
      await api.refreshAccount();
      await refresh();
    } catch {
      if (managing === request)
        byId('billing-error').textContent = 'Could not confirm cancellation. Try again.';
    } finally {
      pending = undefined;
      renderRenewal();
    }
  });
  function render() {
    const { account, managedConfigured, mode, ownKeys } = state();
    byId('account-email').textContent =
      account?.email ?? (managedConfigured ? 'Not signed in' : 'ACED runs on your own keys here.');
    byId('account-info').textContent =
      account || signingIn
        ? signingIn
          ? 'Continue in your browser. ACED carries on here by itself.'
          : ''
        : managedConfigured
          ? 'Sign in to go on. What you bought is kept with your account.'
          : 'This copy needs no account.';
    byId('managed-config').textContent =
      managedConfigured && !account ? 'New accounts start with 30 free minutes. No card.' : '';
    avatar('account-avatar', account?.email);
    avatar('me-avatar', account?.email);
    const type = typeOf(state());
    byId('account-type').textContent = type;
    // The row at the bottom left: who, and with what.
    const name = account
      ? nameFrom(account.email, type) || 'Your account'
      : managedConfigured
        ? 'Not signed in'
        : 'Your own keys';
    byId('me-name').textContent = name;
    byId('me-type').textContent = type;
    button('manage-me').setAttribute('aria-label', `Account: ${name}${type && `, ${type}`}`);
    for (const id of ['account-packs', 'account-orders', 'account-data'])
      byId(id).hidden = !account;
    byId('account-mode').hidden = !managedConfigured;
    button('sign-in').hidden = !!account || !managedConfigured;
    button('sign-out').hidden = !account;
    button('mode-managed').disabled = !managedConfigured;
    for (const name of ['byok', 'managed'] as const)
      button(`mode-${name}`).setAttribute('aria-pressed', String(mode === name));
    byId('mode-byok-note').textContent =
      ownKeys === 'due'
        ? `${ownKeysPrice(state())} once. You pay the AI companies directly.`
        : 'You pay the AI companies directly.';
    renderRenewal();
    renderPlans();
    renderOrders();
  }

  for (const mode of ['byok', 'managed'] as const)
    on(`mode-${mode}`, async () => {
      purchase.rest();
      await api.setMode(mode);
      await refresh();
    });
  for (const choice of currencies)
    choice.addEventListener('change', () => {
      payIn(choice.value === 'USD' ? 'USD' : 'INR');
      void refresh().catch(showError);
    });
  button('sign-in').addEventListener('click', (event) => {
    // The second click of a double-click must not cancel the sign-in the first one started.
    if (signingIn) return void (event.detail > 1 || api.cancelSignIn().catch(showError));
    signingIn = true;
    button('sign-in').textContent = 'Cancel sign-in';
    render();
    void (async () => {
      try {
        await api.signIn();
      } catch (error) {
        if (!(error instanceof Error && error.message.endsWith(SIGN_IN_CANCELLED))) throw error;
      } finally {
        signingIn = false;
        button('sign-in').textContent = 'Sign in';
      }
      await refresh();
      await purchase.sync();
    })().catch(showError);
  });
  on('sign-out', async () => {
    purchase.forget();
    await api.signOut();
    await refresh();
    await deps.signedOut();
  });
  on('purchase-check', purchase.check);
  on('refund-terms', () => api.openLink('terms'));
  on('account-delete', () => {
    byId('account-delete-confirm').hidden = false;
  });
  on('account-delete-cancel', () => {
    byId('account-delete-confirm').hidden = true;
  });
  on('account-delete-yes', async () => {
    purchase.forget();
    await api.deleteAccount();
    byId('account-delete-confirm').hidden = true;
    await refresh();
    await deps.signedOut();
  });

  return { render };
}
