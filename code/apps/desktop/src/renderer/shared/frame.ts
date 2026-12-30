import type { AcedApi } from '@aced/core';
import { byId } from './dom';

/** What the wide window shows: the sign-in, how ACED answers, setup, or the app's own pages. */
export type Stage = 'signin' | 'choice' | 'setup' | 'manage';

/**
 * The wide window, for everything that is not the interview itself. The interview window waits
 * behind it, hidden, until it closes. Moving between its stages keeps the window as it is.
 */
export function createFrame(
  api: AcedApi,
  /** The interview window, and what brings it up at its own size. */
  interview: { shell: HTMLElement; up: () => Promise<void> },
) {
  const wide = byId('wide');
  const root = byId('welcome');
  const manage = byId('manage');
  const { shell } = interview;
  const watchers: ((stage: Stage | null) => void)[] = [];
  let stage: Stage | null = null;

  const tell = () => watchers.forEach((watcher) => watcher(stage));
  /** The interview window comes up where the user left it. */
  async function up() {
    // Not seen before it has its size and place.
    shell.style.visibility = 'hidden';
    shell.hidden = false;
    await interview.up();
    shell.style.visibility = '';
    shell.classList.remove('is-up');
    void shell.offsetWidth;
    shell.classList.add('is-up');
  }

  return {
    isOpen: () => stage !== null,
    stage: () => stage,
    /** Called with the new stage whenever it changes, and with null once the window has closed. */
    watch(watcher: (stage: Stage | null) => void) {
      watchers.push(watcher);
    },
    async show(next: Stage) {
      const opening = stage === null;
      stage = next;
      if (next !== 'manage') root.dataset.stage = next;
      const place = () => {
        root.hidden = next === 'manage';
        manage.hidden = next !== 'manage';
        wide.hidden = false;
      };
      if (opening) {
        shell.hidden = true;
        try {
          await api.setWide(true);
        } finally {
          place();
        }
      } else place();
      tell();
    },
    async close() {
      if (stage === null) return;
      stage = null;
      wide.hidden = true;
      tell();
      try {
        await api.setWide(false);
      } finally {
        await up();
      }
    },
    /** Once at the start, when nothing has to be asked for first. */
    async settle() {
      if (stage !== null) return;
      await api.setWide(false);
      await up();
    },
  };
}

export type Frame = ReturnType<typeof createFrame>;
