import {
  appendFile,
  copyFile,
  mkdir,
  readdir,
  readFile,
  writeFile,
  unlink,
} from 'node:fs/promises';
import path from 'node:path';
import { summaryFileName } from '@aced/core';

export class Notes {
  private file: string | null = null;
  private tail: Promise<void> = Promise.resolve();
  constructor(
    private directory: string,
    private onError: () => void,
  ) {}
  newSession() {
    this.file = null;
  }
  /** Whether the interview that is on, or was last, has notes. */
  get hasLast() {
    return this.file !== null;
  }
  /** Whether any meeting is kept; look() finds out about those from before Aced was opened. */
  kept = false;
  async look() {
    const names = await readdir(this.directory).catch(() => []);
    this.kept = names.some((name) => /^meeting \d+\.txt$/.test(name));
  }
  append(label: string, text: string) {
    const at = new Date().toISOString();
    this.tail = this.tail
      .then(async () => {
        if (!this.file) {
          await mkdir(this.directory, { recursive: true });
          const numbers = (await readdir(this.directory))
            .map((name) => /^meeting (\d+)\.txt$/.exec(name)?.[1])
            .filter(Boolean)
            .map(Number)
            .filter(Number.isSafeInteger);
          let number = Math.max(0, ...numbers) + 1;
          for (;;) {
            const candidate = path.join(this.directory, `meeting ${number}.txt`);
            try {
              await writeFile(candidate, `Aced — meeting ${number}\nStarted ${at}\n\n`, {
                flag: 'wx',
              });
              this.file = candidate;
              this.kept = true;
              break;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
              number++;
            }
          }
        }
        await appendFile(this.file, `[${at}] ${label}\n${text}\n\n`);
      })
      .catch(() => this.onError());
  }
  flush() {
    return this.tail;
  }
  /** The newest meeting's file: this one, or the last one saved before Aced was opened. */
  async latest(): Promise<{ file: string; text: string } | null> {
    await this.flush();
    let file = this.file;
    if (!file) {
      let names: string[];
      try {
        names = await readdir(this.directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      const newest = Math.max(
        0,
        ...names.map((name) => Number(/^meeting (\d+)\.txt$/.exec(name)?.[1] ?? 0)),
      );
      if (!newest) return null;
      file = path.join(this.directory, `meeting ${newest}.txt`);
    }
    return { file, text: await readFile(file, 'utf8') };
  }
  /** Saves a meeting's summary beside it. Resolves to the file's name. */
  async saveSummary(file: string, summary: string): Promise<string> {
    const target = summaryFileName(file);
    const meeting = path.basename(file, '.txt');
    await writeFile(
      target,
      [
        `Aced — summary of ${meeting}`,
        `Written ${new Date().toISOString()}`,
        '',
        summary.trim(),
        '',
      ].join('\n'),
    );
    return path.basename(target);
  }
  async export(destination: string) {
    const latest = await this.latest();
    if (!latest) throw new Error('No meeting has been saved yet.');
    if (path.resolve(destination) === path.resolve(latest.file)) return;
    await copyFile(latest.file, destination);
  }
  async deleteAll() {
    await this.flush();
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const name of names)
      if (/^meeting \d+( summary)?\.txt$/.test(name)) await unlink(path.join(this.directory, name));
    this.file = null;
    this.kept = false;
  }
}
