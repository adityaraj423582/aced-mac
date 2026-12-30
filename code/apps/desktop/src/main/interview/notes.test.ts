import { mkdtemp, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { Notes } from './notes';
test('notes allocate exclusively above gaps, preserve ordering, and do not touch unrelated files', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aced-notes-test-'));
  await writeFile(path.join(directory, 'meeting 2.txt'), 'existing');
  await writeFile(path.join(directory, 'unrelated.txt'), 'keep');
  const error = vi.fn();
  const notes = new Notes(directory, error);
  expect(await readdir(directory)).toHaveLength(2);
  notes.append('Interviewer', 'First fragment');
  notes.append('Interviewer', 'Second fragment');
  notes.append('Answer complete', 'Response');
  await notes.flush();
  const content = await readFile(path.join(directory, 'meeting 3.txt'), 'utf8');
  expect(content.indexOf('First fragment')).toBeLessThan(content.indexOf('Second fragment'));
  expect(content.indexOf('Second fragment')).toBeLessThan(content.indexOf('Response'));
  await notes.export(path.join(directory, 'export.txt'));
  expect(await readFile(path.join(directory, 'export.txt'), 'utf8')).toBe(content);
  notes.newSession();
  notes.append('Interviewer', 'New interview');
  await notes.flush();
  expect(await readdir(directory)).toContain('meeting 4.txt');
  expect(error).not.toHaveBeenCalled();
  await notes.deleteAll();
  expect((await readdir(directory)).sort()).toEqual(['export.txt', 'unrelated.txt']);
});
test('the newest meeting is found, and its summary is saved beside it and deleted with it', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aced-notes-test-'));
  const empty = new Notes(directory, vi.fn());
  expect(await empty.latest()).toBeNull();
  await writeFile(path.join(directory, 'meeting 2.txt'), 'two');
  await writeFile(path.join(directory, 'meeting 10.txt'), 'ten');
  // After Aced was opened again: the newest on disk.
  const reopened = new Notes(directory, vi.fn());
  expect(await reopened.latest()).toEqual({
    file: path.join(directory, 'meeting 10.txt'),
    text: 'ten',
  });
  expect(reopened.hasLast).toBe(false);
  await reopened.export(path.join(directory, 'copy.md'));
  expect(await readFile(path.join(directory, 'copy.md'), 'utf8')).toBe('ten');
  await unlink(path.join(directory, 'copy.md'));
  reopened.append('Interviewer', 'Hello');
  const latest = (await reopened.latest())!;
  expect(path.basename(latest.file)).toBe('meeting 11.txt');
  expect(latest.text).toContain('Hello');
  expect(reopened.hasLast).toBe(true);
  expect(await reopened.saveSummary(latest.file, '  IN SHORT\n• Fine.  ')).toBe(
    'meeting 11 summary.txt',
  );
  const saved = await readFile(path.join(directory, 'meeting 11 summary.txt'), 'utf8');
  expect(saved).toMatch(/^Aced — summary of meeting 11\nWritten .+\n\nIN SHORT\n• Fine.\n$/);
  await reopened.deleteAll();
  expect(await readdir(directory)).toEqual([]);
  await expect(reopened.export(path.join(directory, 'none.txt'))).rejects.toThrow('No meeting');
});
