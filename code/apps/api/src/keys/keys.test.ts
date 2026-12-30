import type { Firestore } from 'firebase-admin/firestore';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  keysFor,
  openKeys,
  savedKeys,
  sealKeys,
  vendorOf,
  type Plan,
  type SavedKeys,
} from './keys';
import { KeyStore } from './store';

const SECRET = 'a-secret-that-is-only-for-this-test-file';
const GROQ = 'gsk_0123456789abcdef';
const ROUTER = 'sk-or-v1-0123456789abcdef';
const UNKNOWN = '0123456789abcdef0123';

test('a key says whose it is, or has to come with its company', () => {
  expect(vendorOf({ key: GROQ }).id).toBe('groq');
  expect(vendorOf({ key: ROUTER }).id).toBe('openrouter');
  expect(vendorOf({ key: UNKNOWN, company: 'mistral' }).id).toBe('mistral');
  const accepts = (trial: unknown) => savedKeys.safeParse({ trial }).success;
  expect(accepts({ key: GROQ })).toBe(true);
  expect(accepts({ key: UNKNOWN })).toBe(false);
  expect(accepts({ key: UNKNOWN, company: 'mistral', model: 'mistral-large' })).toBe(true);
  // An address of its own has to be safe, and to say which model answers there.
  expect(accepts({ key: UNKNOWN, url: 'https://example.test/v1' })).toBe(false);
  expect(accepts({ key: UNKNOWN, url: 'http://example.test/v1', model: 'm' })).toBe(false);
  expect(accepts({ key: UNKNOWN, url: 'https://example.test/v1', model: 'm' })).toBe(true);
  expect(accepts({ key: GROQ, plans: ['pro'] })).toBe(false);
  expect(accepts({ key: `${GROQ} ` })).toBe(false);
});

test('whose keys may answer for a plan', () => {
  const [trial, starter, pro] = ['a', 'b', 'c'].map((end) => ({ key: GROQ + end }));
  const saved = { trial, starter, pro } as SavedKeys;
  const who = (keys: SavedKeys, plan: Plan) => keysFor(keys, plan).map(({ from }) => from);
  expect(keysFor(saved, 'trial')).toEqual([{ from: 'trial', entry: trial }]);
  expect(who(saved, 'starter')).toEqual(['starter', 'pro', 'trial']);
  expect(who(saved, 'pro')).toEqual(['pro', 'starter', 'trial']);
  expect(who({ ...saved, starter: pro! }, 'pro')).toEqual(['pro', 'trial']);
  expect(who({}, 'pro')).toEqual([]);
  // The backup comes right after the one that answers, for the trial as well.
  const safe = { ...saved, backup: { key: ROUTER } };
  expect(who(safe, 'trial')).toEqual(['trial', 'backup']);
  expect(who(safe, 'starter')).toEqual(['starter', 'backup', 'pro', 'trial']);
  expect(who({ pro: pro!, backup: { key: ROUTER } }, 'starter')).toEqual(['pro', 'backup']);
  expect(who({ backup: { key: ROUTER } }, 'trial')).toEqual(['backup']);
  // The same key once more is no backup.
  expect(who({ ...saved, backup: trial! }, 'trial')).toEqual(['trial']);
});

test('what an earlier dashboard saved can still be read, and the backups are kept with it', () => {
  const before = { deepgram: { key: 'dg-0123456789', project: 'p-1' }, trial: { key: GROQ } };
  expect(openKeys(sealKeys(before, SECRET), SECRET)).toEqual(before);
  const now = { ...before, deepgramBackup: { key: 'dg-9876543210' }, backup: { key: ROUTER } };
  expect(openKeys(sealKeys(now, SECRET), SECRET)).toEqual(now);
});

