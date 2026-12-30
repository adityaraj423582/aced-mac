import path from 'node:path';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const same = (file: string) => (windows ? file.toLowerCase() : file);

/**
 * Whether an address is that file and nothing more. They are compared as paths: Node and the
 * browser write one path as two addresses once it holds a character such as "~" or "[", as in
 * C:\Users\AMINAY~1, or a small drive letter.
 */
export function isFile(address: string, file: string) {
  try {
    const url = new URL(address);
    if (url.protocol !== 'file:' || url.search || url.hash) return false;
    return same(fileURLToPath(url)) === same(file);
  } catch {
    return false;
  }
}

/** Whether an address is a file somewhere in that folder. */
export function isInside(address: string, folder: string) {
  try {
    const url = new URL(address);
    return url.protocol === 'file:' && same(fileURLToPath(url)).startsWith(same(folder) + path.sep);
  } catch {
    return false;
  }
}
