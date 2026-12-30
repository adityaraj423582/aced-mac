import { SIGN_IN_CANCELLED, signInEmailSchema } from '@aced/core';
import type { AcedApi, Mode, PublicState, SignInMethod } from '@aced/core';
import { button, byId, messageOf } from '../shared/dom';
import { ownKeysPrice } from '../manage/plans';
import type { Film } from './film';
import type { Frame } from '../shared/frame';
import type { Mac } from './macbook';
import type { Snow } from './snow';

/**
 * The first screens: an account before anything else, then how ACED should answer. Shown while
 * this build has the ACED service and nobody is signed in: on first launch and after signing out.
 * They stand in a field of snow, beside a MacBook that ACED works on. Setup follows in the same
 * window and the same landscape.
 */
export function createWelcome(deps: {
  api: AcedApi;
  state: () => PublicState;
  refresh: () => Promise<void>;
  frame: Frame;
  film: Film;
  mac: Mac;
  snow: Snow;
  /** After the sign-in and the choice: setup, or the app when setup was finished before. */
  next: () => Promise<void>;
}) {
  const { api, state, refresh, frame, film, mac, snow, next } = deps;
  const picks = [...document.querySelectorAll<HTMLButtonElement>('#welcome-choice .pick')];
  let mode: Mode = 'managed';
  let signingIn = false;
  /** Set once Continue was pressed on the choice: coming back to it shows what was picked. */
  let chosen = false;

  const needed = () => state().managedConfigured && !state().account;

  function fail(error: unknown) {
    byId('welcome-error').textContent = messageOf(error);
    byId('welcome-error').hidden = false;
  }
  function part(name: 'signin' | 'choice') {
    byId('welcome-signin').hidden = name !== 'signin';
    byId('welcome-choice').hidden = name !== 'choice';
    byId('welcome-legal').hidden = name !== 'signin';
    byId('welcome-error').hidden = true;
  }
  function waiting(on: boolean) {
    signingIn = on;
    byId('welcome-buttons').hidden = on;
    byId('welcome-wait').hidden = !on;
  }
  function choose(next: Mode) {
    mode = next;
    for (const pick of picks) pick.setAttribute('aria-checked', String(pick.dataset.mode === next));
  }
  /** How ACED should answer: after the sign-in, and from setup's first step, which follows it. */
  async function openChoice() {
    const { account, keys, ownKeys, setupDone } = state();
    byId('welcome-account').textContent = account?.email ?? '';
    byId('choice-byok-note').textContent =
      ownKeys === 'due'
        ? `${ownKeysPrice(state())} once. Claude, ChatGPT, Gemini and more, paid directly.`
        : 'Claude, ChatGPT, Gemini and more. You pay them directly.';
    // A choice made before stays made; someone who only saved keys meant to use them.
    const keysSaved = keys.deepgram.set && (keys.main.set || keys.backup.set);
    choose(chosen || setupDone ? state().mode : keysSaved ? 'byok' : 'managed');
    part('choice');
    await frame.show('choice');
    byId('welcome-continue').focus({ preventScroll: true });
  }
  // ACED works on the MacBook beside the sign-in and the choice; setup shows what each step is about.
  // The snow comes off the title of each of them. The gust that frees it blows once, at the start.
  let uncovered = false;
  frame.watch((stage) => {
    if (stage === 'signin' || stage === 'choice') {
      document.querySelector<HTMLElement>('.stage')!.dataset.scene = 'mac';
      mac.play();
    } else mac.stop();
    const title =
      stage === 'setup' ? byId('setup-title') : document.querySelector(`#welcome-${stage} h1`);
    if (title instanceof HTMLElement) {
      snow.play(title, !uncovered);
      uncovered = true;
    } else if (!stage) snow.stop();
    if (stage !== 'setup') film.stop();
  });

  async function open() {
    if (frame.stage() === 'signin') return;
    waiting(false);
    part('signin');
    await frame.show('signin');
  }

  function signIn(method: SignInMethod, email?: string) {
    if (signingIn) return;
    byId('welcome-error').hidden = true;
    waiting(true);
    void (async () => {
      try {
        await api.signIn(method, email);
        await refresh();
        if (!state().account) return;
        if (state().setupDone) await next();
        else await openChoice();
      } catch (error) {
        if (!(error instanceof Error && error.message.endsWith(SIGN_IN_CANCELLED))) fail(error);
      } finally {
        waiting(false);
      }
    })();
  }
  const on = (id: string, work: () => unknown) =>
    button(id).addEventListener('click', () => void (async () => work())().catch(fail));

  for (const way of document.querySelectorAll<HTMLElement>('#welcome-buttons [data-way]'))
    way.addEventListener('click', () => signIn(way.dataset.way as SignInMethod));
  byId('welcome-email').addEventListener('submit', (event) => {
    event.preventDefault();
    const field = byId<HTMLInputElement>('welcome-address');
    const typed = signInEmailSchema.safeParse(field.value.trim());
    if (typed.success) return signIn('email', typed.data);
    field.focus();
    if (field.value.trim()) fail('That does not look like an email address.');
  });
  on('welcome-cancel', () => api.cancelSignIn());
  for (const pick of picks) pick.addEventListener('click', () => choose(pick.dataset.mode as Mode));
  on('welcome-continue', async () => {
    if (state().mode !== mode) await api.setMode(mode);
    chosen = true;
    await refresh();
    await next();
  });
  on('welcome-switch', async () => {
    await api.signOut();
    await refresh();
    waiting(false);
    part('signin');
    await frame.show('signin');
  });
  on('welcome-terms', () => api.openLink('terms'));
  on('welcome-privacy', () => api.openLink('privacy'));
  on('welcome-quit', () => api.quit());

  return { needed, open, openChoice, fail };
}
