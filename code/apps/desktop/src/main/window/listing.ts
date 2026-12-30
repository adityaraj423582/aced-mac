import { app, BaseWindow, ImageView, nativeImage, screen } from 'electron';
import type { BrowserWindow } from 'electron';
import path from 'node:path';

const NAME = 'ACED';
const CARD = { width: 320, height: 200, logo: 88 } as const;
/** Left of every screen, with room for one more: the taskbar shows a window wherever it stands. */
const FAR = -9_000;
const far = () =>
  Math.min(FAR, ...screen.getAllDisplays().map(({ bounds }) => bounds.x - 2 * CARD.width));
/** Electron leaves the Dock icon alone when it should go within a second of coming. */
const DOCK_SETTLES_MS = 1_200;

/**
 * Whether the system lists ACED among the open programs. It does while ACED is being set up. From
 * the start of an interview it does not: whoever sees the screen then finds no name and no logo.
 *
 * Windows takes a window that belongs to no other for a program of its own, and shows it in the
 * taskbar, in Alt+Tab, in Task View, beside a snapped window and wherever a call asks which window
 * to share. A window that belongs to a tool window is left out of all of these, on every version.
 * So ACED's window belongs to one from the beginning, which is never shown, and is in no list, ever.
 * While ACED should be found, a sign stands for it: a small card out of sight, which the taskbar
 * shows and which hands on every click. For an interview only the sign goes. Changing ACED's own
 * window instead would hide it and show it again, and it would blink.
 *
 * On a Mac it is the Dock, Cmd+Tab and Mission Control.
 */
export class Listing {
  private owner: BaseWindow | null = null;
  private sign: BaseWindow | null = null;
  private listed = false;
  private settling: NodeJS.Timeout | undefined;

  constructor(
    private window: BrowserWindow,
    private ask: {
      /** The user picked ACED from a list. */
      open: () => void;
      /** The user closed it there. */
      leave: () => void;
    },
  ) {
    if (process.platform === 'win32') {
      this.owner = new BaseWindow({
        show: false,
        type: 'toolbar',
        width: 1,
        height: 1,
        frame: false,
        focusable: false,
      });
      window.setParentWindow(this.owner as BrowserWindow);
      // Nor is there a name to find it by. The page keeps its own, for screen readers.
      window.setTitle('');
      window.on('page-title-updated', (event) => event.preventDefault());
    } else if (process.platform === 'darwin') window.setHiddenInMissionControl(true);
    // The app ends with its last window, and nobody could close these.
    window.once('closed', () => {
      clearTimeout(this.settling);
      for (const helper of [this.sign, this.owner]) if (!helper?.isDestroyed()) helper?.destroy();
    });
  }

  get on() {
    return this.listed;
  }

  set(listed: boolean) {
    if (listed === this.listed || this.window.isDestroyed()) return;
    this.listed = listed;
    if (process.platform === 'darwin') {
      this.window.setHiddenInMissionControl(!listed);
      clearTimeout(this.settling);
      this.dock();
      this.settling = setTimeout(() => this.dock(), DOCK_SETTLES_MS);
      return;
    }
    this.sign ??= this.card();
    if (this.sign.isDestroyed()) return;
    if (listed) this.sign.showInactive();
    else this.sign.hide();
  }

  private dock() {
    if (!app.dock || app.dock.isVisible() === this.listed) return;
    if (this.listed) void app.dock.show();
    else app.dock.hide();
  }

  /** The taskbar shows a small picture of it under the mouse: ACED's logo on dark. */
  private card() {
    const logo = path.join(__dirname, 'icon.png');
    const sign = new BaseWindow({
      show: false,
      title: NAME,
      // The installed app has its logo already.
      ...(app.isPackaged ? {} : { icon: logo }),
      x: far(),
      y: 0,
      width: CARD.width,
      height: CARD.height,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      backgroundColor: '#0d0f12',
    });
    const picture = new ImageView();
    // Twice as fine as it is large, for the sharp screens of today.
    const fine = nativeImage.createFromPath(logo).resize({ width: CARD.logo * 2, quality: 'best' });
    picture.setImage(nativeImage.createFromBuffer(fine.toPNG(), { scaleFactor: 2 }));
    picture.setBounds({
      x: (CARD.width - CARD.logo) / 2,
      y: (CARD.height - CARD.logo) / 2,
      width: CARD.logo,
      height: CARD.logo,
    });
    sign.contentView.addChildView(picture);
    sign.on('focus', this.ask.open);
    sign.on('close', this.ask.leave);
    // Windows brings windows back to a screen when the screens change.
    sign.on('move', () => {
      if ((sign.getPosition()[0] ?? 0) > far() + CARD.width) sign.setPosition(far(), 0);
    });
    return sign;
  }
}
