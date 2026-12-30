/** The words of a text, each once, without what stands around them. */
const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
/** So many of the words there now have to be the file's, */
const FROM_FILE = 0.6;
/** and so much of the file has to be left. */
const LEFT_OF_FILE = 0.2;

/**
 * Whether a text is still the resume of that file. It may have been shortened, or put in better
 * words; another resume, pasted over it, is not.
 */
export function sameResume(file: string, now: string) {
  const before = wordsOf(file);
  const after = wordsOf(now);
  let both = 0;
  for (const word of after) if (before.has(word)) both += 1;
  return both > 0 && both >= after.size * FROM_FILE && both >= before.size * LEFT_OF_FILE;
}

/** Whether nothing was changed in it. How its lines are broken says nothing. */
export const sameWords = (one: string, other: string) =>
  one.replace(/\s+/g, ' ').trim() === other.replace(/\s+/g, ' ').trim();
