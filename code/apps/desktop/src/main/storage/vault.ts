import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DIM_LEVELS,
  profileSchema,
  languageSchema,
  parseAnswerLength,
  type AiSlot,
  type AnswerLength,
  type Language,
  type Profile,
  type AuthCredentials,
  type Mode,
} from '@aced/core';
import { isVendorId, VENDORS, type AiAccount, type VendorId } from '@aced/core/ai';
import { replaceFile } from './replace-file';

export interface Encryption {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}
/** One saved AI key with the models that were proven to work with it. */
export interface SavedAi {
  vendor: VendorId;
  key: string;
  /** Only for "custom". */
  baseUrl?: string;
  /** Model the user picked; absent = chosen automatically. */
  model?: string;
  models: AiAccount['models'];
  /** Every chat model the key can reach. */
  all: string[];
}
export interface SavedKeys {
  deepgram: string;
  main: SavedAi | null;
  backup: SavedAi | null;
}
interface Stored {
  auth: AuthCredentials | null;
  mode: Mode;
  keys: SavedKeys;
  profile: Profile | null;
  language: Language;
  answerLength: AnswerLength;
  /** Names and terms, as the user typed them. */
  words: string;
  dimLevel: number;
  setupDone: boolean;
  /** The account that paid for interviews with own keys, so that they need no connection to ACED. */
  ownKeysPaidBy: string | null;
}

const DEFAULT_DIM_LEVEL = 5;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const validDim = (level: unknown): level is number =>
  Number.isInteger(level) && (level as number) >= 1 && (level as number) <= DIM_LEVELS;

function savedAi(value: unknown): SavedAi | null {
  const slot = value as Partial<SavedAi> | null | undefined;
  if (!slot || !isVendorId(slot.vendor) || typeof slot.key !== 'string' || !slot.key) return null;
  return {
    vendor: slot.vendor,
    key: slot.key,
    ...(typeof slot.baseUrl === 'string' ? { baseUrl: slot.baseUrl } : {}),
    ...(typeof slot.model === 'string' && slot.model ? { model: slot.model } : {}),
    models: {
      answer: strings(slot.models?.answer),
      fast: strings(slot.models?.fast),
      vision: strings(slot.models?.vision),
    },
    all: strings(slot.all),
  };
}

/** A key saved by the first version of the app, which knew only Groq, Mistral and Deepgram. */
function earlierKey(vendor: 'groq' | 'mistral', key: unknown): SavedAi | null {
  if (typeof key !== 'string' || !key) return null;
  return { vendor, key, models: { ...VENDORS[vendor].fallback }, all: [] };
}

function savedKeys(value: unknown): SavedKeys {
  const raw = (value ?? {}) as Record<string, unknown>;
  const deepgram = typeof raw.deepgram === 'string' ? raw.deepgram : '';
  if (!('groq' in raw) && !('mistral' in raw))
    return { deepgram, main: savedAi(raw.main), backup: savedAi(raw.backup) };
  const earlier = [earlierKey('groq', raw.groq), earlierKey('mistral', raw.mistral)].filter(
    (slot) => slot !== null,
  );
  return { deepgram, main: earlier[0] ?? null, backup: earlier[1] ?? null };
}

