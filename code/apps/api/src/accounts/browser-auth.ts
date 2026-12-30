import { FirebaseError, initializeApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  GoogleAuthProvider,
  GithubAuthProvider,
  OAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  inMemoryPersistence,
  setPersistence,
  type AuthProvider,
} from 'firebase/auth';
declare global {
  interface Window {
    acedAuthConfig: { apiKey: string; authDomain: string; projectId: string; emulator: boolean };
  }
}
/** The parts of the page (scripts/brand/browser-page.mjs): one of them shows. */
type View = 'ways' | 'email' | 'inbox';

const config = window.acedAuthConfig;
const auth = getAuth(initializeApp(config));
if (config.emulator) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
const persistence = setPersistence(auth, inMemoryPersistence);
const params = new URLSearchParams(location.search);

/** Where an account can come from (scripts/brand/marks.mjs). Each asks which one, even if it knows only one. */
const which = { prompt: 'select_account' };
const PROVIDERS: Record<string, () => AuthProvider> = {
  google: () => new GoogleAuthProvider().setCustomParameters(which),
  microsoft: () => new OAuthProvider('microsoft.com').setCustomParameters(which),
  github: () => new GithubAuthProvider().addScope('user:email'),
};

/** What went wrong, in words that say what to do next. */
const PROBLEMS: Record<string, string> = {
  'auth/unauthorized-domain':
    'This sign-in address is unavailable. Use email or contact support@aced.co.in.',
  'auth/invalid-credential': 'That email and password do not match. Try again, or reset it below.',
  'auth/wrong-password': 'That email and password do not match. Try again, or reset it below.',
  'auth/invalid-email': 'That does not look like an email address.',
  'auth/missing-email': 'Type your email address.',
  'auth/missing-password': 'Type your password.',
  'auth/weak-password': 'Use at least 6 characters for the password.',
  'auth/user-disabled': 'This account is closed. Write to support@aced.co.in.',
  'auth/popup-closed-by-user': 'The window was closed. Press the button to open it again.',
  'auth/user-cancelled': 'The sign-in was stopped there. Press the button to try again.',
  'auth/popup-blocked':
    'Your browser stopped the window. Allow pop-ups for this page, then press the button again.',
  'auth/account-exists-with-different-credential':
    'You already have an account with this email. Sign in the way you did before.',
  'auth/operation-not-allowed': 'This way to sign in is closed for now. Please use another one.',
  'auth/network-request-failed': 'No connection. Check your internet, then try again.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
};
const codeOf = (error: unknown) => (error instanceof FirebaseError ? error.code : '');

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const email = byId<HTMLInputElement>('email');
const password = byId<HTMLInputElement>('password');
const sheet = document.querySelector<HTMLElement>('.sheet')!;
let view: View = 'ways';
let start: View = 'ways';
let busy = false;
/** Who has been sent a link from this page. */
let mailed = '';

function say(text: string, tone: 'bad' | 'good' = 'bad') {
  byId('status').textContent = text;
  byId('status').dataset.tone = tone;
}
function show(next: View) {
  view = next;
  if (next !== 'inbox') start = next;
  for (const part of sheet.querySelectorAll<HTMLElement>('[data-is]'))
    part.hidden = part.dataset.is !== next;
  say('');
  if (next === 'email') (email.value ? password : email).focus();
}
function explain(error: unknown) {
  say(PROBLEMS[codeOf(error)] ?? 'That did not work. Try again in a moment.');
}
/** Does one thing at a time, and says what went wrong. */
async function run(action: () => Promise<unknown>) {
  if (busy) return;
  busy = true;
  say('');
  sheet.inert = true;
  document.body.toggleAttribute('data-busy', true);
  try {
    await persistence;
    await action();
  } catch (error) {
    explain(error);
  } finally {
    busy = false;
    sheet.inert = false;
    document.body.removeAttribute('data-busy');
  }
}

/** Hands the sign-in to the app, once the address is known to be the user's. */
async function finish() {
  const user = auth.currentUser;
  if (!user) return show(start);
  await user.reload();
  if (!user.email) return say('This account has no email address. Please use another one.');
  if (!user.emailVerified) {
    const again = view === 'inbox';
    // Typed here, or told by a company that has not checked it: the address gets one link.
    if (mailed !== user.uid) await sendEmailVerification(user);
    mailed = user.uid;
    byId('inbox-email').textContent = user.email;
    show('inbox');
    if (again) say('The link has not been opened yet. It can take a minute to arrive.');
    return;
  }
  const redirect = params.get('redirect') ?? '';
  const response = await fetch('./authAuthorize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await user.getIdToken(true)}`,
    },
    body: JSON.stringify({ challenge: params.get('challenge'), redirect }),
  });
  const data = (await response.json()) as { code: string; error?: string };
  if (!response.ok) throw new Error(data.error ?? 'Sign-in failed');
  const url = new URL(redirect);
  url.searchParams.set('code', data.code);
  url.searchParams.set('state', params.get('state') ?? '');
  location.replace(url.href);
}
/** One form for both: a new address gets an account, a known one is signed in. */
async function withEmail() {
  const address = email.value.trim();
  try {
    await createUserWithEmailAndPassword(auth, address, password.value);
  } catch (error) {
    if (codeOf(error) !== 'auth/email-already-in-use') throw error;
    await signInWithEmailAndPassword(auth, address, password.value);
  }
  password.value = '';
  await finish();
}

/**
 * The account is chosen in a window of its own. This page can be used meanwhile: a window lost
 * behind others opens again with the same button, which closes the first one.
 */
async function withAccount(way: string) {
  if (busy) return;
  say('');
  try {
    await persistence;
    await signInWithPopup(auth, PROVIDERS[way]!());
  } catch (error) {
    if (view === 'ways' && !busy && codeOf(error) !== 'auth/cancelled-popup-request')
      explain(error);
    return;
  }
  await run(finish);
}

const ways = [...byId('ways').querySelectorAll<HTMLElement>('[data-way]')];
for (const way of ways) way.addEventListener('click', () => void withAccount(way.dataset.way!));
byId('email-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void run(withEmail);
});
byId('reset').addEventListener(
  'click',
  () =>
    void run(async () => {
      const address = email.value.trim();
      await sendPasswordResetEmail(auth, address);
      say(`A link to choose a new password is on its way to ${address}.`, 'good');
    }),
);
byId('verify').addEventListener(
  'click',
  () =>
    void run(async () => {
      if (!auth.currentUser) return show(start);
      await sendEmailVerification(auth.currentUser);
      say('Sent again. Look in the spam folder too.', 'good');
    }),
);
byId('continue').addEventListener('click', () => void run(finish));
for (const link of sheet.querySelectorAll<HTMLElement>('[data-go]'))
  link.addEventListener('click', () => show((link.dataset.go as View) || start));

/** The link opens in a tab of its own: this one notices, and carries on. */
async function look() {
  const user = auth.currentUser;
  if (view !== 'inbox' || busy || document.hidden || !user) return;
  await user.reload().catch(() => {});
  if (user.emailVerified) await run(finish);
}
setInterval(() => void look(), 4000);
document.addEventListener('visibilitychange', () => void look());

// The app says which button was pressed there, and what was typed. The address does not stay in the
// browser's list of pages.
const method = params.get('method');
const first = ways.find((way) => way.dataset.way === method);
if (first) byId('ways').prepend(first);
email.value = new URLSearchParams(location.hash.slice(1)).get('email') ?? '';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
show(method === 'email' ? 'email' : 'ways');
