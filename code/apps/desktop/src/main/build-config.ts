import { app } from 'electron';
import type { ManagedConfig } from './account/managed-auth';

/** Written into the bundle by scripts/build.mjs, so that an installed app needs no environment. */
declare const ACED_BUILD: { apiBase: string; firebaseApiKey: string };

/**
 * The Managed service this copy talks to, or null when there is none (BYOK only).
 *
 * An installed app uses only what it was built with: environment variables on the user's computer
 * must not be able to point their sign-in somewhere else.
 */
export function managedConfig(): ManagedConfig | null {
  if (app.isPackaged) return checked(ACED_BUILD.apiBase, ACED_BUILD.firebaseApiKey);
  if (process.env.ACED_MANAGED_EMULATOR === '1')
    return {
      base: 'http://127.0.0.1:5001/demo-aced/us-east4',
      apiKey: 'demo-key',
      emulator: true,
    };
  return checked(
    process.env.ACED_API_BASE || ACED_BUILD.apiBase,
    process.env.ACED_FIREBASE_API_KEY || ACED_BUILD.firebaseApiKey,
  );
}

function checked(base: string, apiKey: string): ManagedConfig | null {
  if (!base) return null;
  const url = new URL(base);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !apiKey
  )
    throw new Error('Invalid Managed service configuration.');
  return { base: base.replace(/\/$/, ''), apiKey, emulator: false };
}

/** A stand-in for Deepgram, for the automated checks. Never in an installed app. */
export function testDeepgram(): string | undefined {
  const url = process.env.ACED_TEST_DEEPGRAM;
  return !app.isPackaged && url && /^http:\/\/127\.0\.0\.1:\d+$/.test(url) ? url : undefined;
}
