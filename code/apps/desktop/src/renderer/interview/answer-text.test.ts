import { expect, test } from 'vitest';
import { CORRECTED_NOTE, UNSUPPORTED_LINE } from '@aced/core';
import { blocksOf, changedLines, piecesOf, tokensOf } from './answer-text';

const types = (text: string, kind: Parameters<typeof blocksOf>[1]) =>
  blocksOf(text, kind).map((block) => block.type);

test('a spoken answer is a line to say first, and points after it', () => {
  const text = '• I give each payment its own key.\n• The key is saved with the result.\n';
  expect(blocksOf(text, 'answer')).toEqual([
    { type: 'first', text: 'I give each payment its own key.' },
    { type: 'point', text: 'The key is saved with the result.' },
  ]);
  // Only the mark of the next point has arrived.
  expect(types('• One line.\n•', 'answer')).toEqual(['first']);
  expect(types('', 'answer')).toEqual([]);
});

test('sentences that begin like code stay sentences', () => {
  expect(types('• I use a queue.\nFrom there, one worker takes each job.', 'answer')).toEqual([
    'first',
    'text',
  ]);
});

test('code asked for in a spoken answer becomes one block', () => {
  const text =
    '• I group by customer and keep the large ones.\nSELECT customer, SUM(total)\nFROM orders\n\nGROUP BY customer;\n• It runs in one pass.';
  expect(blocksOf(text, 'answer')).toEqual([
    { type: 'first', text: 'I group by customer and keep the large ones.' },
    {
      type: 'code',
      lines: ['SELECT customer, SUM(total)', 'FROM orders', '', 'GROUP BY customer;'],
    },
    { type: 'point', text: 'It runs in one pass.' },
  ]);
});

test('the answer to Code: how, the code, and what it costs', () => {
  const text =
    'Approach:\nKeep the lowest price so far.\nSell at the best gap.\n\ndef max_profit(prices):\n    low = float("inf")\n    best = 0\n\n    for p in prices:\n        low = min(low, p)\n    return best\n\nComplexity: O(n) time, O(1) space.';
  const blocks = blocksOf(text, 'code');
  expect(blocks.map((block) => block.type)).toEqual(['label', 'text', 'text', 'code', 'label']);
  const code = blocks[3]!;
  expect(code.type === 'code' && code.lines).toHaveLength(7);
  expect(blocks.at(-1)).toEqual({
    type: 'label',
    label: 'Complexity',
    text: 'O(n) time, O(1) space.',
  });
});

const SOLUTION = [
  'Problem: Two Sum',
  'Say: I keep every number in a map and look up its partner.',
  'Approach:',
  '• One pass, one lookup each.',
  '```python',
  'def two_sum(nums, target):',
  '    seen = {}',
  '',
  'Answer: not a label in here',
  '    return []',
  '```',
  'Complexity: O(n) time, O(n) space, one pass.',
  'Edge cases: no pair returns an empty list.',
].join('\n');

test('code between marks is code to the letter, and what to say comes before it', () => {
  const blocks = blocksOf(SOLUTION, 'code');
  expect(blocks.map((block) => block.type)).toEqual([
    'title',
    'first',
    'label',
    'point',
    'code',
    'label',
    'label',
  ]);
  expect(blocks[0]).toEqual({ type: 'title', text: 'Two Sum' });
  expect(blocks[4]).toEqual({
    type: 'code',
    lines: [
      'def two_sum(nums, target):',
      '    seen = {}',
      '',
      'Answer: not a label in here',
      '    return []',
    ],
  });
});
test('while a solution arrives nothing half there shows', () => {
  expect(types('Problem: ', 'code')).toEqual([]);
  expect(types('Problem: Two', 'code')).toEqual(['title']);
  expect(types('Problem: Two Sum\nSay: ', 'code')).toEqual(['title']);
  expect(types('Problem: Two Sum\nSay: I keep\n```python\n', 'code')).toEqual(['title', 'first']);
});
test('the result of a sum is the line to say, on its own line too', () => {
  expect(blocksOf('Problem: Two dice\nAnswer:\n1/6 (≈ 0.167)\nWorking:\n6/36', 'code')).toEqual([
    { type: 'title', text: 'Two dice' },
    { type: 'first', text: '1/6 (≈ 0.167)' },
    { type: 'label', label: 'Working', text: '' },
    { type: 'text', text: '6/36' },
  ]);
});
test('several problems on one screen each have their name', () => {
  expect(
    blocksOf('Problem: One\nAnswer: B\nWhy: x\nProblem: Two\nAnswer: C', 'code').map((block) => [
      block.type,
      'text' in block && block.text,
    ]),
  ).toEqual([
    ['title', 'One'],
    ['first', 'B'],
    ['label', 'x'],
    ['head', 'Two'],
    ['label', 'C'],
  ]);
});

