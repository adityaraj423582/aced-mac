/**
 * A second look at an answer that speaks about the user. With a profile attached the model answers
 * from it, and now and then adds something that is not there: asked about LightGBM, it said the
 * user had "limited hands-on experience" with it and had built "custom gradient-boosting
 * implementations", neither of which the profile mentions. Said in an interview, the follow-up
 * question lands on a claim the user cannot back up.
 *
 * So once such an answer is written, a small fast model compares it with the profile and names
 * what the profile does not say. Those words stay on screen but are marked, so the user decides.
 * Nothing is rewritten by a model, and if the check fails or is slow the answer stands as it was.
 */

export const CLAIM_CHECK_PROMPT =
  'NOTES are everything that is known about one person. ANSWER is what that person is about to say in ' +
  'an interview, as numbered lines.\n' +
  "Find every statement in ANSWER about the person's own past or present - something they did, used, " +
  'built, studied, led, achieved, where they worked, or how much experience they have - that the NOTES ' +
  'do not state. A statement is supported only if the NOTES say it; being likely, or similar to ' +
  'something in the NOTES, is not enough.\n' +
  'These are always fine and must not be reported: opinions, general knowledge, plans and intentions ' +
  "('I would', 'I will'), and anything inside [square brackets].\n" +
  'Reply with one line for each unsupported statement: the line number, a colon, then the unsupported ' +
  'words copied exactly from the ANSWER, as few words as carry the claim. Nothing else.\n' +
  'If every statement is supported, reply with exactly: OK';

/** A line that says something about the user's own history. */
const CLAIMS =
  /\b(I|we)(['’]ve| have| had| did| was| were| am| built| led| used| use| deployed| worked| work| ran| run| developed| designed| managed| manage| achieved| learned| wrote| trained| published| studied| implemented| spent| joined| founded| currently)\b|\b(my|our) (role|experience|team|firm|company|previous|current|work|career|background|time at|years)\b|\bat [A-Z][\w&.-]+,? (I|we)\b/i;

/**
 * The same where the resume was not sent along, because the question is not about the user. "I use one
 * key for each charge" is how it is done then, but "I led a team of twelve" is still a claim.
 */
const HISTORY =
  /\b(I|[Ww]e)(['’]ve| have| had| did| was| were| built| led| deployed| worked| developed| designed| managed| achieved| learned| wrote| trained| published| studied| implemented| spent| joined| founded| reduced| saved| improved| launched| delivered| grew)\b|\b([Mm]y|[Oo]ur) (previous|last|current|first|former) (role|company|firm|team|job|employer|project|position)\b|\b[Aa]t [A-Z][\w&.-]+( [A-Z][\w&.-]+)*,? (I|we)\b/;

/** Advice, not history: the check has no say over these (a small model reports them now and then). */
const ADVICE =
  /^(I would|I['’]d|I will|I['’]ll|The key is|What matters is|The main risk is|If )\b/i;

/** Stands before a line that the check of the facts put right. */
export const CORRECTED_MARK = 'Corrected: ';

const lines = (answer: string): string[] => answer.split('\n');
const bare = (line: string): string => line.replace(/^\s*•\s*/, '').trim();

/**
 * A line the check may mark: not advice, and not already a blank to fill in. It need not say "I":
 * once one line invents something, the lines after it build on it ("It improved validation AUC by
 * a few points") without naming the user at all.
 */
function canBeMarked(line: string): boolean {
  const text = bare(line);
  return (
    text.length > 0 && !ADVICE.test(text) && !text.includes('[') && !text.startsWith(CORRECTED_MARK)
  );
}

/**
 * Whether the answer says anything about the user that could be unsupported. `knowsUser`: it was
 * written with the resume at hand. Without it a model should leave the user out, and some do not.
 */
export function needsClaimCheck(answer: string, knowsUser = true): boolean {
  const claims = knowsUser ? CLAIMS : HISTORY;
  return lines(answer).some((line) => canBeMarked(line) && claims.test(bare(line)));
}

/** The answer as the checker is shown it. Line numbers match the answer's own lines. */
export function numbered(answer: string): string {
  return lines(answer)
    .map((line, i) => `${String(i + 1)}. ${bare(line)}`)
    .join('\n');
}

/** Hyphens, quotes and spaces as a model retypes them. */
const loose = (text: string): string =>
  text.replace(/[‐-―]/g, '-').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

export const UNSUPPORTED_LINE = '[Not in your resume - say it only if it is true:] ';
const unsupportedPart = (words: string): string => `[not in your resume: ${words}]`;

/** More than this many lines marked means the answer is mostly invented: every one is shown as such. */
const MAX_REPLY_CHARS = 2_000;

/**
 * The answer with what the checker named marked, or null when it stands. A reply that is not in the
 * expected shape changes nothing: a remark about the answer is not a finding.
 */
export function markUnsupported(answer: string, reply: string): string | null {
  const said = reply.trim();
  if (!said || said.length > MAX_REPLY_CHARS || /^ok\b/i.test(said)) return null;
  const out = lines(answer);
  /** For each line the places of the words in doubt, or null for the whole of it. */
  const found = new Map<number, Array<[from: number, to: number] | null>>();
  for (const finding of said.split('\n')) {
    const match = /^\s*(\d+)\s*[:.)-]\s*(.+)$/.exec(finding);
    if (!match) continue;
    const index = Number(match[1]) - 1;
    const line = out[index];
    if (line === undefined || !canBeMarked(line)) continue;
    const words = (match[2] ?? '').trim().replace(/^["']|["']$/g, '');
    const text = bare(line);
    const at = loose(text).indexOf(loose(words));
    // Most of the line, or words that cannot be found in it: the whole line is in doubt.
    const whole = at < 0 || words.length > text.length * 0.6 || loose(text).length !== text.length;
    found.set(index, [...(found.get(index) ?? []), whole ? null : [at, at + words.length]]);
  }
  // Marked only now: the first mark in a line would hide the second finding.
  for (const [index, places] of found) {
    const line = out[index]!;
    const text = bare(line);
    const bullet = /^\s*•\s*/.exec(line)?.[0] ?? '';
    const parts = places.filter((place) => place !== null).sort((a, b) => a[0] - b[0]);
    if (parts.length < places.length) {
      out[index] = `${bullet}${UNSUPPORTED_LINE}${text}`;
      continue;
    }
    let marked = '';
    let at = 0;
    for (const [from, to] of parts) {
      if (to <= at) continue;
      const start = Math.max(from, at);
      marked += text.slice(at, start) + unsupportedPart(text.slice(start, to));
      at = to;
    }
    out[index] = bullet + marked + text.slice(at);
  }
  return found.size > 0 ? out.join('\n') : null;
}
