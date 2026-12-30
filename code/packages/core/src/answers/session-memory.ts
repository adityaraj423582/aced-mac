/**
 * Turns the session so far (coding solutions and earlier questions) into the text sent with a
 * request, within a size the AI key can afford.
 *
 * Every character is paid for on every question. A key with a small per-minute allowance (a free
 * tier is often 6,000 to 12,000 tokens) is used up by two questions when the whole memory rides
 * along, and the third fails. So when room is short the least useful parts are left out first.
 */

export interface Turn {
  question: string;
  answer: string;
  /** They asked for nothing: what they told, and what the user could say to it. */
  told?: boolean;
}

/** Turns sent whole, the cap on each, and the budget for the one-line index of older ones. */
const FULL_TURNS = 3;
const MAX_TURN_CHARS = 1_100;
const MAX_INDEX_CHARS = 4_000;
/** What they only told, in short lines: later questions can be about it. */
const MAX_TOLD_CHARS = 900;

/** The most that a solution's own label line takes. */
const SOLUTION_LABEL_CHARS = 90;

const SOLUTIONS_HEADING =
  "THE CODE THE USER HAS WRITTEN THIS SESSION. Any question about 'the code', its " +
  'complexity, why an approach was chosen, an edge case, a bug, or a requested ' +
  'modification refers to these — answer from them directly and never ask the user to ' +
  'paste code. Unless the interviewer clearly points at an earlier problem, assume they ' +
  'mean the MOST RECENT solution. When asked to modify, continue from the relevant ' +
  'solution and change only what is needed.\n\n';