test('what the second look found is told apart from what is said', () => {
  expect(
    blocksOf(
      `• Corrected: 17 times 23 is 391.\n• ${UNSUPPORTED_LINE}I led twelve people.`,
      'answer',
    ),
  ).toEqual([
    { type: 'first', text: '17 times 23 is 391.', mark: 'fixed' },
    { type: 'point', text: 'I led twelve people.', mark: 'doubt' },
  ]);
  const [title, note, first] = blocksOf(CORRECTED_NOTE + SOLUTION, 'code');
  expect(title?.type).toBe('title');
  expect(note).toMatchObject({ type: 'text', mark: 'fixed' });
  expect(first?.type).toBe('first');
});

test('of a corrected solution the lines that are new, changed or moved are found', () => {
  const before = ['def f(a):', '    seen[a] = 1', '    if a in seen:', '        return a', ''];
  const changed = (now: string[]) => [...changedLines(before, now)];
  expect(changed(before)).toEqual([]);
  expect(
    changed(['def f(a):', '    if a in seen:', '        return a', '    seen[a] = 1']),
  ).toEqual([3]);
  expect(
    changed(['def f(a):', '', '    seen[a] = 2', '    if a in seen:', '        return a']),
  ).toEqual([2]);
  expect([...changedLines([], ['x'])]).toEqual([0]);
});

test('a key word keeps its marks on each of its words, and arithmetic is none', () => {
  expect(piecesOf('I use **idempotency keys**, once.')).toEqual([
    'I',
    ' ',
    'use',
    ' ',
    '**idempotency**',
    ' ',
    '**keys**,',
    ' ',
    'once.',
  ]);
  expect(piecesOf('a**2 + b**2').join('|')).toBe('a**2| |+| |b**2');
  expect(piecesOf('I led [not in your resume: a team of forty people in Berlin] there.')).toContain(
    '[not in your resume: a team of forty people in Berlin]',
  );
  expect(piecesOf('At [your last company] I')).toEqual([
    'At',
    ' ',
    '[your last company]',
    ' ',
    'I',
  ]);
});

test('pseudo code is all code, and a summary has its headings', () => {
  expect(types('FUNCTION best\n  FOR EACH n\nRETURN sum', 'pseudocode')).toEqual(['code']);
  expect(blocksOf('IN SHORT\n• It went well.\n', 'summary')).toEqual([
    { type: 'head', text: 'In short' },
    { type: 'point', text: 'It went well.' },
  ]);
});

test('colours of code keep every character, in order', () => {
  for (const line of [
    'def best(nums):  # keep the best',
    '    return "a // b" if n > 0 else None',
    'SELECT COUNT(*) FROM orders WHERE total > 1_000;',
    'for (int i = 0; i < n; ++i) { sum += p[i]; } // add',
    "const s = 'not closed",
  ])
    expect(
      tokensOf(line)
        .map(([, text]) => text)
        .join(''),
    ).toBe(line);
  expect(tokensOf('def best(nums):')).toEqual([
    ['kw', 'def'],
    ['', ' '],
    ['fn', 'best'],
    ['', '(nums):'],
  ]);
  // Everyday words are only marked where they lead.
  expect(tokensOf('left = right').every(([kind]) => kind === '')).toBe(true);
  expect(tokensOf('LEFT JOIN').at(0)).toEqual(['kw', 'LEFT']);
});
