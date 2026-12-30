import { mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { Diagnostics } from './diagnostics';

test('concurrent diagnostic writes rotate to exactly one bounded previous file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'aced-log-'));
  const log = new Diagnostics(path.join(dir, 'diagnostics.log'), 300);
  for (let i = 0; i < 40; i++) log.write('test', { i });
  await log.flush();
  expect((await readdir(dir)).sort()).toEqual(['diagnostics.log', 'diagnostics.log.1']);
  for (const file of await readdir(dir))
    expect((await stat(path.join(dir, file))).size).toBeLessThanOrEqual(300);
  expect(await readFile(path.join(dir, 'diagnostics.log'), 'utf8')).toContain('"i":39');
});
