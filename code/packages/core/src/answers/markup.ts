import { BULLET, FENCE, LABEL, startsCode } from './code-lines';

/**
 * What a text is, which decides what may be changed in it:
 * - 'answer': lines to say. Markup is taken out, but for the one key word of a point (**word**).
 * - 'spoken': the same, without key words.
 * - 'code': the answer to Code. The same again, and code may come first.
 * - 'raw': something no person reads as it is, such as the text of a screenshot. Nothing is changed.
 * Lines of code are left exactly as they are, whatever the text is.
 */
export type TextKind = 'answer' | 'spoken' | 'code' | 'raw';

/** Terms that only join up when they stand in brackets: "(a+b)/c" is not "a+b/c". */
const grouped = (part: string): string => {
  const text = part.trim();
  return /[\s+\-*/=<>]/.test(text.replace(/^-/, '')) && !/^\([^()]*\)$/.test(text)
    ? `(${text})`
    : text;
};

/** What stands between two dollar signs is maths, unless it reads like amounts of money. */
const isMaths = (inner: string): boolean =>
  /[\\^_={}<>]/.test(inner) ||
  /^[A-Za-z]'?(?:\([^()]*\))?$/.test(inner) ||
  /^[\d.,()\s+*/-]+$/.test(inner);

/** The same rule applied until it changes nothing: one fraction can stand inside another. */
function repeatedly(text: string, pattern: RegExp, by: (...parts: string[]) => string): string {
  let now = text;
  for (let round = 0; round < 5; round += 1) {
    const next = now.replace(pattern, (_whole, ...parts: string[]) => by(...parts));
    if (next === now) break;
    now = next;
  }
  return now;
}

/** A LaTeX command, and not a part of a folder's name: "C:\temp\log". */
const command = (names: string): RegExp =>
  new RegExp(String.raw`(?<![A-Za-z]:\S*)\\(?:${names})(?![A-Za-z])`, 'g');

/** Named symbols, written the way they are read. */
const SYMBOLS: Array<[RegExp, string]> = [
  [command('times'), 'x'],
  [command('cdot|ast'), '*'],
  [command('div'), '/'],
  [command('implies|Rightarrow'), '=>'],
  [command('rightarrow|to'), '->'],
  [command('leq|le'), '<='],
  [command('geq|ge'), '>='],
  [command('neq|ne'), '!='],
  [command('approx'), '≈'],
  [command('pm'), '±'],
  [command('infty'), 'infinity'],
  [command('sum'), 'sum'],
  [command('prod'), 'product'],
  [command('int'), 'integral'],
  [command('mid'), '|'],
  [command('in'), 'in'],
  [command('ldots|cdots|dots'), '...'],
  // Spacing and grouping that carry no meaning in plain text.
  [command('left|right|bigl|bigr|big|qquad|quad'), ''],
];
const NAMED = command(
  'alpha|beta|gamma|delta|epsilon|theta|lambda|mu|nu|sigma|tau|pi|rho|phi|chi|psi|omega|' +
    'Delta|Sigma|Omega|log|ln|exp|min|max|sin|cos|tan|lim|Pr',
);

