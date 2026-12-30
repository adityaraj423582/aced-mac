import { createDocxEditor } from '@docx-editor.dev/core';
import { plainWord } from './word-xml';

/** Fonts and pictures arrive one after the other; the pages rest once nothing changes any more. */
const LOOK_EVERY_MS = 80;
const RESTS_AFTER = 3;
const GIVE_UP_MS = 15_000;
const PAGE_TRIES = 60;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Lays a Word file out on this page as its sheets of paper, ready to be printed. */
export async function layOut(bytes: Uint8Array) {
  const desk = document.getElementById('desk')!;
  const word = createDocxEditor({
    container: desk,
    document: plainWord(bytes),
    fonts: [],
    // With the computer's own fonts, measured from their files as Word does it.
    localFonts: 'read',
    mode: 'view',
    // Changes that somebody tracked are shown as made, as they are when the resume is sent.
    reviewDisplayMode: 'proposed',
    zoom: 1,
  });
  const started = performance.now();
  let last = '';
  for (let same = 0; same < RESTS_AFTER && performance.now() - started < GIVE_UP_MS; ) {
    await wait(LOOK_EVERY_MS);
    const fonts = word.fontMeasurement();
    const now = `${desk.innerHTML.length} ${JSON.stringify(fonts)}`;
    same = now === last && !fonts.resolving ? same + 1 : 0;
    last = now;
  }

  const sheets = document.createElement('div');
  sheets.id = 'print';
  sheets.className = 'docx-editor docx-paginated-surface';
  const sizes: string[] = [];
  const count = word.getTotalPages();
  for (let index = 0; index < count; index++) {
    // Only the pages in view are drawn: each is brought there, and copied.
    let page: HTMLElement | null = null;
    for (let tries = 0; tries < PAGE_TRIES; tries++) {
      word.scrollToPage(index + 1);
      page = desk.querySelector<HTMLElement>(`.docx-page[data-page-index="${index}"]`);
      if (page?.dataset.materialized === 'true') break;
      await wait(LOOK_EVERY_MS / 2);
    }
    if (!page) throw new Error('A page of this Word file could not be drawn.');
    await Promise.all(
      [...page.querySelectorAll('img')].map((image) => image.decode().catch(() => {})),
    );
    const sheet = page.cloneNode(true) as HTMLElement;
    sheet.style.page = `sheet${index}`;
    sheet.style.breakAfter = index < count - 1 ? 'page' : 'auto';
    sizes.push(`@page sheet${index}{size:${page.style.width} ${page.style.height};margin:0}`);
    sheets.append(sheet);
  }
  const style = document.createElement('style');
  style.textContent = sizes.join('');
  document.head.append(style);
  // Not merely hidden: the copies take their colours that run into each other from the first of
  // that name on the page.
  desk.remove();
  document.body.append(sheets);
}