function oneLine(text: string, max: number): string {
  const flat = text.replace(/•\s*/g, '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

const ASKED = '--- Asked: ';
const SOLUTION = '--- CODING SOLUTION ';
const QUESTION_LINE = /^(?:--- |\d+\. )Asked: (.+?)(?: -> I said: .*)?$/gm;

/** What was asked before this question, read back from the memory text: the newest last. */
export const questionsBefore = (memory: string): string[] =>
  [...memory.matchAll(QUESTION_LINE)].map(([, question]) => question!.trim());
/** Whether code has been written in this session. */
export const hasSolution = (memory: string): boolean => memory.includes(SOLUTION);

/**
 * The memory block fed to an AI call: the pinned solutions first, then the rolling turns.
 * Solutions are NUMBERED and the newest is explicitly flagged, so the model can tell them apart
 * when several are in play and knows which one an unqualified "why did you do it that way?" means.
 *
 * With no `maxChars` everything is sent. With one, what goes first when room runs out is, in
 * order: older coding solutions, the one-line index of earlier questions, the newest solution, and
 * last the most recent questions and answers (the latest of those is always sent). For a question
 * `aboutCode` the newest solution is always sent too, ahead of the rest.
 */
export function sessionMemoryText(
  pinnedSolutions: string[],
  all: Turn[],
  maxChars = Infinity,
  aboutCode = false,
): string {
  let room = maxChars;
  const turns = all.filter((turn) => !turn.told);
  // Asked about the code, the code comes before anything else: without it the answer is a guess.
  if (aboutCode && pinnedSolutions.length > 0) {
    const newest = pinnedSolutions[pinnedSolutions.length - 1]!;
    room -= newest.length + SOLUTIONS_HEADING.length + SOLUTION_LABEL_CHARS;
  }

  // 1. The most recent questions and answers, newest first.
  const recentBlocks: string[] = [];
  for (const turn of turns.slice(-FULL_TURNS).reverse()) {
    const block = `${ASKED}${oneLine(turn.question, 400)}\n${turn.answer.slice(0, MAX_TURN_CHARS)}`;
    if (recentBlocks.length > 0 && block.length > room) break;
    recentBlocks.unshift(block);
    room -= block.length;
  }

  // 2. Which solutions fit: the newest, then (after the index below) the earlier ones.
  const total = pinnedSolutions.length;
  const label = (index: number): string =>
    `${SOLUTION}${String(index + 1)} of ${String(total)}${
      index === total - 1 ? ' (MOST RECENT — the code currently on screen)' : ''
    } ---\n${pinnedSolutions[index]!}`;
  const kept = new Map<number, string>();
  const keep = (index: number): boolean => {
    const block = label(index);
    const reserved = aboutCode && index === total - 1;
    if (reserved) {
      kept.set(index, block);
      return true;
    }
    const cost = block.length + (kept.size === 0 ? SOLUTIONS_HEADING.length : 0);
    if (cost > room) return false;
    kept.set(index, block);
    room -= cost;
    return true;
  };
  if (total > 0) keep(total - 1);

  // 3. One line for each earlier question, newest first so the budget drops the oldest; the
  //    numbering keeps the real order.
  const older = turns.slice(0, -FULL_TURNS);
  const indexLines: string[] = [];
  let used = 0;
  const indexRoom = Math.min(MAX_INDEX_CHARS, room);
  for (let i = older.length - 1; i >= 0; i -= 1) {
    const turn = older[i]!;
    const line = `${String(i + 1)}. Asked: ${oneLine(turn.question, 160)} -> I said: ${oneLine(turn.answer, 170)}`;
    used += line.length + 1;
    if (used > indexRoom) break;
    indexLines.unshift(line);
  }
  room -= indexLines.reduce((sum, line) => sum + line.length + 1, 0);

  // 4. What they told in between, newest first.
  const toldLines: string[] = [];
  let toldRoom = Math.min(MAX_TOLD_CHARS, room);
  for (const turn of all.filter(({ told }) => told).reverse()) {
    const said = turn.answer && ` -> I could say: ${oneLine(turn.answer, 100)}`;
    const line = `- ${oneLine(turn.question, 160)}${said}`;
    toldRoom -= line.length + 1;
    if (toldRoom < 0) break;
    toldLines.unshift(line);
    room -= line.length + 1;
  }

  // 5. Earlier solutions, newest first, while they fit.
  for (let index = total - 2; index >= 0; index -= 1) {
    if (!keep(index)) break;
  }

  const parts: string[] = [];
  if (kept.size > 0) {
    const blocks = [...kept.keys()].sort((a, b) => a - b).map((index) => kept.get(index)!);
    parts.push(SOLUTIONS_HEADING + blocks.join('\n\n'));
  }
  if (toldLines.length > 0)
    parts.push(`WHAT THEY TOLD THE USER, without asking anything:\n${toldLines.join('\n')}`);
  if (indexLines.length > 0)
    parts.push(`EARLIER QUESTIONS, in order (one line each):\n${indexLines.join('\n')}`);
  if (recentBlocks.length > 0)
    parts.push(`MOST RECENT QUESTIONS AND ANSWERS:\n${recentBlocks.join('\n\n')}`);
  return parts.join('\n\n');
}

// --- How much fits ------------------------------------------------------------------------

/** A key allowing this many tokens a minute or more is never the reason to send less. */
const AMPLE_TOKENS_PER_MINUTE = 60_000;
/** The share of a minute's allowance one request may take, so that a second question still fits. */
const SHARE_OF_MINUTE = 0.45;
/** Kept back for the reply itself, which is charged to the same allowance. */
const REPLY_TOKENS = 1_000;
/** The instructions, the question and the transcript: sent whatever the memory is cut to. */
const FIXED_TOKENS = 2_300;
/** Never cut the memory below this: the last answer has to be there for a follow-up to work. */
const MIN_MEMORY_CHARS = 1_500;
/** Characters to a token, on the careful side: code and numbers run shorter than prose. */
const CHARS_PER_TOKEN = 3.5;

/**
 * How much session memory a request can carry, given what the key's company last reported about
 * its per-minute limit; undefined when there is no need to hold back.
 */
export function memoryBudget(
  allowance: { limit: number; available: number } | undefined,
  alsoSentChars = 0,
): { chars: number; limit: number; available: number } | undefined {
  if (!allowance || allowance.limit >= AMPLE_TOKENS_PER_MINUTE) return undefined;
  const tokens =
    Math.min(allowance.limit * SHARE_OF_MINUTE, allowance.available - REPLY_TOKENS) - FIXED_TOKENS;
  const chars = Math.round(tokens * CHARS_PER_TOKEN) - alsoSentChars;
  return { ...allowance, chars: Math.max(MIN_MEMORY_CHARS, chars) };
}
