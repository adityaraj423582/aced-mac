import type { AppEvent, PublicState } from '@aced/core';
import { createAccount } from './manage/account';
import { button, byId } from './shared/dom';
import { createFilm } from './setup/film';
import { createFrame } from './shared/frame';
import { createInterview } from './interview/interview';
import { createKeysPage } from './manage/keys';
import { createMac } from './setup/macbook';
import { createManage, type Page } from './manage/manage';
import { createProfile } from './manage/profile';
import { createPurchase } from './manage/purchase';
import { createViewer } from './resume/resume-viewer';
import { createSettings } from './manage/settings';
import { createUsage } from './manage/usage';
import { createSetup } from './setup/setup';
import { createSnow } from './setup/snow';
import { createWelcome } from './setup/welcome';

/** Puts the screens together: one state, read again after every change, drawn by each of them. */
const api = window.aced;
let state: PublicState;

/** Whose account it is, or none. */
const owner = () => (state?.account ? (state.account.email ?? '') : null);

async function refresh() {
  const before = owner();
  state = await api.state();
  // An order that is being watched, and the list of orders, belong to the account before.
  if (before !== null && owner() !== before) purchase.forget();
  account.render();
  usage.render();
  profile.render();
  settings.render();
  setup.render();
  interview.render();
}
function ready() {
  if (!state?.profile) return false;
  if (state.mode === 'managed') return !!state.account && state.managedConfigured;
  return state.keys.deepgram.set && (state.keys.main.set || state.keys.backup.set);
}
/** What went wrong shows where the user is looking. */
function showError(error: unknown) {
  const stage = frame.stage();
  if (stage === 'manage') return manage.fail(error);
  if (stage === 'setup') return setup.fail(error);
  if (stage) return welcome.fail(error);
  interview.fail(error);
}
const action = (work: () => Promise<unknown>) => void work().catch(showError);
/** What is still missing: the sign-in, or setup at its first open step. */
const prepare = () => (welcome.needed() ? welcome.open() : setup.open());

/** The Account page, at one of its parts. */
async function toAccount(part: 'account-packs' | 'account-mode') {
  await manage.open('account');
  byId(part).scrollIntoView();
}

const shared = { api, state: () => state, refresh, showError };
const interview = createInterview({
  ...shared,
  shown: () => !frame.isOpen(),
  ready,
  prepare,
  edit: () => manage.open('profile'),
  plans: () => toAccount('account-packs'),
  pay: () => setup.open('pay'),
  changed: async (live) => {
    if (live) purchase.rest();
    // What the interview used is on the meter when the user looks next.
    else if (state.account) await purchase.sync();
  },
});
const frame = createFrame(api, interview);
const film = createFilm();
const mac = createMac();
const snow = createSnow(byId<HTMLCanvasElement>('snow'));
const purchase = createPurchase({
  ...shared,
  busy: () => interview.busy(),
  changed: () => {
    account.render();
    setup.render();
  },
});
const account = createAccount({
  ...shared,
  purchase,
  signedOut: async () => {
    if (welcome.needed()) await welcome.open();
  },
});
const usage = createUsage({
  ...shared,
  check: purchase.check,
  go: (where) => toAccount(where === 'plans' ? 'account-packs' : 'account-mode'),
});
const viewer = createViewer();
const profile = createProfile({ ...shared, viewer });
const settings = createSettings(shared);
const keysPage = createKeysPage(
  api,
  async () => {
    await refresh();
    return state.keys;
  },
  showError,
);
const manage = createManage({
  frame,
  snow,
  shown: (page) => {
    if (page === 'keys-view') keysPage.render(state.keys);
    if ((page === 'usage' || page === 'account') && state.account) action(purchase.sync);
  },
});

// A flow started from the app's own pages, such as setup or signing in again, returns there.
let back: Page | null = null;
let before: string | null = null;
frame.watch((stage) => {
  viewer.close();
  if (stage === null) back = null;
  else if (stage !== 'manage' && before === 'manage') back = manage.page();
  before = stage;
  if (stage) interview.closeMenus();
});
/** Such a flow is over: back to the page it came from, unless it is done. */
async function leave(done = false) {
  if (back && !done) return manage.open(back);
  await frame.close();
}
const setup = createSetup({
  api,
  state: () => state,
  refresh,
  frame,
  film,
  viewer,
  purchase,
  ready,
  renderKeys: () => keysPage.render(state.keys),
  keysPending: keysPage.pending,
  choose: () => welcome.openChoice(),
  leave,
});
const welcome = createWelcome({
  api,
  state: () => state,
  refresh,
  frame,
  film,
  mac,
  snow,
  // Signed in and answered: setup next, or straight back once it was finished before.
  next: async () => {
    if (!state.setupDone || setup.active()) return setup.open();
    await leave();
  },
});

button('manage-open').addEventListener('click', () => action(() => manage.open()));
button('manage-close').addEventListener('click', () => action(() => manage.close()));
button('manage-me').addEventListener('click', () => action(() => manage.open('account')));
button('setup-open').addEventListener('click', () => action(prepare));
button('manage-start').addEventListener('click', () =>
  action(async () => {
    if (!ready()) return prepare();
    await manage.close();
    await interview.start();
  }),
);
button('keys-switch').addEventListener('click', () =>
  action(async () => {
    await api.setMode('byok');
    await refresh();
  }),
);

function onEvent(event: AppEvent) {
  if (event.type === 'hotkey') {
    if (!frame.isOpen()) interview.hotkey(event.action);
    // In setup there is no interview to act on: its last screen shows what the key does.
    else setup.move(event.action);
  } else if (event.type === 'account') action(refresh);
  else if (event.type === 'error') showError(event.message);
  else interview.onEvent(event);
}
// The system draws these outside ACED's window, where a shared screen would have them: the menu of
// the right button, the picture of something dragged, the mark for scrolling by the wheel button.
window.addEventListener('contextmenu', (event) => event.preventDefault());
window.addEventListener('dragstart', (event) => event.preventDefault());
window.addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});
api.onEvent(onEvent);
action(async () => {
  try {
    await refresh();
    keysPage.render(state.keys);
    if (welcome.needed()) await welcome.open();
    else if (!state.setupDone) await setup.open();
    else if (!state.profile) await manage.open('profile');
    else await frame.settle();
  } finally {
    document.body.classList.remove('booting');
  }
});
