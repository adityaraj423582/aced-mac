import { rename } from 'node:fs/promises';

/** What Windows says while another program has the file open: a virus scanner or a backup opens
 * every new file for a moment, and a file that is open cannot be replaced. */
const BUSY = ['EPERM', 'EACCES', 'EBUSY'];
const RETRY_MS = [20, 50, 100, 200, 400, 800];

/** Puts a finished file in the place of another one, as soon as nobody holds that one any more. */
export async function replaceFile(finished: string, place: string) {
  for (const wait of RETRY_MS) {
    try {
      return await rename(finished, place);
    } catch (error) {
      if (!BUSY.includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return rename(finished, place);
}
