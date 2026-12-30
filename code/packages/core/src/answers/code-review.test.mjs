import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { correctedAnswer } from './code-review';

const DRAFT = `Approach:
Keep the best sum ending here and the best so far.

def best(nums):
    cur = top = 0
    for n in nums:
        cur = max(n, cur + n)
        top = max(top, cur)
    return top

Complexity: O(n) time, O(1) space.`;
const FIXED = DRAFT.replace('cur = top = 0', 'cur = top = nums[0]').replace(
  'in nums:',
  'in nums[1:]:',
);

describe('the second check in Code mode', () => {
  test("any wording of 'it is right' leaves the solution on screen", () => {
    for (const reply of [
      'CORRECT',
      '**CORRECT**',
      'The draft is correct.',
      'CORRECT\n\nNo changes needed.',
      'CORRECT - traced on all inputs',
      `CORRECT\n\n${DRAFT}`,
      `The draft is correct:\n\n${DRAFT.replace('Keep', 'Hold')}`,
      '',
    ]) {
      assert.equal(correctedAnswer(DRAFT, reply), null, JSON.stringify(reply.slice(0, 40)));
    }
  });

  test('the same answer spaced differently is not a correction', () => {
    assert.equal(correctedAnswer(DRAFT, DRAFT.replace(/\n\n/g, '\n') + '\n'), null);
  });

  test('a line that moves into a loop or out of it is one', () => {
    const answer = (code) => `Problem: Best\n\`\`\`python\n${code}\n\`\`\`\nCheck: ok`;
    const right =
      'def best(nums):\n    top = nums[0]\n    for n in nums:\n        top = max(top, n)\n    return top';
    const wrong = right.replace('    return', '        return');
    assert.equal(correctedAnswer(answer(wrong), answer(right)), answer(right));
    for (const same of [
      right.replace(/^/gm, '    '),
      right.replaceAll('    ', '  '),
      right.replaceAll('    ', '\t'),
      right.replace('    for', '\n    for'),
    ])
      assert.equal(correctedAnswer(answer(right), answer(same)), null, same);
  });

  test('a remark or a fragment never replaces a whole solution', () => {
    assert.equal(
      correctedAnswer(DRAFT, 'It fails when every value is negative; start from nums[0].'),
      null,
    );
    assert.equal(correctedAnswer(DRAFT, 'Approach:\nStart from nums[0].'), null);
  });

  test('a real correction replaces it, without the sentence in front', () => {
    assert.equal(correctedAnswer(DRAFT, FIXED), FIXED);
    assert.equal(
      correctedAnswer(DRAFT, `The draft is incorrect for all-negative input.\n\n${FIXED}`),
      FIXED,
    );
    assert.equal(correctedAnswer(DRAFT, `The draft is not correct.\n${FIXED}`), FIXED);
    assert.equal(
      correctedAnswer('Answer: 3/28\nWorking: 3 of 28.', 'Answer: 5/28\nWorking: 5 of 28.'),
      'Answer: 5/28\nWorking: 5 of 28.',
    );
  });
});
