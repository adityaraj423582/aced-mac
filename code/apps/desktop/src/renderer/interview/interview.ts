import {
  CORRECTED_MARK,
  CORRECTED_NOTE,
  DIM_LEVELS,
  OWN_KEYS_DUE,
  TRIAL_IS_SEEN,
} from '@aced/core';
import type {
  AcedApi,
  AnswerLength,
  AnswerStage,
  AppEvent,
  Hearing,
  HotkeyAction,
  PublicState,
  WindowSpot,
} from '@aced/core';
import { AnswerBox } from './answer';
import { SystemCapture } from '../audio/capture';
import { button, byId, make, messageOf, planLock, plural } from '../shared/dom';
import { createEar } from './ear';
import { createFit } from './fit';
import { shortModel } from '../manage/keys';
import { ownKeysPrice } from '../manage/plans';
import { pref, setPref } from '../shared/prefs';
import { createPull } from './pull';

/** How much of the call shows through the glass: its own colour, from solid to light. */
const TINTS = [1, 0.94, 0.88, 0.82, 0.77, 0.72, 0.66, 0.58, 0.5, 0.42];
const USUAL_TINT = 3;
const SIZES = [1, 1.12, 1.25];
/** Lines of the call that can be looked back at. */
const HEARD_LINES = 80;
/** Words of what is being asked that fit on one line. */
const HEARD_WORDS = 9;
/** After this long without an answer, what was heard was not a question. */
const HEARD_MS = 8_000;
/** How long End waits for the second press that means it. */
const SURE_MS = 4_000;
/** After an interview, Quit stands where End was: presses meant for End are let go of. */
const SETTLE_MS = 900;
/** Shorter, and without an answer, it was only a try: nothing to look back at. */
const LEAST_SECONDS = 20;
/** What is being done while no words come. */
const STAGES: Record<AnswerStage, string> = {
  thinking: 'Thinking',
  reading: 'Reading',
  solving: 'Solving',
  checking: 'Checking',
  checked: 'Checked',
};
/** How long the result of a check stands beside the mark. */
const CHECKED_MS = 4_000;

type Phase = 'idle' | 'starting' | 'live' | 'stopping';
/** Before an interview, the word that others see the window in the free trial, right after an
 * interview, or while its summary is read. */
type View = 'next' | 'warn' | 'done' | 'summary';

const stored = (name: string, fallback: number, count: number) => {
  const value = pref(name, fallback);
  return Number.isInteger(value) && value >= 0 && value < count ? value : fallback;
};
const clockOf = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * The interview window: what is next, then the questions and answers of the interview, then how it
 * went. It is as tall as what it shows, and stays where the user puts it.
 */
