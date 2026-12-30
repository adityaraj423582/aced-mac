import type { BrowserWindow, Rectangle } from 'electron';
import os from 'node:os';

/**
 * Beside the window: one that is cut down to this shows nothing. In two pieces, like its own shape,
 * or a browser behind it would take itself for covered and stop drawing (overlay-window.ts).
 */
export const NOWHERE: Rectangle[] = [
  { x: -9, y: -9, width: 1, height: 1 },
  { x: -6, y: -9, width: 1, height: 1 },
];
/** Windows' own word that it draws all windows anew, or that it took this one from the screen. */
const REDRAWN = [0x031e, 0x0347] as const;
/** From Windows 10 version 2004 on, a protected window is left out of a shared screen. */
const LEFT_OUT_FROM = 19_041;
/** So long after its protection changed, Windows has drawn a picture with it, on a slow screen too. */
const SETTLES_MS = 80;

/**
 * Keeps ACED's window out of every shared screen, on Windows.
 *
 * Windows leaves a protected window out from the moment it opens. But one that was hidden and shown
 * again is a black box in every share from then on, while Windows goes on calling it hidden. To
 * switch its protection off and on cures that most times, not every time. So the window is never
 * hidden: taken away, it is cut down to nothing, with nothing to see and nothing to click, and it
 * comes back by its shape alone.
 *
 * An interview of the free trial is the exception: there it is part of a shared screen, as any window.
 */
export class Unseen {
  private opened = false;
  private away = false;
  private shared = false;
  private settling: NodeJS.Timeout | undefined;

  constructor(
    private window: BrowserWindow,
    /** Cuts the window down to nothing, or gives it its own shape back. */
    private cover: (covered: boolean) => void,
  ) {
    window.setContentProtection(true);
    window.on('show', () => {
      // Opened, it is as it was made. Shown again by something else than this class, it is not.
      if (this.opened) this.renew();
      this.opened = true;
    });
    window.on('restore', () => this.renew());
    if (process.platform !== 'win32') return;
    for (const message of REDRAWN) window.hookWindowMessage(message, () => this.renew());
    window.on('closed', () => clearTimeout(this.settling));
  }

  get hidden() {
    return this.away || !this.window.isVisible();
  }

  hide() {
    if (this.hidden) return;
    if (process.platform !== 'win32') return this.window.hide();
    this.away = true;
    this.cover(true);
    if (!this.window.isFocused()) return;
    // The keyboard goes to the next window in line. For one that is always on top that would be
    // the taskbar; one step down, it is the window the user came from.
    this.window.setAlwaysOnTop(false);
    this.window.blur();
  }

  /** Comes back without taking the keyboard: whoever wants it there asks for it. */
  show() {
    this.away = false;
    if (process.platform !== 'win32' || !this.window.isVisible()) return this.window.show();
    this.window.setAlwaysOnTop(true, 'screen-saver');
    this.window.moveTop();
    if (!this.settling) this.cover(false);
  }

  /** Lets it be part of a shared screen, or leaves it out again. */
  share(on: boolean) {
    if (on === this.shared) return;
    this.shared = on;
    this.renew();
  }

  /** Protects it anew, after something that may have undone it. Nobody sees it until that is done. */
  renew() {
    if (this.window.isDestroyed()) return;
    if (this.shared || process.platform !== 'win32')
      return this.window.setContentProtection(!this.shared);
    clearTimeout(this.settling);
    this.cover(true);
    this.window.setContentProtection(false);
    this.window.setContentProtection(true);
    this.settling = setTimeout(() => {
      this.settling = undefined;
      if (!this.away && !this.window.isDestroyed()) this.cover(false);
    }, SETTLES_MS);
  }
}

/** What others have of a protected window when the whole screen is shared. */
export type InShares = 'nothing' | 'box' | 'window';
export function inShares(): InShares {
  if (process.platform !== 'win32') return 'window';
  // A remote desktop is itself a shared screen: a window left out there could not be used.
  if (/^rdp/i.test(process.env.SESSIONNAME ?? '')) return 'window';
  return Number(os.release().split('.')[2]) >= LEFT_OUT_FROM ? 'nothing' : 'box';
}
