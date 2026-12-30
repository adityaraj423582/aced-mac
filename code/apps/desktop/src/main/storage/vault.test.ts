import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { keysStatus } from '../ai/keys';
import { VENDORS } from '@aced/core/ai';
import { Vault, type SavedAi } from './vault';

const scramble = (bytes: Buffer) => Buffer.from(bytes.map((byte) => byte ^ 0xa5));
const encryption = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => scramble(Buffer.from(value)),
  decryptString: (value: Buffer) => scramble(value).toString(),
};
const folder = () => mkdtemp(path.join(os.tmpdir(), 'aced-vault-test-'));
const ai = (key: string, over: Partial<SavedAi> = {}): SavedAi => ({
  vendor: 'openai',
  key,
  models: { answer: ['m1', 'm2'], fast: ['f1'], vision: ['v1'] },
  all: ['m1', 'm2', 'm3'],
  ...over,
});

test('serializes concurrent saves without losing keys, never exposes them, supports deletion', async () => {
  const directory = await folder();
  const vault = new Vault(directory, encryption);
  const key = 'synthetic-key-for-test-only';
  await Promise.all([
    vault.setKeys((keys) => ({ ...keys, main: ai(key) })),
    vault.setKeys((keys) => ({ ...keys, deepgram: 'another-synthetic-test-key' })),
  ]);
  const status = keysStatus(vault);
  expect(status.main).toMatchObject({ set: true, vendor: 'openai', using: 'm1', canSee: true });
  expect(status.deepgram.set).toBe(true);
  expect(status.backup.set).toBe(false);
  expect(JSON.stringify(status)).not.toContain(key);
  const raw = await readFile(path.join(directory, 'vault.enc'));
  expect(raw.includes(Buffer.from(key))).toBe(false);
  const restored = new Vault(directory, encryption);
  await restored.load();
  expect(restored.accounts()).toMatchObject([{ slot: 'main', key, models: { vision: ['v1'] } }]);
  await restored.setKeys((keys) => ({ ...keys, main: null }));
  const deleted = new Vault(directory, encryption);
  await deleted.load();
  expect(deleted.accounts()).toEqual([]);
  expect(deleted.keys().deepgram).toBeTruthy();
});
test('the model the user chose answers first, and the backup comes after the main key', async () => {
  const vault = new Vault(await folder(), encryption);
  await vault.setKeys(() => ({
    deepgram: '',
    main: ai('key-main-synthetic', { model: 'm2' }),
    backup: ai('key-backup-synthetic', {
      vendor: 'custom',
      baseUrl: 'https://models.example.test/v1/',
    }),
  }));
  const [main, backup] = vault.accounts();
  expect(main?.models.answer).toEqual(['m2', 'm1']);
  expect(main?.baseUrl).toBe(VENDORS.openai.baseUrl);
  expect(backup).toMatchObject({ slot: 'backup', baseUrl: 'https://models.example.test/v1' });
});
test('keys saved by the first version become the main and backup keys', async () => {
  const directory = await folder();
  const earlier = {
    auth: null,
    mode: 'byok',
    profile: null,
    language: 'multi',
    keys: { groq: 'gsk_synthetic', deepgram: 'dg_synthetic', mistral: 'mistral_synthetic' },
  };
  await writeFile(
    path.join(directory, 'vault.enc'),
    encryption.encryptString(JSON.stringify(earlier)),
  );
  const vault = new Vault(directory, encryption);
  await vault.load();
  expect(vault.accounts().map(({ slot, key, vendor }) => [slot, key, vendor.id])).toEqual([
    ['main', 'gsk_synthetic', 'groq'],
    ['backup', 'mistral_synthetic', 'mistral'],
  ]);
  expect(vault.keys().deepgram).toBe('dg_synthetic');
  expect(vault.language()).toBe('multi');
  // Once saved again it is in the new form, and stays that way.
  await vault.setKeys((keys) => ({ ...keys, main: null }));
  const again = new Vault(directory, encryption);
  await again.load();
  expect(again.accounts().map(({ slot }) => slot)).toEqual(['backup']);
});
test('the guided setup is for new users, and is finished once', async () => {
  const directory = await folder();
  const fresh = new Vault(directory, encryption);
  await fresh.load();
  expect(fresh.setupDone()).toBe(false);
  // Saving a profile during setup does not end it.
  await fresh.setProfile({
    resume: 'Data engineer at Northwind, Kafka platform.',
    role: 'Data Engineer',
    company: 'Contoso',
  });
  const during = new Vault(directory, encryption);
  await during.load();
  expect(during.setupDone()).toBe(false);
  await during.finishSetup();
  const after = new Vault(directory, encryption);
  await after.load();
  expect(after.setupDone()).toBe(true);
  // Saved by a version that had no guided setup: a profile means they have set themselves up.
  const earlier = await folder();
  const stored = JSON.parse(
    encryption.decryptString(await readFile(path.join(directory, 'vault.enc'))),
  ) as Record<string, unknown>;
  delete stored.setupDone;
  await writeFile(
    path.join(earlier, 'vault.enc'),
    encryption.encryptString(JSON.stringify(stored)),
  );
  const existing = new Vault(earlier, encryption);
  await existing.load();
  expect(existing.setupDone()).toBe(true);
});
test('a damaged or unknown key entry is dropped, not trusted', async () => {
  const directory = await folder();
  const stored = {
    auth: null,
    mode: 'byok',
    profile: null,
    language: 'en',
    dimLevel: 99,
    keys: {
      deepgram: 7,
      main: { vendor: 'nobody', key: 'x' },
      backup: { vendor: 'groq', key: '' },
    },
  };
  await writeFile(
    path.join(directory, 'vault.enc'),
    encryption.encryptString(JSON.stringify(stored)),
  );
  const vault = new Vault(directory, encryption);
  await vault.load();
  expect(vault.keys()).toEqual({ deepgram: '', main: null, backup: null });
  expect(vault.dimLevel()).toBe(5);
  expect(() => vault.setDimLevel(0)).toThrow('Invalid');
});
test('who paid for interviews with own keys is kept, so that they need no connection', async () => {
  const directory = await folder();
  const vault = new Vault(directory, encryption);
  await vault.load();
  expect(vault.ownKeysPaidBy()).toBeNull();
  await vault.setOwnKeysPaidBy('synthetic-uid');
  const again = new Vault(directory, encryption);
  await again.load();
  expect(again.ownKeysPaidBy()).toBe('synthetic-uid');
  await again.setOwnKeysPaidBy(null);
  const refunded = new Vault(directory, encryption);
  await refunded.load();
  expect(refunded.ownKeysPaidBy()).toBeNull();
});
test('fails closed when OS encryption is unavailable', async () => {
  const vault = new Vault(await folder(), { ...encryption, isEncryptionAvailable: () => false });
  await expect(
    vault.setKeys((keys) => ({ ...keys, deepgram: 'synthetic-key-for-test-only' })),
  ).rejects.toThrow('unavailable');
  expect(vault.keys().deepgram).toBe('');
});
test('the answer length and the names are kept, and an older vault has neither', async () => {
  const directory = await folder();
  const vault = new Vault(directory, encryption);
  await vault.load();
  expect([vault.answerLength(), vault.words()]).toEqual(['normal', '']);
  await vault.setAnswerLength('long');
  await vault.setWords('Priya\nKubernetes');
  const again = new Vault(directory, encryption);
  await again.load();
  expect([again.answerLength(), again.words()]).toEqual(['long', 'Priya\nKubernetes']);
  const stored = JSON.parse(
    encryption.decryptString(await readFile(path.join(directory, 'vault.enc'))),
  ) as Record<string, unknown>;
  stored.answerLength = 'huge';
  stored.words = 42;
  await writeFile(
    path.join(directory, 'vault.enc'),
    encryption.encryptString(JSON.stringify(stored)),
  );
  const odd = new Vault(directory, encryption);
  await odd.load();
  expect([odd.answerLength(), odd.words()]).toEqual(['normal', '']);
});