export function createInterview(deps: {
  api: AcedApi;
  state: () => PublicState;
  /** Whether this window is the one on screen, not the wide one. */
  shown: () => boolean;
  /** Whether an interview could start. */
  ready: () => boolean;
  /** What is still missing is asked for in the wide window. */
  prepare: () => Promise<void>;
  /** The user's interview, to change. */
  edit: () => Promise<void>;
  /** The plans, to choose one. */
  plans: () => Promise<void>;
  /** The one payment for interviews with own keys. */
  pay: () => Promise<void>;
  /** An interview begins, or is over. */
  changed: (live: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  showError: (error: unknown) => void;
}) {
  const { api, state, ready, showError } = deps;
  const shell = document.querySelector<HTMLElement>('.shell')!;
  const view = byId('overlay');
  const flow = view.querySelector<HTMLElement>('.g-flow')!;
  const typed = byId<HTMLInputElement>('typed');
  const menus = { 'more-menu': button('more'), 'code-menu': button('code-more') };
  const ofPlans = [...shell.querySelectorAll<HTMLElement>('[data-with-plan]')];

  let phase: Phase = 'idle';
  let screen_: View = 'next';
  let hearing: Hearing = 'connecting';
  /** Counts the starts, so that one that was stopped meanwhile does not carry on. */
  let epoch = 0;
  let capture: SystemCapture | null = null;
  let locked = false;
  let paused = false;
  let dimmed = false;
  /** There is a solution that pseudo code can be written from. */
  let solved = false;
  /** The solution being written, whatever is on screen meanwhile. */
  let solving = '';
  /** Every answer of this interview, those of earlier topics too. */
  const given = new Set<string>();
  let shots = 0;
  let display = '';
  let summing = false;
  /** Asked, and the first words of its answer are not here yet. */
  let coming: { id: string; question: string } | null = null;
  let writing = '';
  let newest = '';
  /** What is being done with the newest answer besides writing it. */
  let stage: AnswerStage | '' = '';
  /** A check has changed it. */
  let corrected = false;
  let stageTimer = 0;
  /** What was said since the last answer began. */
  let said = '';
  let interim = '';
  let quiet = 0;
  let sure = 0;
  let clockStart = 0;
  let clockTimer = 0;
  let last: { seconds: number; answers: number } | null = null;
  /** For each answer: who wrote it, how fast, and what the user should know about it. */
  const facts = new Map<string, { by?: string; ms?: number; warn?: string }>();
  let tint = stored('glass', USUAL_TINT, TINTS.length);
  let size = stored('size', 0, SIZES.length);

  const answer = new AnswerBox(byId('answer'), {
    painted: (id) => api.painted(id),
    turned: () => {
      view.scrollTop = 0;
      fit.fresh();
      renderAnswer();
    },
    titled: renderAnswer,
  });
  /** They asked for nothing: one line the user could say, under the answer that stays. */
  const beside = new AnswerBox(byId('beside-text'), {
    painted: (id) => api.painted(id),
    turned: () => {
      byId('beside').hidden = beside.empty;
    },
  });
  /** What shows is itself only such a line, because there was no answer yet. */
  let onlyLine = '';
  const fit = createFit({
    api,
    shell,
    view,
    flow,
    shown: () => deps.shown() && !shell.hidden,
    reach: () =>
      phase === 'idle' && screen_ !== 'summary'
        ? 'screen'
        : ['code', 'pseudocode', 'summary'].includes(answer.kind ?? '')
          ? 'long'
          : 'answer',
    room: (room) => {
      byId('height-value').textContent = `${Math.round(room)} px`;
    },
  });

  const ear = createEar();
  const pull = createPull({
    api,
    shell,
    fit,
    begin: closeMenus,
    scrolls: () => phase !== 'idle' || screen_ === 'summary',
    calm: () => !shell.hidden && !shell.hasAttribute('data-menu') && !fit.busy,
  });

  /** Runs what a click asks for, showing what went wrong. */
  const action = (work: () => Promise<unknown>) => void work().catch(showError);
  const on = (id: string, work: () => unknown) =>
    button(id).addEventListener('click', () => action(async () => work()));

  // --- What shows -------------------------------------------------------------------------

  /** Whether there is an AI that can read a screenshot. */
  function canSee() {
    const { keys, mode } = state();
    return mode === 'managed' || keys.main.canSee || keys.backup.canSee;
  }
  function word() {
    if (phase === 'stopping') return 'Finishing';
    if (phase === 'starting' || hearing === 'connecting') return 'Connecting';
    if (stage === 'checked' && corrected) return 'Corrected';
    if (stage) return STAGES[stage];
    if (coming || writing) return 'Writing';
    return hearing === 'reconnecting' ? 'Reconnecting' : 'Listening';
  }
  /** What is left, and how full the usage bar of a plan is. */
  function renderCredit() {
    const { account, accountRead, managedConfigured, mode } = state();
    const usage = mode === 'managed' ? account?.usage : undefined;
    const credit = byId('credit');
    credit.toggleAttribute('data-bar', !!usage);
    if (usage) credit.style.setProperty('--used', `${usage.percent}%`);
    credit.textContent = usage
      ? `${usage.percent}% used`
      : mode === 'byok'
        ? managedConfigured
          ? 'Your keys'
          : ''
        : !account || !accountRead
          ? ''
          : account.sessionPacks && account.paidSessions
            ? `${plural(account.paidSessions, 'interview')} left`
            : `${Math.ceil(account.remainingSeconds / 60)} min left`;
  }
  /** What stands between the user and the next interview, once setup is done. */
  function missing(): { title: string; say: string; go: string; open: () => Promise<void> } | null {
    const { account, accountRead, mode, ownKeys } = state();
    if (mode === 'byok')
      return ownKeys === 'due'
        ? {
            title: 'One payment to start',
            say: `${ownKeysPrice(state())} once, for interviews with your own keys.`,
            go: 'Continue',
            open: deps.pay,
          }
        : null;
    if (!accountRead || !account || account.remainingSeconds > 0) return null;
    const { plan, usage } = account;
    return {
      title: `Your ${plan ? 'plan' : 'free trial'} ${plan && !usage ? 'has ended' : 'is used up'}`,
      say: plan ? 'Get it again to go on.' : 'Choose a plan to go on.',
      go: 'See plans',
      open: deps.plans,
    };
  }
  /** Before and after a call: what is next, or how it went. */
  function renderHome() {
    const { hasLastNotes, hasNotes, inShares, profile, trial } = state();
    const can = ready();
    const first = can ? missing() : null;
    const over = screen_ === 'done' && last;
    byId('home-over').textContent = over
      ? 'Interview over'
      : first || !can
        ? first?.go === 'See plans'
          ? 'Next interview'
          : 'Almost ready'
        : 'Next interview';
    byId('ready-title').textContent = over
      ? `${plural(over.answers, 'answer')} in ${over.seconds < 60 ? plural(over.seconds, 'second') : plural(Math.round(over.seconds / 60), 'minute')}`
      : can
        ? (first?.title ?? profile!.role)
        : 'Finish setup to begin';
    byId('profile-summary').textContent = over
      ? (first?.title ?? `${profile?.role} at ${profile?.company}`)
      : can
        ? (first?.say ?? profile!.company)
        : 'It takes about two minutes.';
    button('profile-edit').hidden = !can || !!first || !!over;
    const start = button('start');
    start.textContent = !can
      ? 'Finish setup'
      : (first?.go ?? (over ? 'Start another' : 'Start interview'));
    start.disabled = phase !== 'idle' || summing;
    const summary = button('summary');
    // After an interview in which nothing was heard it would be that of the one before.
    summary.hidden = !hasNotes || !profile || (!!over && !hasLastNotes);
    summary.disabled = summing || phase !== 'idle';
    byId('summary-word').textContent = over ? 'Summarize' : 'Summarize last interview';
    // White is the one thing to do next: once an interview is over, that is its summary.
    const next = over && !summary.hidden && !trial ? summary : start;
    for (const choice of [start, summary]) {
      choice.classList.toggle('g-main', choice === next);
      choice.classList.toggle('g-second', choice !== next);
    }
    // A plan hides the window only where this computer can do that.
    byId('warn-text').textContent =
      inShares === 'nothing'
        ? 'When you share your whole screen, this window is on it. With Starter or Pro it stays hidden.'
        : 'When you share your whole screen, this window is on it. Share one window or tab instead.';
    renderCredit();
  }
  function controls() {
    const live = phase === 'live';
    shell.dataset.state = phase === 'idle' ? 'idle' : 'live';
    shell.dataset.phase = phase;
    shell.dataset.view = screen_;
    const { trial } = state();
    shell.toggleAttribute('data-trial', trial);
    for (const item of ofPlans) item.setAttribute('aria-disabled', String(trial));
    byId('seen').hidden = !trial;
    byId('state-word').textContent = word();
    shell.toggleAttribute('data-writing', !!(coming || writing));
    button('stop').disabled = phase === 'idle' || phase === 'stopping';
    for (const id of ['pause', 'clear', 'lock']) button(id).disabled = !live;
    for (const id of ['ask', 'send']) button(id).disabled = !live || locked;
    for (const id of ['code', 'explain', 'add-screen', 'add-area'])
      button(id).disabled = !live || locked || !canSee();
    button('pseudocode').disabled = !live || locked || !solved;
    button('shots-clear').hidden = shots === 0;
    button('manage-open').disabled = phase !== 'idle' || summing;
    typed.disabled = !live;
    typed.placeholder = locked ? 'Release the answer to ask' : 'Ask anything';
    byId('flag-locked').hidden = !live || !locked;
    byId('flag-paused').hidden = !live || !paused || locked;
    button('pause').setAttribute('aria-checked', String(!paused));
  }
  /** The result of a check stands for a moment; everything else until the next thing happens. */
  function setStage(next: AnswerStage | '') {
    window.clearTimeout(stageTimer);
    stage = next;
    if (next === 'checked') stageTimer = window.setTimeout(() => setStage(''), CHECKED_MS);
    controls();
  }
  /** The question, its answer, and the line that says what ACED hears. */
  function renderAnswer() {
    const facts_ = facts.get(answer.shown);
    const question = byId('question');
    const text = coming?.question ?? answer.question;
    question.textContent = text;
    question.hidden = !text || (answer.kind === 'summary' && !coming);
    // The answer before stays to be read until the new one has its first words.
    byId('answer').toggleAttribute('data-old', !!coming && !answer.empty);
    byId('writing').hidden = !coming || !answer.empty;
    byId('wait').hidden = !!coming || !answer.empty;
    byId('wait-text').textContent = waitText();
    const note = byId('note');
    note.textContent = coming ? '' : (facts_?.warn ?? '');
    note.hidden = !note.textContent;
    const served = byId('served');
    served.textContent = facts_?.by
      ? `${facts_.by}${facts_.ms === undefined ? '' : ` · first words in ${(facts_.ms / 1000).toFixed(1)} s`}`
      : '';
    served.hidden = !served.textContent;
    const many = answer.count > 1;
    byId('turns').hidden = !many || phase === 'idle';
    byId('turn-at').textContent = `${answer.place} of ${answer.count}`;
    button('turn-back').disabled = answer.place <= 1;
    button('turn-on').disabled = answer.place >= answer.count;
  }
  function waitText() {
    if (phase === 'stopping') return 'Finishing the last answer';
    if (phase === 'starting' || hearing === 'connecting') return 'Connecting to the call';
    const words = `${said} ${interim}`.trim().split(/\s+/);
    if (words[0])
      return `${words.length > HEARD_WORDS ? '… ' : ''}${words.slice(-HEARD_WORDS).join(' ')}`;
    return paused ? 'Press Ctrl+Enter for an answer' : 'Waiting for the next question';
  }
  function render() {
    controls();
    renderHome();
    renderAnswer();
    showLength();
    showDisplays();
    showTint();
    showTranscript();
    const { platform, inShares, trial } = state();
    document.body.toggleAttribute('data-own-edges', platform === 'win32');
    byId('visibility').textContent = trial
      ? 'Free trial: others see this window when you share your whole screen.'
      : platform === 'darwin'
        ? 'macOS shows this window when you share your whole screen. Share one window or tab, and test it first.'
        : inShares === 'nothing'
          ? 'Hidden when you share your screen. Test it with a friend first.'
          : inShares === 'box'
            ? 'This older Windows shows a black box here when you share your whole screen. Share one window or tab, or update Windows.'
            : 'This window shows when you share your whole screen. Share one window or tab.';
  }
  /** What was asked for comes with a plan. */
  const offer = (what: string) => setStatus(`${what} comes with Starter and Pro.`);
  /** A line under the answer, or none. */
  function setStatus(text: string, tone: '' | 'warn' = '') {
    const status = byId('status');
    status.textContent = text;
    status.dataset.tone = tone;
    status.hidden = !text;
  }
  function fail(error: unknown) {
    byId('error-text').textContent = messageOf(error);
    byId('error').hidden = false;
  }

  // --- The clock --------------------------------------------------------------------------

  const elapsed = () => (clockStart ? Math.round((Date.now() - clockStart) / 1000) : 0);
  function clock(running: boolean) {
    window.clearInterval(clockTimer);
    clockStart = running ? Date.now() : 0;
    if (running) clockTimer = window.setInterval(tick, 1000);
    tick();
  }
  function tick() {
    byId('clock').textContent = clockStart ? clockOf(elapsed()) : '';
  }

  // --- The interview ----------------------------------------------------------------------

  function setLocked(next: boolean) {
    locked = next;
    answer.setLocked(next);
    const lock = button('lock');
    const label = next ? 'Let new answers in' : 'Hold this answer';
    lock.setAttribute('aria-pressed', String(next));
    lock.setAttribute('aria-label', label);
    lock.dataset.tip = label;
  }
  /** Nothing of an earlier interview is left on screen. */
  function clean() {
    coming = null;
    writing = '';
    corrected = false;
    setStage('');
    said = '';
    interim = '';
    solved = false;
    facts.clear();
    answer.clear();
    beside.clear();
    byId('transcript').replaceChildren();
    byId('interim').textContent = '';
    byId('error').hidden = true;
    setStatus('');
    setLocked(false);
  }
  /** In the free trial others see this window: that is said, in large words, before each start. */
  function warn() {
    screen_ = 'warn';
    closeMenus();
    render();
  }
  /** `told`: the user has read that others see the window, and starts anyway. */
  async function start(told = false) {
    if (phase !== 'idle' || summing) return;
    if (!ready()) return deps.prepare();
    const first = missing();
    if (first) return first.open();
    if (state().trial && !told) return warn();
    const attempt = ++epoch;
    phase = 'starting';
    screen_ = 'next';
    last = null;
    given.clear();
    hearing = 'connecting';
    paused = false;
    closeMenus();
    clean();
    render();
    void deps.changed(true).catch(() => {});
    try {
      const id = await api.begin(told);
      if (attempt !== epoch) return void (await api.captureFailed(id));
      const source = new SystemCapture(
        id,
        (message) => {
          showError(message);
          action(stop);
        },
        () =>
          setStatus(
            state().platform === 'darwin'
              ? 'No sound from the call yet. If someone is speaking, check System Settings, Privacy & Security, Screen & System Audio Recording, then open ACED again.'
              : 'No sound from the call yet. If someone is speaking, set the same device as Default Device and Default Communication Device in Windows Sound.',
            'warn',
          ),
        (loud) => ear.hear(loud),
      );
      capture = source;
      await source.start();
      if (attempt !== epoch) return source.stop();
      phase = 'live';
      clock(true);
      // Whether it is one of the trial is known only now.
      await deps.refresh();
    } catch (error) {
      if (attempt !== epoch) return;
      await stop();
      // Something comes first that was not known a moment ago.
      const why = messageOf(error);
      if (why === TRIAL_IS_SEEN) return warn();
      if (why === OWN_KEYS_DUE) return deps.pay();
      showError(error);
    }
  }
  /** One press by mistake must not end a call's help, or use up an interview: End asks once. */
  function askEnd(asking: boolean) {
    window.clearTimeout(sure);
    sure = asking ? window.setTimeout(() => askEnd(false), SURE_MS) : 0;
    const end = button('stop');
    end.textContent = asking ? 'End now?' : 'End';
    end.toggleAttribute('data-sure', asking);
  }
  async function stop() {
    if (phase === 'idle' || phase === 'stopping') return;
    askEnd(false);
    ++epoch;
    ending();
    try {
      await api.stop();
    } finally {
      ended();
    }
  }
  /** Nothing is heard any more; an answer being written may still end. */
  function ending() {
    capture?.stop();
    capture = null;
    phase = 'stopping';
    render();
  }
  function ended() {
    if (phase === 'idle') return;
    capture?.stop();
    capture = null;
    askEnd(false);
    shell.setAttribute('data-settling', '');
    window.setTimeout(() => shell.removeAttribute('data-settling'), SETTLE_MS);
    const seconds = elapsed();
    last = given.size || seconds >= LEAST_SECONDS ? { seconds, answers: given.size } : null;
    // Not sent, so it must not wait for the next interview.
    typed.value = '';
    screen_ = last ? 'done' : 'next';
    phase = 'idle';
    clock(false);
    const problem = byId('error').hidden ? '' : byId('error-text').textContent;
    clean();
    // What ended it stays to be read.
    if (problem) fail(problem);
    action(async () => {
      if (dimmed) await setDim(false);
      await deps.changed(false);
      await deps.refresh();
      // By now the page itself says that the trial is used up: once is enough.
      const why = missing()?.title;
      if (why && byId('error-text').textContent.startsWith(why)) byId('error').hidden = true;
    });
  }
  async function summarize() {
    summing = true;
    screen_ = 'summary';
    clean();
    byId('summary-saved').textContent = 'Writing the summary…';
    button('summary-close').hidden = true;
    render();
    try {
      const file = await api.summary();
      byId('summary-saved').textContent = `Saved as “${file}” with your meeting notes.`;
      button('summary-close').hidden = false;
    } catch (error) {
      screen_ = last ? 'done' : 'next';
      clean();
      throw error;
    } finally {
      summing = false;
      render();
    }
  }

  function heard(text: string, final: boolean) {
    if (final) {
      byId('transcript').append(make('p', '', text));
      while (byId('transcript').children.length > HEARD_LINES)
        byId('transcript').firstElementChild?.remove();
      said = `${said} ${text}`.trim();
    }
    interim = final ? '' : text;
    byId('interim').textContent = interim;
    byId('tx').scrollTop = byId('tx').scrollHeight;
    window.clearTimeout(quiet);
    quiet = window.setTimeout(() => {
      said = '';
      byId('wait-text').textContent = waitText();
    }, HEARD_MS);
    byId('wait-text').textContent = waitText();
  }
  function onEvent(event: AppEvent) {
    // Setup's practice question is answered there, not here.
    const mine = phase !== 'idle' || summing;
    switch (event.type) {
      case 'capture-ended':
        if (phase !== 'idle') ending();
        return;
      case 'stopped':
        return ended();
      case 'status':
        if (event.hearing) hearing = event.hearing;
        setStatus(event.value, hearing === 'reconnecting' ? 'warn' : '');
        controls();
        return renderAnswer();
      case 'auto':
        paused = event.paused;
        controls();
        return renderAnswer();
      case 'transcript':
        return heard(event.text, event.final);
      case 'answer-start':
        if (!mine || locked) return;
        beside.clear();
        answer.expect(event.id, event.kind, event.question);
        coming = { id: event.id, question: event.kind === 'summary' ? '' : event.question };
        writing = event.id;
        newest = event.id;
        if (event.kind === 'code') solving = event.id;
        corrected = false;
        said = '';
        setStatus('');
        fit.writing(true);
        setStage('');
        return renderAnswer();
      case 'answer-delta':
        if (!answer.push(event.id, event.text)) return;
        // The first words are here.
        given.add(event.id);
        coming = null;
        lit();
        setStage('');
        return renderAnswer();
      case 'beside': {
        if (!mine || locked) return;
        const alone = answer.empty || answer.shown === onlyLine;
        if (alone) {
          onlyLine = event.id;
          given.add(event.id);
        }
        const box = alone ? answer : beside;
        box.expect(event.id, 'answer', event.question);
        box.push(event.id, event.text);
        said = '';
        setStatus('');
        return renderAnswer();
      }
      case 'answer-restart':
        return answer.restart(event.id);
      case 'answer-stage':
        if (event.id === newest) setStage(event.stage);
        return;
      case 'answer-fixed':
        // It changes while it is being read: the edge says that something has.
        if (answer.fix(event.id, event.text)) lit();
        if (event.id === newest)
          corrected = [CORRECTED_MARK, CORRECTED_NOTE].some((mark) => event.text.includes(mark));
        return;
      case 'answer-end':
        if (event.id !== writing) return;
        answer.end(event.id);
        writing = '';
        if (coming?.id === event.id) coming = null;
        if (stage && stage !== 'checking' && stage !== 'checked') setStage('');
        if (event.id === solving && event.status === 'complete') solved = true;
        fit.writing(false);
        controls();
        return renderAnswer();
      case 'served': {
        if (!mine) return;
        const name = event.label.split(' (')[0] ?? event.label;
        facts.set(event.id, {
          ...facts.get(event.id),
          by: name === 'Other' ? shortModel(event.model) : `${name}, ${shortModel(event.model)}`,
          ...(event.reason
            ? {
                warn: `${event.slot === 'backup' ? 'Backup' : 'Another model'} answered (${event.reason})`,
              }
            : {}),
        });
        return renderAnswer();
      }
      case 'latency':
        facts.set(event.id, { ...facts.get(event.id), ms: event.ms });
        return renderAnswer();
      case 'shots': {
        shots = event.count;
        byId('shots').textContent = shots ? `${shots} waiting. Code solves them together.` : '';
        const count = byId('code-count');
        count.textContent = String(shots);
        count.hidden = !shots;
        return controls();
      }
      case 'pulled':
        return fit.pulled();
      case 'room':
        return fit.resized(event.room);
      case 'update':
        byId('update').hidden = event.state !== 'ready';
        byId('update-text').textContent =
          `ACED ${event.version ?? ''} is ready. It installs when you quit.`;
    }
  }
  /** The edge of the glass turns blue for a moment: an answer is here. */
  function lit() {
    shell.removeAttribute('data-lit');
    void shell.offsetWidth;
    shell.setAttribute('data-lit', '');
  }
  shell.addEventListener('animationend', (event) => {
    if (event.animationName === 'lit') shell.removeAttribute('data-lit');
    if (event.animationName === 'glass-up') shell.classList.remove('is-up');
  });

  // --- The window itself ------------------------------------------------------------------

  /** Fades the window to its answer alone, so that it is hard to read from the side. */
  async function setDim(wanted?: boolean) {
    await pull.over();
    const next = wanted ?? !dimmed;
    if (next === dimmed || (next && phase === 'idle')) return;
    dimmed = next;
    closeMenus();
    shell.dataset.dim = String(state().dimLevel);
    shell.classList.toggle('is-dim', next);
    const dim = button('dim');
    const label = next ? 'Bring the window back' : 'Dim the window';
    dim.setAttribute('aria-pressed', String(next));
    dim.setAttribute('aria-label', label);
    await api.setDimmed(next);
    await fit.now();
  }
  /** Fainter (-1) or clearer (1): the dimmed answer, or else how see-through the glass is. */
  async function stepDim(step: number) {
    if (!dimmed) return stepTint(-step);
    const now = state();
    const level = Math.min(DIM_LEVELS, Math.max(1, now.dimLevel + step));
    if (level === now.dimLevel) return;
    now.dimLevel = level;
    shell.dataset.dim = String(level);
    await api.setDimLevel(level);
  }
  /** How see-through the window is: its own colour over the call. */
  function showTint() {
    const value = TINTS[state().trial ? USUAL_TINT : tint]!;
    shell.style.setProperty('--tint', String(value));
    byId('tint-value').textContent = `${Math.round((1 - value) * 100)}%`;
    button('tint-less').disabled = tint === 0;
    button('tint-more').disabled = tint === TINTS.length - 1;
  }
  /** One step more see-through (1) or less (-1). */
  function stepTint(direction: number) {
    const next = Math.min(TINTS.length - 1, Math.max(0, tint + direction));
    if (next === tint) return;
    tint = next;
    setPref('glass', tint);
    showTint();
  }
  const choices = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  function showSize() {
    shell.style.setProperty('--fs', String(SIZES[size]));
    choices('#text-size button').forEach((choice, at) =>
      choice.setAttribute('aria-checked', String(at === size)),
    );
  }
  function showLength() {
    for (const choice of choices('#length button'))
      choice.setAttribute('aria-checked', String(choice.dataset.length === state().answerLength));
  }
  function showTranscript() {
    const open = pref<unknown>('transcript', false) === true && !state().trial;
    byId('tx').hidden = !open;
    button('transcript-toggle').setAttribute('aria-checked', String(open));
  }
  /** Which screen Code reads. With one there is nothing to choose; Auto is where the mouse is. */
  function showDisplays() {
    const { displays } = state();
    if (!displays.some((item) => item.id === display)) display = '';
    const all =
      displays.length > 1 ? [{ id: '', label: 'The screen your mouse is on' }, ...displays] : [];
    byId('displays').replaceChildren(
      ...all.map((item, index) => {
        const choice = make('button', '', index ? String(index) : 'Auto');
        choice.type = 'button';
        choice.setAttribute('aria-label', item.label);
        choice.setAttribute('aria-pressed', String(item.id === display));
        choice.addEventListener('click', () => {
          display = item.id;
          showDisplays();
        });
        return choice;
      }),
    );
  }

  // --- Menus: they hang from their button, and the clear window makes room for them --------

  function closeMenus() {
    for (const id of Object.keys(menus))
      if (byId(id).matches(':popover-open')) byId(id).hidePopover();
  }
  function placeMenu(menu: HTMLElement, from: HTMLElement) {
    const box = from.getBoundingClientRect();
    const height = menu.scrollHeight;
    const below = box.bottom + 8;
    const above = box.top - 8 - height;
    const { availHeight, availTop = 0 } = window.screen as Screen & { availTop?: number };
    const left = availTop + availHeight - window.screenY;
    // Above only where the screen ends too soon below it.
    const top = below + height + 8 > left && above >= 8 ? above : below;
    const least = shell.getBoundingClientRect().left + 8;
    const side = Math.max(least, Math.min(box.right, window.innerWidth - 8) - menu.offsetWidth);
    menu.style.setProperty('--mx', `${side}px`);
    menu.style.setProperty('--my', `${top}px`);
    menu.setAttribute('data-placed', '');
    void fit.menu(top + height);
  }
  for (const [id, from] of Object.entries(menus)) {
    const menu = byId(id);
    menu.addEventListener('toggle', (event) => {
      const open = (event as ToggleEvent).newState === 'open';
      shell.toggleAttribute('data-menu', open);
      if (open) placeMenu(menu, from);
      else {
        menu.removeAttribute('data-placed');
        void fit.menu(0);
      }
    });
    // A tool in a menu does its work, and the menu gets out of the way.
    menu.addEventListener('click', (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest('.g-item:not([role="switch"]), #shots-clear')
      )
        menu.hidePopover();
    });
  }

  // --- Buttons and keys -------------------------------------------------------------------

  // What comes with a plan stands there in the free trial too, with a lock. Pressed, it says so.
  for (const item of ofPlans) item.append(planLock());
  shell.addEventListener(
    'click',
    (event) => {
      const item =
        event.target instanceof Element && event.target.closest<HTMLElement>('[data-with-plan]');
      if (!item || !state().trial) return;
      event.preventDefault();
      event.stopPropagation();
      if (item.dataset.withPlan) offer(item.dataset.withPlan);
    },
    true,
  );
  on('start', () => start());
  on('warn-start', () => start(true));
  on('warn-plans', deps.plans);
  on('warn-back', () => {
    screen_ = last ? 'done' : 'next';
    render();
  });
  on('stop', () => (phase === 'live' && !sure ? askEnd(true) : stop()));
  on('summary', summarize);
  on('summary-close', () => {
    screen_ = last ? 'done' : 'next';
    clean();
    render();
  });
  on('profile-edit', deps.edit);
  on('quit', () => {
    capture?.stop();
    api.quit();
  });
  on('dismiss', () => {
    byId('error').hidden = true;
  });
  on('update-install', () => api.installUpdate());
  on('keys-toggle', () => {
    const list = byId('home-keys');
    list.hidden = !list.hidden;
    button('keys-toggle').setAttribute('aria-expanded', String(!list.hidden));
  });
  on('ask', () => api.ask());
  on('code', () => api.code(display));
  on('explain', () => api.explain(display));
  on('pseudocode', () => api.pseudocode());
  on('add-screen', () => api.addScreen(display));
  on('add-area', () => api.addArea(display));
  on('shots-clear', () => api.clearShots());
  on('turn-back', () => answer.step(-1));
  on('turn-on', () => answer.step(1));
  on('lock', toggleLock);
  on('flag-locked', toggleLock);
  on('dim', () => setDim());
  on('pause', () => api.setAutoPaused(!paused));
  on('flag-paused', () => api.setAutoPaused(false));
  on('hide-window', () => api.hide());
  on('clear', async () => {
    await api.clearContext();
    clean();
    render();
  });
  on('transcript-toggle', () => {
    setPref('transcript', !!byId('tx').hidden);
    showTranscript();
  });
  on('tint-less', () => stepTint(-1));
  on('tint-more', () => stepTint(1));
  on('height-less', () => api.nudgeHeight(-1));
  on('height-more', () => api.nudgeHeight(1));
  for (const choice of choices('#spots button'))
    choice.addEventListener('click', () =>
      action(async () => {
        await api.placeWindow(choice.dataset.spot as WindowSpot);
        placeMenu(byId('more-menu'), menus['more-menu']);
      }),
    );
  for (const choice of choices('#length button'))
    choice.addEventListener('click', () =>
      action(async () => {
        await api.setAnswerLength(choice.dataset.length as AnswerLength);
        await deps.refresh();
      }),
    );
  choices('#text-size button').forEach((choice, at) =>
    choice.addEventListener('click', () => {
      size = at;
      setPref('size', size);
      showSize();
    }),
  );
  byId('quick-ask').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = typed.value.trim();
    if (phase !== 'live' || !text) return;
    action(async () => {
      await api.ask(text);
      typed.value = '';
    });
  });
  view.addEventListener('scroll', () =>
    view.toggleAttribute('data-end', view.scrollTop + view.clientHeight >= view.scrollHeight - 6),
  );
  async function toggleLock() {
    const next = !locked;
    await api.setLocked(next);
    setLocked(next);
    controls();
  }
  function hotkey(name: HotkeyAction) {
    switch (name) {
      case 'fainter':
      case 'clearer':
        if (state().trial) return offer('See-through');
        return action(() => stepDim(name === 'clearer' ? 1 : -1));
      case 'ask':
        // The key does what the window shows: with a question typed, that question is asked.
        if (typed.value.trim() && !button('send').disabled)
          return byId<HTMLFormElement>('quick-ask').requestSubmit();
        return button('ask').click();
      default:
        // The button of the same name knows whether it can be used now.
        return button(name).click();
    }
  }
  window.addEventListener('beforeunload', () => capture?.stop());

  showSize();

  return {
    shell,
    render,
    start,
    onEvent,
    hotkey,
    fail,
    closeMenus,
    /** The window has just come up. */
    up: () => fit.now(),
    /** An interview is on, or its summary is being written. */
    busy: () => phase !== 'idle' || summing,
  };
}
export type Interview = ReturnType<typeof createInterview>;