/** Takes LaTeX out of words: the overlay shows plain text, and it is read aloud. */
function withoutLatex(words: string): string {
  let text = words
    // Maths between dollar signs. "$5 or $10" is money, and stays exactly as it is written.
    .replace(/\$\$([^$\n]+)\$\$/g, '$1')
    .replace(/\$(?=\S)([^$\n]*\S)\$(?!\w)/g, (whole: string, inner: string) =>
      isMaths(inner) ? inner : whole,
    );
  if (!/[\\{]/.test(text)) return text;
  text = text.replace(
    /\\(?:text|textbf|textit|texttt|emph|mathrm|mathbf|mathit|mathbb|mathcal|operatorname|boxed|hat|bar|vec)\s*\{([^{}]*)\}/g,
    '$1',
  );
  // E_{H} -> E_H, x^{2} -> x^2, x^{n+1} -> x^(n+1)
  text = repeatedly(text, /([_^])\{([^{}]+)\}/g, (mark = '', inner = '') => mark + grouped(inner));
  text = repeatedly(text, /\\sqrt\s*\{([^{}]*)\}/g, (inner = '') => `sqrt(${inner})`);
  text = repeatedly(
    text,
    /\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g,
    (top = '', bottom = '') => `${grouped(top)}/${grouped(bottom)}`,
  );
  for (const [symbol, said] of SYMBOLS) text = text.replace(symbol, said);
  return text
    .replace(NAMED, (name) => name.slice(1))
    .replace(/\\([%$&#_])/g, '$1')
    .replace(/\\[,;!()[\]]/g, '');
}

/**
 * Bold and italics open at the start of a word and close at the end of one. "a**2 + b**2" and
 * "2 * 3 * 4" do neither.
 */
const BOLD = /(^|[\s([{"'“‘—–-])\*\*(?=[^\s*])([^*\n]*[^\s*])\*\*(?=$|[\s)\]}"'”’.,;:!?—–-])/g;
const ITALIC = /(^|[\s("'“‘])\*(?=[^\s*])([^*\n]*[^\s*])\*(?=$|[\s)"'”’.,;:!?])/g;
/** More than this is not a key word but a sentence set in bold. */
const KEY_WORDS = 4;

/** Speech without markup. `keys` is how many key words of it may stay marked. */
function cleanWords(words: string, keys: { left: number }): string {
  return withoutLatex(words)
    .replace(BOLD, (_whole, before: string, inner: string) => {
      const key = keys.left > 0 && inner.split(/\s+/).length <= KEY_WORDS;
      if (key) keys.left -= 1;
      return before + (key ? `**${inner}**` : inner);
    })
    .replace(ITALIC, '$1$2')
    .replace(/\[([^\]\n]+)\]\(https?:[^)\s]+\)/g, '$1');
}

/** One line of speech. What it holds between backticks is a name or code: kept to the letter. */
function cleanLine(line: string, fromStart: boolean, keys: { left: number }): string {
  const text = fromStart
    ? line.replace(/^\s*#{2,6}\s+(?=\S)/, '').replace(/^\s*[-–*]\s+(?=\S)/, '• ')
    : line;
  return text
    .split(/(`[^`\n]+`)/)
    .map((piece, index) => (index % 2 ? piece.slice(1, -1) : cleanWords(piece, keys)))
    .join('');
}

/** An answer as plain words, for notes and memory: its key words are no longer marked. */
export const withoutKeys = (answer: string): string =>
  answer.replace(BOLD, (_whole, before: string, inner: string) => before + inner);

/**
 * Some models write "exactly-once" and "5 kg" with a hyphen or a space that only looks like one.
 * Copied code would not run with it, and the same word would not be found twice.
 */
const ordinary = (text: string): string =>
  text
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/[\u00a0\u2007\u2009\u202f]/g, ' ')
    .replace(/[\u200b\u2060\ufeff]/g, '');

const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';

/** Anything that could be the start of LaTeX or markdown, which needs its whole line to clean. */
const COULD_BE_MARKUP = /[\\$*`_^{]/;
/** "$4.60", "$2 million", "$1.5M": plainly money, so the words after it need not wait. */
const MONEY =
  /\$\d[\d,]*(?:\.\d+)?(?: ?(?:[kKmMbB]|bn|thousand|million|billion|trillion))?(?=[\s,;:!?)/]|\.\s)/g;

/** Where the first character stands that may need the whole line, or -1. */
const firstMarkup = (text: string): number =>
  text.replace(MONEY, (amount) => '0'.repeat(amount.length)).search(COULD_BE_MARKUP);

/**
 * Text leaving a model on its way to the overlay: removes any "<think>" monologue (even when the
 * tag itself is split across network chunks) and cleans what is left, except code.
 *
 * Plain words are released as they arrive, because time to the first word is what the user feels.
 * From the first character that could be markup, the rest of that line waits for its end: a chunk
 * can split "\frac{1}{2}" or "**bold**", and cleaning half of one either misses it or mangles it.
 *
 * Lines of code pass exactly as they were written: "a**2 + b**2", "${id}" and "$1" are not bold
 * text, maths and money there. The marks round them (```) are passed on too, on lines of their own,
 * so that whatever shows the text knows where code begins and ends.
 */
export class TextWriter {
  emitted = false;
  private raw = '';
  /** The line that is being written, as it arrived, and how much of it has gone out. */
  private line = '';
  private sent = 0;
  /** Key words the line may still have. */
  private keys = { left: 0 };
  /** Whether it stands in code: between marks, or because the lines look like it. */
  private code: '' | 'marked' | 'guessed' = '';
  /** Lines with something on them so far. */
  private lines = 0;
  private thinking = false;

  /** Flush anyway past this, so a long unbroken paragraph still streams. */
  private static readonly MAX_PENDING = 400;

  constructor(
    private readonly onText: (text: string) => void,
    private readonly kind: TextKind = 'spoken',
  ) {}

  push(delta: string): void {
    this.raw += this.kind === 'raw' ? delta : ordinary(delta);
    for (;;) {
      // Only before the first words can it be the model's: after them it belongs to the answer, such
      // as code that looks for this very tag.
      const begun = this.emitted || this.line.trim() !== '';
      if (!this.thinking && begun) {
        this.add(this.raw);
        this.raw = '';
        break;
      }
      const tag = this.thinking ? THINK_CLOSE : THINK_OPEN;
      const at = this.raw.indexOf(tag);
      if (at >= 0 && (this.thinking || !this.raw.slice(0, at).trim())) {
        if (!this.thinking) this.add(this.raw.slice(0, at));
        this.raw = this.raw.slice(at + tag.length);
        this.thinking = !this.thinking;
        continue;
      }
      // Hold back only what could still turn into the tag.
      const keep = partialTail(this.raw, tag);
      const ready = this.raw.slice(0, this.raw.length - keep);
      this.raw = this.raw.slice(this.raw.length - keep);
      if (!this.thinking) this.add(ready);
      break;
    }
  }

  end(): void {
    if (!this.thinking) this.add(this.raw);
    this.raw = '';
    if (this.line) this.finish(this.line, '');
    this.next('');
  }

  private add(text: string): void {
    if (!text) return;
    if (this.kind === 'raw') return this.send(text);
    this.line += text;
    for (let end = this.line.indexOf('\n'); end >= 0; end = this.line.indexOf('\n')) {
      this.finish(this.line.slice(0, end).replace(/\r$/, ''), '\n');
      this.next(this.line.slice(end + 1));
    }
    if (this.line) this.release();
  }

  private next(line: string): void {
    this.line = line;
    this.sent = 0;
    // The line to say first stands out as a whole; in the points after it, one word each may.
    this.keys = { left: this.kind === 'answer' && this.lines > 0 ? 1 : 0 };
  }

  /** A whole line is here: what it is can be told for certain, and the rest of it goes out. */
  private finish(line: string, end: string): void {
    const rest = line.slice(this.sent);
    const mark = FENCE.exec(line);
    if (mark) {
      const language = mark[1] ?? '';
      // A new block that begins before the last one was closed.
      const reopens = this.code === 'marked' && language !== '';
      this.code = this.code === 'marked' && !reopens ? '' : 'marked';
      this.lines += 1;
      return this.send(`${reopens ? '```\n' : ''}\`\`\`${this.code ? language : ''}${end}`);
    }
    if (this.code === 'marked') {
      // The closing mark at the end of the last line of code.
      const closed = /^(.*\S)\s*```\s*$/.exec(rest);
      if (!closed) return this.send(rest + end);
      this.code = '';
      return this.send(`${closed[1] ?? ''}\n\`\`\`${end}`);
    }
    // Code nobody marked runs on until a point or a label.
    if (this.code && (BULLET.test(line) || LABEL.test(line))) this.code = '';
    if (!this.code && startsCode(line) && (this.kind === 'code' || this.lines > 0))
      this.code = 'guessed';
    if (line.trim()) this.lines += 1;
    this.send((this.code ? rest : cleanLine(rest, this.sent === 0, this.keys)) + end);
  }

  /** The line is still being written: its words go out as far as nothing can change them. */
  private release(): void {
    const rest = this.line.slice(this.sent);
    if (!this.code) {
      const markup = firstMarkup(rest);
      const plain = markup < 0 ? rest : rest.slice(0, markup);
      const words = plain.lastIndexOf(' ') + 1;
      if (/[\p{L}\p{N}]/u.test(plain.slice(0, words))) return this.part(words);
    }
    if (rest.length <= TextWriter.MAX_PENDING) return;
    // No end of line in sight: break at the last space so words stay intact.
    const cut = rest.lastIndexOf(' ');
    this.part(cut > 0 ? cut + 1 : rest.length);
  }

  private part(length: number): void {
    const text = this.line.slice(this.sent, this.sent + length);
    this.send(this.code ? text : cleanLine(text, this.sent === 0, this.keys));
    this.sent += length;
  }

  private send(text: string): void {
    if (!text) return;
    // Blank lines before the first words are layout noise, not an answer.
    if (!this.emitted && !text.trim()) return;
    this.emitted = true;
    this.onText(text);
  }
}

/** Length of the longest tail of `text` that is a beginning of `tag`. */
function partialTail(text: string, tag: string): number {
  for (let length = Math.min(tag.length - 1, text.length); length > 0; length -= 1) {
    if (tag.startsWith(text.slice(-length))) return length;
  }
  return 0;
}
