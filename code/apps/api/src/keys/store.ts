import type { Firestore } from 'firebase-admin/firestore';
import { warn } from 'firebase-functions/logger';
import { getAll } from '../firestore';
import { KEYS_DOC, KEYS_IN_USE_DOC, openKeys, type SavedKeys } from './keys';

/** What the owner saves reaches every instance within this time. */
const FRESH_MS = 60_000;
/** Without any keys there is nothing to lose by looking again soon. */
const EMPTY_MS = 5_000;
/** An answer waits no longer than this to hear whether something has changed. */
const WAIT_MS = 1_500;
/** After a failed look, the keys that are known do for this long. */
const RETRY_MS = 10_000;

/** The keys the owner saved last, read again every minute. */
export class KeyStore {
  private known: { keys: SavedKeys; until: number } | undefined;
  private reading: Promise<SavedKeys> | undefined;

  constructor(
    private db: Firestore,
    private secret: () => string,
  ) {}

  read = async (): Promise<SavedKeys> => {
    const { known } = this;
    if (known && Date.now() < known.until) return known.keys;
    this.reading ??= this.look().finally(() => (this.reading = undefined));
    if (!known) return this.reading;
    // Keys that worked a minute ago are better than no answer.
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<SavedKeys>((resolve) => {
      timer = setTimeout(() => {
        known.until = Date.now() + RETRY_MS;
        resolve(known.keys);
      }, WAIT_MS);
    });
    const looked = this.reading.catch((error: unknown) => {
      known.until = Date.now() + RETRY_MS;
      warn('keys-unreadable', { reason: error instanceof Error ? error.name : 'unknown' });
      return known.keys;
    });
    return Promise.race([looked, late]).finally(() => clearTimeout(timer));
  };

  private async look(): Promise<SavedKeys> {
    const [saved, used] = await getAll(
      this.db,
      this.db.doc(KEYS_DOC),
      this.db.doc(KEYS_IN_USE_DOC),
    );
    const { sealed, savedAt } = saved.data() ?? {};
    const keys = typeof sealed === 'string' ? openKeys(sealed, this.secret()) : {};
    this.known = { keys, until: Date.now() + (saved.exists ? FRESH_MS : EMPTY_MS) };
    // The dashboard shows since when what was saved has been in use.
    if (typeof savedAt === 'number' && used.data()?.savedAt !== savedAt)
      this.db
        .doc(KEYS_IN_USE_DOC)
        .set({ savedAt, at: Date.now() })
        .catch(() => {});
    return keys;
  }
}
