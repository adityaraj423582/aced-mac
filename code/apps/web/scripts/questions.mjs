// The window under the coding one: three questions in words, each with its picture and the answer the way
// the app writes it (apps/desktop/src/renderer/interview/answer-text.ts): the answer as the first
// line, then the steps, with the figures standing out.
//
// data-pad-step says with which step of the picture a part comes. When the steps and the lines come
// is in src/app.js, PAD_SCENES.
import { row, safe } from '../src/solutions.js';

/** Figures stand out, but not what closes the word after them. */
const figures = (text) =>
  safe(text).replace(/\S+/g, (word) =>
    /^["'“‘(]*[$€£₹]?\d/.test(word)
      ? word.replace(/^(.*?)([.,;:!?)\]"'”’]*)$/, '<b>$1</b>$2')
      : word,
  );
/** A line of an answer. After "{3}" the rest of it comes with the third step of the picture. */
const line = (text) =>
  row(
    `<p class="ov-ln">${text
      .split(/\{(\d)\}/)
      .map((part, i, all) =>
        i % 2
          ? ''
          : i
            ? `<span data-pad-step="${all[i - 1]}">${figures(part)}</span>`
            : figures(part),
      )
      .join('')}</p>`,
  );
const answer = (first, label, ...lines) =>
  [
    row(`<p class="ov-say">${safe(first)}</p>`),
    row(`<p class="ov-ln"><b class="ov-lb">${label}</b></p>`),
    ...lines.map(line),
  ].join('');

const total = (name, value) =>
  `<p class="pad-total"><small>${name}</small><b data-pad-total>${value}</b></p>`;

/** All 36 rolls, each with its higher number. The layers lie over them and light up one by one. */
const DIE = [1, 2, 3, 4, 5, 6];
const rolls = DIE.flatMap((one) => DIE.map((other) => [one, other, Math.max(one, other)]));
const dice = `<div class="pad-rolls">${rolls
  .map(([, , higher]) => `<span>${higher}</span>`)
  .join('')}${DIE.map(
  (number) =>
    `<div class="pad-layer" data-pad-step="${number}">${rolls
      .map(([, , higher]) => (higher === number ? `<span>${number}</span>` : '<i></i>'))
      .join('')}</div>`,
).join('')}</div>${total('Total', 161)}`;

/** Two banks and four people, who are as many minutes on the bridge as stands on them. */
const torch = `<div class="pad-bridge"><i class="pad-bank"></i><i class="pad-deck"></i><i class="pad-bank"></i><i class="pad-flame"></i>${[
  1, 2, 5, 10,
]
  .map((minutes) => `<span class="is-${minutes}" data-minutes="${minutes}">${minutes}</span>`)
  .join('')}</div>${total('Minutes', 17)}`;

/** Who bought, by page and visitor. `step` is the one with which a cell lights up. */
const cell = (share, bought, visitors, step) =>
  `<td>${step ? `<i data-pad-step="${step}"></i>` : ''}<b>${share}%</b> <span>${bought} of ${visitors}</span></td>`;
const pages = `<table class="pad-sales"><thead><tr><td></td><th scope="col">New</th><th scope="col">Returning</th><th scope="col">All</th></tr></thead><tbody><tr><th scope="row">New page</th>${cell(15, '120', '800', 1)}${cell(40, '80', '200', 2)}${cell(20, '200', '1,000')}</tr><tr><th scope="row">Old page</th>${cell(10, '20', '200')}${cell(35, '280', '<strong>800<i data-pad-step="3"></i></strong>')}${cell(30, '300', '1,000')}</tr></tbody></table>`;

const POINTER =
  '<svg class="pad-pointer" viewBox="0 0 13 20" aria-hidden="true"><path d="M1 1v15.5l3.7-3.5 2.3 5.6 2.3-1-2.3-5.4H12z" /></svg>';
const OPTIONS = [
  'The old page is better',
  'The old page had more returning visitors',
  'The new page had fewer visitors',
  'The numbers are wrong',
];
/** The person at the computer picks the second one, a moment after the answer. */
const options = `<ol class="pad-options">${OPTIONS.map(
  (text, i) =>
    `<li${i === 1 ? ' class="is-picked"' : ''}><b>${'ABCD'[i]}</b>${text}${i === 1 ? POINTER : ''}</li>`,
).join('')}</ol>`;

/** "[…]" is what ACED marks while it reads. */
const QUESTIONS = [
  {
    scene: 'dice',
    kind: 'Probability',
    title: 'Two dice',
    text: 'Two dice are rolled and you are paid the [higher number] in dollars. What is a [fair price] for one game?',
    picture: dice,
    answer: answer(
      '161/36 (≈ $4.47)',
      'Working',
      'The higher number is 1, {2}2, {3}3, {4}4, {5}5, {6}6 in 1, 3, 5, 7, 9, 11 of the 36 rolls.',
      '1 + 6 + 15 + 28 + 45 + 66 = 161.',
      '161 / 36 ≈ 4.47, the average win.',
    ),
  },
  {
    scene: 'torch',
    kind: 'Reasoning',
    title: 'Bridge at night',
    text: 'Four people cross a bridge at night with [one torch]. [Two at a time], at the slower one’s pace. They need 1, 2, 5 and 10 minutes. What is the [shortest time] for all?',
    picture: torch,
    answer: answer(
      '17 minutes',
      'Why',
      'The two slowest cross together, so 5 and 10 cost only 10.',
      '1 and 2 go (2), {4}1 returns (3), {5}5 and 10 go (13).',
      '2 returns (15), {7}1 and 2 go (17).',
      'Check: with 1 as the guide every time it takes 19.',
    ),
  },
  {
    scene: 'pages',
    kind: 'Multiple choice',
    title: 'Old page, new page',
    text: 'The new page sells better to [new visitors] and to [returning visitors]. Yet the old page sells better [overall]. Why?',
    options,
    picture: pages,
    answer: answer(
      'B, the old page had more returning visitors',
      'Why',
      'The new page wins in both groups: 15% to 10%, {2}and 40% to 35%.',
      'But 800 of the old page’s 1,000 visitors were returning, and they buy more.',
      'A is out: in each group the old page loses. This is Simpson’s paradox.',
    ),
  },
];
const on = (i) => (i ? '' : ' is-on');

export const questionMoments = QUESTIONS.map(({ scene, kind }) => [scene, kind, 'C']);
export const questionSheets = QUESTIONS.map(
  ({ scene, title, text, options: choice = '' }, i) =>
    `<div class="pad-part${on(i)}" data-pad-part="${scene}"><p class="pad-title">${title} <small>Hard</small></p><p class="pad-text">${text.replace(/\[(.+?)\]/g, '<mark data-pad-read>$1</mark>')}</p>${choice}</div>`,
).join('\n');
export const questionPictures = QUESTIONS.map(
  ({ scene, picture }, i) =>
    `<div class="pad-part pad-${scene}${on(i)}" data-pad-part="${scene}"${scene === 'pages' ? '' : ' aria-hidden="true"'}>${picture}</div>`,
).join('\n');
export const questionAnswers = QUESTIONS.map(
  ({ scene, answer: html }, i) =>
    `<div class="pad-answer${on(i)}" data-pad-answer="${scene}">${html}</div>`,
).join('\n');
export const questionTitle = QUESTIONS[0].title;
