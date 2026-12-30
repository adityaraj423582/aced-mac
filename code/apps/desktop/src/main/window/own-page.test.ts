import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { isFile, isInside } from './own-page';

/** An address as the browser writes it: of these characters only the space is escaped. */
const browser = (file: string) =>
  `file:///${file.replaceAll('\\', '/').replace(/^\//, '').replaceAll(' ', '%20')}`;

test('the app knows its own page, whatever its folder is called', () => {
  for (const folder of ['Aced', 'AMINAY~1', 'a [1]', 'José {x}', "it's 100% ok"]) {
    const file = path.resolve('/', folder, 'renderer', 'index.html');
    expect(isFile(pathToFileURL(file).href, file)).toBe(true);
    if (!folder.includes('%')) expect(isFile(browser(file), file)).toBe(true);
  }
  // Windows does not tell large letters from small ones.
  const file = path.resolve('/', 'Aced', 'index.html');
  if (process.platform === 'win32') expect(isFile(browser(file).toUpperCase(), file)).toBe(true);
});

test('nothing else is its page', () => {
  const file = path.resolve('/', 'Aced', 'renderer', 'index.html');
  const address = pathToFileURL(file).href;
  for (const other of [
    `${address}?x=1`,
    `${address}#x`,
    address.replace('index', 'area'),
    'https://example.com/Aced/renderer/index.html',
    'about:blank',
    '',
  ])
    expect(isFile(other, file)).toBe(false);
});

test('a page kept to its own folder does not get out of it', () => {
  for (const name of ['Aced', 'AMINAY~1', 'a [1]']) {
    const folder = path.resolve('/', name, 'reader');
    const file = path.join(folder, 'pdf', 'cmaps', 'one.bcmap');
    expect(isInside(pathToFileURL(file).href, folder)).toBe(true);
    expect(isInside(browser(file), folder)).toBe(true);
    for (const other of [
      `${browser(folder)}/../main.cjs`,
      `${browser(folder)}/%2e%2e/main.cjs`,
      `${browser(folder)}/..%2fmain.cjs`,
      `${browser(folder)}-preload.cjs`,
      browser(folder),
      'https://example.com/reader/pdf',
      'data:text/plain,x',
      '',
    ])
      expect(isInside(other, folder), other).toBe(false);
  }
});
