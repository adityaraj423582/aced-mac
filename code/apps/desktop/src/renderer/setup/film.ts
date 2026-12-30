import type { AnswerKind, HotkeyAction } from '@aced/core';
import { AnswerBox } from '../interview/answer';
import { byId } from '../shared/dom';

/** Between these seconds of the film she only listens. */
const LISTENS = { from: 13.4, until: 18.6 };
/** From the end of a question to its answer's first word, and from one word to the next. */
const THINKS = 0.62;
const WORD = 0.052;
const FADE_MS = 520;

const CODE = {
  question: 'Solve the code on screen',
  answer:
    'Approach: remember each number, then look for its partner.\n' +
    'def two_sum(nums, target):\n' +
    '    seen = {}\n' +
    '    for i, n in enumerate(nums):\n' +
    '        if target - n in seen:\n' +
    '            return [seen[target - n], i]\n' +
    '        seen[n] = i\n' +
    'Complexity: O(n) time, O(n) space.',
};
const LAST = {
  question: 'How do you make a payment API safe to retry?',
  answer:
    '• Give every charge one idempotency key, so a retry can never bill twice.\n' +
    '• Save the first result with that key, and return it for every repeat.\n' +
    '• Let keys expire after 24 hours, when no client is still retrying.',
};

/** Pieces of a text that come in one after the other. */
const wordsOf = (text: string) => text.match(/\S+\s*/g) ?? [];

/**
 * The call beside the end of setup, where she only listens. While the user practises, their answer is
 * written there; after that ACED's own window over the call does what the shortcuts do.
 */
export function createFilm() {
  const video = byId<HTMLVideoElement>('film');
  const glass = byId('scene-glass');
  const card = byId('practice-card');
  const question = glass.querySelector<HTMLElement>('.g-q')!;
  const answer = new AnswerBox(glass.querySelector<HTMLElement>('.g-answer')!);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let mode: 'off' | 'moves' | 'practice' = 'off';
  let frame = 0;
  let turning = false;
  let started = 0;
  let written = 0;
  let run = 0;

  // Each glass is as tall as what it shows.
  for (const node of [glass, card])
    new ResizeObserver(() => {
      const [bar, body] = node.children;
      if (bar && body)
        node.style.setProperty(
          '--demo',
          `${(bar as HTMLElement).offsetHeight + (body as HTMLElement).offsetHeight}px`,
        );
    }).observe(node.children[1]!);

  function word(phase: 'wait' | 'think' | 'write') {
    glass.dataset.phase = phase;
    byId('scene-state').textContent = phase === 'wait' ? 'Listening' : 'Writing';
  }
  function begin(text: string, kind: AnswerKind) {
    answer.clear();
    written = 0;
    answer.expect('film', kind, text);
  }
  function write(words: readonly string[], count: number) {
    if (count <= written) return;
    answer.push('film', words.slice(written, count).join(''));
    written = Math.min(count, words.length);
  }

  function tick() {
    if (mode === 'off') return;
    if (video.currentTime < LISTENS.from - 0.1 || video.currentTime > LISTENS.until) listen();
    const seconds = 768 + Math.floor((performance.now() - started) / 1000);
    byId('scene-clock').textContent =
      `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    frame = requestAnimationFrame(tick);
  }
  /** Back to where she only listens, behind a soft change to the picture under the film. */
  function listen() {
    if (turning) return;
    turning = true;
    delete video.dataset.on;
    setTimeout(() => {
      video.currentTime = LISTENS.from;
      video.addEventListener(
        'seeked',
        () => {
          turning = false;
          if (mode !== 'off') video.dataset.on = '';
        },
        { once: true },
      );
    }, FADE_MS);
  }
  function roll() {
    if (still.matches) return;
    void video
      .play()
      .then(() => {
        if (mode === 'off') return;
        if (!turning) video.dataset.on = '';
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(tick);
      })
      .catch(() => {});
  }
  /** A question with its whole answer, at once. */
  function pose() {
    glass.removeAttribute('data-asking');
    question.textContent = LAST.question;
    begin(LAST.question, 'answer');
    write(wordsOf(LAST.answer), 999);
    word('wait');
  }
  function plain() {
    run += 1;
    for (const name of ['data-held', 'data-dimmed', 'data-gone']) glass.removeAttribute(name);
  }
  /** Writes an answer as ACED would, from the moment it was asked for. */
  function say(text: string, reply: string, kind: AnswerKind) {
    plain();
    const mine = run;
    question.textContent = text;
    glass.setAttribute('data-asking', '');
    word('think');
    const words = kind === 'code' ? reply.split(/(?<=\n)/) : wordsOf(reply);
    let at = 0;
    const next = () => {
      if (mine !== run || mode !== 'moves') return;
      if (!at) {
        glass.removeAttribute('data-asking');
        begin(text, kind);
      }
      at += 1;
      write(words, at);
      word(at < words.length ? 'write' : 'wait');
      if (at < words.length) setTimeout(next, kind === 'code' ? 110 : WORD * 1000);
    };
    setTimeout(next, THINKS * 1000);
  }

  return {
    /** She listens, while the user practises or tries the shortcuts. */
    listen(what: 'moves' | 'practice') {
      if (mode === what) return;
      mode = what;
      plain();
      glass.hidden = what !== 'moves';
      card.hidden = what !== 'practice';
      if (!started) started = performance.now();
      if (what === 'moves') pose();
      roll();
    },
    /** Does in the picture what a shortcut does in a call. */
    move(name: HotkeyAction | 'hide') {
      if (mode !== 'moves') return;
      if (name === 'ask') say(LAST.question, LAST.answer, 'answer');
      else if (name === 'code') say(CODE.question, CODE.answer, 'code');
      else if (name === 'lock') glass.toggleAttribute('data-held');
      else if (name === 'dim') glass.toggleAttribute('data-dimmed');
      else if (name === 'hide') {
        glass.setAttribute('data-gone', '');
        const mine = run;
        setTimeout(() => {
          if (mine === run) glass.removeAttribute('data-gone');
        }, 1500);
      }
    },
    stop() {
      if (mode === 'off') return;
      mode = 'off';
      plain();
      cancelAnimationFrame(frame);
      video.pause();
      delete video.dataset.on;
      turning = false;
    },
  };
}
export type Film = ReturnType<typeof createFilm>;
