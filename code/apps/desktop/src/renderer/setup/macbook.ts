import type { AnswerKind } from '@aced/core';
import { AnswerBox } from '../interview/answer';
import { byId, make } from '../shared/dom';

/** What is asked, how long that takes, and what ACED answers. Code is read from the screen. */
const TURNS: { question: string; asks: number; kind: AnswerKind; answer: string }[] = [
  {
    question: 'Why should we hire you?',
    asks: 1500,
    kind: 'answer',
    answer:
      '• You’re scaling payments. I’ve done that before, for 2 million users.\n' +
      '• I know where those systems break, so I fix them early.\n' +
      '• I also explain hard things simply, and that keeps a team fast.',
  },
  {
    question: 'Solve the code on screen',
    asks: 0,
    kind: 'code',
    answer:
      'Approach: remember each number, then look for its partner.\n' +
      'def two_sum(nums, target):\n' +
      '    seen = {}\n' +
      '    for i, n in enumerate(nums):\n' +
      '        if target - n in seen:\n' +
      '            return [seen[target - n], i]\n' +
      '        seen[n] = i\n',
  },
  {
    question: 'How do you make a payment API safe to retry?',
    asks: 2300,
    kind: 'answer',
    answer:
      '• Give every charge one idempotency key, so a retry can never bill twice.\n' +
      '• I save the first result with that key and return it each time.\n' +
      '• Keys expire after 24 hours, when nobody is retrying any more.',
  },
];
/** The screen comes on and the window opens before anything is asked. */
const WAKES = 1900;
/** From the end of a question to its answer's first word, and from one word to the next. */
const THINKS = 620;
const WORD = 52;
const LINE = 120;
/** An answer stays long enough to be read. */
const STAYS = 5200;
/** What the clock of the interview says at the start. */
const CLOCK = 12 * 60 + 48;

/**
 * The MacBook beside the sign-in, with ACED on its screen. It is the interview window itself, not a
 * picture of it: a second copy of its page with the same style files, so the two cannot differ. It
 * stands in a closed shadow tree, where its ids are its own and nobody takes it for the real one.
 */
export function createMac() {
  const host = byId('mac-aced');
  const glass = document.querySelector<HTMLElement>('main.shell')!.cloneNode(true) as HTMLElement;
  const part = <T extends HTMLElement>(id: string) => glass.querySelector<T>(`#${id}`)!;
  const tree = host.attachShadow({ mode: 'closed' });
  for (const node of glass.querySelectorAll('[popover], .g-edges')) node.remove();
  glass.classList.add('demo');
  glass.dataset.state = 'live';
  glass.inert = true;
  for (const button of glass.querySelectorAll('button')) button.disabled = false;
  part('wave').replaceChildren(...Array.from({ length: 19 }, () => make('i')));
  const styles = ['base', 'glass'].map((name) => {
    const link = make('link');
    link.rel = 'stylesheet';
    link.href = `styles/${name}.css`;
    return link;
  });
  // Without its style it would be bare text for a moment.
  const styled = Promise.all(
    styles.map(
      (link) => new Promise((done) => link.addEventListener('load', done, { once: true })),
    ),
  );
  tree.append(...styles, glass);

  const answer = new AnswerBox(part('answer'));
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  /** Goes up with every start and stop: whoever sees another number than its own is done. */
  let run = 0;
  let playing = false;
  let since = 0;
  let clock = 0;

  // As in an interview, the glass is as tall as what it shows.
  const flow = glass.querySelector<HTMLElement>('.g-flow')!;
  const parts = [glass.querySelector<HTMLElement>('.g-bar')!, flow, part('quick-ask')];
  new ResizeObserver(() => {
    const height = parts.reduce((sum, node) => sum + node.offsetHeight, 0);
    if (height) glass.style.setProperty('--h', `${height}px`);
  }).observe(flow);

  function word(phase: 'wait' | 'think' | 'write') {
    glass.dataset.phase = phase;
    glass.toggleAttribute('data-writing', phase !== 'wait');
    part('state-word').textContent = phase === 'wait' ? 'Listening' : 'Writing';
  }
  function tell() {
    const seconds = CLOCK + Math.floor((performance.now() - since) / 1000);
    part('clock').textContent =
      `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
  function ask(text: string) {
    part('question').textContent = text;
    part('question').hidden = !text;
    part('wait').hidden = !!text;
  }
  /** Before the first question. */
  function clean() {
    answer.clear();
    ask('');
    word('wait');
    delete part('answer').dataset.old;
  }
  /** A question with its whole answer, at once. */
  function pose({ question, kind, answer: text }: (typeof TURNS)[number]) {
    ask(question);
    answer.expect('mac', kind, question);
    answer.push('mac', text);
    answer.end('mac');
    word('wait');
  }
  async function perform(mine: number) {
    /** False once it was stopped meanwhile. */
    const rest = (ms: number) =>
      new Promise<boolean>((done) => setTimeout(() => done(mine === run), ms));
    if (!(await rest(WAKES))) return;
    for (let at = 0; ; at = (at + 1) % TURNS.length) {
      const { question, asks, kind, answer: text } = TURNS[at]!;
      // The answer before stays until the new one is here, but steps back.
      part('answer').toggleAttribute('data-old', !answer.empty);
      const heard = asks ? question.split(/(?<= )/) : [question];
      for (let count = 1; count <= heard.length; count += 1) {
        ask(heard.slice(0, count).join(''));
        if (!(await rest(asks / heard.length))) return;
      }
      word('think');
      if (!(await rest(THINKS))) return;
      word('write');
      part('answer').removeAttribute('data-old');
      answer.expect('mac', kind, question);
      for (const piece of text.match(kind === 'code' ? /.*\n?/g : /\S+\s*/g) ?? []) {
        if (piece) answer.push('mac', piece);
        if (!(await rest(kind === 'code' ? LINE : WORD))) return;
      }
      answer.end('mac');
      word('wait');
      if (!(await rest(STAYS))) return;
    }
  }

  return {
    play() {
      if (playing) return;
      playing = true;
      const mine = ++run;
      since ||= performance.now();
      tell();
      clock = window.setInterval(tell, 1000);
      clean();
      if (still.matches) pose(TURNS[0]!);
      void styled.then(() => {
        host.dataset.on = '';
        if (mine === run && !still.matches) return perform(mine);
      });
    },
    stop() {
      if (!playing) return;
      playing = false;
      run += 1;
      window.clearInterval(clock);
    },
  };
}
export type Mac = ReturnType<typeof createMac>;
