import type { ResumePage } from '@aced/core';
import { byId, make } from '../shared/dom';
import { pagePicture, whenPixelsChange } from './page-picture';
import { setPage } from './resume-page';

/** How the page comes up from where it lay. */
const RISE = { duration: 460, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };

export interface Reading {
  name: string;
  /** The page of its file, or none: then its words are set as one. */
  page: ResumePage | null;
  text: string;
  /** Where it lies now. */
  from: DOMRect;
}

/** A resume in a size to be read, over whatever screen it was opened from. */
export function createViewer() {
  const dialog = byId<HTMLDialogElement>('reading');
  const room = byId('reading-room');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let page: ResumePage | null = null;

  async function draw(sheet: HTMLElement) {
    if (!page) return;
    sheet.replaceChildren(await pagePicture(page, sheet.clientWidth, sheet.clientHeight));
  }
  async function open(reading: Reading) {
    page = reading.page;
    byId('reading-name').textContent = reading.name;
    const sheet = make('div', page ? 'reading-page' : 'reading-page sheet-page');
    if (page) sheet.style.aspectRatio = `${page.width} / ${page.height}`;
    else setPage(sheet, reading.text);
    room.replaceChildren(sheet);
    dialog.showModal();
    room.focus({ preventScroll: true });
    room.scrollTop = 0;
    // Not seen before it is drawn.
    sheet.style.visibility = 'hidden';
    await draw(sheet);
    sheet.style.visibility = '';
    if (still.matches || !dialog.open) return;
    const { from } = reading;
    const to = sheet.getBoundingClientRect();
    const lay = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})`;
    sheet.animate([{ transform: lay }, { transform: 'none' }], RISE);
  }
  dialog.addEventListener('close', () => {
    page = null;
    room.replaceChildren();
  });
  byId('reading-close').addEventListener('click', () => dialog.close());
  // Beside the page there is nothing: a click there goes back.
  room.addEventListener('click', (event) => {
    if (event.target === room) dialog.close();
  });
  whenPixelsChange(() => {
    if (dialog.open) void draw(room.firstElementChild as HTMLElement);
  });
  return { open, close: () => dialog.close() };
}

export type Viewer = ReturnType<typeof createViewer>;