export class Vault {
  private data: Stored = {
    keys: { deepgram: '', main: null, backup: null },
    profile: null,
    language: 'en',
    answerLength: 'normal',
    words: '',
    auth: null,
    mode: 'byok',
    dimLevel: DEFAULT_DIM_LEVEL,
    setupDone: false,
    ownKeysPaidBy: null,
  };
  private writes: Promise<void> = Promise.resolve();
  constructor(
    private directory: string,
    private encryption: Encryption,
  ) {}
  available() {
    return this.encryption.isEncryptionAvailable();
  }
  async load() {
    let bytes: Buffer;
    try {
      bytes = await readFile(path.join(this.directory, 'vault.enc'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('Cannot read local encrypted settings.');
    }
    if (!this.available())
      throw new Error('OS encryption is unavailable. Unlock your account and restart.');
    try {
      const parsed = JSON.parse(this.encryption.decryptString(bytes)) as Stored;
      this.data = {
        auth:
          parsed.auth &&
          typeof parsed.auth.refreshToken === 'string' &&
          typeof parsed.auth.idToken === 'string' &&
          typeof parsed.auth.uid === 'string' &&
          typeof parsed.auth.email === 'string' &&
          Number.isFinite(parsed.auth.expiresAt)
            ? parsed.auth
            : null,
        mode: parsed.mode === 'managed' ? 'managed' : 'byok',
        keys: savedKeys(parsed.keys),
        profile: parsed.profile ? profileSchema.parse(parsed.profile) : null,
        language: languageSchema.parse(parsed.language),
        answerLength: parseAnswerLength(parsed.answerLength),
        words: typeof parsed.words === 'string' ? parsed.words.slice(0, 3000) : '',
        dimLevel: validDim(parsed.dimLevel) ? parsed.dimLevel : DEFAULT_DIM_LEVEL,
        // Someone who set themselves up before there was a guided setup does not need it.
        setupDone:
          typeof parsed.setupDone === 'boolean' ? parsed.setupDone : parsed.profile != null,
        ownKeysPaidBy: typeof parsed.ownKeysPaidBy === 'string' ? parsed.ownKeysPaidBy : null,
      };
    } catch {
      throw new Error(
        'Encrypted settings could not be opened. Restore them with the original OS account.',
      );
    }
  }
  keys(): SavedKeys {
    return this.data.keys;
  }
  /** The AI keys in the order to use them. */
  accounts(): AiAccount[] {
    const accounts: AiAccount[] = [];
    for (const slot of ['main', 'backup'] as AiSlot[]) {
      const saved = this.data.keys[slot];
      if (!saved) continue;
      const vendor = VENDORS[saved.vendor];
      const answer = saved.model
        ? [saved.model, ...saved.models.answer.filter((model) => model !== saved.model)]
        : saved.models.answer;
      accounts.push({
        slot,
        vendor,
        key: saved.key,
        baseUrl: (saved.baseUrl || vendor.baseUrl).replace(/\/+$/, ''),
        models: { ...saved.models, answer },
      });
    }
    return accounts;
  }
  setKeys(change: (current: SavedKeys) => SavedKeys) {
    return this.update((current) => ({ ...current, keys: change(current.keys) }));
  }
  auth() {
    return this.data.auth;
  }
  setAuth(auth: AuthCredentials | null) {
    return this.update((current) => ({ ...current, auth }));
  }
  mode() {
    return this.data.mode;
  }
  setMode(mode: Mode) {
    return this.update((current) => ({ ...current, mode }));
  }
  profile() {
    return this.data.profile;
  }
  language() {
    return this.data.language;
  }
  setupDone() {
    return this.data.setupDone;
  }
  finishSetup() {
    return this.update((current) => ({ ...current, setupDone: true }));
  }
  ownKeysPaidBy() {
    return this.data.ownKeysPaidBy;
  }
  setOwnKeysPaidBy(ownKeysPaidBy: string | null) {
    return this.update((current) => ({ ...current, ownKeysPaidBy }));
  }
  dimLevel() {
    return this.data.dimLevel;
  }
  setDimLevel(dimLevel: unknown) {
    if (!validDim(dimLevel)) throw new Error('Invalid dim level.');
    return this.update((current) => ({ ...current, dimLevel }));
  }
  private update(change: (current: Stored) => Stored) {
    const result = this.writes.then(async () => {
      if (!this.available())
        throw new Error('OS encryption is unavailable. No settings were saved.');
      const next = change(this.data);
      const encrypted = this.encryption.encryptString(JSON.stringify(next));
      await mkdir(this.directory, { recursive: true });
      const file = path.join(this.directory, 'vault.enc');
      await writeFile(`${file}.tmp`, encrypted, { mode: 0o600 });
      await replaceFile(`${file}.tmp`, file);
      this.data = next;
    });
    this.writes = result.catch(() => {});
    return result;
  }
  setProfile(profile: Profile) {
    return this.update((current) => ({ ...current, profile: profileSchema.parse(profile) }));
  }
  setLanguage(language: Language) {
    return this.update((current) => ({ ...current, language }));
  }
  answerLength() {
    return this.data.answerLength;
  }
  setAnswerLength(answerLength: AnswerLength) {
    return this.update((current) => ({ ...current, answerLength }));
  }
  words() {
    return this.data.words;
  }
  setWords(words: string) {
    return this.update((current) => ({ ...current, words }));
  }
  flush() {
    return this.writes;
  }
}
