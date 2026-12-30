import { describe, expect, test } from 'vitest';
import { TextWriter, withoutKeys, type TextKind } from './markup';

/** Written a letter at a time, the way the worst connection would deliver it. */
const typed = (text: string, kind?: TextKind) => {
  const out: string[] = [];
  const writer = new TextWriter((part) => out.push(part), kind);
  for (const letter of text) writer.push(letter);
  writer.end();
  return out.join('');
};

/** Ordinary lines of code that hold the same characters as markup, maths and money. */
const CODE = [
  'd = (x1 - x2)**2 + (y1 - y2)**2',
  'return a**2 + b**2 == c**2',
  'key = f"user_{user_id}_{day}"',
  'const url = `/users/${id}/orders/${orderId}`;',
  'SELECT * FROM orders WHERE id = $1 AND day > $2;',
  '$total = $price * $count;',
  'for f in "$@"; do echo "$HOME/$f"; done',
  'm = re.search(r"\\((\\d+)\\)\\[(\\w+)\\]", line)',
  'std::vector<int> v; if (a <= b && b >= c) cout << a;',
  'def add(*args, **kwargs): return sum(args)',
  'echo "${name}" | sed "s/`date`/$1/"',
  '## not a heading here',
  '- not: a point here',
];

describe('code reaches the screen exactly as it was written', () => {
  for (const line of CODE)
    test(line, () => {
      const answer = `Approach:\n• Go through it once.\n\`\`\`python\n${line}\n    ${line}\n\`\`\`\nComplexity: O(n) time.\n`;
      expect(typed(answer, 'code')).toBe(answer);
      expect(typed(answer.replace('Approach:\n', ''))).toBe(answer.replace('Approach:\n', ''));
    });
  test('also when the AI forgot the marks round it', () => {
    const lines = CODE.slice(0, 11).join('\n');
    const answer = `• Go through it once.\ndef solve(items):\n${lines}\n• It runs in one pass.\n`;
    expect(typed(answer)).toBe(answer);
    expect(typed(answer, 'code')).toBe(answer);
  });
  test('a closing mark at the end of the last line still closes it', () => {
    expect(typed('```js\nreturn a**2;```\n**Done.**\n', 'code')).toBe(
      '```js\nreturn a**2;\n```\nDone.\n',
    );
  });
  test('code named in a sentence keeps its characters and loses its backticks', () => {
    expect(typed('• I call `user_{id}` with `**kwargs`, then **stop**.\n')).toBe(
      '• I call user_{id} with **kwargs, then stop.\n',
    );
  });
});

describe('money, maths and marks in a sentence', () => {
  test('amounts of money stay as they were written', () => {
    for (const line of [
      '• We grew it from $1.5M to $2 million a year.',
      '• Between $5 and $10, or $20-$30 a head.',
      '• It is $100k, about $3.50/hour, or US$ 40.',
      '• The price is $49.',
    ])
      expect(typed(`${line}\n`)).toBe(`${line}\n`);
  });
  test('words after an amount do not wait for the end of the line', () => {
    const out: string[] = [];
    const writer = new TextWriter((part) => out.push(part));
    writer.push('• I would charge $50 a month and');
    expect(out.join('')).toBe('• I would charge $50 a month ');
  });
  test('maths is written so that it still means the same', () => {
    expect(typed('• So $\\frac{a+b}{c}$ is not $a + \\frac{b}{c}$.\n')).toBe(
      '• So (a+b)/c is not a + b/c.\n',
    );
    expect(typed('• It is \\(x^{n+1}\\) and $\\frac{\\frac{1}{2}}{3}$, $x$ times $4/36$.\n')).toBe(
      '• It is x^(n+1) and (1/2)/3, x times 4/36.\n',
    );
    expect(typed('• $O(n \\log n)$ \\approx 5\\% \\cdot 3 \\to 0\n')).toBe(
      '• O(n log n) ≈ 5% * 3 -> 0\n',
    );
  });
  test('stars that are not bold stay', () => {
    expect(typed('• The distance is (a - b)**2 + (c - d)**2, or 2 * 3 * 4.\n')).toBe(
      '• The distance is (a - b)**2 + (c - d)**2, or 2 * 3 * 4.\n',
    );
    expect(typed('• **Cost** first, then *speed*: (**both**) count.\n')).toBe(
      '• Cost first, then speed: (both) count.\n',
    );
  });
  test('a folder is not a formula', () =>
    expect(typed('• Look in C:\\temp\\log first.\n')).toBe('• Look in C:\\temp\\log first.\n'));
  test('points and headings written the markdown way are shown our way', () => {
    expect(typed('- **First** thing\n* Second thing\n## Third\n1. Fourth\n')).toBe(
      '• First thing\n• Second thing\nThird\n1. Fourth\n',
    );
  });
});

describe('the key word of a point', () => {
  test('one short term in each point after the first line stays marked', () => {
    expect(
      typed(
        '• **Idempotency** comes first.\n• A **unique key** stops **double** charges.\n',
        'answer',
      ),
    ).toBe('• Idempotency comes first.\n• A **unique key** stops double charges.\n');
  });
  test('a whole sentence in bold is no key word', () => {
    expect(typed('• One.\n• **This is a whole sentence in bold.**\n', 'answer')).toBe(
      '• One.\n• This is a whole sentence in bold.\n',
    );
  });
  test('notes and memory get plain words, and powers stay powers', () => {
    expect(withoutKeys('• A **unique key** for (a - b)**2 + (c - d)**2.')).toBe(
      '• A unique key for (a - b)**2 + (c - d)**2.',
    );
  });
});

test('a hyphen or a space that only looks like one becomes an ordinary one', () => {
  expect(typed('• It is exactly\u2011once, 5\u202fkg or 10\u00a0%.\u200b\n', 'answer')).toBe(
    '• It is exactly-once, 5 kg or 10 %.\n',
  );
  expect(typed('```js\nconst a\u00a0= b\u2011c;\n```\n', 'code')).toBe(
    '```js\nconst a = b-c;\n```\n',
  );
  expect(typed('5\u202fkg', 'raw')).toBe('5\u202fkg');
});

test('only what comes before the first words can be the thinking of a model', () => {
  const code = '```python\nif "<think>" in text:\n    text = text.split("</think>")[1]\n```\n';
  expect(typed(code, 'code')).toBe(code);
  expect(typed('\n<think>hm\nwell</think>• Yes.\n', 'answer')).toBe('• Yes.\n');
  expect(typed('<thin air>', 'raw')).toBe('<thin air>');
});

test('what was read off a screen is not changed at all', () => {
  const screen = '## Task\nWrite `f(a)` so that **a**2 = $x$ and \\frac{1}{2}\n- one\n';
  expect(typed(screen, 'raw')).toBe(screen);
  expect(typed('<think>hm</think>Two Sum', 'raw')).toBe('Two Sum');
});
