/**
 * Words the user expects to hear in the meeting: names, companies, products, technical terms. The
 * speech service then hears them right, and the answer is written with the right spelling.
 */

const MAX_WORDS = 50;
const MAX_WORD_CHARS = 50;
/**
 * Terms that differ only in a number or a last word count as alike. Measured: with 37 of them listed
 * ("Topic 1", "Topic 2", ...) Deepgram's mixed-language mode returned nothing, or "。。。。", for one
 * recording in six; with 12 it never did, and lists of 50 different names never did either.
 */
const MAX_ALIKE = 5;
const MAX_SAME_START = 8;
/**
 * Deepgram refuses the whole connection above 500 tokens in all, with no word about why that a
 * browser can see. Measured: 80 six-letter terms pass and 99 do not; 30 names of 26 letters pass
 * and 40 do not. This estimate is on the safe side of both.
 */
const MAX_TOKENS = 470;
// Counted the same everywhere: this runs in the app and on the service.
const tokens = (word: string): number => Math.ceil(new TextEncoder().encode(word).length / 2) + 3;

/** The user's list as separate words: one per line, or separated by commas or semicolons. */
export function parseWords(text: string, extra: string[] = []): string[] {
  const words: string[] = [];
  const seen = new Set<string>();
  const alike = new Map<string, number>();
  const starts = new Map<string, number>();
  const count = (counts: Map<string, number>, name: string): number => counts.get(name) ?? 0;
  let used = 0;
  for (const raw of [...text.split(/[\n\r,;]+/), ...extra]) {
    const word = raw
      .replace(/^\s*(?:[-*•]+\s*|\d+[.)]\s+)/, '')
      .replace(/["'`<>{}[\]|\\]/g, (c) => (c === "'" ? c : ''))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_WORD_CHARS)
      .trim();
    const key = word.toLowerCase();
    if (word.length < 2 || !/\p{L}/u.test(word) || seen.has(key)) continue;
    if (words.length >= MAX_WORDS || used + tokens(word) > MAX_TOKENS) break;
    const shape = key.replace(/\d+/g, '#');
    const start = key.includes(' ') ? (key.split(' ')[0] ?? key) : '';
    if (/\d/.test(key) && count(alike, shape) >= MAX_ALIKE) continue;
    if (start && count(starts, start) >= MAX_SAME_START) continue;
    alike.set(shape, count(alike, shape) + 1);
    if (start) starts.set(start, count(starts, start) + 1);
    seen.add(key);
    used += tokens(word);
    words.push(word);
  }
  return words;
}

/** Told to the model, which otherwise repeats a name the way it was misheard. */
export function wordsNote(words: string[]): string {
  if (words.length === 0) return '';
  return (
    `NAMES AND TERMS IN USE HERE: ${words.join(', ')}. The transcript is from speech recognition: where a ` +
    'word in it is clearly one of these misheard, read it as that and spell it this way. Do not bring ' +
    'them up otherwise.'
  );
}
