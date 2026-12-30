import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import type { ResumeLook } from '@aced/core';
import type { ReadResume } from './resume';
import { lookFrom, ResumeStore, UNSEEN } from './resume-store';

const scramble = (bytes: Buffer) => Buffer.from(bytes.map((byte) => byte ^ 0xa5));
const encryption = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => scramble(Buffer.from(value)),
  decryptString: (value: Buffer) => scramble(value).toString(),
};
const folder = () => mkdtemp(path.join(os.tmpdir(), 'aced-resume-store-'));
const page = (mark: number) => ({
  width: 1700,
  height: 2404,
  image: new Uint8Array([...Buffer.from('RIFF....WEBP'), mark]),
});
const look = (mark: number): ResumeLook => ({ page: page(mark), pages: 2, pictures: 1 });
const read = (name: string, text = 'Amina Yusuf, Lagos'): ReadResume => ({
  name,
  text,
  cut: false,
  kind: 'pdf',
  bytes: Buffer.from('%PDF'),
});
/** Draws a file once it is told to. */
function pen() {
  const asked: { signal: AbortSignal; done: (look: ResumeLook) => void }[] = [];
  const draw = (_file: ReadResume, signal: AbortSignal) =>
    new Promise<ResumeLook>((done) => asked.push({ signal, done }));
  return { asked, draw };
}

test('a resume is kept with its page, encrypted, and is there again after a restart', async () => {
  const directory = await folder();
  const store = new ResumeStore(directory, encryption, async () => look(1));
  await store.load();
  expect(store.current).toBeNull();
  const chosen = store.choose(read('cv.pdf'));
  expect(chosen).toEqual({
    id: expect.any(String),
    name: 'cv.pdf',
    text: 'Amina Yusuf, Lagos',
    cut: false,
  });
  // Choosing keeps nothing yet: that is what saving does.
  expect(await readdir(directory)).toEqual([]);
  await store.keep(chosen.id);
  await store.flush();
  expect(await readdir(directory)).toEqual(['resume.enc']);
  expect((await readFile(path.join(directory, 'resume.enc'))).includes('Amina')).toBe(false);

  const again = new ResumeStore(directory, encryption, async () => UNSEEN);
  await again.load();
  expect(again.current).toEqual({ id: chosen.id, name: 'cv.pdf' });
  expect(await again.get(chosen.id)).toEqual({ ...chosen, ...look(1) });
  expect(await again.get('another')).toBeNull();
});

test('a resume saved without a file leaves nothing of the one before', async () => {
  const directory = await folder();
  const store = new ResumeStore(directory, encryption, async () => look(1));
  const { id } = store.choose(read('cv.pdf'));
  await store.keep(id);
  await store.flush();
  // The same one again changes nothing.
  await store.keep(id);
  await store.flush();
  expect(await readdir(directory)).toEqual(['resume.enc']);
  await store.keep(null);
  expect(await readdir(directory)).toEqual([]);
  expect(store.current).toBeNull();
});

test('saved before it is drawn, its page is kept once it is, never with the wrong words', async () => {
  const directory = await folder();
  const { asked, draw } = pen();
  const store = new ResumeStore(directory, encryption, draw);
  const old = store.choose(read('old.pdf'));
  asked[0]!.done(look(1));
  await store.keep(old.id);
  await store.flush();

  const next = store.choose(read('new.pdf'));
  await store.keep(next.id);
  // The old page is gone at once. The new one is still on its way.
  expect(await readdir(directory)).toEqual([]);
  expect(store.current?.name).toBe('new.pdf');
  asked[1]!.done(look(2));
  await store.flush();
  const again = new ResumeStore(directory, encryption, draw);
  await again.load();
  expect((await again.get(next.id))?.page).toEqual(page(2));
});

test('a file that is replaced before it was saved is drawn no further', async () => {
  const { asked, draw } = pen();
  const store = new ResumeStore(await folder(), encryption, draw);
  const first = store.choose(read('first.pdf'));
  const second = store.choose(read('second.pdf'));
  expect(asked.map(({ signal }) => signal.aborted)).toEqual([true, false]);
  expect(await store.get(first.id)).toBeNull();
  // One that was saved is, whatever is chosen after it.
  await store.keep(second.id);
  store.choose(read('third.pdf'));
  expect(asked[1]!.signal.aborted).toBe(false);
  asked[1]!.done(look(2));
  expect((await store.get(second.id))?.page).toEqual(page(2));
});

test('without its page a resume still has its words, and a broken file is no reason not to start', async () => {
  const directory = await folder();
  const store = new ResumeStore(directory, encryption, async () => {
    throw new Error('locked');
  });
  const { id } = store.choose(read('locked.pdf'));
  expect(await store.get(id)).toMatchObject({ name: 'locked.pdf', page: null });
  await store.keep(id);
  await store.flush();
  const after = new ResumeStore(directory, encryption, async () => UNSEEN);
  await after.load();
  expect(await after.get(id)).toMatchObject({ name: 'locked.pdf', page: null });
  for (const bytes of [
    'not encrypted',
    encryption.encryptString('{"id":1}'),
    encryption.encryptString('{"id":"1","name":"cv.pdf","text":"x","page":{"image":7}}'),
  ]) {
    await writeFile(path.join(directory, 'resume.enc'), bytes);
    const again = new ResumeStore(directory, encryption, async () => UNSEEN);
    await again.load();
    expect(again.current).toBeNull();
  }
});

test('when the disk refuses the page, the words are saved all the same', async () => {
  const directory = await folder();
  // Where the file is written first there is a folder already.
  await mkdir(path.join(directory, 'resume.enc.tmp'));
  const said: string[] = [];
  const store = new ResumeStore(
    directory,
    encryption,
    async () => look(1),
    (event) => said.push(event),
  );
  const { id } = store.choose(read('cv.pdf'));
  await store.keep(id);
  await store.flush();
  expect(said).toEqual(['resume-not-kept']);
  expect((await store.get(id))?.page).toEqual(page(1));
});

test('only a picture of a page is taken for one', () => {
  expect(lookFrom(look(1))).toEqual(look(1));
  // One kept by an earlier version, which did not count the pages that are pictures.
  expect(lookFrom({ page: { ...page(1), extra: 'x' }, pages: 1, more: 'x' })).toEqual({
    page: page(1),
    pages: 1,
    pictures: 0,
  });
  for (const wrong of [
    null,
    'page',
    [page(1)],
    { page: null, pages: 1 },
    { page: page(1), pages: 0 },
    { page: page(1), pages: '2' },
    { page: page(1) },
    { page: { ...page(1), width: 0 }, pages: 1 },
    { page: { ...page(1), height: 20_000 }, pages: 1 },
    { page: { ...page(1), width: 10.5 }, pages: 1 },
    { page: { ...page(1), image: new Uint8Array(Buffer.from('<svg onload="x()">')) }, pages: 1 },
    { page: { ...page(1), image: 'RIFF....WEBP' }, pages: 1 },
  ])
    expect(lookFrom(wrong)).toEqual(UNSEEN);
});
