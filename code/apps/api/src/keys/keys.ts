import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { detectVendor, VENDOR_IDS, VENDORS, type Vendor } from '@aced/core/ai';

/**
 * The service's own keys: one of Deepgram, which hears for everybody, one for the answers of each
 * plan, and a backup for both. The owner's dashboard saves them, sealed, and the server opens them.
 * Both use this file.
 */
export const PLANS = ['trial', 'starter', 'pro'] as const;
export type Plan = (typeof PLANS)[number];
/** The keys that write answers: one for each plan, and the backup behind all of them. */
export const ANSWERING = [...PLANS, 'backup'] as const;
export type Answering = (typeof ANSWERING)[number];

/** Whose keys may answer when a plan's own cannot. The trial never runs up the bill of a paid plan. */
const HELPERS: Record<Plan, Plan[]> = {
  trial: [],
  starter: ['pro', 'trial'],
  pro: ['starter', 'trial'],
};

/** Where they are kept, and where the server notes since when it has worked with them. */
export const KEYS_DOC = 'config/keys';
export const KEYS_IN_USE_DOC = 'config/keysInUse';

const keyText = z.string().regex(/^\S{8,400}$/);
const planKey = z
  .object({
    key: keyText,
    /** Only for a key whose shape does not say whose it is. */
    company: z.enum(VENDOR_IDS).optional(),
    /** The address of a company that is not on our list. */
    url: z
      .string()
      .regex(/^https:\/\/[^\s?#@]+$/)
      .optional(),
    /** The model that answers for the plan. Absent: the best one the key can reach. */
    model: z.string().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((entry, issues) => {
    const id = companyOf(entry);
    // Never tried with one company after another: that would hand the key to all of them.
    if (!id) issues.addIssue({ code: 'custom', message: 'The key does not say whose it is' });
    if (id === 'custom' && !(entry.url && entry.model))
      issues.addIssue({ code: 'custom', message: 'An own address needs a model as well' });
  });
export type PlanKey = z.infer<typeof planKey>;

const speechKey = z
  .object({
    key: keyText,
    /** Deepgram counts what is heard by project. */
    project: z
      .string()
      .regex(/^[\w-]{1,80}$/)
      .optional(),
  })
  .strict();
export type SpeechKey = z.infer<typeof speechKey>;

export const savedKeys = z
  .object({
    deepgram: speechKey.optional(),
    /** Hears when the first one cannot, such as when nothing is left on its account. */
    deepgramBackup: speechKey.optional(),
    trial: planKey.optional(),
    starter: planKey.optional(),
    pro: planKey.optional(),
    /** Answers for any plan whose own key cannot. */
    backup: planKey.optional(),
  })
  .strict();
export type SavedKeys = z.infer<typeof savedKeys>;

type Origin = { key: string; company?: Vendor['id'] | undefined; url?: string | undefined };
const companyOf = (entry: Origin) =>
  entry.company ?? (entry.url ? ('custom' as const) : detectVendor(entry.key));

export function vendorOf(entry: Origin): Vendor {
  const id = companyOf(entry);
  if (!id) throw new Error('The key does not say whose it is');
  return VENDORS[id];
}

/**
 * The keys that may answer for a plan: its own, or else the one that helps it, then the backup, which
 * is there for the day when a whole company is out of order, then the others.
 */
export function keysFor(saved: SavedKeys, plan: Plan): { from: Answering; entry: PlanKey }[] {
  const [first, ...others] = [plan, ...HELPERS[plan]].filter((name) => saved[name]);
  const found: { from: Answering; entry: PlanKey }[] = [];
  for (const from of [first, 'backup' as const, ...others]) {
    const entry = from && saved[from];
    if (entry && !found.some((other) => other.entry.key === entry.key)) found.push({ from, entry });
  }
  return found;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;
function sealingKey(secret: string): Uint8Array {
  if (secret.length < 32) throw new Error('The secret that seals the keys is missing');
  return new Uint8Array(hkdfSync('sha256', secret, '', 'aced-keys-v1', 32));
}

/** The keys as they are kept: nobody can read or change them without the secret. */
export function sealKeys(keys: SavedKeys, secret: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', sealingKey(secret), iv);
  const body = [cipher.update(JSON.stringify(savedKeys.parse(keys)), 'utf8'), cipher.final()];
  return Buffer.concat([iv, cipher.getAuthTag(), ...body]).toString('base64');
}

export function openKeys(sealed: string, secret: string): SavedKeys {
  const bytes = Buffer.from(sealed, 'base64');
  const body = IV_BYTES + TAG_BYTES;
  const decipher = createDecipheriv(
    'aes-256-gcm',
    sealingKey(secret),
    bytes.subarray(0, IV_BYTES),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAuthTag(bytes.subarray(IV_BYTES, body));
  const text = Buffer.concat([decipher.update(bytes.subarray(body)), decipher.final()]);
  return savedKeys.parse(JSON.parse(text.toString('utf8')));
}
