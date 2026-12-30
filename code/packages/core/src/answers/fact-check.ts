import { CORRECTED_MARK } from './claim-check';
import type { AnswerPlan } from './plan';

/**
 * A second look at the facts and the numbers of an answer.
 *
 * No model is right every time, and a wrong figure said with confidence is the worst thing this app
 * can do. So once an answer is on screen, it is worked out a second time by a model that is told to
 * start from the question and not from the answer. A line it finds wrong is replaced in place and
 * marked, because the user may already have started to say it. If the check fails, is slow or is not
 * certain, the answer stands as it was.
 */

export const FACT_CHECK_PROMPT =
  'You check an answer that someone is about to say aloud in an interview, before a listener who knows the ' +
  'subject.\n' +
  'First work the QUESTION out yourself from the beginning, without looking at the ANSWER. Then compare the ANSWER ' +
  'with that, line by line: the result, every number and its unit, the arithmetic, sign and direction, names, ' +
  'dates, definitions, cause and effect, whether a method really does what the line says of it in the case they ask ' +
  'about, and whether it answers what was asked.\n' +
  'Report only what is WRONG, so wrong that the listener would correct it. Not style, length or wording, not what is ' +
  'missing, not rounding within 1 percent, not an assumption that is named, not an opinion, and nothing that you are ' +
  'not certain of.\n' +
  'Always fine: anything in [square brackets], and what the person says about their own life and work.\n' +
  'Reply with one line for each wrong line of the ANSWER: its number, a colon, then that complete line corrected, in ' +
  'the same spoken style and about the same length. Correct the lines that build on it as well. Nothing else: no ' +
  'explanation, no praise, no working.\n' +
  'If nothing is wrong, or you are not certain, reply with exactly: OK';

const lines = (answer: string): string[] => answer.split('\n');
const bare = (line: string): string => line.replace(/^\s*•\s*/, '').trim();

/** Something that can be checked: a figure, a year, a sum. */
const HAS_FIGURE = /\d/;
/** Here a figure is the user's own, or there is nothing to be wrong about. */
const NOT_FACTS = [
  'personal',
  'introduction',
  'closing',
  'ask-them',
  'playful',
  'remark',
  'repeat',
  'role-play',
  'write-code',
];

/** Whether an answer states something worth checking. A check costs about as much as the answer. */
export function needsFactCheck(plan: AnswerPlan, answer: string): boolean {
  if (plan.kind !== 'ask' || plan.experience || !answer.trim()) return false;
  if (plan.thinkHarder) return true;
  if (NOT_FACTS.includes(plan.sort)) return false;
  // "1." at the start of a line is counting, not a fact.
  return HAS_FIGURE.test(answer.replace(/^\s*(?:•\s*)?\d{1,2}[.)]\s/gm, ''));
}

export function factCheckUser(question: string, before: string, answer: string): string {
  return [
    // "Are you sure?" and "why?" only make sense with what was said before.
    before.trim() && `SAID BEFORE:\n${before.trim().slice(-1_500)}`,
    `QUESTION:\n${question.trim()}`,
    `ANSWER:\n${lines(answer)
      .map((line, i) => `${String(i + 1)}. ${bare(line)}`)
      .filter((line) => !/^\d+\. $/.test(line))
      .join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Longer than this it is a new answer or a lecture, not a corrected line. */
const MAX_LINE_CHARS = 320;
const MAX_REPLY_CHARS = 2_500;
/** Talk about the check instead of the line itself. */
const ABOUT_THE_CHECK =
  /^(ok\b|correct\b|wrong\b|incorrect\b|the (answer|line|statement|original)\b|this (is|line)\b|should (be|say)\b|no (change|error)|nothing\b|n\/a)/i;

/** What a line says, whichever dashes, spaces and full stops it is written with. */
const plain = (text: string): string =>
  text
    .replace(/\*\*/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s-\s(?!\d)/g, ' ')
    .replace(/×/g, 'x')
    // The sign between two figures is often all that was wrong.
    .replace(/[^\p{L}\p{N}\p{Sc}.,%/+<>=≤≥≠≈±÷^√-]+/gu, ' ')
    .replace(/[.,]+(?= |$)/g, '')
    .replace(/ /g, '')
    .toLowerCase();

/**
 * The answer with the lines the checker corrected put in place and marked, and which lines those are;
 * null when it stands. A reply that is not in the expected shape changes nothing.
 */
export function correctLines(
  answer: string,
  reply: string,
): { text: string; changed: number[] } | null {
  const said = reply.trim();
  if (!said || said.length > MAX_REPLY_CHARS || /^ok\b/i.test(said)) return null;
  const out = lines(answer);
  const changed: number[] = [];
  for (const finding of said.split('\n')) {
    const match = /^\s*(?:line\s+)?(\d+)\s*[:.)-]\s*(.+)$/i.exec(finding);
    if (!match) continue;
    const index = Number(match[1]) - 1;
    const line = out[index];
    const right = bare(match[2] ?? '')
      .replace(/^["']|["']$/g, '')
      .trim();
    if (!line || !bare(line) || changed.includes(index)) continue;
    // A blank belongs to the user, and a checker that fills one in is inventing.
    if (bare(line).includes('[') || right.length > MAX_LINE_CHARS || right.length < 3) continue;
    if (ABOUT_THE_CHECK.test(right) || plain(right) === plain(bare(line))) continue;
    const bullet = /^\s*•\s*/.exec(line)?.[0] ?? '';
    out[index] = `${bullet}${CORRECTED_MARK}${right}`;
    changed.push(index);
  }
  return changed.length > 0 ? { text: out.join('\n'), changed } : null;
}
