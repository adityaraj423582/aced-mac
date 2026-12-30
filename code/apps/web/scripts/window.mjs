// The app's own interview window, as the site draws it: the same bar and the same line to type in at
// every place. It follows apps/desktop/src/renderer (index.html and styles/glass.css), and its styles
// are the .ov rules in src/styles.css. When the window changes in the app, it changes here too.
import { SYMBOL, lockup } from '../../../scripts/brand/logo.mjs';

const picture = (paths) => `<svg viewBox="0 0 24 24">${paths}</svg>`;
export const WINDOW_ICONS = {
  lock: picture(
    '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.4" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.7-1.4" />',
  ),
  dim: picture(
    '<circle cx="12" cy="12" r="7.5" /><path class="fill" d="M12 4.5a7.5 7.5 0 0 1 0 15z" />',
  ),
  more: picture(
    '<g class="fill"><circle cx="6" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="18" cy="12" r="1.6" /></g>',
  ),
  code: picture('<path d="M9 7.5 4.5 12 9 16.5M15 7.5l4.5 4.5-4.5 4.5" />'),
  caret: picture('<path d="m8 10.5 4 4 4-4" />'),
  close: picture('<path d="M7 7l10 10M17 7 7 17" />'),
  back: picture('<path d="M14.5 6.5 9 12l5.5 5.5" />'),
  on: picture('<path d="M9.5 6.5 15 12l-5.5 5.5" />'),
};
const tool = (name, extra = '') => `<span class="ov-tool"${extra}>${WINDOW_ICONS[name]}</span>`;
const bars = (count) => '<i></i>'.repeat(count);

/** Between answers: which one shows, of how many. */
const turnsOf = (attribute) =>
  attribute &&
  `<span class="ov-turns" ${attribute} hidden>${WINDOW_ICONS.back}<span>1 of 1</span>${WINDOW_ICONS.on}</span>`;

/** The bar: the mark, what ACED is doing, the time, and the tools. `word`, `time` and the others are
 * attributes for the parts that a script changes. */
export const windowBar = ({ clock = '12:48', word = '', time = '', dim = '', turns = '' } = {}) =>
  `<div class="ov-bar" aria-hidden="true"><svg class="ov-mark" viewBox="${SYMBOL.box}"><path class="fill" d="${SYMBOL.path}" /></svg><span class="ov-state"><span class="ov-ear">${bars(5)}</span><span${word && ` ${word}`}>Listening</span><span class="ov-clock"${time && ` ${time}`}>${clock}</span></span><span class="ov-space"></span>${turnsOf(turns)}<span class="ov-tools">${tool('lock')}${tool('dim', dim && ` ${dim}`)}${tool('more')}</span><span class="ov-end">End</span></div>`;

/** The bar in the practice question of the setup: only what ACED is doing. */
export const windowPlainBar = (word) =>
  `<div class="ov-bar"><svg class="ov-mark" viewBox="${SYMBOL.box}"><path class="fill" d="${SYMBOL.path}" /></svg><span class="ov-state"><span class="ov-ear">${bars(5)}</span><span ${word}>Listening</span></span></div>`;

/** The bar between two interviews, and the foot under a summary. */
export const windowRestBar = `<div class="ov-bar" aria-hidden="true">${lockup('ov-lockup')}<span class="ov-space"></span><span class="ov-text">Manage</span><span class="ov-tools">${tool('more')}${tool('close')}</span></div>`;
export const windowSaved = (file) =>
  `<div class="ov-foot" aria-hidden="true"><span>Saved as “${file}” with your meeting notes.</span><span class="ov-second">Done</span></div>`;

/** All that stays of the bar while the window is dimmed. */
export const windowDimTools = `<div class="ov-tools dim-tools" aria-hidden="true">${tool('lock')}${tool('dim')}</div>`;

/** The line to type in, with its two buttons. */
export const windowDock = ({ code = '' } = {}) =>
  `<div class="ov-dock" aria-hidden="true"><span class="ov-field">Ask anything</span><span class="ov-split"${code && ` ${code}`}><span class="ov-code">${WINDOW_ICONS.code}Code</span><span class="ov-caret">${WINDOW_ICONS.caret}</span></span><span class="ov-main">Answer<kbd>Ctrl ↵</kbd></span></div>`;

/** Before a question: a quiet wave, and what ACED waits for. */
export const windowWait = `<p class="ov-wait" aria-hidden="true"><span class="ov-wave">${bars(19)}</span>Waiting for the next question</p>`;

/** While the first words are on their way. */
export const windowWriting = '<div class="ov-writing" aria-hidden="true"><i></i><i></i></div>';
