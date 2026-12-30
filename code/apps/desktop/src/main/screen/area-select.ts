import { BrowserWindow, globalShortcut, ipcMain } from 'electron';
import type { Display } from 'electron';
import path from 'node:path';
import { selectionFrom } from './shots';

/**
 * Lets the user drag a box over the part of the screen to read. A window as big as the display,
 * left out of screen sharing like the main one, for as long as the drag takes. It never takes the
 * keyboard, so the page underneath does not notice that anything happened.
 */

const CHANNEL = 'aced-area:done';
/** Nobody takes this long; a forgotten selection must not keep covering the screen. */
const GIVE_UP_MS = 30_000;

let open: BrowserWindow | null = null;

export type Selection = NonNullable<ReturnType<typeof selectionFrom>>;

/** Calls off a box that is still being drawn. */
export const cancelArea = () => open?.destroy();

/**
 * Resolves to the box, in the display's own units, or null when it was called off. On Windows it
 * belongs to ACED's own window and has no name, so that no list of open windows has it (Listing).
 */
export function selectArea(display: Display, owner: BrowserWindow): Promise<Selection | null> {
  // Pressed again while choosing: never mind.
  if (open) {
    open.destroy();
    return Promise.resolve(null);
  }
  const window = new BrowserWindow({
    ...display.bounds,
    ...(process.platform === 'win32' ? { parent: owner } : {}),
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    acceptFirstMouse: true,
    enableLargerThanScreen: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'area-preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  open = window;
  window.setContentProtection(true);
  window.setAlwaysOnTop(true, 'screen-saver', 1);
  if (process.platform === 'darwin')
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  else window.setMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  return new Promise((resolve) => {
    let finished = false;
    const finish = (selection: Selection | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      globalShortcut.unregister('Escape');
      ipcMain.removeListener(CHANNEL, onDone);
      if (open === window) open = null;
      if (!window.isDestroyed()) window.destroy();
      resolve(selection);
    };
    const onDone = (event: Electron.IpcMainEvent, value: unknown) => {
      if (event.sender === window.webContents) finish(selectionFrom(value));
    };
    const timer = setTimeout(() => finish(null), GIVE_UP_MS);
    ipcMain.on(CHANNEL, onDone);
    window.on('closed', () => finish(null));
    window.webContents.on('render-process-gone', () => finish(null));
    // It has no keyboard of its own.
    globalShortcut.register('Escape', () => finish(null));
    window.once('ready-to-show', () => {
      if (finished) return;
      window.setContentProtection(true);
      window.setBounds(display.bounds);
      window.showInactive();
      window.moveTop();
    });
    window.loadFile(path.join(__dirname, 'renderer', 'area.html')).catch(() => finish(null));
  });
}
