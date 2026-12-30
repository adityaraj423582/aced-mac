import type {
  AiSlot,
  AiSlotEntry,
  AiSlotStatus,
  KeyField,
  KeyFieldResult,
  KeysSaveRequest,
  KeysSaveResult,
  KeysStatus,
} from '@aced/core';
import type { SavedAi, Vault } from '../storage/vault';
import {
  checkAiKey,
  checkDeepgramKey,
  detectVendor,
  isVendorId,
  looksLikeDeepgram,
  resetHealth,
  VENDOR_IDS,
  VENDORS,
  type VendorId,
} from '@aced/core/ai';

const hint = (key: string): string => (key.length >= 8 ? `…${key.slice(-4)}` : '');
const bad = (message: string): KeyFieldResult => ({ verdict: 'invalid', message });

/**
 * Cleans a pasted key: trims whitespace and quotes, and drops a "NAME=" or "Bearer " prefix in
 * case a whole line was pasted. Keys never contain spaces, so any inner whitespace (a line break
 * picked up by the copy) is removed too.
 */
export function cleanKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let value = raw.trim().replace(/^(export\s+)?[A-Z][A-Z0-9_]*\s*=\s*/, '');
  value = value.replace(/^Bearer\s+/i, '').replace(/^["'`]+|["'`;,]+$/g, '');
  return value.replace(/\s+/g, '');
}

/** Accepts an https address (or this computer's own), without credentials or query. */
export function cleanBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    if (url.username || url.password) return null;
    return (url.origin + url.pathname).replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  } catch {
    return null;
  }
}

const sameServer = (a: string, b = '') =>
  URL.canParse(b) && new URL(a).origin === new URL(b).origin;

/** What the interface may show about the saved keys. */
export function keysStatus(vault: Vault): KeysStatus {
  const saved = vault.keys();
  const slot = (name: AiSlot): AiSlotStatus => {
    const current = saved[name];
    if (!current)
      return {
        set: false,
        hint: '',
        vendor: 'auto',
        label: '',
        model: '',
        using: '',
        models: [],
        canSee: false,
        baseUrl: '',
      };
    return {
      set: true,
      hint: hint(current.key),
      vendor: current.vendor,
      label: VENDORS[current.vendor].label,
      model: current.model ?? '',
      using: current.model ?? current.models.answer[0] ?? '',
      models: current.all.length > 0 ? current.all : current.models.answer,
      canSee: current.models.vision.length > 0,
      baseUrl: current.baseUrl ?? '',
    };
  };
  return {
    deepgram: { set: !!saved.deepgram, hint: hint(saved.deepgram) },
    main: slot('main'),
    backup: slot('backup'),
    vendors: VENDOR_IDS.map((id) => ({
      id,
      label: VENDORS[id].label,
      keyPage: VENDORS[id].keyPage,
    })),
  };
}

type SlotOutcome = { result: KeyFieldResult; saved?: SavedAi };

async function checkSlot(
  current: SavedAi | null,
  entry: AiSlotEntry,
): Promise<SlotOutcome | undefined> {
  const pasted = cleanKey(entry.key);
  const key = pasted || current?.key || '';
  const asked = isVendorId(entry.vendor) ? entry.vendor : null;
  const model = entry.model !== undefined ? entry.model.trim() : pasted ? '' : current?.model;
  const unchanged =
    current !== null &&
    (!pasted || pasted === current.key) &&
    (asked === null || asked === current.vendor) &&
    (model ?? '') === (current.model ?? '') &&
    (entry.baseUrl === undefined || entry.baseUrl.trim() === (current.baseUrl ?? ''));
  if (!key || unchanged) return undefined;

  if (looksLikeDeepgram(key)) return { result: bad('This is a Deepgram key') };
  // A newly pasted key is recognised afresh; only editing the model keeps the known company.
  const vendorId: VendorId | null =
    asked ?? (pasted ? detectVendor(pasted) : (current?.vendor ?? null));
  if (!vendorId) return { result: bad('Choose the company, then Save') };
  const vendor = VENDORS[vendorId];

  let baseUrl = vendor.baseUrl;
  if (vendorId === 'custom') {
    const given = cleanBaseUrl(entry.baseUrl ?? current?.baseUrl);
    if (!given) return { result: bad('Enter the https:// address') };
    baseUrl = given;
  }
  // A saved key is shown to nobody but the company it belongs to, or its own server.
  if (!pasted && current && vendorId !== current.vendor)
    return { result: bad('Paste the key of this company too') };
  if (!pasted && vendorId === 'custom' && !sameServer(baseUrl, current?.baseUrl))
    return { result: bad('Paste the key for this address too') };
  const check = await checkAiKey(vendor, key, baseUrl, model || undefined);
  const result = { verdict: check.verdict, message: check.message };
  if (check.verdict === 'invalid') return { result };
  return {
    result,
    saved: {
      vendor: vendorId,
      key,
      ...(vendorId === 'custom' ? { baseUrl } : {}),
      ...(model ? { model } : {}),
      models: check.models,
      all: check.all,
    },
  };
}

async function checkSpeech(
  raw: unknown,
  deepgramApi: string,
): Promise<{ result: KeyFieldResult; saved?: string } | undefined> {
  const key = cleanKey(raw);
  if (!key) return undefined;
  if (detectVendor(key)) return { result: bad('This is an AI key') };
  const result = await checkDeepgramKey(key, deepgramApi);
  return result.verdict === 'invalid' ? { result } : { result, saved: key };
}

/**
 * Checks everything entered with the company it belongs to, saves what works, and reports each
 * outcome. A rejected key is not saved, so a bad paste can never replace a working one.
 */
export async function saveKeys(
  vault: Vault,
  request: KeysSaveRequest,
  deepgramApi?: string,
): Promise<KeysSaveResult> {
  if (!vault.available())
    throw new Error('OS encryption is unavailable. Unlock your account before saving keys.');
  const current = vault.keys();
  const [main, backup, speech] = await Promise.all([
    request.main ? checkSlot(current.main, request.main) : undefined,
    request.backup ? checkSlot(current.backup, request.backup) : undefined,
    checkSpeech(request.deepgram, deepgramApi ?? 'https://api.deepgram.com'),
  ]);
  const results: KeysSaveResult = {
    ...(main ? { main: main.result } : {}),
    ...(backup ? { backup: backup.result } : {}),
    ...(speech ? { deepgram: speech.result } : {}),
  };
  if (!main?.saved && !backup?.saved && !speech?.saved) return results;
  await vault.setKeys((keys) => ({
    deepgram: speech?.saved ?? keys.deepgram,
    main: main?.saved ?? keys.main,
    backup: backup?.saved ?? keys.backup,
  }));
  resetHealth();
  const after = vault.keys();
  if (backup?.saved && after.main?.key === after.backup?.key)
    results.backup = {
      verdict: 'unverified',
      message: 'Saved · same as the main key, so it cannot back it up',
    };
  return results;
}

export async function removeKey(vault: Vault, field: KeyField) {
  await vault.setKeys((keys) => ({
    ...keys,
    [field]: field === 'deepgram' ? '' : null,
  }));
  resetHealth();
}
