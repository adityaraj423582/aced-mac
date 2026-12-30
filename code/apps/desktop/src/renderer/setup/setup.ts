import { OWN_KEYS_PACK } from '@aced/core';
import type { AcedApi, HotkeyAction, PublicState } from '@aced/core';
import { AnswerBox } from '../interview/answer';
import { button, byId, make, messageOf, planLock, plural } from '../shared/dom';
import type { Film } from './film';
import { ownKeysPrice, payIn, payingIn, tick } from '../manage/plans';
import type { Purchase } from '../manage/purchase';
import type { Frame } from '../shared/frame';
import { createSheet } from '../resume/resume-sheet';
import type { Viewer } from '../resume/resume-viewer';
import { createSoundDemo } from './sound-demo';

/**
 * Setup, after the welcome: one step at a time, and beside each step the thing it is about. What
 * there is to do stands in one card, and its light lies on what comes next. It opens by itself
 * until it has been finished once, and from Run setup again afterwards. Interviews with own keys are
 * paid for in the last step, once everything else is there. The keys
 * step borrows the Keys page's own form while it shows; the rest is asked here and saved with the
 * same calls the other pages make.
 */

type Step = 'account' | 'keys' | 'sound' | 'interview' | 'practice' | 'pay';
/** Where setup is: a step, or the last screen. */
type At = Step | 'ready';

