import { serverRules } from '../server-rules.mjs';

/**
 * Made-up keys for tests: Groq answers in the trial, and Claude in the plans that are paid for. The
 * first account that hears has as many calls open as it may have, so the app has to go to the other.
 */
export const KEYS_SECRET = 'emulator-only-keys-secret-fixture-not-for-live';
export const KEYS = {
  deepgram: { key: 'emulator-full-deepgram-fixture', project: 'stand-in-project' },
  deepgramBackup: { key: 'emulator-second-deepgram-fixture', project: 'second-project' },
  trial: { key: 'gsk_emulator_fixture' },
  starter: { key: 'sk-ant-emulator-fixture' },
  pro: { key: 'sk-ant-emulator-fixture' },
  backup: { key: 'sk-ant-emulator-backup-fixture' },
};
/** Saves them the way the dashboard does. */
export async function seedKeys(db, keys = KEYS) {
  const { KEYS_DOC, sealKeys } = await serverRules();
  await db.doc(KEYS_DOC).set({ sealed: sealKeys(keys, KEYS_SECRET), savedAt: Date.now() });
}
