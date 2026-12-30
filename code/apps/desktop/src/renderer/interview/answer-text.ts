import {
  BULLET,
  CORRECTED_MARK,
  CORRECTED_NOTE,
  FENCE,
  LABEL,
  startsCode,
  UNSUPPORTED_LINE,
  type AnswerKind,
} from '@aced/core';

/** What the second look said of a line: it was put right, or the resume says nothing of it. */
export type Mark = 'fixed' | 'doubt';
/** What an answer is made of, as it is shown. The AI writes plain lines; this says what each is. */
export type Block =
  | { type: 'title' | 'first' | 'point' | 'text' | 'head'; text: string; mark?: Mark }
  /** "Approach:" or "Complexity:", with what follows on the same line. */
  | { type: 'label'; label: string; text: string }
  | { type: 'code'; lines: string[] };

/** A heading of the summary, in capitals alone: IN SHORT, WHAT WENT WELL. */
const HEADING = /^[A-Z][A-Z ,&'/-]{2,40}$/;
/** These labels say what a line is for: what to say first, and what the problem is called. */
const LEADS = new Map<string, 'title' | 'first'>([
  ['Problem', 'title'],
  ['Say', 'first'],
  ['Answer', 'first'],
]);
const MARKS: [string, Mark][] = [
  [CORRECTED_MARK, 'fixed'],
  [UNSUPPORTED_LINE, 'doubt'],
];
/** Above a solution that changed. */
const CHANGED = 'A second check changed this. Use this version.';

/** Written to be read aloud, not as code. */
const spoken = (kind: AnswerKind) => kind === 'answer' || kind === 'explain' || kind === 'summary';

/** An answer in its parts, however much of it has arrived. */
export function blocksOf(text: string, kind: AnswerKind): Block[] {
  const changed = text.startsWith(CORRECTED_NOTE);
  const blocks: Block[] = [];
  let code: string[] | null = null;
  /** The code stands between marks, so that nothing but the closing one ends it. */
  let marked = false;
  /** "Say:" alone on its line: what it leads is the next one. */
  let leads: 'title' | 'first' | undefined;
  const endCode = () => {
    // Empty lines after the last line of code are only the gap before what follows.
    while (code?.length && !code.at(-1)!.trim()) code.pop();
    code = null;
    marked = false;
  };
  const startCode = () => {
    code = [];
    blocks.push({ type: 'code', lines: code });
    return code;
  };
  const say = (type: 'title' | 'first' | 'point' | 'text' | 'head', words: string) => {
    const mark = MARKS.find(([start]) => words.startsWith(start));
    blocks.push(
      mark ? { type, text: words.slice(mark[0].length), mark: mark[1] } : { type, text: words },
    );
  };
  for (const raw of (changed ? text.slice(CORRECTED_NOTE.length) : text).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (kind === 'pseudocode') {
      if (!FENCE.test(line) && (code || line)) (code ?? startCode()).push(line);
      continue;
    }
    if (FENCE.test(line)) {
      if (marked) endCode();
      else {
        if (code) endCode();
        startCode();
        marked = true;
      }
      continue;
    }
    if (marked) {
      code!.push(line);
      continue;
    }
    const bullet = BULLET.exec(line);
    const label = bullet ? null : LABEL.exec(line);
    // Code nobody marked runs on until a point or a label; in between, everything belongs to it.
    if (code && !bullet && !label) {
      (code as string[]).push(line);
      continue;
    }
    if (code) endCode();
    if (!line.trim()) continue;
    if (label && !spoken(kind)) {
      const words = line.slice(label[0].length);
      const lead = LEADS.get(label[1]!);
      const taken = blocks.some((block) => block.type === lead);
      if (lead && !taken) {
        if (words) say(lead, words);
        leads = words ? undefined : lead;
      }
      // Several problems on one screen: the next ones have their name above them.
      else if (lead === 'title') say('head', words);
      else blocks.push({ type: 'label', label: label[1]!, text: words });
      continue;
    }
    if (kind !== 'summary' && blocks.length > 0 && startsCode(line)) {
      startCode().push(line);
      continue;
    }
    // Code with no word before it, in the answer to Code.
    if (kind === 'code' && startsCode(line)) {
      startCode().push(line);
      continue;
    }
    // Code answers now and then list their steps with dashes.
    const dash = !bullet && !spoken(kind) && /^\s*[-*]\s+(?=\S)/.exec(line);
    const words = line.slice((bullet || dash || ['']).at(0)!.length).trim();
    // Only the "•" of a point has arrived.
    if (!words) continue;
    if (kind === 'summary' && !bullet && HEADING.test(words))
      say('head', words.charAt(0) + words.slice(1).toLowerCase());
    else if (leads || (kind === 'answer' && blocks.length === 0)) say(leads ?? 'first', words);
    else say(bullet || dash ? 'point' : 'text', words);
    leads = undefined;
  }
  endCode();
  if (changed)
    blocks.splice(blocks[0]?.type === 'title' ? 1 : 0, 0, {
      type: 'text',
      text: CHANGED,
      mark: 'fixed',
    });
  return blocks.filter((block) => block.type !== 'code' || block.lines.length > 0);
}

/** A key word: **exactly once**, from the start of a word to the end of one. */
const KEY = /(^|[\s([{"'“‘—–-])\*\*(?=[^\s*])([^*\n]*[^\s*])\*\*(?=$|[\s)\]}"'”’.,;:!?—–-])/g;
/** Words, spaces and blanks to fill in, such as "[your role]", or what the resume does not say. */
const PIECES = /\[(?:not in your resume: [^\]\n]*|[^\]\n]{1,40})\]?|\s+|[^\s[]+/g;

/** A line in the pieces it is drawn in. Of a key word, each piece keeps the marks round it. */
export const piecesOf = (text: string): string[] =>
  text
    .replace(
      KEY,
      (_whole, before: string, inner: string) => before + inner.replace(/\S+/g, '**$&**'),
    )
    .match(PIECES) ?? [];

/** Which lines of the code are not as they were: new, changed or moved. Empty lines never count. */
export function changedLines(before: readonly string[], now: readonly string[]): Set<number> {
  // How many lines the two have in common, in order, from each place to the end.
  const common = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(now.length + 1).fill(0),
  );
  for (let i = before.length - 1; i >= 0; i -= 1)
    for (let j = now.length - 1; j >= 0; j -= 1)
      common[i]![j] =
        before[i] === now[j]
          ? common[i + 1]![j + 1]! + 1
          : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  const changed = new Set<number>();
  for (let i = 0, j = 0; j < now.length; ) {
    if (i < before.length && before[i] === now[j]) {
      i += 1;
      j += 1;
    } else if (i < before.length && common[i + 1]![j]! >= common[i]![j + 1]!) i += 1;
    else {
      if (now[j]!.trim()) changed.add(j);
      j += 1;
    }
  }
  return changed;
}

/** Words that lead in code, in the languages interviews are held in, and in pseudo code. */
const KEYWORDS = new Set(
  (
    'abstract and as async await break case catch class const continue def default delete do elif ' +
    'else enum except export extends false final finally fn for from func function global if ' +
    'implements import in interface is lambda let match module mut namespace new nil none not ' +
    'null nullptr of or package pass private protected public pub raise record return self static ' +
    'struct super switch template this throw throws trait true try type typeof using val var ' +
    'virtual void where while with yield int long float double bool boolean char string auto ' +
    'unsigned size_t vector map set list dict tuple begin end each then until foreach to ' +
    'select insert into update join left right inner outer on group by order having limit ' +
    'distinct union over partition asc desc count sum avg min max when like between exists'
  ).split(' '),
);
/** Everyday words that are only keywords in a query or in pseudo code, where they are capitals. */
const CAPITAL_ONLY = new Set(
  (
    'select insert into update join left right inner outer on group by order having limit distinct ' +
    'union over partition asc desc count sum avg min max when like between exists begin end each ' +
    'then until foreach to set list map vector string type match where and or not none'
  ).split(' '),
);
/** Python reads better with these marked, and they are no names there. */
const ALWAYS = new Set(['and', 'or', 'not', 'None', 'where', 'type', 'match', 'vector', 'string']);

export type Token = [kind: '' | 'kw' | 'str' | 'num' | 'cm' | 'fn', text: string];
const TOKEN =
  /(\/\/.*|\/\*.*?(?:\*\/|$)|--\s.*|#(?!\s*(?:include|define|pragma|if|endif|else)\b).*)|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\b\d[\d_.]*(?:e[+-]?\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+|.)/g;

/** A line of code in quiet colours: what leads, what is called, text, figures and comments. */
export function tokensOf(line: string): Token[] {
  const tokens: Token[] = [];
  const add = (kind: Token[0], text: string) => {
    const last = tokens.at(-1);
    if (last && last[0] === kind) last[1] += text;
    else tokens.push([kind, text]);
  };
  for (const match of line.matchAll(TOKEN)) {
    const [text, comment, string, figure, word] = match;
    if (comment) add('cm', text);
    else if (string) add('str', text);
    else if (figure) add('num', text);
    else if (!word) add('', text);
    else {
      const small = word.toLowerCase();
      const leads =
        KEYWORDS.has(small) &&
        (word === word.toUpperCase() || ALWAYS.has(word) || !CAPITAL_ONLY.has(small));
      if (leads) add('kw', text);
      else if (line.charAt((match.index ?? 0) + text.length) === '(') add('fn', text);
      else add('', text);
    }
  }
  return tokens;
}

/** The parts of a sentence that are looked for while speaking: figures, and blanks to fill in. */
export function toneOf(word: string): '' | 'figure' {
  return /^[("'“‘]*[$€£₹]?\d/.test(word) ? 'figure' : '';
}
