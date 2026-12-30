/**
 * What to do with the second check's reply in Code mode. The draft is already on screen and being
 * read, so the screen changes only for a complete replacement: "The draft is correct." or
 * "CORRECT - traced on all inputs" put there instead would wipe the working solution.
 */

/** Shown above a solution that the second check changed, so the user knows the screen moved on. */
export const CORRECTED_NOTE = '(Corrected after a second check - use this version.)\n\n';

/** Every complete answer opens with one of these (see CODE_PROMPT). */
const SECTION = /^[ \t*#]*(problem|say|approach|answer)\b[ \t*]*:/im;

/** A fix rewrites lines; it does not shrink the whole answer to a fraction of itself. */
const MIN_SHARE_OF_DRAFT = 0.4;

/** Each line of code with how deep it stands, whatever it is indented with. */
function byDepth(code: string): string {
  const open: number[] = [];
  return code
    .replace(/\t/g, '    ')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const at = line.search(/\S/);
      while (open.length > 0 && open[open.length - 1]! >= at) open.pop();
      open.push(at);
      return `${String(open.length)} ${line.trim().replace(/\s+/g, ' ')}`;
    })
    .join('\n');
}

/**
 * What a text says, without how it is laid out. In code a line that moved into a loop or out of it
 * is a change, and in some languages the whole of the mistake.
 */
const squash = (text: string): string =>
  text
    .split(/^[ \t]*```.*$/m)
    .map((part, i) => (i % 2 ? byDepth(part) : part.replace(/\s+/g, ' ').trim()))
    .join('\n')
    .trim();

/** The complete corrected answer, or null when the draft stands. */
export function correctedAnswer(draft: string, reviewed: string): string | null {
  const reply = reviewed.trim();
  if (!reply) return null;
  const start = reply.search(SECTION);
  // Without a section of its own it is a remark about the draft, not an answer.
  if (start < 0 && SECTION.test(draft)) return null;
  const opening = start > 0 ? reply.slice(0, start) : start < 0 ? reply : '';
  if (/\bcorrect\b/i.test(opening) && !/\b(not|in)\s*correct\b/i.test(opening)) return null;
  const answer = (start > 0 ? reply.slice(start) : reply).trim();
  if (answer.length < draft.trim().length * MIN_SHARE_OF_DRAFT) return null;
  return squash(answer) === squash(draft) ? null : answer;
}