const NAMES: Record<Step, string> = {
  account: 'Account',
  keys: 'Your keys',
  sound: 'Meeting sound',
  interview: 'Your interview',
  practice: 'Practice',
  pay: 'Payment',
};
const PANES = ['keys', 'sound', 'interview', 'practice', 'pay', 'ready'] as const;
/** What stands beside each step (.scene in index.html). */
const SCENES: Record<(typeof PANES)[number], string> = {
  keys: 'makers',
  sound: 'sound',
  interview: 'paper',
  practice: 'call',
  pay: 'call',
  ready: 'call',
};
const PRACTICE_QUESTION = 'Tell me about yourself and why you want this job.';
/** On a Mac the user is away in System Settings while the sound step shows: keep it current. */
const REFRESH_MS = 2_000;
/** How the card goes from one height to the next. */
const GLIDE = { duration: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
/** The shortest resume a profile accepts. */
const LEAST_RESUME = 30;

export function createSetup(deps: {
  api: AcedApi;
  state: () => PublicState;
  refresh: () => Promise<void>;
  frame: Frame;
  film: Film;
  viewer: Viewer;
  purchase: Purchase;
  /** Whether an interview could start: practice needs the same. */
  ready: () => boolean;
  /** Shows what is saved in the Keys page's form, which the keys step borrows. */
  renderKeys: () => void;
  /** Whether something in that form is not saved yet. */
  keysPending: () => boolean;
  /** Back to how ACED answers, which comes before the first step. */
  choose: () => Promise<void>;
  /** Setup is over: back to where it was opened from, the app's own pages or the interview window. */
  leave: (done: boolean) => Promise<void>;
}) {
  const { api, state, refresh, frame, film, viewer, purchase, ready } = deps;
  const { renderKeys, keysPending, choose, leave } = deps;
  const column = byId('setup-column');
  const body = column.querySelector<HTMLElement>('.setup-body')!;
  const title = byId('setup-title');
  const next = button('setup-next');
  const prev = button('setup-prev');
  const error = byId('setup-error');
  const stage = document.querySelector<HTMLElement>('.stage')!;
  // The Keys page's form, and where it goes back to.
  const keysForm = byId<HTMLFormElement>('keys-form');
  const keysHome = keysForm.parentElement!;
  const keysAfter = keysForm.nextSibling;
  const keysSave = button('keys-save');
  const keysPane = byId('pane-keys');
  // Your interview.
  const resumeCard = byId('resume-card');
  const resumeText = byId<HTMLTextAreaElement>('resume-text');
  const role = byId<HTMLInputElement>('job-role');
  const company = byId<HTMLInputElement>('job-company');
  const advert = byId<HTMLTextAreaElement>('job-advert');
  const words = byId<HTMLTextAreaElement>('job-words');
  const more = button('job-more');
  const english = button('job-english');
  // Practice.
  const card = byId('practice-card');
  const answer = new AnswerBox(byId('practice-answer'));
  const demo = createSoundDemo();
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  let active = false;
  let at: At = 'ready';
  /** Steps left with Continue. Windows sound has nothing to check but that it was read. */
  const passed = new Set<Step>();
  let askedAccess = false;
  let practised = false;
  let practising = false;
  let practiceId = '';
  let saving = false;
  /** The interview fields hold edits not saved yet: they are not filled again over them. */
  let edited = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  /** The resume beside the step. */
  const sheet = createSheet(byId('setup-page'), {
    api,
    viewer,
    choose: () => byId('resume-import').click(),
    changed: () => active && at === 'interview' && renderResume(),
  });

  function flow(): Step[] {
    const { managedConfigured, mode, ownKeys } = state();
    const own = !managedConfigured || mode === 'byok';
    const steps: Step[] = managedConfigured ? ['account'] : [];
    if (own) steps.push('keys');
    steps.push('sound', 'interview', 'practice');
    if (own && ownKeys !== 'free') steps.push('pay');
    return steps;
  }
  function keysSet() {
    const { keys } = state();
    return keys.deepgram.set && (keys.main.set || keys.backup.set);
  }
  function met(step: Step): boolean {
    const { account, access, ownKeys, platform, profile, setupDone } = state();
    switch (step) {
      case 'account':
        return !!account;
      case 'keys':
        return keysSet();
      case 'sound':
        return (
          access.sound === 'granted' &&
          !access.problem &&
          (platform !== 'win32' || passed.has('sound') || setupDone)
        );
      case 'interview':
        return !!profile;
      case 'practice':
        return practised || passed.has('practice') || setupDone;
      case 'pay':
        return ownKeys === 'paid';
    }
  }
  /** A step opens once every step before it is done, or was left with Continue. */
  const reachable = (steps: Step[], index: number) =>
    steps.slice(0, index).every((step) => met(step) || passed.has(step));
  /** Where setup opens: the first step left to do, or the first of all once it was finished. */
  function start(): At {
    const steps = flow().filter((step) => step !== 'account');
    return steps.find((step) => !met(step)) ?? (state().setupDone ? steps[0]! : 'ready');
  }
  function note(step: Step): string {
    const { account, keys, platform, profile } = state();
    switch (step) {
      case 'account':
        return account?.email ?? '';
      case 'keys': {
        const ai = keys.main.set ? keys.main : keys.backup;
        return `Deepgram and ${ai.label.split(' (')[0]}`;
      }
      case 'sound':
        return platform === 'win32' ? 'Checked' : 'Allowed';
      case 'interview':
        return profile?.role ?? '';
      case 'practice':
        return practised ? 'Answered' : '';
      case 'pay':
        return 'Paid';
    }
  }
  function head(): [string, string] {
    const { access, ownKeys, platform, trial } = state();
    switch (at) {
      case 'keys':
        return [
          'Add your keys',
          `You pay the AI companies directly.\n${
            ownKeys === 'due'
              ? `ACED itself is ${ownKeysPrice(state())}, once.`
              : 'Each key is tested before it is kept.'
          }`,
        ];
      case 'sound':
        return [
          'Let ACED hear the call',
          access.problem
            ? 'This computer cannot give ACED the call’s sound yet.'
            : platform === 'darwin'
              ? 'What this computer plays, never your microphone.\nmacOS asks you once.'
              : 'What this computer plays, never your microphone.\nOne thing to check in Windows.',
        ];
      case 'interview':
        return ['Tell ACED about the job', 'Answers speak from your resume, to this role.'];
      case 'practice':
        return [
          'Hear your first answer',
          trial
            ? 'A real one, from your resume.\nIt uses a few seconds of your minutes.'
            : 'A real one, from your resume.',
        ];
      case 'pay':
        return ownKeys === 'paid'
          ? ['Paid, thank you', 'ACED works with your own keys from now on.']
          : ownKeys === 'due'
            ? ['One payment to start', 'Your keys and your resume are in.\nThis is the last step.']
            : ['One last look', 'ACED checks whether your own keys are paid for.'];
      default:
        return [
          'You’re ready',
          trial
            ? 'These shortcuts work during the call.\nThe locked ones come with Starter and Pro.'
            : 'These shortcuts work during the call.\nTry them here.',
        ];
    }
  }

  function fail(problem: unknown) {
    error.textContent = messageOf(problem);
    error.hidden = false;
  }
  /** Runs an action from a click, showing what went wrong in the window. */
  const guarded = (work: () => Promise<unknown>) => () => void work().catch(fail);

  function renderRail(steps: Step[]) {
    const index = at === 'ready' ? steps.length : steps.indexOf(at);
    const list = byId('setup-steps');
    // The list is drawn again: a step that had the keyboard keeps it.
    const focused = [...list.children].findIndex((item) => item.contains(document.activeElement));
    list.replaceChildren(
      ...steps.map((step, i) => {
        const now = i === index;
        const done = !now && met(step);
        const detail = done ? note(step) : '';
        const item = make('li', now ? 'now' : done ? 'done' : '');
        const button = make('button');
        button.type = 'button';
        button.disabled = !now && !reachable(steps, i);
        if (now) button.setAttribute('aria-current', 'step');
        button.setAttribute(
          'aria-label',
          done ? `${NAMES[step]}, done${detail ? `: ${detail}` : ''}` : NAMES[step],
        );
        button.append(make('span', 'wl-step-name', NAMES[step]));
        button.addEventListener(
          'click',
          guarded(() => go(step)),
        );
        item.append(button);
        return item;
      }),
    );
    if (focused >= 0) list.children[focused]?.querySelector('button')?.focus();
    const { setupDone } = state();
    const later = byId('setup-later');
    later.hidden = at === 'ready';
    later.textContent = setupDone ? 'Close setup' : 'Finish later';
  }

  function renderKeysPane() {
    const { keys, encryptionAvailable } = state();
    if (keys.backup.set) keysPane.dataset.backup = 'open';
    byId('keys-backup').hidden = keysPane.dataset.backup === 'open';
    const lock = byId('setup-encryption');
    lock.textContent = encryptionAvailable
      ? 'Your keys stay encrypted on this computer.'
      : 'Encryption is not available. Unlock your account before saving keys.';
    lock.parentElement!.dataset.tone = encryptionAvailable ? '' : 'warn';
  }
  function renderSound() {
    const { access, platform } = state();
    const mac = platform === 'darwin';
    const problem = access.problem ?? '';
    byId('sound-problem').hidden = !problem;
    byId('sound-problem-text').textContent = problem;
    byId('sound-win').hidden = !!problem || mac;
    byId('sound-mac').hidden = !!problem || !mac;
    byId('sound-open').hidden = platform !== 'win32';
    // Beside the list: the window that this computer opens.
    document.querySelector<HTMLElement>('.scene-sound')!.dataset.platform = platform;
    if (!mac || problem) return;
    const granted = access.sound === 'granted';
    const rows: [string, boolean][] = [
      ['sound-row-allow', granted || askedAccess],
      ['sound-row-on', granted],
      ['sound-row-restart', granted],
    ];
    const current = rows.find(([, done]) => !done)?.[0];
    for (const [id, done] of rows) {
      byId(id).toggleAttribute('data-done', done);
      byId(id).toggleAttribute('data-next', id === current);
    }
    byId('sound-allow').hidden = granted || askedAccess;
    byId('sound-settings').hidden = granted || !askedAccess;
    byId('sound-restart').hidden = granted;
    button('sound-restart').disabled = !askedAccess;
  }

  function fillInterview() {
    const { profile, resumeFile, words: saved, language } = state();
    resumeText.value = profile?.resume ?? '';
    sheet.from(resumeFile);
    role.value = profile?.role ?? '';
    company.value = profile?.company ?? '';
    advert.value = profile?.advert ?? '';
    words.value = saved.text;
    edited = false;
    mark(null);
    resumeText.hidden = true;
    showExtra(!!(profile?.advert?.trim() || saved.text.trim()));
    english.setAttribute('aria-checked', String(language === 'en'));
  }
  function renderResume() {
    const text = resumeText.value.trim();
    const filled = text !== '';
    resumeCard.dataset.state = filled ? 'filled' : 'empty';
    sheet.show(resumeText.value);
    byId('resume-name').textContent = sheet.name();
    byId('setup-page-note').textContent =
      sheet.note() || (filled ? 'ACED reads this before every answer.' : 'Your resume shows here.');
    byId('resume-meta').textContent = filled
      ? plural(text.split(/\s+/).length, 'word')
      : 'PDF, Word or TXT';
    byId('resume-import').textContent = filled ? 'Replace' : 'Choose file';
    byId('resume-import').classList.toggle('btn-ink', !filled);
    byId('resume-edit').textContent = !resumeText.hidden
      ? 'Hide text'
      : filled
        ? 'Edit text'
        : 'Paste it';
    byId('resume-edit').setAttribute('aria-expanded', String(!resumeText.hidden));
    renderNext();
  }
  /** The light goes to what is still missing, and out once nothing is. */
  function renderNext() {
    const fields = [role, company].map((field) => field.closest<HTMLElement>('.row')!);
    const missing = [resumeText, role, company].findIndex((field) => field.value.trim() === '');
    byId('pane-interview').toggleAttribute('data-full', missing < 0);
    if (missing < 0) return;
    [resumeCard, ...fields].forEach((row, i) => row.toggleAttribute('data-next', i === missing));
  }
  function showExtra(open: boolean) {
    byId('job-extra').hidden = !open;
    more.hidden = open;
  }
  /** Marks the one field that stops saving, or none. */
  function mark(target: HTMLElement | null) {
    resumeCard.toggleAttribute('data-invalid', target === resumeCard);
    for (const field of [role, company])
      field.setAttribute('aria-invalid', String(field === target));
  }

  /** The thing the step is about, beside it. */
  function renderStage() {
    if (at === 'account') return;
    stage.dataset.scene = SCENES[at];
    const { keys } = state();
    if (at === 'keys')
      for (const maker of stage.querySelectorAll<HTMLElement>('[data-maker]'))
        maker.toggleAttribute(
          'data-on',
          [keys.main, keys.backup].some((key) => key.set && key.vendor === maker.dataset.maker),
        );
    if (at === 'sound' && state().platform === 'win32') demo.play();
    else demo.stop();
    if (SCENES[at] === 'call') film.listen(at === 'practice' ? 'practice' : 'moves');
    else film.stop();
  }

  function phase(name: 'wait' | 'think' | 'write') {
    card.dataset.phase = name;
    byId('practice-state').textContent = name === 'wait' ? 'Listening' : 'Writing';
  }
  function renderPractice() {
    const can = ready();
    const answered = !answer.empty && !practising;
    byId('practice-note').hidden = can;
    button('practice-ask').disabled = !can || practising;
    button('practice-ask').hidden = answered;
    button('practice-again').hidden = !answered;
    if (answer.empty && !practising)
      byId('practice-shown').textContent = 'Waiting for the next question';
  }

  /** What the payment is for, the button that opens it, and how it goes. */
  function renderPay() {
    const { account, inShares, ownKeys } = state();
    const paid = ownKeys === 'paid';
    const price = ownKeysPrice(state());
    const { text } = purchase.status(true);
    byId('pay-kind').hidden = paid;
    byId('pay-price').textContent = paid ? 'Paid' : price;
    byId('pay-gives').replaceChildren(
      ...[
        ['Unlimited interviews', ' on your keys'],
        ['Every feature', ' unlocked'],
        ...(inShares === 'nothing' ? [['Overlay hidden', ' on screen share']] : []),
      ].map(([lead, rest]) => {
        const item = make('li');
        const line = make('span');
        line.append(make('b', '', lead), rest!);
        item.append(tick(), line);
        return item;
      }),
    );
    const buy = button('pay-buy');
    buy.textContent = `Pay ${price} through Razorpay`;
    buy.hidden = paid || ownKeys === 'unknown';
    const other = byId('pay-other');
    other.hidden = buy.hidden || !account?.dollars;
    other.textContent = `Pay in ${payingIn(state()) === 'USD' ? 'rupees' : 'dollars'} instead`;
    buy.disabled = purchase.opening();
    const says = paid
      ? ''
      : ownKeys === 'unknown'
        ? 'ACED could not see whether this is paid for. Check your connection.'
        : text;
    const status = byId('pay-status');
    const news = !!says && says !== byId('pay-says').textContent;
    byId('pay-says').textContent = says;
    status.hidden = !says;
    if (news) status.scrollIntoView({ block: 'nearest' });
  }

  function renderPanes() {
    for (const pane of PANES) byId(`pane-${pane}`).hidden = pane !== at;
    if (at === 'keys') renderKeysPane();
    if (at === 'sound') renderSound();
    if (at === 'interview') renderResume();
    if (at === 'practice') renderPractice();
    if (at === 'pay') renderPay();
    byId('ready-keys').toggleAttribute('data-trial', state().trial);
    if (at === 'ready') byId('ready-sound').hidden = met('sound') || !!state().access.problem;
    renderStage();
  }

  function renderFoot() {
    const steps = flow();
    const index = at === 'ready' ? steps.length : steps.indexOf(at);
    prev.hidden = index <= 0;
    const { access, platform, setupDone } = state();
    let label = 'Continue';
    let busy = false;
    let quiet = false;
    if (at === 'keys') {
      busy = keysSave.disabled;
      label = busy ? 'Testing…' : keysSet() && !keysPending() ? 'Continue' : 'Test and save';
    } else if (at === 'sound') {
      // Never a dead end: without the permission the way on is there, but quieter.
      quiet = platform === 'darwin' && !access.problem && access.sound !== 'granted';
      if (quiet) label = 'Skip for now';
    } else if (at === 'interview') {
      busy = saving;
      if (saving) label = 'Saving…';
    } else if (at === 'practice') busy = practising;
    else if (at === 'pay') {
      quiet = !met('pay');
      if (state().ownKeys === 'due') label = 'Pay later';
      else if (setupDone) label = 'Done';
    } else if (at === 'ready') label = setupDone ? 'Done' : 'Open ACED';
    byId('setup-next-label').textContent = label;
    next.disabled = busy;
    // One thing to do at a time: until the practice question is asked, that is asking it.
    next.classList.toggle('is-quiet', quiet || (at === 'practice' && ready() && answer.empty));
  }

  function poll() {
    const { access, platform } = state();
    const wanted =
      active &&
      frame.stage() === 'setup' &&
      at === 'sound' &&
      platform === 'darwin' &&
      access.sound !== 'granted' &&
      !access.problem;
    if (wanted && !timer) timer = setInterval(guarded(refresh), REFRESH_MS);
    if (!wanted && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  function render() {
    if (!active) return;
    const steps = flow();
    // Choosing ACED’s AI drops the keys step: carry on from what is left.
    if (at !== 'ready' && !steps.includes(at)) return moveTo(start());
    renderRail(steps);
    const [heading, sub] = head();
    byId('setup-eyebrow').textContent =
      at === 'ready' ? 'All set' : `Step ${steps.indexOf(at) + 1} of ${steps.length}`;
    title.textContent = heading;
    byId('setup-sub').textContent = sub;
    renderPanes();
    renderFoot();
    poll();
  }

  /** The Keys page's form goes back where it lives. */
  function home() {
    if (keysForm.parentElement !== keysHome) keysHome.insertBefore(keysForm, keysAfter);
  }
  function moveTo(target: At) {
    const entering = target !== at;
    if (target !== 'keys') home();
    at = target;
    error.hidden = true;
    if (at === 'keys' && keysForm.parentElement !== keysPane) {
      keysPane.prepend(keysForm);
      renderKeys();
    }
    if (at === 'interview' && entering && !edited) fillInterview();
    render();
  }
  /** Brings the step in, and gives its title the focus, so that it is read out. */
  function enter(back = false) {
    column.classList.remove('is-on');
    void column.offsetWidth;
    column.classList.toggle('is-back', back);
    column.classList.add('is-on');
    body.scrollTop = 0;
    title.focus({ preventScroll: true });
  }
  /** Changes what the card holds, and lets it grow or shrink to that. */
  let gliding: Animation | null = null;
  function change(work: () => void) {
    const from = body.offsetHeight;
    gliding?.cancel();
    work();
    const to = body.offsetHeight;
    const glides = from !== to && !still.matches;
    body.classList.toggle('is-gliding', glides);
    if (!glides) return;
    gliding = body.animate([{ height: `${from}px` }, { height: `${to}px` }], GLIDE);
    gliding.addEventListener('finish', () => body.classList.remove('is-gliding'));
  }
  async function go(target: At) {
    if (target === 'account') {
      await choose();
      return;
    }
    const order: At[] = [...flow(), 'ready'];
    const back = order.indexOf(target) < order.indexOf(at);
    change(() => {
      moveTo(target);
      enter(back);
    });
  }
  async function advance() {
    // Asked for by the start of an interview: that is where it goes on.
    if (at === 'pay' && state().setupDone) return end(met('pay'));
    if (at === 'ready') return;
    passed.add(at);
    const steps = flow();
    await go(steps[steps.indexOf(at) + 1] ?? 'ready');
  }

  async function open(target?: At) {
    active = true;
    const steps = flow();
    await frame.show('setup');
    moveTo(target && (target === 'ready' || steps.includes(target)) ? target : start());
    enter();
  }
  async function close() {
    return end(false);
  }
  /** Setup is over; finished, it hands over to the interview window, wherever it opened from. */
  async function end(done: boolean) {
    if (!active) return;
    active = false;
    home();
    edited = false;
    poll();
    film.stop();
    demo.stop();
    await leave(done);
  }

  async function saveInterview() {
    const resume = resumeText.value.trim();
    if (resume.length < LEAST_RESUME) {
      mark(resumeCard);
      if (resume) {
        resumeText.hidden = false;
        renderResume();
        resumeText.focus();
      } else byId('resume-import').focus();
      throw new Error(
        resume
          ? 'Add a little more of your resume: at least 30 characters.'
          : 'Add your resume: choose the file, or paste its text.',
      );
    }
    for (const [field, text] of [
      [role, 'Add the role you are interviewing for.'],
      [company, 'Add the company you are interviewing with.'],
    ] as const) {
      if (field.value.trim().length >= 2) continue;
      mark(field);
      field.focus();
      throw new Error(text);
    }
    mark(null);
    saving = true;
    renderFoot();
    try {
      await api.saveProfile(
        {
          resume: resumeText.value,
          role: role.value,
          company: company.value,
          advert: advert.value,
        },
        sheet.file(),
      );
      await api.setWords(words.value);
      // The practice answer spoke from what was there before.
      if (edited) {
        answer.clear();
        practiceId = '';
        phase('wait');
      }
      edited = false;
      await refresh();
    } finally {
      saving = false;
      renderFoot();
    }
    await advance();
  }

  async function ask() {
    if (practising || !ready()) return;
    practising = true;
    practiceId = '';
    error.hidden = true;
    answer.clear();
    byId('practice-shown').textContent = PRACTICE_QUESTION;
    phase('think');
    renderPractice();
    renderFoot();
    try {
      await api.practice(PRACTICE_QUESTION);
      practised = true;
    } catch (problem) {
      phase('wait');
      throw problem;
    } finally {
      practising = false;
      await refresh();
    }
  }
  // The practice answer, as it is written. The words may still be coming after the call itself has
  // returned.
  api.onEvent((event) => {
    if (event.type === 'answer-start') {
      if (!practising || practiceId) return;
      practiceId = event.id;
      answer.expect(event.id, event.kind, event.question);
      return;
    }
    if (!('id' in event) || event.id !== practiceId) return;
    if (event.type === 'answer-delta') {
      if (answer.push(event.id, event.text)) phase('write');
    } else if (event.type === 'answer-restart') answer.restart(event.id);
    else if (event.type === 'answer-fixed') answer.fix(event.id, event.text);
    else if (event.type === 'answer-end') {
      // Written in full or not, what came stays to be read.
      answer.end(event.id);
      phase('wait');
      renderPractice();
      renderFoot();
    }
  });

  async function forward() {
    error.hidden = true;
    if (at === 'keys') {
      if (keysSet() && !keysPending()) await advance();
      // The form tests and saves what was typed or chosen; its result shows on each key.
      else keysForm.requestSubmit(keysSave);
      return;
    }
    if (at === 'interview') return saveInterview();
    if (at === 'ready') {
      if (!state().setupDone) await api.finishSetup();
      await refresh();
      return end(true);
    }
    return advance();
  }
  async function back() {
    const steps = flow();
    const target = steps[(at === 'ready' ? steps.length : steps.indexOf(at)) - 1];
    if (target) await go(target);
  }
  async function allow() {
    askedAccess = true;
    try {
      await api.requestAccess();
    } finally {
      await refresh();
    }
  }
  async function importFile() {
    const file = await api.importResume();
    if (!file) return;
    sheet.from(file);
    resumeText.value = file.text;
    resumeText.hidden = true;
    edited = true;
    resumeCard.removeAttribute('data-invalid');
    error.hidden = true;
    renderResume();
  }
  async function toggleEnglish() {
    const on = english.getAttribute('aria-checked') !== 'true';
    english.setAttribute('aria-checked', String(on));
    try {
      await api.setLanguage(on ? 'en' : 'multi');
    } catch (problem) {
      english.setAttribute('aria-checked', String(!on));
      throw problem;
    }
    await refresh();
  }

  next.addEventListener('click', guarded(forward));
  prev.addEventListener('click', guarded(back));
  byId('setup-later').addEventListener('click', guarded(close));
  byId('keys-backup').addEventListener('click', () => {
    change(() => {
      keysPane.dataset.backup = 'open';
      renderKeysPane();
    });
    byId('key-backup').focus();
  });
  // The footer button speaks for the form: what it does, and that it is busy testing.
  keysForm.addEventListener('input', () => at === 'keys' && renderFoot());
  new MutationObserver(() => at === 'keys' && active && renderFoot()).observe(keysSave, {
    attributes: true,
    attributeFilter: ['disabled'],
  });
  byId('sound-open').addEventListener(
    'click',
    guarded(() => api.openSoundSettings()),
  );
  byId('sound-allow').addEventListener('click', guarded(allow));
  byId('sound-settings').addEventListener('click', guarded(allow));
  byId('sound-restart').addEventListener(
    'click',
    guarded(() => api.restart()),
  );
  byId('ready-sound-go').addEventListener(
    'click',
    guarded(() => go('sound')),
  );
  byId('resume-import').addEventListener('click', guarded(importFile));
  byId('resume-edit').addEventListener('click', () => {
    change(() => {
      resumeText.hidden = !resumeText.hidden;
      renderResume();
    });
    if (!resumeText.hidden) resumeText.focus({ preventScroll: true });
  });
  for (const field of [resumeText, role, company, advert, words])
    field.addEventListener('input', () => {
      edited = true;
      error.hidden = true;
      if (field === resumeText) {
        resumeCard.removeAttribute('data-invalid');
        renderResume();
      } else if (field === role || field === company) {
        field.setAttribute('aria-invalid', 'false');
        renderNext();
      }
    });
  for (const field of [role, company])
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      next.click();
    });
  more.addEventListener('click', () => {
    change(() => showExtra(true));
    advert.focus({ preventScroll: true });
  });
  english.addEventListener('click', guarded(toggleEnglish));
  byId('practice-ask').addEventListener('click', guarded(ask));
  byId('practice-again').addEventListener('click', guarded(ask));
  byId('pay-buy').addEventListener(
    'click',
    guarded(() => purchase.buy(OWN_KEYS_PACK.id)),
  );
  byId('pay-other').addEventListener(
    'click',
    guarded(() => {
      payIn(payingIn(state()) === 'USD' ? 'INR' : 'USD');
      return refresh();
    }),
  );
  byId('pay-check').addEventListener('click', guarded(purchase.check));
  frame.watch((stage) => {
    poll();
    if (stage !== 'setup') demo.stop();
  });

  /** On the last screen a shortcut shows what it does in a call; the row it is on lights up. */
  let lit = 0;
  function move(name: HotkeyAction | 'hide') {
    if (!active || at !== 'ready') return;
    const rows = [...byId('ready-keys').querySelectorAll<HTMLElement>('[data-move]')];
    for (const row of rows)
      for (const mark of ['data-on', 'data-next'])
        row.toggleAttribute(mark, row.dataset.move === name);
    window.clearTimeout(lit);
    lit = window.setTimeout(() => rows.forEach((row) => row.removeAttribute('data-on')), 900);
    film.move(name);
  }
  for (const row of byId('ready-keys').querySelectorAll<HTMLElement>('[data-move]')) {
    row.addEventListener('click', () => move(row.dataset.move as HotkeyAction | 'hide'));
    if ('withPlan' in row.dataset) row.append(planLock());
  }

  return { open, close, render, fail, move, active: () => active };
}
