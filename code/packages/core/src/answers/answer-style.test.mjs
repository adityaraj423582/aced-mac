import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { parseAnswerLength } from '../contracts';
import { closingHints, pointCount } from './hints';
import { parseWords, wordsNote } from './word-list';

describe('words to hear right', () => {
  test('one per line or separated by commas, tidied, each once', () => {
    assert.deepEqual(
      parseWords('Kubernetes, kubernetes;  Priya   Nair\n- SAP\n2. Northwind\n\n,,', [
        'Northwind',
        'Contoso',
      ]),
      ['Kubernetes', 'Priya Nair', 'SAP', 'Northwind', 'Contoso'],
    );
    assert.deepEqual(parseWords("C++, C#, O'Neill, R&D, 3M, Société Générale"), [
      'C++',
      'C#',
      "O'Neill",
      'R&D',
      '3M',
      'Société Générale',
    ]);
  });

  test('numbers, marks and single letters are not words', () => {
    assert.deepEqual(parseWords('12, 3.5, -, a, <b>, "quoted", {x1}'), ['quoted', 'x1']);
    assert.deepEqual(parseWords(''), []);
  });

  test('never more than the speech service accepts', () => {
    // Measured there: 99 of these, and 40 of the long ones, refuse the whole connection.
    const letters = (n) =>
      [...String(n + 1000)].map((d) => 'bcdfghjklm'[Number(d)] + 'aeiou'[Number(d) % 5]).join('');
    const list = (make) => parseWords(Array.from({ length: 300 }, (_, i) => make(i)).join('\n'));
    assert.equal(list((i) => letters(i)).length, 50);
    assert.ok(list((i) => `${letters(i)} Stoikov Calibration`).length <= 30);
    assert.ok(list((i) => `${letters(i)} नमस्ते दुनिया`).length <= 25);
    assert.ok(parseWords('x'.repeat(5000))[0].length <= 50);
  });

  test('a list of look-alikes is cut short: it can make the speech service return nothing', () => {
    assert.equal(
      parseWords(Array.from({ length: 40 }, (_, i) => `Filler Topic ${i}`).join('\n')).length,
      5,
    );
    assert.equal(parseWords(Array.from({ length: 40 }, (_, i) => `Term${i}`).join('\n')).length, 5);
    const mixed = parseWords(
      `${Array.from({ length: 40 }, (_, i) => `Topic ${i}`).join('\n')}\nKubernetes\nPriya Nair`,
    );
    assert.ok(mixed.includes('Kubernetes') && mixed.includes('Priya Nair'));
    // People with the same first name are not look-alikes.
    assert.equal(
      parseWords('Anna Novak, Anna Petrov, Anna Singh, Anna Okafor, Anna Tanaka, Anna Rossi')
        .length,
      6,
    );
  });

  test('the model is told them, and not to bring them up', () => {
    assert.equal(wordsNote([]), '');
    assert.match(wordsNote(['Northwind']), /Northwind\..*Do not bring them up/s);
  });
});

describe('how long answers are', () => {
  const simple = 'What is a mutex?';
  const deep = 'How would you design a rate limiter?';

  test('normal is as it always was', () => {
    assert.equal(pointCount(simple), pointCount(simple, 'normal'));
    assert.equal(pointCount(deep), 'exactly 5 points');
    assert.doesNotMatch(closingHints(simple).join(' '), /USER CHOSE/);
  });

  test('short is less and long is more, for every kind of question', () => {
    const first = (text) => Number(/\d+/.exec(text)[0]);
    assert.ok(first(pointCount(deep, 'short')) < 5 && first(pointCount(deep, 'long')) > 5);
    assert.match(pointCount('What is A? And what is B?', 'short'), /at most 3 in all/);
    assert.match(pointCount('What is A? And what is B?', 'long'), /at most 9 in all/);
    for (const length of ['short', 'long']) {
      assert.match(closingHints(simple, false, length).join(' '), /USER CHOSE THIS LENGTH/);
    }
  });

  test('code is never cut short', () => {
    assert.doesNotMatch(
      closingHints('Write a Python function to reverse a list.', false, 'short').join(' '),
      /LENGTH:/,
    );
  });

  test('anything unknown is normal', () => {
    for (const value of [undefined, null, '', 'huge', 3])
      assert.equal(parseAnswerLength(value), 'normal');
    assert.equal(parseAnswerLength('short'), 'short');
  });
});
