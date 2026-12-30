import { beforeEach, expect, test, vi } from 'vitest';
import { replaceFile } from './replace-file';

const rename = vi.hoisted(() => vi.fn<(from: string, to: string) => Promise<void>>());
vi.mock('node:fs/promises', () => ({ rename }));
const refused = (code: string) => Object.assign(new Error(`${code}: rename`), { code });

beforeEach(() => {
  vi.useFakeTimers();
  rename.mockReset();
});

test('a file that a scanner holds for a moment is replaced once it is free', async () => {
  rename.mockRejectedValueOnce(refused('EPERM')).mockRejectedValueOnce(refused('EBUSY'));
  rename.mockResolvedValue();
  const done = replaceFile('vault.enc.tmp', 'vault.enc');
  await vi.advanceTimersByTimeAsync(70);
  await done;
  expect(rename.mock.calls).toEqual(Array(3).fill(['vault.enc.tmp', 'vault.enc']));
});
test('one that stays held is reported after a second and a half, and anything else at once', async () => {
  rename.mockRejectedValue(refused('EPERM'));
  const held = expect(replaceFile('a', 'b')).rejects.toThrow('EPERM');
  await vi.advanceTimersByTimeAsync(1_570);
  await held;
  expect(rename).toHaveBeenCalledTimes(7);
  rename.mockReset().mockRejectedValue(refused('ENOSPC'));
  await expect(replaceFile('a', 'b')).rejects.toThrow('ENOSPC');
  expect(rename).toHaveBeenCalledTimes(1);
});
