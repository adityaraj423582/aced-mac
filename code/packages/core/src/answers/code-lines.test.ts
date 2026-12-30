import { expect, test } from 'vitest';
import { FENCE, startsCode } from './code-lines';

test('sentences that begin like code stay sentences', () => {
  for (const line of [
    'From my experience, small changes ship faster.',
    'Let me start with the result.',
    'Import duties changed the price.',
    'With a queue, nothing is lost.',
    'Select the option that fits.',
    'Type safety helps here',
    'Return to the example.',
  ])
    expect(startsCode(line), line).toBe(false);
});
test('code in other languages is found where it begins', () => {
  for (const line of [
    'class Solution {',
    'public int maxProfit(int[] prices) {',
    'int best(vector<int>& nums) {',
    'function best(nums) {',
    'const best = (nums) => {',
    'func best(nums []int) int {',
    'import heapq',
    'from collections import Counter',
    '#include <vector>',
    'SELECT name FROM users',
    'WITH ranked AS (',
    'df = df.groupby("city").sum()',
    'return best',
  ])
    expect(startsCode(line), line).toBe(true);
});
test('the marks round code, with and without a language', () => {
  for (const line of ['```', '```python', '  ``` c++', '````', '```js title="a"'])
    expect(FENCE.test(line), line).toBe(true);
  for (const line of ['a ```', '```x = `y` ```', '``']) expect(FENCE.test(line), line).toBe(false);
});
