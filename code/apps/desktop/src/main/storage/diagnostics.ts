import { appendFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export class Diagnostics {
  private pending = Promise.resolve();
  constructor(
    private file: string,
    private limit = 5 * 1024 * 1024,
  ) {}
  write(event: string, data: Record<string, unknown>) {
    const line = `${JSON.stringify({ at: new Date().toISOString(), event, ...data })}\n`;
    if (Buffer.byteLength(line) > this.limit) return;
    this.pending = this.pending
      .then(async () => {
        await mkdir(path.dirname(this.file), { recursive: true });
        const size = await stat(this.file)
          .then((value) => value.size)
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return 0;
            throw error;
          });
        if (size + Buffer.byteLength(line) > this.limit) {
          await unlink(`${this.file}.1`).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
          });
          await rename(this.file, `${this.file}.1`);
        }
        await appendFile(this.file, line);
      })
      .catch(() => {});
  }
  flush() {
    return this.pending;
  }
  /** Everything kept, oldest first, as one file the user can look at and share. */
  async export(destination: string) {
    await this.flush();
    const parts = await Promise.all(
      [`${this.file}.1`, this.file].map((file) => readFile(file, 'utf8').catch(() => '')),
    );
    await writeFile(destination, parts.join(''));
  }
}
