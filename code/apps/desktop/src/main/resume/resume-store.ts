import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ImportedResume, ResumeFile, ResumeLook, ResumePage } from '@aced/core';
import type { ReadResume } from './resume';
import { replaceFile } from '../storage/replace-file';
import type { Encryption } from '../storage/vault';

/** A picture is no larger than this on a side: the format itself ends there. */
const MOST_SIDE = 16_383;
const MOST_BYTES = 20 * 1024 * 1024;
/** So long a last drawing may hold up the end of the app. */
const LAST_WAIT_MS = 3_000;

const side = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) > 0 && (value as number) <= MOST_SIDE;
const word = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
const picture = (value: unknown): value is Uint8Array =>
  value instanceof Uint8Array &&
  value.length <= MOST_BYTES &&
  word(value, 0) === 'RIFF' &&
  word(value, 8) === 'WEBP';

/** Of a file that is not to be seen, there is this to say. */
export const UNSEEN: ResumeLook = { page: null, pages: 0, pictures: 0 };
/** How a resume's file looks, or nothing if a single thing about it is not as it should be. */
export function lookFrom(value: unknown): ResumeLook {
  const { page, pages, pictures } = (value ?? {}) as Partial<ResumeLook>;
  if (!page || !side(page.width) || !side(page.height) || !picture(page.image)) return UNSEEN;
  if (!Number.isInteger(pages) || pages! < 1) return UNSEEN;
  return {
    page: { width: page.width, height: page.height, image: page.image },
    pages: pages!,
    // One kept by an earlier version says nothing of it.
    pictures: Number.isInteger(pictures) ? Math.max(0, pictures!) : 0,
  };
}

/** A file, drawn or being drawn. */
interface Shown {
  resume: ImportedResume;
  look: Promise<ResumeLook>;
}
const whole = async ({ resume, look }: Shown): Promise<ResumeFile> => ({
  ...resume,
  ...(await look),
});

/**
 * The file a resume came from, kept as a picture of its first page so that it can be shown just as it
 * is. It lies beside the settings, encrypted like them, and never leaves this computer. The file on
 * the user's disk is only read once.
 */
export class ResumeStore {
  private kept: Shown | null = null;
  private chosen: Shown | null = null;
  private drawing = new AbortController();
  private writes: Promise<void> = Promise.resolve();
  private file: string;

  constructor(
    private directory: string,
    private encryption: Encryption,
    private draw: (file: ReadResume, signal: AbortSignal) => Promise<ResumeLook>,
    private report: (event: string, data: Record<string, unknown>) => void = () => {},
  ) {
    this.file = path.join(directory, 'resume.enc');
  }

  /** A page that cannot be opened is no reason not to start: the words are in the vault. */
  async load() {
    try {
      const saved: unknown = JSON.parse(this.encryption.decryptString(await readFile(this.file)));
      const { id, name, text, cut, page, pages, pictures } = saved as Record<string, unknown>;
      if (typeof id !== 'string' || typeof name !== 'string' || typeof text !== 'string') return;
      const drawn = page as (ResumePage & { image: string }) | null;
      const look = lookFrom({
        page: drawn && { ...drawn, image: new Uint8Array(Buffer.from(drawn.image, 'base64')) },
        pages,
        pictures,
      });
      this.kept = { resume: { id, name, text, cut: cut === true }, look: Promise.resolve(look) };
    } catch {
      this.kept = null;
    }
  }

  /** The file kept with the interview, for the window to know it by. */
  get current() {
    return this.kept && { id: this.kept.resume.id, name: this.kept.resume.name };
  }

  /** The user chose a file. It is drawn while they go on; one chosen before is let go. */
  choose(file: ReadResume): ImportedResume {
    if (this.chosen !== this.kept) this.drawing.abort();
    this.drawing = new AbortController();
    const look = this.draw(file, this.drawing.signal).catch(() => UNSEEN);
    const resume = { id: randomUUID(), name: file.name, text: file.text, cut: file.cut };
    this.chosen = { resume, look };
    return resume;
  }

  async get(id: unknown): Promise<ResumeFile | null> {
    const shown = [this.chosen, this.kept].find((file) => file?.resume.id === id);
    return shown ? whole(shown) : null;
  }

  /**
   * The interview was saved, with its resume shown from this file or from none. What was kept before
   * goes first, so that no page is ever kept with a resume that is not its own. The new one may still
   * be being drawn: it is written once it is there.
   */
  async keep(id: unknown) {
    if (this.kept?.resume.id === id) return;
    const next = this.chosen?.resume.id === id ? this.chosen : null;
    this.kept = next;
    const removed = this.writes.then(() => rm(this.file, { force: true }));
    this.writes = removed
      .then(() => (next ? this.write(next) : undefined))
      .catch(() => this.report('resume-not-kept', {}));
    await removed;
  }

  private async write(shown: Shown) {
    const file = await whole(shown);
    // Another one was saved meanwhile.
    if (this.kept !== shown) return;
    const page = file.page && {
      ...file.page,
      image: Buffer.from(file.page.image).toString('base64'),
    };
    const encrypted = this.encryption.encryptString(JSON.stringify({ ...file, page }));
    await mkdir(this.directory, { recursive: true });
    await writeFile(`${this.file}.tmp`, encrypted, { mode: 0o600 });
    await replaceFile(`${this.file}.tmp`, this.file);
  }

  /** The app is closing: what is being kept is finished, unless its drawing takes too long. */
  async flush() {
    let timer: NodeJS.Timeout | undefined;
    const enough = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, LAST_WAIT_MS);
    });
    await Promise.race([this.writes, enough]);
    clearTimeout(timer);
  }
}