test('sealed, the keys can only be read and changed with the secret', () => {
  const keys = { deepgram: { key: 'dg-0123456789', project: 'p-1' }, pro: { key: ROUTER } };
  const sealed = sealKeys(keys, SECRET);
  expect(sealed).not.toContain(ROUTER);
  expect(Buffer.from(sealed, 'base64').toString('latin1')).not.toContain('0123456789');
  expect(openKeys(sealed, SECRET)).toEqual(keys);
  expect(sealKeys(keys, SECRET)).not.toBe(sealed);
  expect(() => openKeys(sealed, `${SECRET}.`)).toThrow();
  const changed = Buffer.from(sealed, 'base64');
  changed[changed.length - 1]! ^= 1;
  expect(() => openKeys(changed.toString('base64'), SECRET)).toThrow();
  expect(() => openKeys(sealed.slice(0, 20), SECRET)).toThrow();
  expect(() => sealKeys(keys, '')).toThrow('secret');
});

/** Two documents, as much of a database as the store needs. */
function database() {
  const docs: Record<string, Record<string, unknown> | undefined> = {};
  const state = { reads: 0, fail: false, hang: false };
  const db = {
    doc: (path: string) => ({
      path,
      set: async (value: Record<string, unknown>) => void (docs[path] = value),
    }),
    getAll: async (...refs: { path: string }[]) => {
      state.reads += 1;
      if (state.hang) await new Promise(() => {});
      if (state.fail) throw new Error('unavailable');
      return refs.map(({ path }) => ({ exists: !!docs[path], data: () => docs[path] }));
    },
  };
  const save = (keys: SavedKeys, savedAt: number, secret = SECRET) =>
    (docs['config/keys'] = { sealed: sealKeys(keys, secret), savedAt });
  return { db: db as unknown as Firestore, docs, state, save };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test('what is saved reaches a running server within a minute, and it says so', async () => {
  const { db, docs, state, save } = database();
  const store = new KeyStore(db, () => SECRET);
  expect(await store.read()).toEqual({});
  save({ trial: { key: GROQ } }, 1);
  vi.advanceTimersByTime(5_000);
  expect(await store.read()).toEqual({ trial: { key: GROQ } });
  expect(docs['config/keysInUse']).toMatchObject({ savedAt: 1 });
  // Several questions at once look once, and not again for a minute.
  const before = state.reads;
  save({ trial: { key: ROUTER } }, 2);
  vi.advanceTimersByTime(59_000);
  expect((await store.read()).trial?.key).toBe(GROQ);
  vi.advanceTimersByTime(1_000);
  const all = await Promise.all([store.read(), store.read(), store.read()]);
  expect(all.map(({ trial }) => trial?.key)).toEqual([ROUTER, ROUTER, ROUTER]);
  expect(state.reads - before).toBe(1);
  expect(docs['config/keysInUse']).toMatchObject({ savedAt: 2 });
});

test('keys that are known go on answering while the database does not', async () => {
  const { db, state, save } = database();
  const store = new KeyStore(db, () => SECRET);
  save({ trial: { key: GROQ } }, 1);
  await store.read();
  state.fail = true;
  vi.advanceTimersByTime(60_000);
  expect((await store.read()).trial?.key).toBe(GROQ);
  const { reads } = state;
  await store.read();
  expect(state.reads).toBe(reads);
  // Saved with another secret, they cannot be opened: the old ones stay.
  state.fail = false;
  save({ trial: { key: ROUTER } }, 2, `${SECRET} but another one`);
  vi.advanceTimersByTime(10_000);
  expect((await store.read()).trial?.key).toBe(GROQ);
  // Nobody waits long for a database that says nothing.
  state.hang = true;
  vi.advanceTimersByTime(10_000);
  const waiting = store.read();
  await vi.advanceTimersByTimeAsync(1_500);
  expect((await waiting).trial?.key).toBe(GROQ);
  // Without any keys the failure is told.
  state.hang = false;
  state.fail = true;
  await expect(new KeyStore(db, () => SECRET).read()).rejects.toThrow('unavailable');
});
