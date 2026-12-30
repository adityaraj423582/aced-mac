import { ApiError } from '../interviews/lease';
import type { SavedKeys, SpeechKey } from './keys';

/** The accounts of Deepgram that hear for ACED: the one for all plans, and the one behind it. */
export const EARS = ['main', 'backup'] as const;
export type Ear = (typeof EARS)[number];

/** A pass with which an app may talk to Deepgram for a short time. */
export interface Pass {
  token: string;
  expiresIn: number;
  account: Ear;
}

/** Half a second of silence as a sound file: 8,000 samples a second, two bytes each. */
const SILENCE = (() => {
  const rate = 8_000;
  const bytes = rate;
  const file = Buffer.alloc(44 + bytes);
  file.write('RIFF', 0, 'latin1');
  file.writeUInt32LE(36 + bytes, 4);
  file.write('WAVEfmt ', 8, 'latin1');
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36, 'latin1');
  file.writeUInt32LE(bytes, 40);
  return file;
})();
const LOOK_LIMIT_MS = 3_000;

/**
 * Whether an account can hear now. A key that may only give out passes cannot see what is left on
 * its account, and Deepgram does not say that it gives no pass when nothing is. What it does say is
 * that it hears nothing more then: so it gets half a second of silence, for less than a hundredth of
 * a cent.
 */
export async function canHear(
  base: string,
  key: string,
): Promise<'works' | 'refused' | 'empty' | 'unreachable'> {
  let status = 0;
  try {
    const response = await fetch(`${base}/v1/listen?model=nova-3`, {
      method: 'POST',
      headers: { Authorization: `Token ${key}`, 'Content-Type': 'audio/wav' },
      body: SILENCE,
      signal: AbortSignal.timeout(LOOK_LIMIT_MS),
    });
    status = response.status;
    await response.arrayBuffer();
  } catch {
    // Without a reply nothing is known. If it was cut off, its beginning says enough.
  }
  if (status === 402) return 'empty';
  if (status === 401 || status === 403) return 'refused';
  // A complaint about the sound is none about the account.
  return status === 200 || status === 400 ? 'works' : 'unreachable';
}

/** So long the last look at an account is trusted, which is also how soon new credit is noticed. */
const LOOK_AGAIN_MS = 300_000;
/** After no reply it is asked again sooner, but not by every app that is waiting for a pass. */
const NO_REPLY_MS = 30_000;
/** The app waits ten seconds for a pass, and there may be two accounts to ask. */
const GRANT_LIMIT_MS = { alone: 8_000, first: 4_000 };

interface Account {
  name: Ear;
  key: string;
}
interface Look {
  until: number;
  asked: Promise<boolean>;
  can?: boolean;
}

/** Gives out the passes, and goes over to the backup while the first account cannot hear. */
export class Hearing {
  private looks = new Map<string, Look>();

  constructor(
    private saved: () => Promise<SavedKeys>,
    private base: string,
    private trouble: (told: { account: Ear; why: string }) => void = () => {},
  ) {}

  private async accounts(): Promise<Account[]> {
    const { deepgram, deepgramBackup } = await this.saved();
    const accounts: Account[] = [];
    const add = (name: Ear, entry?: SpeechKey) => {
      if (entry && accounts[0]?.key !== entry.key) accounts.push({ name, key: entry.key });
    };
    add('main', deepgram);
    add('backup', deepgramBackup);
    return accounts;
  }

  private known({ key }: Account): Look | undefined {
    const look = this.looks.get(key);
    return look && Date.now() < look.until ? look : undefined;
  }

  private can(account: Account): Promise<boolean> {
    const known = this.known(account);
    if (known) return known.asked;
    const look: Look = { until: Date.now() + LOOK_AGAIN_MS, asked: Promise.resolve(true) };
    look.asked = canHear(this.base, account.key).then((hears) => {
      look.can = hears === 'works' || hears === 'unreachable';
      // No reply says nothing about the account.
      if (hears === 'unreachable') look.until = Date.now() + NO_REPLY_MS;
      if (!look.can) this.trouble({ account: account.name, why: hears });
      return look.can;
    });
    this.looks.set(account.key, look);
    return look.asked;
  }

  private async grant({ name, key }: Account, limitMs: number): Promise<Pass | undefined> {
    let why = 'no reply';
    try {
      const response = await fetch(`${this.base}/v1/auth/grant`, {
        method: 'POST',
        headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl_seconds: 60 }),
        signal: AbortSignal.timeout(limitMs),
      });
      why = `no pass (HTTP ${response.status})`;
      const data = (await response.json()) as { access_token?: unknown; expires_in?: number };
      if (response.ok && typeof data.access_token === 'string')
        return { token: data.access_token, expiresIn: data.expires_in ?? 60, account: name };
    } catch {
      // Told below.
    }
    this.trouble({ account: name, why });
    return undefined;
  }

  /** Whether anybody can be heard: without that no interview should begin, for it would be lost. */
  async able(): Promise<boolean> {
    for (const account of await this.accounts()) if (await this.can(account)) return true;
    return false;
  }

  /** Looks at the first account before anybody waits for a pass, if there is one behind it. */
  async ready(): Promise<void> {
    const [first, second] = await this.accounts();
    if (first && second) await this.can(first);
  }

  /**
   * A pass of the first account that can hear. `refused` is the one that turned the app away with its
   * last pass, which it may do for reasons only it knows, such as too many calls at once.
   */
  async pass(refused?: Ear): Promise<Pass> {
    const accounts = await this.accounts();
    const several = accounts.length > 1;
    const turned = several ? accounts.find(({ name }) => name === refused) : undefined;
    if (turned) {
      // What was known of it is old, and the others should not run into the same.
      this.looks.delete(turned.key);
      void this.can(turned);
    }
    const last = (account: Account) =>
      account === turned ? 2 : this.known(account)?.can === false ? 1 : 0;
    let unsure: Pass | undefined;
    for (const account of accounts.sort((a, b) => last(a) - last(b))) {
      const [pass, can] = await Promise.all([
        this.grant(account, several ? GRANT_LIMIT_MS.first : GRANT_LIMIT_MS.alone),
        several ? this.can(account) : true,
      ]);
      if (pass && can) return pass;
      unsure ??= pass;
    }
    // Better one that may be turned away than none.
    if (unsure) return unsure;
    throw new ApiError(502, 'ACED cannot hear the call right now. Try again in a while.');
  }
}
