import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { asksAboutCode } from './question-kinds';
import { memoryBudget, sessionMemoryText } from './session-memory';

const turn = (n) => ({
  question: `Question number ${n}?`,
  answer: `• Answer number ${n}. `.repeat(20),
});
const turns = (count) => Array.from({ length: count }, (_, i) => turn(i + 1));
const solution = (n) =>
  `PROBLEM ON SCREEN:\nproblem ${n}\n\nSOLUTION GIVEN:\n${`line of code ${n}\n`.repeat(150)}`;

describe('session memory sized to the key', () => {
  test('with no limit everything is sent, solutions first and newest flagged', () => {
    const text = sessionMemoryText([solution(1), solution(2)], turns(6));
    assert.match(text, /CODING SOLUTION 1 of 2 ---/);
    assert.match(text, /CODING SOLUTION 2 of 2 \(MOST RECENT/);
    assert.match(text, /EARLIER QUESTIONS[\s\S]*1\. Asked: Question number 1\?/);
    assert.match(text, /MOST RECENT QUESTIONS AND ANSWERS:[\s\S]*Question number 6\?/);
    assert.ok(text.indexOf('CODING SOLUTION 1') < text.indexOf('EARLIER QUESTIONS'));
  });

  test('a limit is respected, and the older solution is the first thing left out', () => {
    const whole = sessionMemoryText([solution(1), solution(2)], turns(6));
    const fitted = sessionMemoryText([solution(1), solution(2)], turns(6), whole.length - 500);
    assert.ok(fitted.length <= whole.length - 500);
    assert.doesNotMatch(fitted, /CODING SOLUTION 1 of 2/);
    assert.match(fitted, /CODING SOLUTION 2 of 2 \(MOST RECENT/);
    assert.match(fitted, /EARLIER QUESTIONS/);
    assert.match(fitted, /Question number 6\?/);
  });

  test('when very little fits, the latest answer is still sent', () => {
    const fitted = sessionMemoryText([solution(1)], turns(6), 300);
    assert.match(fitted, /Question number 6\?/);
    assert.doesNotMatch(fitted, /Question number 5\?|CODING SOLUTION|EARLIER QUESTIONS/);
  });

  test('a question about the code always carries the newest code, whatever else is left out', () => {
    for (const room of [300, 1_500, 4_000]) {
      const fitted = sessionMemoryText([solution(1), solution(2)], turns(6), room, true);
      assert.match(fitted, /CODING SOLUTION 2 of 2 \(MOST RECENT[\s\S]*line of code 2/);
      assert.match(fitted, /Question number 6\?/);
      assert.doesNotMatch(fitted, /CODING SOLUTION 1 of 2/);
    }
    assert.equal(
      sessionMemoryText([solution(1)], turns(2), Infinity, true),
      sessionMemoryText([solution(1)], turns(2)),
    );
    for (const turn of [
      'Why this approach?',
      'What is the time complexity?',
      'Can you explain line 4?',
    ])
      assert.ok(asksAboutCode(turn));
    assert.ok(!asksAboutCode('Where do you see yourself in five years?'));
  });

  test('an empty session is an empty string', () => {
    assert.equal(sessionMemoryText([], [], 2000), '');
  });

  test('a roomy or unknown key is never held back; a small one is, more so when nearly used up', () => {
    assert.equal(memoryBudget(undefined), undefined);
    assert.equal(memoryBudget({ limit: 200_000, available: 1_000 }), undefined);
    const full = memoryBudget({ limit: 8_000, available: 8_000 });
    const low = memoryBudget({ limit: 8_000, available: 3_000 });
    assert.ok(full.chars > low.chars);
    assert.ok(full.chars < 8_000 * 3.5 * 0.5);
    assert.ok(memoryBudget({ limit: 8_000, available: 0 }).chars >= 1_500);
  });
});

describe('sharing a small key', () => {
  test('a profile that rides along leaves less room for the memory', () => {
    const key = { limit: 12_000, available: 12_000 };
    assert.equal(memoryBudget(key).chars - memoryBudget(key, 5_000).chars, 5_000);
    assert.ok(memoryBudget({ limit: 8_000, available: 100 }, 6_000).chars >= 1_500);
  });
});
