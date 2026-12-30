import { byId, messageOf } from '../shared/dom';
import type { Frame } from '../shared/frame';
import type { Snow } from '../setup/snow';

/** The app's own pages: each is a section whose id is its sidebar item's data-view. */
export type Page = 'profile' | 'keys-view' | 'settings' | 'usage' | 'account';
const PAGES: Page[] = ['profile', 'keys-view', 'settings', 'usage', 'account'];

/**
 * The app's own pages, with a sidebar: your interview, keys, settings, usage and account. The
 * interview window waits behind them, hidden, until they close.
 */
export function createManage(deps: { frame: Frame; snow: Snow; shown: (page: Page) => void }) {
  const { frame, snow, shown } = deps;
  const items = [...document.querySelectorAll<HTMLButtonElement>('#manage .mg-item[data-view]')];
  const scroll = byId('manage-scroll');
  const error = byId('manage-error');
  let page: Page = 'profile';
  const title = () => byId(page).querySelector<HTMLElement>('.title')!;

  function select(next: Page) {
    const moved = next !== page || frame.stage() !== 'manage';
    page = next;
    // The save bar and some spacing belong to one page alone.
    byId('manage').dataset.page = next;
    for (const item of items) {
      if (item.dataset.view === next) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    for (const name of PAGES) {
      const section = byId(name);
      section.hidden = name !== next;
      if (name !== next || !moved) continue;
      // Restarted, so each page arrives the same way.
      section.classList.remove('mg-enter');
      void section.offsetWidth;
      section.classList.add('mg-enter');
    }
    error.hidden = true;
    if (moved) scroll.scrollTop = 0;
    shown(next);
  }
  for (const item of items) item.addEventListener('click', () => select(item.dataset.view as Page));
  byId('manage-dismiss').addEventListener('click', () => {
    error.hidden = true;
  });
  // Escape goes back to the interview window; an open list closes first, on its own Escape.
  byId('manage').addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || document.querySelector('#manage .dd-btn[aria-expanded="true"]'))
        return;
      void close();
    },
    true,
  );

  async function open(next: Page = page) {
    const opening = frame.stage() !== 'manage';
    select(next);
    await frame.show('manage');
    if (!opening) return;
    snow.play(null);
    title().focus({ preventScroll: true });
  }
  async function close() {
    if (frame.stage() === 'manage') await frame.close();
  }
  function fail(problem: unknown) {
    byId('manage-error-text').textContent = messageOf(problem);
    error.hidden = false;
    scroll.scrollTop = 0;
  }
  return { open, close, fail, page: () => page };
}
